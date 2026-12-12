import { Router } from 'express';
import { writeAudit } from './audit.js';
import { requireAuth, limitTo } from './auth.js';
import { getPool, withTx } from './db.js';
import { HttpError, PAYMENT_METHODS, idParam, route, shortReason, text } from './lib.js';
import { invoiceStatus, moneyString, moneyToCents, priceInvoice } from './money.js';
import { invoicePdf } from './pdf.js';

export const billingRouter = Router();
billingRouter.use(requireAuth, limitTo('/invoices', 'admin', 'receptionist'));

function summary(row) {
  const totalCents = moneyToCents(row.total);
  const paidCents = moneyToCents(row.amount_paid);
  return {
    id: row.id,
    invoiceNumber: row.invoice_number,
    patientId: row.patient_id,
    patientName: row.patient_name,
    fileNumber: row.file_number,
    status: row.status,
    subtotal: Number(row.subtotal),
    discount: Number(row.discount),
    taxPercent: Number(row.tax_percent),
    taxAmount: Number(row.tax_amount),
    total: Number(row.total),
    amountPaid: Number(row.amount_paid),
    balance: Number(moneyString(totalCents - paidCents)),
    notes: row.notes,
    voidReason: row.void_reason,
    createdAt: row.created_at,
    latest: Boolean(row.latest),
  };
}

async function loadInvoice(client, id) {
  const result = await client.query(
    `SELECT i.*, p.name AS patient_name, p.file_number
     FROM invoices i
     JOIN patients p ON p.id = i.patient_id
     WHERE i.id = $1`,
    [id],
  );
  if (!result.rows[0]) throw new HttpError(404, 'Invoice not found');
  const newest = await client.query(
    `SELECT id FROM invoices WHERE patient_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
    [result.rows[0].patient_id],
  );
  result.rows[0].latest = Number(newest.rows[0]?.id) === Number(result.rows[0].id);
  const lines = await client.query(`SELECT * FROM invoice_lines WHERE invoice_id = $1 ORDER BY id`, [id]);
  const payments = await client.query(
    `SELECT pay.*, u.full_name AS recorded_by_name
     FROM payments pay
     LEFT JOIN users u ON u.id = pay.recorded_by
     WHERE pay.invoice_id = $1
     ORDER BY pay.id`,
    [id],
  );
  return {
    ...summary(result.rows[0]),
    lines: lines.rows.map((line) => ({
      id: line.id,
      catalogId: line.catalog_id,
      treatmentId: line.treatment_id,
      description: line.description,
      quantity: Number(line.quantity),
      unitPrice: Number(line.unit_price),
      lineTotal: Number(line.line_total),
    })),
    payments: payments.rows.map((payment) => ({
      id: payment.id,
      amount: Number(payment.amount),
      method: payment.method,
      kind: payment.kind,
      notes: payment.notes,
      paidAt: payment.paid_at,
      recordedByName: payment.recorded_by_name,
    })),
  };
}

async function recalc(client, invoiceId) {
  const current = await client.query(`SELECT * FROM invoices WHERE id = $1 FOR UPDATE`, [invoiceId]);
  const row = current.rows[0];
  const payments = await client.query(`SELECT kind, amount FROM payments WHERE invoice_id = $1`, [invoiceId]);
  let paidCents = 0;
  for (const payment of payments.rows) {
    const cents = moneyToCents(payment.amount);
    paidCents += payment.kind === 'refund' ? -cents : cents;
  }
  if (paidCents < 0) throw new HttpError(400, 'Refund exceeds the amount paid on this invoice');
  const status = row.status === 'void' ? 'void' : invoiceStatus(moneyToCents(row.total), paidCents);
  await client.query(`UPDATE invoices SET amount_paid = $1, status = $2 WHERE id = $3`, [moneyString(paidCents), status, invoiceId]);
}

function paymentMethod(value) {
  const method = text(value, { required: true, max: 40, field: 'Payment method' });
  if (!PAYMENT_METHODS.includes(method)) throw new HttpError(400, 'Payment method must be Cash, Card, Bank Transfer or Other');
  return method;
}

async function readLines(client, patientId, rawLines) {
  const prepared = [];
  for (const line of rawLines || []) {
    const description = text(line?.description, { required: true, max: 160, field: 'Line description' });
    let catalogId = null;
    if (line?.catalogId) {
      const catalog = await client.query(`SELECT id FROM treatment_catalog WHERE id = $1`, [idParam(line.catalogId)]);
      if (!catalog.rows[0]) throw new HttpError(404, 'A selected procedure is not in the catalog');
      catalogId = catalog.rows[0].id;
    }
    let treatmentId = null;
    if (line?.treatmentId) {
      const treatment = await client.query(`SELECT patient_id FROM patient_treatments WHERE id = $1`, [idParam(line.treatmentId)]);
      if (!treatment.rows[0] || Number(treatment.rows[0].patient_id) !== Number(patientId)) {
        throw new HttpError(400, 'A treatment on this invoice belongs to a different patient');
      }
      treatmentId = treatment.rows[0].id;
    }
    prepared.push({ description, catalogId, treatmentId, quantity: line.quantity, unitPrice: line.unitPrice });
  }
  return prepared;
}

async function assertMayEditInvoice(client, user, row) {
  if (user.role === 'admin') return;
  const newest = await client.query(
    `SELECT id FROM invoices WHERE patient_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
    [row.patient_id],
  );
  if (Number(newest.rows[0]?.id) !== Number(row.id)) {
    throw new HttpError(403, 'You can edit only the most recent invoice for this patient.');
  }
}

async function withIdempotency(client, user, scope, key, exec) {
  const clean = String(key || '').trim();
  if (!clean) return exec();
  if (!/^[A-Za-z0-9:_-]{8,80}$/.test(clean)) {
    throw new HttpError(400, 'Idempotency-Key must be 8 to 80 letters, numbers, colon, underscore or hyphen');
  }
  const existing = await client.query(
    `SELECT response_status, response_body FROM idempotency_keys WHERE user_id = $1 AND scope = $2 AND key = $3`,
    [user.id, scope, clean],
  );
  if (existing.rows[0]) return { status: existing.rows[0].response_status, body: existing.rows[0].response_body };
  const outcome = await exec();
  await client.query(
    `INSERT INTO idempotency_keys (user_id, scope, key, response_status, response_body) VALUES ($1,$2,$3,$4,$5::jsonb)`,
    [user.id, scope, clean, outcome.status, JSON.stringify(outcome.body)],
  );
  return outcome;
}

billingRouter.get('/invoices', route(async (req, res) => {
  const params = [];
  const filters = [];
  if (req.query.patientId) {
    params.push(idParam(req.query.patientId));
    filters.push(`i.patient_id = $${params.length}`);
  }
  if (req.query.status) {
    const status = text(req.query.status, { max: 20, field: 'Status' });
    if (!['pending', 'partial', 'paid', 'void'].includes(status)) throw new HttpError(400, 'Unknown invoice status');
    params.push(status);
    filters.push(`i.status = $${params.length}`);
  }
  const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
  const result = await withTx((client) => client.query(
    `SELECT i.*, p.name AS patient_name, p.file_number,
            (i.id = (
              SELECT newest.id FROM invoices newest
              WHERE newest.patient_id = i.patient_id
              ORDER BY newest.created_at DESC, newest.id DESC
              LIMIT 1
            )) AS latest
     FROM invoices i JOIN patients p ON p.id = i.patient_id
     ${where}
     ORDER BY i.created_at DESC, i.id DESC
     LIMIT 200`,
    params,
  ));
  res.json({ invoices: result.rows.map(summary) });
}));

billingRouter.get('/invoices/:id', route(async (req, res) => {
  const invoice = await withTx((client) => loadInvoice(client, idParam(req.params.id)));
  res.json({ invoice });
}));

billingRouter.post('/invoices', route(async (req, res) => {
  const outcome = await withTx((client) => withIdempotency(client, req.user, 'invoice.create', req.get('idempotency-key'), async () => {
    const patientResult = await client.query(`SELECT * FROM patients WHERE id = $1 FOR UPDATE`, [idParam(req.body?.patientId)]);
    const patient = patientResult.rows[0];
    if (!patient) throw new HttpError(404, 'Patient file not found');
    if (patient.archived) throw new HttpError(409, 'Restore the patient file before creating a new invoice');
    const prepared = await readLines(client, patient.id, req.body?.lines);
    const priced = priceInvoice({ lines: prepared, discount: req.body?.discount || 0, taxPercent: 0 });
    const notes = text(req.body?.notes || '', { max: 1000, field: 'Notes', multiline: true });
    const number = await client.query(`SELECT 'INV-' || LPAD(nextval('invoice_number_seq')::text, 6, '0') AS invoice_number`);
    const inserted = await client.query(
      `INSERT INTO invoices (
        invoice_number, patient_id, status, subtotal, discount, tax_percent, tax_amount, total, amount_paid, notes, created_by
      ) VALUES ($1,$2,'pending',$3,$4,$5,$6,$7,0,$8,$9) RETURNING id`,
      [
        number.rows[0].invoice_number,
        patient.id,
        moneyString(priced.subtotalCents),
        moneyString(priced.discountCents),
        priced.taxPercent,
        moneyString(priced.taxCents),
        moneyString(priced.totalCents),
        notes,
        req.user.id,
      ],
    );
    for (const line of priced.lines) {
      await client.query(
        `INSERT INTO invoice_lines (invoice_id, catalog_id, treatment_id, description, quantity, unit_price, line_total)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [inserted.rows[0].id, line.catalogId, line.treatmentId, line.description, line.quantity, moneyString(line.unitCents), moneyString(line.lineCents)],
      );
    }
    if (priced.totalCents > 0) {
      const method = paymentMethod(req.body?.method || 'Cash');
      await client.query(
        `INSERT INTO payments (invoice_id, amount, method, kind, notes, recorded_by) VALUES ($1,$2,$3,'payment',$4,$5)`,
        [inserted.rows[0].id, moneyString(priced.totalCents), method, 'Received before the invoice was generated', req.user.id],
      );
    }
    await recalc(client, inserted.rows[0].id);
    const invoice = await loadInvoice(client, inserted.rows[0].id);
    await writeAudit(client, req.user, {
      type: 'invoice.create',
      recordType: 'invoice',
      recordId: invoice.id,
      details: { invoiceNumber: invoice.invoiceNumber, total: invoice.total, status: invoice.status },
    });
    return { status: 201, body: { invoice } };
  }));
  res.status(outcome.status).json(outcome.body);
}));

billingRouter.patch('/invoices/:id', route(async (req, res) => {
  const invoice = await withTx(async (client) => {
    const current = await client.query(`SELECT * FROM invoices WHERE id = $1 FOR UPDATE`, [idParam(req.params.id)]);
    const row = current.rows[0];
    if (!row) throw new HttpError(404, 'Invoice not found');
    if (row.status === 'void') throw new HttpError(409, 'This invoice is void and cannot be edited.');
    await assertMayEditInvoice(client, req.user, row);
    const prepared = await readLines(client, row.patient_id, req.body?.lines);
    const priced = priceInvoice({
      lines: prepared,
      discount: req.body?.discount ?? row.discount,
      taxPercent: 0,
    });
    const paidCents = moneyToCents(row.amount_paid);
    if (priced.totalCents < paidCents) {
      await client.query(
        `INSERT INTO payments (invoice_id, amount, method, kind, notes, recorded_by) VALUES ($1,$2,'Cash','refund',$3,$4)`,
        [row.id, moneyString(paidCents - priced.totalCents), 'Adjusted with the invoice', req.user.id],
      );
    }
    const notes = req.body?.notes != null ? text(req.body.notes, { max: 1000, field: 'Notes', multiline: true }) : row.notes;
    await client.query(
      `UPDATE invoices SET subtotal = $1, discount = $2, tax_percent = $3, tax_amount = $4, total = $5, notes = $6 WHERE id = $7`,
      [
        moneyString(priced.subtotalCents),
        moneyString(priced.discountCents),
        priced.taxPercent,
        moneyString(priced.taxCents),
        moneyString(priced.totalCents),
        notes,
        row.id,
      ],
    );
    await client.query(`DELETE FROM invoice_lines WHERE invoice_id = $1`, [row.id]);
    for (const line of priced.lines) {
      await client.query(
        `INSERT INTO invoice_lines (invoice_id, catalog_id, treatment_id, description, quantity, unit_price, line_total)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [row.id, line.catalogId, line.treatmentId, line.description, line.quantity, moneyString(line.unitCents), moneyString(line.lineCents)],
      );
    }
    await recalc(client, row.id);
    const updated = await loadInvoice(client, row.id);
    await writeAudit(client, req.user, {
      type: 'invoice.update',
      recordType: 'invoice',
      recordId: updated.id,
      details: { invoiceNumber: updated.invoiceNumber, total: updated.total, status: updated.status },
    });
    return updated;
  });
  res.json({ invoice });
}));

billingRouter.post('/invoices/:id/payments', route(async (req, res) => {
  const invoiceId = idParam(req.params.id);
  const outcome = await withTx((client) => withIdempotency(client, req.user, `payment.create:${invoiceId}`, req.get('idempotency-key'), async () => {
    const current = await client.query(`SELECT * FROM invoices WHERE id = $1 FOR UPDATE`, [invoiceId]);
    const row = current.rows[0];
    if (!row) throw new HttpError(404, 'Invoice not found');
    if (row.status === 'void') throw new HttpError(409, 'This invoice is void and cannot take a payment');
    const amount = moneyToCents(req.body?.amount);
    if (amount <= 0) throw new HttpError(400, 'Payment amount must be greater than zero');
    const remaining = moneyToCents(row.total) - moneyToCents(row.amount_paid);
    if (remaining <= 0) throw new HttpError(409, 'This invoice is already paid');
    if (amount > remaining) throw new HttpError(400, 'Payment cannot exceed the remaining balance');
    const method = paymentMethod(req.body?.method);
    const notes = text(req.body?.notes || '', { max: 300, field: 'Payment note' });
    const payment = await client.query(
      `INSERT INTO payments (invoice_id, amount, method, kind, notes, recorded_by) VALUES ($1,$2,$3,'payment',$4,$5) RETURNING id`,
      [invoiceId, moneyString(amount), method, notes, req.user.id],
    );
    await recalc(client, invoiceId);
    const invoice = await loadInvoice(client, invoiceId);
    await writeAudit(client, req.user, {
      type: 'payment.create',
      recordType: 'payment',
      recordId: payment.rows[0].id,
      details: { invoiceId, amount: Number(moneyString(amount)), method },
    });
    return { status: 201, body: { invoice } };
  }));
  res.status(outcome.status).json(outcome.body);
}));

billingRouter.post('/invoices/:id/refunds', route(async (req, res) => {
  const invoiceId = idParam(req.params.id);
  const invoice = await withTx(async (client) => {
    const current = await client.query(`SELECT * FROM invoices WHERE id = $1 FOR UPDATE`, [invoiceId]);
    const row = current.rows[0];
    if (!row) throw new HttpError(404, 'Invoice not found');
    if (row.status === 'void') throw new HttpError(409, 'This invoice is void');
    const amount = moneyToCents(req.body?.amount);
    if (amount <= 0) throw new HttpError(400, 'Refund amount must be greater than zero');
    if (amount > moneyToCents(row.amount_paid)) throw new HttpError(400, 'Refund cannot exceed the amount paid');
    const method = paymentMethod(req.body?.method);
    const notes = text(req.body?.notes || '', { max: 300, field: 'Refund note' });
    const refund = await client.query(
      `INSERT INTO payments (invoice_id, amount, method, kind, notes, recorded_by) VALUES ($1,$2,$3,'refund',$4,$5) RETURNING id`,
      [invoiceId, moneyString(amount), method, notes, req.user.id],
    );
    await recalc(client, invoiceId);
    await writeAudit(client, req.user, {
      type: 'payment.refund',
      recordType: 'payment',
      recordId: refund.rows[0].id,
      details: { invoiceId, amount: Number(moneyString(amount)), method },
    });
    return loadInvoice(client, invoiceId);
  });
  res.status(201).json({ invoice });
}));

billingRouter.post('/invoices/:id/void', route(async (req, res) => {
  if (req.body?.confirm !== true) throw new HttpError(400, 'Confirmation is required to void an invoice');
  const reason = shortReason(req.body?.reason, 'Void reason');
  const invoice = await withTx(async (client) => {
    const current = await client.query(`SELECT * FROM invoices WHERE id = $1 FOR UPDATE`, [idParam(req.params.id)]);
    const row = current.rows[0];
    if (!row) throw new HttpError(404, 'Invoice not found');
    if (row.status === 'void') throw new HttpError(409, 'This invoice is already void');
    const paidCents = moneyToCents(row.amount_paid);
    if (paidCents > 0) {
      await client.query(
        `INSERT INTO payments (invoice_id, amount, method, kind, notes, recorded_by) VALUES ($1,$2,'Cash','refund',$3,$4)`,
        [row.id, moneyString(paidCents), 'Voided with the invoice', req.user.id],
      );
      await recalc(client, row.id);
    }
    await client.query(
      `UPDATE invoices SET status = 'void', void_reason = $1, voided_at = NOW(), voided_by = $2 WHERE id = $3`,
      [reason, req.user.id, row.id],
    );
    await writeAudit(client, req.user, { type: 'invoice.void', recordType: 'invoice', recordId: row.id, details: { reason } });
    return loadInvoice(client, row.id);
  });
  res.json({ invoice });
}));

billingRouter.delete('/invoices/:id', route(async (req, res) => {
  if (req.user.role !== 'admin') throw new HttpError(403, 'Only an admin can delete an unpaid invoice');
  await withTx(async (client) => {
    const current = await client.query(`SELECT * FROM invoices WHERE id = $1 FOR UPDATE`, [idParam(req.params.id)]);
    const row = current.rows[0];
    if (!row) throw new HttpError(404, 'Invoice not found');
    const payments = await client.query(`SELECT id FROM payments WHERE invoice_id = $1 LIMIT 1`, [row.id]);
    if (payments.rows[0] || row.status !== 'pending') {
      throw new HttpError(409, 'Only an unpaid invoice with no payments can be deleted. Void it, or refund payments before correcting the record.');
    }
    await client.query(`DELETE FROM invoices WHERE id = $1`, [row.id]);
    await writeAudit(client, req.user, {
      type: 'invoice.delete',
      recordType: 'invoice',
      recordId: row.id,
      details: { invoiceNumber: row.invoice_number },
    });
  });
  res.json({ ok: true });
}));

billingRouter.get('/invoices/:id/pdf', route(async (req, res) => {
  const invoice = await withTx((client) => loadInvoice(client, idParam(req.params.id)));
  const buffer = await invoicePdf(invoice);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${invoice.invoiceNumber}.pdf"`);
  res.send(buffer);
}));

export async function collectedBetween(start, end) {
  const result = await getPool().query(
    `SELECT COALESCE(SUM(CASE WHEN p.kind = 'payment' THEN p.amount ELSE -p.amount END), 0) AS net
     FROM payments p
     JOIN invoices i ON i.id = p.invoice_id
     WHERE i.status <> 'void' AND p.paid_at >= $1 AND p.paid_at < $2`,
    [start.toISOString(), end.toISOString()],
  );
  return Number(result.rows[0].net);
}

export async function currentOutstanding() {
  const result = await getPool().query(
    `SELECT COALESCE(SUM(total - amount_paid), 0) AS balance FROM invoices WHERE status <> 'void'`,
  );
  return Number(result.rows[0].balance);
}
