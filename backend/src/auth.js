import { Router } from 'express';
import { writeAudit } from './audit.js';
import { getPool } from './db.js';
import { HttpError, route, text, userDto } from './lib.js';
import { assertPassword, hashPassword, hashToken, newToken, verifyPassword } from './passwords.js';

export const authRouter = Router();

authRouter.post('/login', route(async (req, res) => {
  const username = text(req.body?.username, { max: 32, field: 'Username', required: true }).toLowerCase();
  const password = String(req.body?.password ?? '');
  const found = await getPool().query(`SELECT * FROM users WHERE LOWER(username) = $1`, [username]);
  const account = found.rows[0];
  const matches = account ? await verifyPassword(password, account.password_hash) : false;
  if (!account || !matches) {
    await writeAudit(getPool(), { id: account?.id ?? null, username }, {
      type: 'auth.login.failure',
      success: false,
      recordType: 'user',
      recordId: account?.id,
      details: { reason: 'invalid_credentials' },
    });
    throw new HttpError(401, 'Invalid username or password');
  }
  if (!account.active) {
    await writeAudit(getPool(), { id: account.id, username: account.username }, {
      type: 'auth.login.failure',
      success: false,
      recordType: 'user',
      recordId: account.id,
      details: { reason: 'deactivated' },
    });
    throw new HttpError(403, 'This account is deactivated. Ask an admin to activate it.');
  }

  const token = newToken();
  const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
  const session = await getPool().query(
    `INSERT INTO sessions (user_id, token_hash, expires_at)
     VALUES ($1, $2, $3)
     RETURNING expires_at`,
    [account.id, hashToken(token), expiresAt],
  );
  await writeAudit(getPool(), { id: account.id, username: account.username }, {
    type: 'auth.login.success',
    recordType: 'user',
    recordId: account.id,
    details: { role: account.role },
  });
  res.json({ token, expiresAt: session.rows[0].expires_at, user: userDto(account) });
}));

authRouter.post('/logout', requireAuth, route(async (req, res) => {
  await getPool().query(`DELETE FROM sessions WHERE token_hash = $1`, [hashToken(req.token)]);
  await writeAudit(getPool(), req.user, { type: 'auth.logout', recordType: 'user', recordId: req.user.id });
  res.json({ ok: true });
}));

authRouter.get('/me', requireAuth, route(async (req, res) => {
  res.json({ user: req.user, expiresAt: req.sessionExpiresAt });
}));

authRouter.post('/change-password', requireAuth, route(async (req, res) => {
  const currentPassword = String(req.body?.currentPassword ?? '');
  const nextPassword = assertPassword(req.body?.newPassword);
  if (currentPassword === nextPassword) throw new HttpError(400, 'Choose a different password');
  const found = await getPool().query(`SELECT password_hash FROM users WHERE id = $1`, [req.user.id]);
  const matches = await verifyPassword(currentPassword, found.rows[0].password_hash);
  if (!matches) throw new HttpError(400, 'Current password is incorrect');
  const passwordHash = await hashPassword(nextPassword);
  await getPool().query(`UPDATE users SET password_hash = $1 WHERE id = $2`, [passwordHash, req.user.id]);
  await getPool().query(`DELETE FROM sessions WHERE user_id = $1`, [req.user.id]);
  await writeAudit(getPool(), req.user, { type: 'auth.password_change', recordType: 'user', recordId: req.user.id });
  res.json({ message: 'Password changed. Sign in again.' });
}));

export async function requireAuth(req, res, next) {
  try {
    const header = req.get('authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) throw new HttpError(401, 'Sign-in required');
    const result = await getPool().query(
      `SELECT s.expires_at, s.revoked_at, u.id, u.username, u.role, u.full_name, u.dentist_id, u.active
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1`,
      [hashToken(token)],
    );
    const row = result.rows[0];
    if (!row || row.revoked_at) throw new HttpError(401, 'Sign-in required');
    if (!row.active) throw new HttpError(403, 'This account is deactivated. Ask an admin to activate it.');
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      throw new HttpError(401, 'Your 12-hour session has ended. Sign in again.');
    }
    req.token = token;
    req.user = userDto(row);
    req.sessionExpiresAt = row.expires_at;
    next();
  } catch (error) {
    next(error);
  }
}

export function requireRoles(...roles) {
  return (req, res, next) => {
    if (!req.user) return next(new HttpError(401, 'Sign-in required'));
    if (!roles.includes(req.user.role)) {
      return next(new HttpError(403, 'You do not have permission for this action'));
    }
    next();
  };
}

export function limitTo(prefix, ...roles) {
  const guard = requireRoles(...roles);
  return (req, res, next) => {
    if (req.path !== prefix && !req.path.startsWith(`${prefix}/`)) return next();
    return guard(req, res, next);
  };
}
