import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { writeAudit } from './audit.js';
import { requireAuth, limitTo } from './auth.js';
import { getPool, withTx } from './db.js';
import { HttpError, idParam, route, todayRange } from './lib.js';
import { installRoot } from './paths.js';

const TABLE_ORDER = [
  'clinic_settings',
  'dentists',
  'users',
  'sessions',
  'patients',
  'dental_charts',
  'treatment_catalog',
  'appointments',
  'patient_treatments',
  'prescriptions',
  'prescription_items',
  'invoices',
  'invoice_lines',
  'payments',
  'idempotency_keys',
  'inventory_items',
  'inventory_batches',
  'inventory_movements',
  'audit_events',
  'backups',
];
const SERIAL_TABLES = TABLE_ORDER.filter((table) => table !== 'clinic_settings');
const CUSTOM_SEQUENCES = ['patient_file_seq', 'rx_number_seq', 'invoice_number_seq'];

export function backupsDir() {
  const dir = process.env.BACKUPS_DIR || path.join(installRoot(), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function backupDto(row) {
  return {
    id: row.id,
    filename: row.filename,
    kind: row.kind,
    status: row.status,
    byteSize: Number(row.byte_size),
    notes: row.notes,
    createdAt: row.created_at,
  };
}

function safeFilename(filename) {
  if (!/^backup-\d{8}-\d{6}-[a-f0-9]{6}-(manual|automatic|safety)\.json$/.test(filename || '')) {
    throw new HttpError(400, 'That backup filename is not valid');
  }
  return filename;
}

async function dumpDatabase() {
  return withTx(async (client) => {
    const tables = {};
    for (const table of TABLE_ORDER) {
      const result = await client.query(`SELECT * FROM ${table} ORDER BY 1`);
      tables[table] = JSON.parse(JSON.stringify(result.rows));
    }
    const sequences = {};
    for (const name of CUSTOM_SEQUENCES) {
      const result = await client.query(`SELECT value AS last_value, is_called FROM app_sequences WHERE name = $1`, [name]);
      sequences[name] = { lastValue: Number(result.rows[0].last_value), isCalled: Boolean(result.rows[0].is_called) };
    }
    return { format: 'dental-clinic-pos-backup', version: 1, createdAt: new Date().toISOString(), tables, sequences };
  });
}

function validatePayload(data) {
  if (!data || data.format !== 'dental-clinic-pos-backup' || data.version !== 1 || !data.tables || !data.sequences) {
    throw new HttpError(400, 'That file is not a Dental Clinic POS backup.');
  }
  for (const table of TABLE_ORDER) {
    if (!Array.isArray(data.tables[table])) throw new HttpError(400, `Backup is missing the ${table} records.`);
  }
  for (const name of CUSTOM_SEQUENCES) {
    if (!data.sequences[name]) throw new HttpError(400, 'Backup is missing sequence data.');
  }
}

export async function createBackup({ kind, user, notes = '' }) {
  if (!['manual', 'automatic', 'safety'].includes(kind)) throw new HttpError(400, 'Unknown backup type');
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const filename = `backup-${stamp}-${randomBytes(3).toString('hex')}-${kind}.json`;
  const filePath = path.join(backupsDir(), filename);
  try {
    const payload = await dumpDatabase();
    await fs.promises.writeFile(filePath, JSON.stringify(payload));
    const stat = await fs.promises.stat(filePath);
    const row = await withTx(async (client) => {
      const inserted = await client.query(
        `INSERT INTO backups (filename, kind, status, byte_size, created_by, notes) VALUES ($1,$2,'success',$3,$4,$5) RETURNING *`,
        [filename, kind, stat.size, user?.id ?? null, notes],
      );
      await writeAudit(client, user, {
        type: 'backup.create',
        recordType: 'backup',
        recordId: inserted.rows[0].id,
        details: { filename, kind, byteSize: stat.size },
      });
      return inserted.rows[0];
    });
    return backupDto(row);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    await getPool().query(
      `INSERT INTO backups (filename, kind, status, byte_size, created_by, notes) VALUES ($1,$2,'failed',0,$3,$4)`,
      [filename, kind, user?.id ?? null, String(error.message || error).slice(0, 500)],
    ).catch(() => {});
    await writeAudit(getPool(), user, {
      type: 'backup.failure',
      success: false,
      recordType: 'backup',
      details: { filename, kind, message: String(error.message || error) },
    }).catch(() => {});
    throw error;
  }
}

async function readStoredBackup(id) {
  const result = await getPool().query(`SELECT * FROM backups WHERE id = $1`, [id]);
  const row = result.rows[0];
  if (!row || row.status !== 'success') throw new HttpError(404, 'Backup not found');
  const filename = safeFilename(row.filename);
  const filePath = path.join(backupsDir(), filename);
  const raw = await fs.promises.readFile(filePath, 'utf8');
  const payload = JSON.parse(raw);
  validatePayload(payload);
  return { row, payload, filename };
}

export async function restoreBackup({ user, backupId, payload, confirm }) {
  if (confirm !== true) throw new HttpError(400, 'Confirmation is required before a restore. A safety copy is created first.');
  const data = backupId ? (await readStoredBackup(backupId)).payload : payload;
  validatePayload(data);
  const safety = await createBackup({ kind: 'safety', user, notes: 'Automatic safety copy before restore' });
  await withTx(async (client) => {
    await client.query('PRAGMA defer_foreign_keys = ON');
    for (const table of ['appointment_treatments', ...[...TABLE_ORDER].reverse()]) {
      await client.query(`DELETE FROM ${table}`);
    }
    for (const table of TABLE_ORDER) {
      for (const row of data.tables[table]) {
        const columns = Object.keys(row);
        const values = columns.map((column) => row[column]);
        const placeholders = columns.map((_, index) => `$${index + 1}`).join(', ');
        await client.query(
          `INSERT INTO ${table} (${columns.map((column) => `"${column}"`).join(', ')}) VALUES (${placeholders})`,
          values,
        );
      }
    }
    for (const table of SERIAL_TABLES) {
      const max = await client.query(`SELECT COALESCE(MAX(id), 0) AS n FROM ${table}`);
      const updated = await client.query(`UPDATE sqlite_sequence SET seq = $1 WHERE name = $2`, [max.rows[0].n, table]);
      if (!updated.rowCount) {
        await client.query(`INSERT INTO sqlite_sequence (name, seq) VALUES ($1, $2)`, [table, max.rows[0].n]);
      }
    }
    for (const name of CUSTOM_SEQUENCES) {
      const called = Boolean(data.sequences[name].isCalled);
      const last = Number(data.sequences[name].lastValue);
      const value = called ? last : Math.max(0, last - 1);
      await client.query(`UPDATE app_sequences SET value = $1, is_called = $2 WHERE name = $3`, [value, called ? 1 : 0, name]);
    }
    for (const table of TABLE_ORDER) {
      const count = await client.query(`SELECT COUNT(*)::int AS n FROM ${table}`);
      if (count.rows[0].n !== data.tables[table].length) {
        throw new HttpError(500, `Restore validation failed for ${table}`);
      }
    }
  });
  const stat = await fs.promises.stat(path.join(backupsDir(), safety.filename));
  await getPool().query(
    `INSERT INTO backups (filename, kind, status, byte_size, created_by, notes)
     SELECT $1, 'safety', 'success', $2, $3, 'Safety copy kept after restore'
     WHERE NOT EXISTS (SELECT 1 FROM backups WHERE filename = $1)`,
    [safety.filename, stat.size, user?.id ?? null],
  );
  await writeAudit(getPool(), user, {
    type: 'backup.restore',
    recordType: 'backup',
    recordId: backupId || 'upload',
    details: { safetyFile: safety.filename },
  });
  return { ok: true, safety };
}

export async function ensureDailyBackup() {
  const { start, end } = todayRange();
  const existing = await getPool().query(
    `SELECT id FROM backups WHERE kind = 'automatic' AND status = 'success' AND created_at >= $1 AND created_at < $2 LIMIT 1`,
    [start.toISOString(), end.toISOString()],
  );
  if (existing.rows[0]) return null;
  return createBackup({ kind: 'automatic', user: { id: null, username: 'system' }, notes: 'Scheduled daily backup' });
}

export async function backupStatus() {
  const latestResult = await getPool().query(`SELECT * FROM backups ORDER BY id DESC LIMIT 1`);
  const successResult = await getPool().query(`SELECT * FROM backups WHERE status = 'success' ORDER BY id DESC LIMIT 1`);
  const latest = latestResult.rows[0] || null;
  const success = successResult.rows[0] || null;
  let alert = null;
  const { start } = todayRange();
  if (!success) alert = 'No successful backup exists yet.';
  else if (latest?.status === 'failed') alert = 'The latest backup failed. The last successful backup is still available.';
  else if (new Date(success.created_at) < start) alert = 'No successful backup has been created today.';
  let freeBytes = null;
  try {
    const stats = await fs.promises.statfs(backupsDir());
    freeBytes = Number(stats.bavail) * Number(stats.bsize);
    if (freeBytes < 500 * 1024 * 1024) {
      const disk = 'Free disk space is low. Backups may fail until space is cleared.';
      alert = alert ? `${alert} ${disk}` : disk;
    }
  } catch {
    freeBytes = null;
  }
  return {
    alert,
    freeBytes,
    lastSuccess: success ? backupDto(success) : null,
    latest: latest ? backupDto(latest) : null,
  };
}

export const backupRouter = Router();
backupRouter.use(requireAuth, limitTo('/backups', 'admin'));

backupRouter.get('/backups', route(async (req, res) => {
  const result = await getPool().query(`SELECT * FROM backups ORDER BY id DESC`);
  res.json({ backups: result.rows.map(backupDto), status: await backupStatus() });
}));

backupRouter.post('/backups', route(async (req, res) => {
  const backup = await createBackup({ kind: 'manual', user: req.user, notes: 'Live database download' });
  res.status(201).json({ backup });
}));

backupRouter.get('/backups/:id/download', route(async (req, res) => {
  const stored = await readStoredBackup(idParam(req.params.id));
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="${stored.filename}"`);
  res.send(JSON.stringify(stored.payload));
}));

backupRouter.post('/backups/restore', route(async (req, res) => {
  const result = await restoreBackup({
    user: req.user,
    backupId: req.body?.backupId ? idParam(req.body.backupId) : null,
    payload: req.body?.backup,
    confirm: req.body?.confirm,
  });
  res.json(result);
}));
