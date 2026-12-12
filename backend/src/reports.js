import { Router } from 'express';
import { requireAuth, limitTo } from './auth.js';
import { getPool } from './db.js';
import { dayRange, localDate, route } from './lib.js';
import { moneyString, moneyToCents } from './money.js';
import { expiringStock, listInventory } from './inventory.js';
import { reportPdf } from './pdf.js';

export const reportsRouter = Router();
reportsRouter.use(requireAuth, limitTo('/reports', 'admin', 'receptionist'));

async function buildReport(from, to) {
  const range = dayRange(from, to);
  const pool = getPool();
  const patients = await pool.query(
    `SELECT COUNT(*)::int AS n FROM patients WHERE created_at >= $1 AND created_at < $2`,
    [range.start.toISOString(), range.end.toISOString()],
  );
  const appointments = await pool.query(
    `SELECT status, COUNT(*)::int AS n FROM appointments WHERE starts_at >= $1 AND starts_at < $2 GROUP BY status`,
    [range.start.toISOString(), range.end.toISOString()],
  );
  const byStatus = Object.fromEntries(appointments.rows.map((row) => [row.status, row.n]));
  const treatments = await pool.query(
    `SELECT COALESCE(c.name, 'Unlisted') AS name, COUNT(*)::int AS count, COALESCE(SUM(t.cost), 0) AS value
     FROM patient_treatments t
     LEFT JOIN treatment_catalog c ON c.id = t.catalog_id
     WHERE t.treatment_date >= $1 AND t.treatment_date <= $2 AND t.status <> 'Cancelled'
     GROUP BY c.name
     ORDER BY c.name`,
    [range.from, range.to],
  );
  const invoiced = await pool.query(
    `SELECT COALESCE(SUM(total), 0) AS total, COALESCE(SUM(total - amount_paid), 0) AS outstanding
     FROM invoices
     WHERE status <> 'void' AND created_at >= $1 AND created_at < $2`,
    [range.start.toISOString(), range.end.toISOString()],
  );
  const current = await pool.query(`SELECT COALESCE(SUM(total - amount_paid), 0) AS balance FROM invoices WHERE status <> 'void'`);
  const payments = await pool.query(
    `SELECT p.paid_at, p.kind, p.amount
     FROM payments p
     JOIN invoices i ON i.id = p.invoice_id
     WHERE i.status <> 'void' AND p.paid_at >= $1 AND p.paid_at < $2`,
    [range.start.toISOString(), range.end.toISOString()],
  );
  const daily = new Map();
  let collectedCents = 0;
  for (const row of payments.rows) {
    const cents = moneyToCents(row.amount) * (row.kind === 'refund' ? -1 : 1);
    collectedCents += cents;
    const key = localDate(new Date(row.paid_at));
    daily.set(key, (daily.get(key) || 0) + cents);
  }
  const items = await listInventory(pool);
  const clinic = await pool.query(`SELECT currency FROM clinic_settings WHERE id = 1`);
  return {
    from: range.from,
    to: range.to,
    currency: clinic.rows[0]?.currency || 'PKR',
    patientsRegistered: patients.rows[0].n,
    appointments: {
      total: appointments.rows.reduce((sum, row) => sum + row.n, 0),
      byStatus,
    },
    treatments: {
      count: treatments.rows.reduce((sum, row) => sum + row.count, 0),
      value: treatments.rows.reduce((sum, row) => sum + Number(row.value), 0),
      byName: treatments.rows.map((row) => ({ name: row.name, count: row.count, value: Number(row.value) })),
    },
    amountInvoiced: Number(invoiced.rows[0].total),
    amountCollected: Number(moneyString(collectedCents)),
    outstandingOnPeriodInvoices: Number(invoiced.rows[0].outstanding),
    currentOutstanding: Number(current.rows[0].balance),
    dailyCollections: [...daily.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, cents]) => ({
      date,
      amount: Number(moneyString(cents)),
    })),
    lowStock: items.filter((item) => item.lowStock),
    expiryAlerts: expiringStock(items),
  };
}

function csvEscape(value) {
  const textValue = value == null ? '' : String(value);
  return /[",\n]/.test(textValue) ? `"${textValue.replaceAll('"', '""')}"` : textValue;
}

export function reportToCsv(report) {
  const lines = ['section,name,count,amount'];
  lines.push(`summary,patients_registered,${report.patientsRegistered},`);
  lines.push(`summary,appointments,${report.appointments.total},`);
  lines.push(`summary,amount_invoiced,,${report.amountInvoiced}`);
  lines.push(`summary,amount_collected,,${report.amountCollected}`);
  lines.push(`summary,outstanding,,${report.outstandingOnPeriodInvoices}`);
  lines.push(`summary,current_outstanding,,${report.currentOutstanding}`);
  for (const row of report.treatments.byName) lines.push(`treatment,${csvEscape(row.name)},${row.count},${row.value}`);
  for (const row of report.dailyCollections) lines.push(`daily,${row.date},,${row.amount}`);
  for (const row of report.lowStock) lines.push(`low_stock,${csvEscape(row.name)},${row.quantity},${row.minQuantity}`);
  for (const row of report.expiryAlerts) {
    const note = [row.expired ? 'expired' : 'expiring', row.oldStock ? 'old stock' : ''].filter(Boolean).join(' ');
    lines.push(`expiry,${csvEscape(row.name)},${row.quantity},${csvEscape(`${row.expiryDate} ${note}`.trim())}`);
  }
  return `${lines.join('\n')}\n`;
}

reportsRouter.get('/reports/summary', route(async (req, res) => {
  res.json({ report: await buildReport(req.query.from, req.query.to) });
}));

reportsRouter.get('/reports/summary.csv', route(async (req, res) => {
  const report = await buildReport(req.query.from, req.query.to);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="clinic-report-${report.from}-to-${report.to}.csv"`);
  res.send(reportToCsv(report));
}));

reportsRouter.get('/reports/summary.pdf', route(async (req, res) => {
  const report = await buildReport(req.query.from, req.query.to);
  const buffer = await reportPdf(report);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="clinic-report-${report.from}-to-${report.to}.pdf"`);
  res.send(buffer);
}));
