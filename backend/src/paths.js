import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAsset, isSea } from 'node:sea';

const srcDir = isSea() ? '' : path.dirname(fileURLToPath(import.meta.url));

export function isPackaged() {
  return isSea();
}

export function installRoot() {
  if (isSea()) return path.dirname(process.execPath);
  return path.resolve(srcDir, '../..');
}

export const repoRoot = installRoot();
export const schemaPath = path.join(repoRoot, 'database', 'schema.sql');

export function readSchema() {
  if (isSea()) return Buffer.from(getAsset('schema.sql')).toString('utf8');
  return fs.readFileSync(schemaPath, 'utf8');
}
