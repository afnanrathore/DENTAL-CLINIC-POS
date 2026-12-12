import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { installRoot, isPackaged, readSchema } from './paths.js';

const BOOLEAN_COLUMNS = new Set(['active', 'archived', 'success', 'is_called']);
const JSON_COLUMNS = new Set(['details', 'response_body', 'treatments']);
const TOUCH_UPDATED_AT = new Set([
  'dentists',
  'users',
  'clinic_settings',
  'patients',
  'dental_charts',
  'appointments',
  'treatment_catalog',
  'patient_treatments',
  'prescriptions',
  'invoices',
  'inventory_items',
]);

let db;
let tail = Promise.resolve();
let depth = 0;

export function databaseFile() {
  if (process.env.SQLITE_PATH) return process.env.SQLITE_PATH;
  if (isPackaged()) return path.join(installRoot(), 'data', 'clinic.sqlite');
  return path.join(installRoot(), 'backend', 'data', 'clinic.sqlite');
}

function localDate() {
  const date = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function registerFunctions(database) {
  database.function('now', () => new Date().toISOString());
  database.function('local_date', () => localDate());
  database.function('lpad', (value, length, pad) => {
    const text = String(value ?? '');
    const size = Number(length);
    const fill = String(pad ?? ' ');
    return text.length >= size ? text : fill.repeat(Math.max(0, size)).slice(0, Math.max(0, size - text.length)) + text;
  });
  database.function('iso_add_minutes', (start, minutes) => {
    const date = new Date(start);
    if (Number.isNaN(date.getTime())) return null;
    return new Date(date.getTime() + Number(minutes) * 60000).toISOString();
  });
  database.function('nextval', (name) => {
    const row = database.prepare(
      'UPDATE app_sequences SET value = value + 1, is_called = 1 WHERE name = ? RETURNING value',
    ).get(name);
    if (!row) throw new Error(`Unknown sequence ${name}`);
    return row.value;
  });
}

function openDatabase() {
  if (db) return db;
  const file = databaseFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 5000');
  registerFunctions(db);
  return db;
}

function exclusive(fn) {
  if (depth > 0) return Promise.resolve().then(fn);
  const result = tail.then(() => {
    depth += 1;
    return Promise.resolve().then(fn).finally(() => {
      depth -= 1;
    });
  });
  tail = result.then(() => {}, () => {});
  return result;
}

function bindValue(value) {
  if (value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return Number(value);
  if (Buffer.isBuffer(value)) return value;
  if (value && typeof value === 'object') return JSON.stringify(value);
  return value;
}

function normalize(row) {
  const out = {};
  for (const key of Object.keys(row)) {
    const value = row[key];
    if (BOOLEAN_COLUMNS.has(key) && (value === 0 || value === 1)) out[key] = Boolean(value);
    else if (JSON_COLUMNS.has(key) && typeof value === 'string' && value) {
      try {
        out[key] = JSON.parse(value);
      } catch {
        out[key] = value;
      }
    } else out[key] = value;
  }
  return out;
}

function translate(sql) {
  let text = sql.replace(/\s+FOR\s+UPDATE\b/gi, '');
  text = text.replace(/::\s*(?:bigint\[\]|jsonb|json|regclass|bigint|int|integer|text|numeric)/gi, '');
  text = text.replace(/\bILIKE\b/gi, 'LIKE');
  text = text.replace(/\bNOW\(\)/gi, 'now()');
  const update = /^\s*UPDATE\s+([A-Za-z_][A-Za-z0-9_]*)\s+SET\s+/i.exec(text);
  if (update && TOUCH_UPDATED_AT.has(update[1]) && !/\bupdated_at\s*=/i.test(text)) {
    text = text.replace(/SET\s+/i, 'SET updated_at = now(), ');
  }
  return text;
}

function placeholders(sql, params = []) {
  const bound = [];
  const text = sql.replace(/\$(\d+)/g, (_match, number) => {
    const index = Number(number) - 1;
    if (index < 0 || index >= params.length) throw new Error(`Missing SQL parameter $${number}`);
    bound.push(bindValue(params[index]));
    return '?';
  });
  return { text, bound };
}

function asDbError(error) {
  const message = String(error?.message || error);
  if (/UNIQUE constraint failed/i.test(message)) error.code = '23505';
  else if (/FOREIGN KEY constraint failed/i.test(message)) error.code = '23503';
  else if (/CHECK constraint failed/i.test(message)) error.code = '23514';
  return error;
}

function runQuery(sql, params = []) {
  const database = openDatabase();
  const translated = translate(sql);
  if (/^\s*PRAGMA\b/i.test(translated)) {
    database.exec(translated);
    return { rows: [], rowCount: 0 };
  }
  const { text, bound } = placeholders(translated, params);
  try {
    const statement = database.prepare(text);
    const returning = /\bRETURNING\b/i.test(text);
    const kind = text.trim().split(/\s+/)[0].toUpperCase();
    if (kind === 'SELECT' || kind === 'WITH' || returning) {
      const rows = statement.all(...bound).map(normalize);
      return { rows, rowCount: rows.length };
    }
    const info = statement.run(...bound);
    return { rows: [], rowCount: Number(info.changes || 0) };
  } catch (error) {
    throw asDbError(error);
  }
}

const client = {
  query(sql, params) {
    return exclusive(() => runQuery(sql, params));
  },
  release() {},
};

export function getPool() {
  openDatabase();
  return client;
}

export async function closePool() {
  if (!db) return;
  const current = db;
  db = null;
  current.close();
}

export async function waitForDb() {
  await getPool().query('SELECT 1');
}

export function withTx(fn) {
  return exclusive(async () => {
    const database = openDatabase();
    database.exec('BEGIN IMMEDIATE');
    try {
      const result = await fn(client);
      database.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        database.exec('ROLLBACK');
      } catch {
        // The transaction may already be closed.
      }
      throw error;
    }
  });
}

function removeDatabaseFiles(file) {
  fs.rmSync(file, { force: true });
  fs.rmSync(`${file}-wal`, { force: true });
  fs.rmSync(`${file}-shm`, { force: true });
}

export async function migrate({ fresh = false } = {}) {
  const file = databaseFile();
  if (fresh) {
    await closePool();
    removeDatabaseFiles(file);
  }
  const database = openDatabase();
  const existing = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'").get();
  if (!existing) {
    database.exec(readSchema());
  }
}
