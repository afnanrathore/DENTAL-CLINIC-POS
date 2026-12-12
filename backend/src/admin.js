import { Router } from 'express';
import { writeAudit } from './audit.js';
import { requireAuth, requireRoles } from './auth.js';
import { getPool, withTx } from './db.js';
import { clinicDto, getClinic } from './clinic.js';
import { HttpError, ROLES, clinicName, emailValue, idParam, personName, phoneValue, route, scheduleText, text, titleName } from './lib.js';
import { assertPassword, hashPassword } from './passwords.js';

export const adminRouter = Router();
adminRouter.use(requireAuth);

adminRouter.get('/settings/clinic', route(async (req, res) => {
  res.json({ clinic: await getClinic() });
}));

adminRouter.put('/settings/clinic', requireRoles('admin'), route(async (req, res) => {
  const name = clinicName(req.body?.name);
  const address = text(req.body?.address || '', { max: 300, field: 'Address', multiline: true });
  const email = emailValue(req.body?.email || '');
  const doctorName = personName(req.body?.doctorName || '', { max: 120, field: 'Doctor name' });
  const workingHours = scheduleText(req.body?.workingHours || '', { field: 'Working hours' });
  const currency = text(req.body?.currency || 'PKR', { required: true, max: 3, field: 'Currency' }).toUpperCase();
  const receiptFooter = text(req.body?.receiptFooter || '', { max: 400, field: 'Receipt footer', multiline: true });
  if (currency !== 'PKR') throw new HttpError(400, 'Currency is PKR');
  const clinic = await withTx(async (client) => {
    const current = await client.query(`SELECT phone FROM clinic_settings WHERE id = 1`);
    const storedPhone = current.rows[0]?.phone || '';
    const phone = String(req.body?.phone ?? '') === String(storedPhone)
      ? storedPhone
      : phoneValue(req.body?.phone || '', { max: 40 });
    const updated = await client.query(
      `UPDATE clinic_settings
       SET name=$1, address=$2, phone=$3, email=$4, doctor_name=$5, working_hours=$6, currency=$7, receipt_footer=$8
       WHERE id = 1 RETURNING *`,
      [name, address, phone, email, doctorName, workingHours, currency, receiptFooter],
    );
    await writeAudit(client, req.user, { type: 'settings.update', recordType: 'clinic', recordId: 1, details: { name } });
    return clinicDto(updated.rows[0]);
  });
  res.json({ clinic });
}));

function dentistDto(row) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    specialization: row.specialization,
    workingHours: row.working_hours,
    active: row.active,
  };
}

adminRouter.get('/dentists', route(async (req, res) => {
  const activeOnly = req.query.active === 'true';
  const result = await getPool().query(`SELECT * FROM dentists ${activeOnly ? 'WHERE active = TRUE' : ''} ORDER BY name`);
  res.json({ dentists: result.rows.map(dentistDto) });
}));

adminRouter.post('/dentists', requireRoles('admin'), route(async (req, res) => {
  const name = personName(req.body?.name, { required: true, max: 120, field: 'Dentist name' });
  const phone = phoneValue(req.body?.phone || '', { max: 40 });
  const specialization = titleName(req.body?.specialization || '', { max: 120, field: 'Specialization' });
  const workingHours = scheduleText(req.body?.workingHours || '', { field: 'Working hours' });
  const dentist = await withTx(async (client) => {
    const inserted = await client.query(
      `INSERT INTO dentists (name, phone, specialization, working_hours) VALUES ($1,$2,$3,$4) RETURNING *`,
      [name, phone, specialization, workingHours],
    );
    await writeAudit(client, req.user, { type: 'dentist.create', recordType: 'dentist', recordId: inserted.rows[0].id, details: { name } });
    return dentistDto(inserted.rows[0]);
  });
  res.status(201).json({ dentist });
}));

adminRouter.patch('/dentists/:id', requireRoles('admin'), route(async (req, res) => {
  const dentist = await withTx(async (client) => {
    const currentResult = await client.query(`SELECT * FROM dentists WHERE id = $1 FOR UPDATE`, [idParam(req.params.id)]);
    const current = currentResult.rows[0];
    if (!current) throw new HttpError(404, 'That dentist is not in the directory');
    const name = req.body?.name != null ? personName(req.body.name, { required: true, max: 120, field: 'Dentist name' }) : current.name;
    const phone = req.body?.phone != null ? phoneValue(req.body.phone, { max: 40 }) : current.phone;
    const specialization = req.body?.specialization != null ? titleName(req.body.specialization, { max: 120, field: 'Specialization' }) : current.specialization;
    const workingHours = req.body?.workingHours != null ? scheduleText(req.body.workingHours, { field: 'Working hours' }) : current.working_hours;
    const active = req.body?.active != null ? Boolean(req.body.active) : current.active;
    const updated = await client.query(
      `UPDATE dentists SET name=$1, phone=$2, specialization=$3, working_hours=$4, active=$5 WHERE id=$6 RETURNING *`,
      [name, phone, specialization, workingHours, active, current.id],
    );
    await writeAudit(client, req.user, { type: 'dentist.update', recordType: 'dentist', recordId: current.id, details: { name, active } });
    return dentistDto(updated.rows[0]);
  });
  res.json({ dentist });
}));

function staffDto(row) {
  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    role: row.role,
    active: row.active,
    dentistId: row.dentist_id,
    dentistName: row.dentist_name || '',
  };
}

async function assertCanChangeAdmin(client, actorId, targetId, nextRole, nextActive) {
  if (actorId === targetId && nextActive === false) throw new HttpError(409, 'You cannot deactivate the account you are signed in with');
  if (actorId === targetId && nextRole !== 'admin') throw new HttpError(409, 'Ask another admin to change your role');
  const current = await client.query(`SELECT role, active FROM users WHERE id = $1 FOR UPDATE`, [targetId]);
  if (!current.rows[0]) throw new HttpError(404, 'Staff account not found');
  const losingAdmin = current.rows[0].role === 'admin' && current.rows[0].active && (nextRole !== 'admin' || nextActive === false);
  if (!losingAdmin) return;
  const others = await client.query(`SELECT COUNT(*)::int AS n FROM users WHERE role = 'admin' AND active = TRUE AND id <> $1`, [targetId]);
  if (others.rows[0].n === 0) throw new HttpError(409, 'The clinic must keep at least one active admin account');
}

async function resolveDentistLink(client, role, dentistId, userId = null) {
  if (role !== 'dentist') {
    if (dentistId) throw new HttpError(400, 'Only a dentist login can be linked to the dentist directory');
    return null;
  }
  if (!dentistId) return null;
  const dentist = await client.query(`SELECT id FROM dentists WHERE id = $1`, [dentistId]);
  if (!dentist.rows[0]) throw new HttpError(404, 'That dentist is not in the directory');
  const linked = await client.query(`SELECT id FROM users WHERE dentist_id = $1 AND ($2::bigint IS NULL OR id <> $2)`, [dentistId, userId]);
  if (linked.rows[0]) throw new HttpError(409, 'That dentist profile is already linked to a login');
  return dentistId;
}

adminRouter.get('/staff', requireRoles('admin'), route(async (req, res) => {
  const result = await getPool().query(
    `SELECT u.id, u.username, u.full_name, u.role, u.active, u.dentist_id, d.name AS dentist_name
     FROM users u
     LEFT JOIN dentists d ON d.id = u.dentist_id
     ORDER BY u.full_name`,
  );
  res.json({ staff: result.rows.map(staffDto) });
}));

adminRouter.post('/staff', requireRoles('admin'), route(async (req, res) => {
  const username = text(req.body?.username, { required: true, max: 32, field: 'Username' }).toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) throw new HttpError(400, 'Username must be 3 to 32 letters, numbers, dots, underscores or hyphens');
  const role = text(req.body?.role, { required: true, max: 20, field: 'Role' });
  if (!ROLES.includes(role)) throw new HttpError(400, 'Role must be admin, dentist or receptionist');
  const fullName = personName(req.body?.fullName, { required: true, max: 120, field: 'Full name' });
  const password = assertPassword(req.body?.password);
  const account = await withTx(async (client) => {
    const dentistId = await resolveDentistLink(client, role, req.body?.dentistId ? idParam(req.body.dentistId) : null);
    const existing = await client.query(`SELECT id FROM users WHERE LOWER(username) = $1`, [username]);
    if (existing.rows[0]) throw new HttpError(409, 'That username is already in use');
    const inserted = await client.query(
      `INSERT INTO users (username, password_hash, role, full_name, dentist_id) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [username, await hashPassword(password), role, fullName, dentistId],
    );
    await writeAudit(client, req.user, { type: 'staff.create', recordType: 'user', recordId: inserted.rows[0].id, details: { username, role } });
    return staffDto(inserted.rows[0]);
  });
  res.status(201).json({ account });
}));

adminRouter.patch('/staff/:id', requireRoles('admin'), route(async (req, res) => {
  const account = await withTx(async (client) => {
    const currentResult = await client.query(`SELECT * FROM users WHERE id = $1 FOR UPDATE`, [idParam(req.params.id)]);
    const current = currentResult.rows[0];
    if (!current) throw new HttpError(404, 'Staff account not found');
    const role = req.body?.role != null ? text(req.body.role, { required: true, max: 20, field: 'Role' }) : current.role;
    if (!ROLES.includes(role)) throw new HttpError(400, 'Role must be admin, dentist or receptionist');
    const active = req.body?.active != null ? Boolean(req.body.active) : current.active;
    const fullName = req.body?.fullName != null ? personName(req.body.fullName, { required: true, max: 120, field: 'Full name' }) : current.full_name;
    let username = current.username;
    if (req.body?.username != null) {
      username = text(req.body.username, { required: true, max: 32, field: 'Username' }).toLowerCase();
      if (!/^[a-z0-9._-]{3,32}$/.test(username)) throw new HttpError(400, 'Username must be 3 to 32 letters, numbers, dots, underscores or hyphens');
      if (username !== current.username) {
        const existing = await client.query(`SELECT id FROM users WHERE LOWER(username) = $1 AND id <> $2`, [username, current.id]);
        if (existing.rows[0]) throw new HttpError(409, 'That username is already in use');
      }
    }
    await assertCanChangeAdmin(client, req.user.id, current.id, role, active);
    let dentistId = role === 'dentist' ? current.dentist_id : null;
    if (role === 'dentist' && req.body?.dentistId !== undefined) {
      dentistId = req.body.dentistId ? idParam(req.body.dentistId) : null;
    }
    dentistId = await resolveDentistLink(client, role, dentistId, current.id);
    const password = req.body?.password ? assertPassword(req.body.password) : null;
    const passwordHash = password ? await hashPassword(password) : current.password_hash;
    const updated = await client.query(
      `UPDATE users SET role=$1, active=$2, full_name=$3, dentist_id=$4, password_hash=$5, username=$6 WHERE id=$7 RETURNING *`,
      [role, active, fullName, dentistId, passwordHash, username, current.id],
    );
    if (password || active === false || username !== current.username) await client.query(`DELETE FROM sessions WHERE user_id = $1`, [current.id]);
    await writeAudit(client, req.user, {
      type: 'staff.update',
      recordType: 'user',
      recordId: current.id,
      details: { role, active, passwordReset: Boolean(password) },
    });
    return staffDto(updated.rows[0]);
  });
  res.json({ account });
}));

adminRouter.get('/audit', requireRoles('admin'), route(async (req, res) => {
  const requested = Number(req.query.limit || 500);
  const limit = Number.isInteger(requested) ? Math.min(500, Math.max(1, requested)) : 500;
  const result = await getPool().query(
    `SELECT * FROM audit_events ORDER BY created_at DESC, id DESC LIMIT $1`,
    [limit],
  );
  res.json({
    events: result.rows.map((row) => ({
      id: row.id,
      actorId: row.actor_id,
      actorUsername: row.actor_username,
      eventType: row.event_type,
      recordType: row.record_type,
      recordId: row.record_id,
      success: row.success,
      details: row.details,
      createdAt: row.created_at,
    })),
  });
}));
