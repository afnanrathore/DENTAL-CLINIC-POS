import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { HttpError } from './lib.js';

export function hashPassword(password) {
  return bcrypt.hash(password, 10);
}

export function verifyPassword(password, passwordHash) {
  return bcrypt.compare(password, passwordHash);
}

export function assertPassword(password) {
  const value = String(password ?? '');
  if (value.length < 8 || value.length > 72) throw new HttpError(400, 'Password must be 8 to 72 characters');
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) {
    throw new HttpError(400, 'Password must include a letter and a number');
  }
  return value;
}

export function newToken() {
  return randomBytes(32).toString('hex');
}

export function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}
