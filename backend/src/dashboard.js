import { Router } from 'express';
import { requireAuth } from './auth.js';
import { backupStatus } from './backup.js';
import { collectedBetween, currentOutstanding } from './billing.js';
import { getClinic } from './clinic.js';
import { getPool } from './db.js';
import { APP_VERSION, route, todayRange } from './lib.js';
import { expiringStock, listInventory } from './inventory.js';

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);

dashboardRouter.get('/dashboard', route(async (req, res) => {
  const clinic = await getClinic();
  const { start, end } = todayRange();
  const dentistOnly = req.user.role === 'dentist';
  const patients = dentistOnly
    ? await getPool().query(
      `SELECT COUNT(DISTINCT patient_id)::int AS n FROM (
         SELECT patient_id FROM appointments WHERE dentist_id = $1
         UNION
         SELECT patient_id FROM patient_treatments WHERE dentist_id = $1
         UNION
         SELECT patient_id FROM prescriptions WHERE dentist_id = $1
       ) mine
       JOIN patients p ON p.id = mine.patient_id
       WHERE p.archived = FALSE`,
      [req.user.dentistId],
    )
    : await getPool().query(`SELECT COUNT(*)::int AS n FROM patients WHERE archived = FALSE`);
  const appointments = await getPool().query(
    `SELECT a.*, p.name AS patient_name, p.file_number, d.name AS dentist_name
     FROM appointments a
     JOIN patients p ON p.id = a.patient_id
     JOIN dentists d ON d.id = a.dentist_id
     WHERE a.starts_at >= $1 AND a.starts_at < $2
       AND ($3::bigint IS NULL OR a.dentist_id = $3)
     ORDER BY a.starts_at, a.id`,
    [start.toISOString(), end.toISOString(), dentistOnly ? req.user.dentistId : null],
  );
  const schedule = appointments.rows.map((row) => ({
    id: row.id,
    startsAt: row.starts_at,
    durationMinutes: row.duration_minutes,
    reason: row.reason,
    status: row.status,
    patient: { id: row.patient_id, name: row.patient_name, fileNumber: row.file_number },
    dentist: { id: row.dentist_id, name: row.dentist_name },
  }));
  const payload = {
    clinicName: clinic.name,
    currency: clinic.currency,
    totalPatients: patients.rows[0].n,
    todayAppointments: schedule.length,
    waiting: schedule.filter((item) => item.status === 'Arrived' || item.status === 'In Progress').length,
    schedule,
    serverTime: new Date().toISOString(),
    version: APP_VERSION,
  };
  if (req.user.role !== 'dentist') {
    const stock = await listInventory(getPool());
    const lowStock = stock.filter((item) => item.lowStock);
    payload.financial = {
      collectedToday: await collectedBetween(start, end),
      outstanding: await currentOutstanding(),
      lowStockCount: lowStock.length,
      lowStock: lowStock.slice(0, 5).map((item) => ({
        id: item.id,
        name: item.name,
        quantity: item.quantity,
        minQuantity: item.minQuantity,
        batches: item.batches,
      })),
      expiring: expiringStock(stock),
    };
  }
  if (req.user.role === 'admin') payload.backup = await backupStatus();
  res.json(payload);
}));
