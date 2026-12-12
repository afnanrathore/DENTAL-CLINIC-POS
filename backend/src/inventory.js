import { Router } from 'express';
import { writeAudit } from './audit.js';
import { requireAuth, limitTo } from './auth.js';
import { withTx } from './db.js';
import { HttpError, dateOnly, idParam, labeledName, localDate, phoneValue, route, shortReason, text } from './lib.js';
import { moneyString, moneyToCents, quantityValue } from './money.js';

export const inventoryRouter = Router();
inventoryRouter.use(requireAuth, limitTo('/inventory', 'admin', 'receptionist'));

function batchDto(row, index, total) {
  return {
    id: Number(row.id),
    quantity: Number(row.quantity),
    expiryDate: row.expiry_date || null,
    receivedAt: row.received_at,
    label: total > 1 ? (index === 0 ? 'Old stock' : 'New stock') : '',
  };
}

export function decorateItem(row, today = localDate(), batchRows = []) {
  const soonDate = new Date();
  soonDate.setDate(soonDate.getDate() + 30);
  const soon = localDate(soonDate);
  const batches = batchRows.map((batch, index) => batchDto(batch, index, batchRows.length));
  const expiries = batches.length
    ? batches.map((batch) => batch.expiryDate).filter(Boolean)
    : [row.expiry_date].filter(Boolean);
  const expiry = expiries.length ? [...expiries].sort()[0] : (row.expiry_date || null);
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    quantity: Number(row.quantity),
    minQuantity: Number(row.min_quantity),
    expiryDate: expiry,
    batches,
    supplier: row.supplier,
    supplierContact: row.supplier_contact,
    unitPrice: Number(row.unit_price),
    expired: expiries.some((date) => date < today),
    expiringSoon: expiries.some((date) => date >= today && date <= soon),
    lowStock: Number(row.quantity) <= Number(row.min_quantity),
    updatedAt: row.updated_at,
  };
}

export function expiringStock(items, today = localDate()) {
  const soonDate = new Date();
  soonDate.setDate(soonDate.getDate() + 30);
  const soon = localDate(soonDate);
  const rows = [];
  for (const item of items) {
    const sources = item.batches?.length
      ? item.batches
      : (item.expiryDate ? [{ id: item.id, quantity: item.quantity, expiryDate: item.expiryDate, label: '' }] : []);
    for (const batch of sources) {
      if (!batch.expiryDate || batch.expiryDate > soon) continue;
      const expired = batch.expiryDate < today;
      rows.push({
        id: `${item.id}-${batch.id}`,
        itemId: item.id,
        batchId: batch.receivedAt ? batch.id : null,
        name: item.name,
        quantity: batch.quantity,
        expiryDate: batch.expiryDate,
        oldStock: batch.label === 'Old stock',
        expired,
      });
    }
  }
  rows.sort((a, b) => Number(b.expired) - Number(a.expired) || a.expiryDate.localeCompare(b.expiryDate) || a.name.localeCompare(b.name));
  return rows;
}

export async function listInventory(db) {
  const items = await db.query(`SELECT * FROM inventory_items ORDER BY name`);
  const batches = await db.query(`SELECT * FROM inventory_batches WHERE quantity > 0 ORDER BY received_at, id`);
  const byItem = new Map();
  for (const batch of batches.rows) {
    const key = String(batch.item_id);
    const list = byItem.get(key) || [];
    list.push(batch);
    byItem.set(key, list);
  }
  return items.rows.map((row) => decorateItem(row, localDate(), byItem.get(String(row.id)) || []));
}

async function openBatches(client, itemId) {
  const result = await client.query(
    `SELECT * FROM inventory_batches WHERE item_id = $1 AND quantity > 0 ORDER BY received_at, id FOR UPDATE`,
    [itemId],
  );
  return result.rows;
}

async function addStock(client, itemId, quantity, expiryDate) {
  const open = await openBatches(client, itemId);
  const expiry = expiryDate || null;
  const match = open.find((batch) => (batch.expiry_date || null) === expiry);
  if (match) {
    const next = (Number(match.quantity) + quantity).toFixed(2);
    await client.query(`UPDATE inventory_batches SET quantity = $1 WHERE id = $2`, [next, match.id]);
    return;
  }
  await client.query(
    `INSERT INTO inventory_batches (item_id, quantity, expiry_date) VALUES ($1,$2,$3)`,
    [itemId, quantity.toFixed(2), expiry],
  );
}

async function removeStock(client, itemId, quantity) {
  let left = Math.round(quantity * 100);
  const open = await openBatches(client, itemId);
  for (const batch of open) {
    if (left <= 0) break;
    const have = Math.round(Number(batch.quantity) * 100);
    const take = Math.min(have, left);
    const remain = ((have - take) / 100).toFixed(2);
    if (Number(remain) === 0) {
      await client.query(`DELETE FROM inventory_batches WHERE id = $1`, [batch.id]);
    } else {
      await client.query(`UPDATE inventory_batches SET quantity = $1 WHERE id = $2`, [remain, batch.id]);
    }
    left -= take;
  }
  if (left > 0) throw new HttpError(409, 'There is not enough stock to record that stock-out.', 'NEGATIVE_STOCK');
}

async function syncItem(client, itemId) {
  const batches = await client.query(
    `SELECT * FROM inventory_batches WHERE item_id = $1 AND quantity > 0 ORDER BY received_at, id`,
    [itemId],
  );
  const quantity = batches.rows.reduce((sum, batch) => sum + Number(batch.quantity), 0);
  const dated = batches.rows.map((batch) => batch.expiry_date).filter(Boolean).sort();
  const updated = await client.query(
    `UPDATE inventory_items SET quantity = $1, expiry_date = $2 WHERE id = $3 RETURNING *`,
    [quantity.toFixed(2), dated[0] || null, itemId],
  );
  return decorateItem(updated.rows[0], localDate(), batches.rows);
}

function movementDto(row) {
  return {
    id: row.id,
    itemId: row.item_id,
    movementType: row.movement_type,
    quantity: Number(row.quantity),
    direction: row.direction,
    quantityAfter: Number(row.quantity_after),
    notes: row.notes,
    reason: row.reason,
    staffId: row.staff_id,
    staffName: row.staff_name || null,
    createdAt: row.created_at,
  };
}

function readItem(body, current = {}) {
  return {
    name: body.name != null ? labeledName(body.name, { required: true, max: 120, field: 'Item name' }) : current.name,
    category: body.category != null ? labeledName(body.category, { max: 80, field: 'Category' }) : (current.category || ''),
    minQuantity: body.minQuantity != null ? quantityValue(body.minQuantity, { allowZero: true, field: 'Minimum quantity' }) : Number(current.min_quantity || 0),
    expiryDate: body.expiryDate !== undefined ? dateOnly(body.expiryDate, { field: 'Expiry date' }) : (current.expiry_date || null),
    supplier: body.supplier != null ? labeledName(body.supplier, { max: 120, field: 'Supplier' }) : (current.supplier || ''),
    supplierContact: body.supplierContact != null ? phoneValue(body.supplierContact, { max: 40 }) : (current.supplier_contact || ''),
    unitPrice: body.unitPrice != null ? moneyToCents(body.unitPrice) : moneyToCents(current.unit_price || 0),
  };
}

inventoryRouter.get('/inventory', route(async (req, res) => {
  const items = await withTx((client) => listInventory(client));
  res.json({ items });
}));

inventoryRouter.post('/inventory', route(async (req, res) => {
  if (req.body?.quantity == null) throw new HttpError(400, 'Enter the opening quantity');
  const opening = quantityValue(req.body.quantity, { allowZero: true, field: 'Quantity' });
  const fields = readItem(req.body);
  const item = await withTx(async (client) => {
    const inserted = await client.query(
      `INSERT INTO inventory_items (name, category, quantity, min_quantity, expiry_date, supplier, supplier_contact, unit_price)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [fields.name, fields.category, opening.toFixed(2), fields.minQuantity.toFixed(2), fields.expiryDate, fields.supplier, fields.supplierContact, moneyString(fields.unitPrice)],
    );
    if (opening > 0) {
      await addStock(client, inserted.rows[0].id, opening, fields.expiryDate);
      await client.query(
        `INSERT INTO inventory_movements (item_id, movement_type, quantity, direction, quantity_after, notes, reason, staff_id)
         VALUES ($1, 'in', $2, 'increase', $3, $4, 'Opening stock', $5)`,
        [inserted.rows[0].id, opening.toFixed(2), opening.toFixed(2), text(req.body?.notes || '', { max: 300, field: 'Notes' }), req.user.id],
      );
    }
    await writeAudit(client, req.user, { type: 'inventory.create', recordType: 'inventory', recordId: inserted.rows[0].id, details: { name: fields.name, quantity: opening } });
    return opening > 0 ? syncItem(client, inserted.rows[0].id) : decorateItem(inserted.rows[0]);
  });
  res.status(201).json({ item });
}));

inventoryRouter.patch('/inventory/:id', route(async (req, res) => {
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'quantity')) {
    throw new HttpError(400, 'Change quantity with a stock in, stock out or adjustment.');
  }
  const item = await withTx(async (client) => {
    const currentResult = await client.query(`SELECT * FROM inventory_items WHERE id = $1 FOR UPDATE`, [idParam(req.params.id)]);
    const current = currentResult.rows[0];
    if (!current) throw new HttpError(404, 'Stock item not found');
    const fields = readItem(req.body || {}, current);
    const open = await openBatches(client, current.id);
    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'expiryDate') && open.length > 1) {
      throw new HttpError(400, 'Stock already on the shelf keeps its expiry. Enter the new expiry when the delivery is received.');
    }
    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'expiryDate') && open.length === 1) {
      await client.query(`UPDATE inventory_batches SET expiry_date = $1 WHERE id = $2`, [fields.expiryDate, open[0].id]);
    }
    await client.query(
      `UPDATE inventory_items
       SET name=$1, category=$2, min_quantity=$3, supplier=$4, supplier_contact=$5, unit_price=$6
       WHERE id=$7`,
      [fields.name, fields.category, fields.minQuantity.toFixed(2), fields.supplier, fields.supplierContact, moneyString(fields.unitPrice), current.id],
    );
    if (!open.length && Object.prototype.hasOwnProperty.call(req.body || {}, 'expiryDate')) {
      await client.query(`UPDATE inventory_items SET expiry_date = $1 WHERE id = $2`, [fields.expiryDate, current.id]);
    }
    await writeAudit(client, req.user, { type: 'inventory.update', recordType: 'inventory', recordId: current.id, details: { name: fields.name } });
    return open.length ? syncItem(client, current.id) : decorateItem((await client.query(`SELECT * FROM inventory_items WHERE id = $1`, [current.id])).rows[0]);
  });
  res.json({ item });
}));

inventoryRouter.get('/inventory/:id/movements', route(async (req, res) => {
  const id = idParam(req.params.id);
  const result = await withTx(async (client) => {
    const item = await client.query(`SELECT id FROM inventory_items WHERE id = $1`, [id]);
    if (!item.rows[0]) throw new HttpError(404, 'Stock item not found');
    return client.query(
      `SELECT m.*, u.full_name AS staff_name
       FROM inventory_movements m
       LEFT JOIN users u ON u.id = m.staff_id
       WHERE m.item_id = $1
       ORDER BY m.created_at DESC, m.id DESC`,
      [id],
    );
  });
  res.json({ movements: result.rows.map(movementDto) });
}));

inventoryRouter.post('/inventory/:id/movements', route(async (req, res) => {
  const type = text(req.body?.type, { required: true, max: 20, field: 'Movement type' });
  if (!['in', 'out', 'adjustment'].includes(type)) throw new HttpError(400, 'Stock movement must be in, out or adjustment');
  const quantity = quantityValue(req.body?.quantity, { field: 'Quantity' });
  let direction = 'increase';
  if (type === 'out') direction = 'decrease';
  if (type === 'adjustment') {
    direction = text(req.body?.direction, { required: true, max: 20, field: 'Direction' });
    if (!['increase', 'decrease'].includes(direction)) throw new HttpError(400, 'An adjustment must increase or decrease the count');
  }
  const reason = shortReason(req.body?.reason, 'Reason');
  const notes = text(req.body?.notes || '', { max: 300, field: 'Notes' });
  const result = await withTx(async (client) => {
    const currentResult = await client.query(`SELECT * FROM inventory_items WHERE id = $1 FOR UPDATE`, [idParam(req.params.id)]);
    const current = currentResult.rows[0];
    if (!current) throw new HttpError(404, 'Stock item not found');
    if (direction === 'increase') {
      const expiry = req.body?.expiryDate !== undefined ? dateOnly(req.body.expiryDate, { field: 'Expiry date' }) : null;
      await addStock(client, current.id, quantity, expiry);
    } else if (Math.round(Number(current.quantity) * 100) < Math.round(quantity * 100)) {
      throw new HttpError(409, 'There is not enough stock to record that stock-out.', 'NEGATIVE_STOCK');
    } else {
      await removeStock(client, current.id, quantity);
    }
    const item = await syncItem(client, current.id);
    const movement = await client.query(
      `INSERT INTO inventory_movements (item_id, movement_type, quantity, direction, quantity_after, notes, reason, staff_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [current.id, type, quantity.toFixed(2), direction, item.quantity.toFixed(2), notes, reason, req.user.id],
    );
    await writeAudit(client, req.user, {
      type: 'inventory.movement',
      recordType: 'inventory',
      recordId: current.id,
      details: { type, direction, quantity, quantityAfter: item.quantity, staffId: req.user.id },
    });
    return { item, movement: movementDto({ ...movement.rows[0], staff_name: req.user.fullName }) };
  });
  res.status(201).json(result);
}));

async function expiredBatch(client, itemId, batchId) {
  const result = await client.query(
    `SELECT * FROM inventory_batches WHERE id = $1 AND item_id = $2 AND quantity > 0 FOR UPDATE`,
    [batchId, itemId],
  );
  const batch = result.rows[0];
  if (!batch) throw new HttpError(404, 'That expired stock was not found');
  if (!batch.expiry_date || batch.expiry_date >= localDate()) {
    throw new HttpError(409, 'Only expired stock can be changed from this list.');
  }
  return batch;
}

inventoryRouter.patch('/inventory/:id/batches/:batchId', route(async (req, res) => {
  const item = await withTx(async (client) => {
    const batch = await expiredBatch(client, idParam(req.params.id), idParam(req.params.batchId));
    const quantity = quantityValue(req.body?.quantity, { field: 'Quantity' });
    const expiryDate = dateOnly(req.body?.expiryDate, { required: true, field: 'Expiry date' });
    const sameExpiry = await client.query(
      `SELECT id, quantity FROM inventory_batches
       WHERE item_id = $1 AND id <> $2 AND quantity > 0 AND expiry_date IS NOT DISTINCT FROM $3`,
      [batch.item_id, batch.id, expiryDate],
    );
    if (sameExpiry.rows[0]) {
      const combined = (Number(sameExpiry.rows[0].quantity) + quantity).toFixed(2);
      await client.query(`UPDATE inventory_batches SET quantity = $1 WHERE id = $2`, [combined, sameExpiry.rows[0].id]);
      await client.query(`DELETE FROM inventory_batches WHERE id = $1`, [batch.id]);
    } else {
      await client.query(
        `UPDATE inventory_batches SET quantity = $1, expiry_date = $2 WHERE id = $3`,
        [quantity.toFixed(2), expiryDate, batch.id],
      );
    }
    const updated = await syncItem(client, batch.item_id);
    const delta = Math.round((quantity - Number(batch.quantity)) * 100) / 100;
    if (delta !== 0) {
      await client.query(
        `INSERT INTO inventory_movements (item_id, movement_type, quantity, direction, quantity_after, notes, reason, staff_id)
         VALUES ($1,'adjustment',$2,$3,$4,'','Expired stock corrected',$5)`,
        [batch.item_id, Math.abs(delta).toFixed(2), delta > 0 ? 'increase' : 'decrease', updated.quantity.toFixed(2), req.user.id],
      );
    }
    await writeAudit(client, req.user, {
      type: 'inventory.batch.update',
      recordType: 'inventory',
      recordId: batch.item_id,
      details: { batchId: batch.id, quantity, expiryDate },
    });
    return updated;
  });
  res.json({ item });
}));

inventoryRouter.delete('/inventory/:id/batches/:batchId', route(async (req, res) => {
  await withTx(async (client) => {
    const batch = await expiredBatch(client, idParam(req.params.id), idParam(req.params.batchId));
    const removed = Number(batch.quantity);
    await client.query(`DELETE FROM inventory_batches WHERE id = $1`, [batch.id]);
    const updated = await syncItem(client, batch.item_id);
    await client.query(
      `INSERT INTO inventory_movements (item_id, movement_type, quantity, direction, quantity_after, notes, reason, staff_id)
       VALUES ($1,'out',$2,'decrease',$3,'Removed from the expired list','Expired stock removed',$4)`,
      [batch.item_id, removed.toFixed(2), updated.quantity.toFixed(2), req.user.id],
    );
    await writeAudit(client, req.user, {
      type: 'inventory.batch.delete',
      recordType: 'inventory',
      recordId: batch.item_id,
      details: { batchId: batch.id, quantity: removed, expiryDate: batch.expiry_date },
    });
  });
  res.json({ ok: true });
}));
