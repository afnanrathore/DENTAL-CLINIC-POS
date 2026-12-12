import { Router } from 'express';
import { writeAudit } from './audit.js';
import { requireAuth } from './auth.js';
import { withTx } from './db.js';
import {
  ACTIVE_APPOINTMENT_STATUSES,
  ADMIN_FIELDS,
  APPOINTMENT_STATUSES,
  BLOOD_GROUPS,
  CLINICAL_FIELDS,
  FDI_TEETH,
  HttpError,
  TOOTH_CONDITIONS,
  TREATMENT_STATUSES,
  clinicalPhrase,
  dosageValue,
  durationPhrase,
  frequencyValue,
  idParam,
  instructionValue,
  labeledName,
  personName,
  phoneValue,
  route,
  text,
  dateOnly,
  localDate,
  shortReason,
  visitOutsideHours,
} from './lib.js';
import { moneyString, moneyToCents } from './money.js';
import { prescriptionPdf } from './pdf.js';

export const clinicalRouter = Router();
clinicalRouter.use(requireAuth);

const PROFILE_FIELDS = [...ADMIN_FIELDS, ...CLINICAL_FIELDS];

function patientDto(row) {
  return {
    id: row.id,
    fileNumber: row.file_number,
    name: row.name,
    guardian: row.guardian,
    phone: row.phone,
    cnic: row.cnic,
    dateOfBirth: row.date_of_birth,
    gender: row.gender,
    address: row.address,
    bloodGroup: row.blood_group,
    allergies: row.allergies,
    medications: row.medications,
    medicalHistory: row.medical_history,
    notes: row.notes,
    archived: row.archived,
    archivedAt: row.archived_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function currentProfile(row) {
  const dto = patientDto(row);
  return Object.fromEntries(PROFILE_FIELDS.map((field) => [field, dto[field] ?? '']));
}

function writableFields(role) {
  if (role === 'admin') return PROFILE_FIELDS;
  if (role === 'receptionist') return ADMIN_FIELDS;
  if (role === 'dentist') return CLINICAL_FIELDS;
  return [];
}

function forbiddenProfileMessage(role) {
  if (role === 'receptionist') {
    return 'Reception can update contact details only. Allergies, medications, medical history and clinical notes are recorded by the dentist.';
  }
  if (role === 'dentist') {
    return 'Dentists can update clinical fields only. Contact details are maintained by reception.';
  }
  return 'You do not have permission to change that part of the patient file';
}

function dobValue(value) {
  const clean = dateOnly(value, { field: 'Date of birth' });
  if (!clean) return null;
  const date = new Date(`${clean}T00:00:00`);
  const today = new Date();
  today.setHours(23, 59, 59, 999);
  if (date > today) throw new HttpError(400, 'Date of birth cannot be in the future');
  const oldest = new Date();
  oldest.setFullYear(oldest.getFullYear() - 120);
  if (date < oldest) throw new HttpError(400, 'Date of birth is too far in the past');
  return clean;
}

function cnicValue(value) {
  const clean = text(value, { max: 20, field: 'CNIC' });
  if (!clean) return '';
  const digits = clean.replace(/\D/g, '');
  const region = digits.slice(0, 5);
  const serial = digits.slice(5, 12);
  const repeated = /^(\d)\1+$/;
  if (
    digits.length !== 13
    || digits.length !== clean.replace(/-/g, '').length
    || !/^[1-7]/.test(digits)
    || repeated.test(digits)
    || repeated.test(region)
    || repeated.test(serial)
  ) {
    throw new HttpError(400, 'CNIC must look like 35202-1234567-1');
  }
  return `${region}-${serial}-${digits.slice(12)}`;
}

function normalizePatientField(field, value) {
  switch (field) {
    case 'name':
      return personName(value, { max: 120, field: 'Patient name', required: true });
    case 'guardian':
      return personName(value, { max: 120, field: 'Guardian' });
    case 'phone':
      return phoneValue(value, { required: true, max: 20 });
    case 'cnic':
      return cnicValue(value);
    case 'dateOfBirth':
      return dobValue(value);
    case 'gender': {
      const clean = text(value, { max: 20, field: 'Gender' });
      if (!['', 'Male', 'Female', 'Other'].includes(clean)) throw new HttpError(400, 'Gender must be Male, Female or Other');
      return clean;
    }
    case 'address':
      return text(value, { max: 300, field: 'Address', multiline: true });
    case 'bloodGroup': {
      const clean = text(value, { max: 10, field: 'Blood group' });
      if (!BLOOD_GROUPS.includes(clean)) throw new HttpError(400, 'Choose a valid blood group');
      return clean;
    }
    case 'allergies':
    case 'medications':
    case 'medicalHistory':
    case 'notes':
      return text(value, { max: 4000, field: 'Clinical note', multiline: true });
    default:
      return text(value, { max: 4000, multiline: true });
  }
}

function readProfile(user, body, base) {
  const writable = new Set(writableFields(user.role));
  const next = { ...base };
  for (const field of PROFILE_FIELDS) {
    if (body[field] === undefined) continue;
    const value = normalizePatientField(field, body[field]);
    const unchanged = String(value ?? '') === String(base[field] ?? '');
    if (!writable.has(field)) {
      if (!unchanged) throw new HttpError(403, forbiddenProfileMessage(user.role));
      continue;
    }
    next[field] = value;
  }
  if (!next.name || next.name.length < 2) throw new HttpError(400, 'Patient name is required');
  return next;
}

async function mustPatient(client, id, lock = false) {
  const result = await client.query(`SELECT * FROM patients WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id]);
  if (!result.rows[0]) throw new HttpError(404, 'Patient file not found');
  return result.rows[0];
}

async function assertDentistPatient(client, user, patientId) {
  if (user.role !== 'dentist') return;
  if (!user.dentistId) throw new HttpError(403, 'Your login is not linked to a dentist profile.');
  const seen = await client.query(
    `SELECT 1 FROM appointments WHERE patient_id = $1 AND dentist_id = $2
     UNION
     SELECT 1 FROM patient_treatments WHERE patient_id = $1 AND dentist_id = $2
     UNION
     SELECT 1 FROM prescriptions WHERE patient_id = $1 AND dentist_id = $2
     LIMIT 1`,
    [patientId, user.dentistId],
  );
  if (!seen.rows[0]) {
    throw new HttpError(403, 'You can open a patient only after you have treated them or they have an appointment with you.');
  }
}

function emptyProfile() {
  return {
    name: '', guardian: '', phone: '', cnic: '', dateOfBirth: null, gender: '', address: '',
    bloodGroup: '', allergies: '', medications: '', medicalHistory: '', notes: '',
  };
}

clinicalRouter.get('/patients', route(async (req, res) => {
  const params = [];
  const filters = [];
  if (!(req.user.role === 'admin' && req.query.includeArchived === 'true')) filters.push('archived = FALSE');
  const query = text(req.query.q || '', { max: 80 });
  if (query) {
    params.push(`%${query.replace(/[\\%_]/g, '\\$&')}%`);
    const slot = `$${params.length}`;
    const parts = [
      `name ILIKE ${slot} ESCAPE '\\'`,
      `file_number ILIKE ${slot} ESCAPE '\\'`,
      `phone ILIKE ${slot} ESCAPE '\\'`,
      `cnic ILIKE ${slot} ESCAPE '\\'`,
    ];
    const digits = query.replace(/\D/g, '');
    if (digits.length >= 3) {
      params.push(`%${digits}%`);
      const digitSlot = `$${params.length}`;
      parts.push(`REPLACE(REPLACE(IFNULL(phone, ''), '-', ''), ' ', '') LIKE ${digitSlot}`);
      parts.push(`REPLACE(REPLACE(IFNULL(cnic, ''), '-', ''), ' ', '') LIKE ${digitSlot}`);
    }
    filters.push(`(${parts.join(' OR ')})`);
  }
  if (req.user.role === 'dentist') {
    if (!req.user.dentistId) throw new HttpError(403, 'Your login is not linked to a dentist profile.');
    params.push(req.user.dentistId);
    const slot = `$${params.length}`;
    filters.push(`id IN (
      SELECT patient_id FROM appointments WHERE dentist_id = ${slot}
      UNION
      SELECT patient_id FROM patient_treatments WHERE dentist_id = ${slot}
      UNION
      SELECT patient_id FROM prescriptions WHERE dentist_id = ${slot}
    )`);
  }
  const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
  const result = await withTx((client) => client.query(
    `SELECT * FROM patients ${where} ORDER BY created_at DESC LIMIT 201`,
    params,
  ));
  const limited = result.rows.length > 200;
  res.json({ patients: result.rows.slice(0, 200).map(patientDto), limited });
}));

clinicalRouter.post('/patients', route(async (req, res) => {
  if (req.user.role === 'dentist') {
    throw new HttpError(403, 'Dentists cannot register patients. Reception or admin registers the file.');
  }
  if (!['admin', 'receptionist'].includes(req.user.role)) throw new HttpError(403, 'You do not have permission to register patients');
  const patient = await withTx(async (client) => {
    const profile = readProfile(req.user, req.body || {}, emptyProfile());
    if (!profile.gender) throw new HttpError(400, 'Choose Male, Female or Other');
    if (!profile.dateOfBirth) throw new HttpError(400, 'Date of birth is required');
    if (profile.cnic && req.body?.confirmDuplicate !== true) {
      const duplicate = await client.query(
        `SELECT file_number, archived FROM patients WHERE cnic = $1 ORDER BY id LIMIT 1`,
        [profile.cnic],
      );
      if (duplicate.rows[0]) {
        const archived = duplicate.rows[0].archived ? 'archived ' : '';
        throw new HttpError(
          409,
          `A ${archived}patient file with this CNIC already exists (${duplicate.rows[0].file_number}). Search for that file, or confirm that a separate file is intentional.`,
          'DUPLICATE_CNIC',
        );
      }
    }
    const file = await client.query(`SELECT 'DC-' || LPAD(nextval('patient_file_seq')::text, 6, '0') AS file_number`);
    const inserted = await client.query(
      `INSERT INTO patients (
        file_number, name, guardian, phone, cnic, date_of_birth, gender, address,
        blood_group, allergies, medications, medical_history, notes, created_by, updated_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$14) RETURNING *`,
      [
        file.rows[0].file_number, profile.name, profile.guardian, profile.phone, profile.cnic,
        profile.dateOfBirth, profile.gender, profile.address, profile.bloodGroup, profile.allergies,
        profile.medications, profile.medicalHistory, profile.notes, req.user.id,
      ],
    );
    await writeAudit(client, req.user, {
      type: 'patient.create',
      recordType: 'patient',
      recordId: inserted.rows[0].id,
      details: { fileNumber: inserted.rows[0].file_number, name: inserted.rows[0].name },
    });
    return patientDto(inserted.rows[0]);
  });
  res.status(201).json({ patient });
}));

clinicalRouter.get('/patients/:id', route(async (req, res) => {
  const patient = await withTx(async (client) => {
    const row = await mustPatient(client, idParam(req.params.id));
    await assertDentistPatient(client, req.user, row.id);
    return row;
  });
  res.json({ patient: patientDto(patient) });
}));

clinicalRouter.patch('/patients/:id', route(async (req, res) => {
  const patient = await withTx(async (client) => {
    const current = await mustPatient(client, idParam(req.params.id), true);
    await assertDentistPatient(client, req.user, current.id);
    if (current.archived) throw new HttpError(409, 'This patient file is archived.');
    const profile = readProfile(req.user, req.body || {}, currentProfile(current));
    if ('gender' in (req.body || {}) && !profile.gender) throw new HttpError(400, 'Choose Male, Female or Other');
    if ('dateOfBirth' in (req.body || {}) && !profile.dateOfBirth) throw new HttpError(400, 'Date of birth is required');
    if (profile.cnic && profile.cnic !== current.cnic && req.body?.confirmDuplicate !== true) {
      const duplicate = await client.query(
        `SELECT file_number FROM patients WHERE cnic = $1 AND id <> $2 LIMIT 1`,
        [profile.cnic, current.id],
      );
      if (duplicate.rows[0]) {
        throw new HttpError(409, `Another file already uses this CNIC (${duplicate.rows[0].file_number}).`, 'DUPLICATE_CNIC');
      }
    }
    const updated = await client.query(
      `UPDATE patients SET
        name=$1, guardian=$2, phone=$3, cnic=$4, date_of_birth=$5, gender=$6, address=$7,
        blood_group=$8, allergies=$9, medications=$10, medical_history=$11, notes=$12, updated_by=$13
       WHERE id=$14 RETURNING *`,
      [
        profile.name, profile.guardian, profile.phone, profile.cnic, profile.dateOfBirth, profile.gender,
        profile.address, profile.bloodGroup, profile.allergies, profile.medications, profile.medicalHistory,
        profile.notes, req.user.id, current.id,
      ],
    );
    await writeAudit(client, req.user, {
      type: 'patient.update',
      recordType: 'patient',
      recordId: current.id,
      details: { before: patientDto(current), after: patientDto(updated.rows[0]) },
    });
    return patientDto(updated.rows[0]);
  });
  res.json({ patient });
}));

clinicalRouter.post('/patients/:id/archive', route(async (req, res) => {
  if (req.user.role !== 'admin') throw new HttpError(403, 'Only an admin can archive a patient file');
  const archived = req.body?.archived !== false;
  const patient = await withTx(async (client) => {
    const current = await mustPatient(client, idParam(req.params.id), true);
    const updated = await client.query(
      `UPDATE patients
       SET archived = $1, archived_at = CASE WHEN $1 THEN NOW() ELSE NULL END, updated_by = $2
       WHERE id = $3 RETURNING *`,
      [archived, req.user.id, current.id],
    );
    await writeAudit(client, req.user, {
      type: archived ? 'patient.archive' : 'patient.restore',
      recordType: 'patient',
      recordId: current.id,
      details: { fileNumber: current.file_number },
    });
    return patientDto(updated.rows[0]);
  });
  res.json({ patient });
}));

clinicalRouter.delete('/patients/:id', requireAuth, route(async (req, res) => {
  res.status(405).json({
    error: 'Patients are archived, not deleted, so clinical and financial history is preserved.',
  });
}));

clinicalRouter.get('/patients/:id/chart', route(async (req, res) => {
  const id = idParam(req.params.id);
  const result = await withTx(async (client) => {
    await mustPatient(client, id);
    await assertDentistPatient(client, req.user, id);
    return client.query(
      `SELECT c.*, u.full_name AS updated_by_name
       FROM dental_charts c
       LEFT JOIN users u ON u.id = c.updated_by
       WHERE c.patient_id = $1
       ORDER BY c.tooth_number`,
      [id],
    );
  });
  res.json({
    teeth: result.rows.map((row) => ({
      toothNumber: row.tooth_number,
      condition: row.condition,
      notes: row.notes,
      updatedAt: row.updated_at,
      updatedByName: row.updated_by_name,
    })),
  });
}));

clinicalRouter.put('/patients/:id/chart/:tooth', route(async (req, res) => {
  if (!['admin', 'dentist'].includes(req.user.role)) {
    throw new HttpError(403, 'Only a dentist or admin can change the dental chart. Reception can view it.');
  }
  const tooth = String(req.params.tooth);
  if (!FDI_TEETH.includes(tooth)) throw new HttpError(400, 'Use an adult FDI tooth number, such as 16 or 21');
  const condition = text(req.body?.condition, { required: true, max: 40, field: 'Condition' });
  if (!TOOTH_CONDITIONS.includes(condition)) throw new HttpError(400, 'Choose a chart condition from the clinic list');
  const notes = text(req.body?.notes || '', { max: 1000, field: 'Tooth notes', multiline: true });
  const saved = await withTx(async (client) => {
    const patient = await mustPatient(client, idParam(req.params.id), true);
    await assertDentistPatient(client, req.user, patient.id);
    if (patient.archived) throw new HttpError(409, 'This patient file is archived.');
    const before = await client.query(
      `SELECT condition, notes FROM dental_charts WHERE patient_id = $1 AND tooth_number = $2`,
      [patient.id, tooth],
    );
    const result = await client.query(
      `INSERT INTO dental_charts (patient_id, tooth_number, condition, notes, updated_by)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (patient_id, tooth_number)
       DO UPDATE SET condition = EXCLUDED.condition, notes = EXCLUDED.notes, updated_by = EXCLUDED.updated_by
       RETURNING *`,
      [patient.id, tooth, condition, notes, req.user.id],
    );
    await writeAudit(client, req.user, {
      type: 'chart.update',
      recordType: 'dental_chart',
      recordId: patient.id,
      details: { tooth, before: before.rows[0] || null, after: { condition, notes } },
    });
    return result.rows[0];
  });
  res.json({
    tooth: { toothNumber: saved.tooth_number, condition: saved.condition, notes: saved.notes, updatedAt: saved.updated_at },
  });
}));

function appointmentDto(row) {
  return {
    id: row.id,
    patientId: row.patient_id,
    dentistId: row.dentist_id,
    startsAt: row.starts_at,
    durationMinutes: row.duration_minutes,
    reason: row.reason,
    catalogId: row.catalog_id,
    catalogName: row.catalog_name,
    catalogPrice: row.catalog_price == null ? null : Number(row.catalog_price),
    treatments: appointmentTreatments(row),
    notes: row.notes,
    status: row.status,
    cancelReason: row.cancel_reason,
    patient: { id: row.patient_id, name: row.patient_name, fileNumber: row.file_number },
    dentist: { id: row.dentist_id, name: row.dentist_name },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const APPOINTMENT_SELECT = `
  SELECT a.*, p.name AS patient_name, p.file_number, d.name AS dentist_name,
         c.name AS catalog_name, c.price AS catalog_price,
         COALESCE((
           SELECT json_group_array(json_object(
             'catalogId', item.id,
             'name', item.name,
             'price', item.price,
             'durationMinutes', item.duration_minutes
           ))
           FROM (
             SELECT c2.id, c2.name, c2.price, c2.duration_minutes
             FROM appointment_treatments at
             JOIN treatment_catalog c2 ON c2.id = at.catalog_id
             WHERE at.appointment_id = a.id
             ORDER BY at.sort_order, at.id
           ) item
         ), '[]') AS treatments
  FROM appointments a
  JOIN patients p ON p.id = a.patient_id
  JOIN dentists d ON d.id = a.dentist_id
  LEFT JOIN treatment_catalog c ON c.id = a.catalog_id
`;

function appointmentTreatments(row) {
  const raw = typeof row.treatments === 'string' ? JSON.parse(row.treatments) : row.treatments;
  const items = Array.isArray(raw) ? raw.filter((item) => item && item.catalogId) : [];
  if (items.length) {
    return items.map((item) => ({
      catalogId: Number(item.catalogId),
      name: item.name,
      price: item.price == null ? null : Number(item.price),
      durationMinutes: Number(item.durationMinutes),
    }));
  }
  if (!row.catalog_id) return [];
  return [{
    catalogId: Number(row.catalog_id),
    name: row.catalog_name,
    price: row.catalog_price == null ? null : Number(row.catalog_price),
    durationMinutes: null,
  }];
}

async function chosenTreatments(client, body) {
  const raw = Array.isArray(body?.catalogIds) ? body.catalogIds : (body?.catalogId ? [body.catalogId] : []);
  const ids = [];
  for (const value of raw) {
    if (value == null || value === '') continue;
    const id = idParam(value);
    if (!ids.includes(id)) ids.push(id);
  }
  if (!ids.length) return [];
  const catalog = await client.query(
    `SELECT * FROM treatment_catalog WHERE id IN (${ids.map((_, index) => `$${index + 1}`).join(', ')})`,
    ids,
  );
  const byId = new Map(catalog.rows.map((item) => [Number(item.id), item]));
  return ids.map((id) => {
    const item = byId.get(id);
    if (!item || !item.active) throw new HttpError(400, 'Choose an active treatment');
    return item;
  });
}

function durationValue(value) {
  const minutes = Number(value);
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 480) {
    throw new HttpError(400, 'Duration must be between 5 and 480 minutes');
  }
  return minutes;
}

function treatmentDateValue(value) {
  const clean = dateOnly(value, { required: true, field: 'Treatment date' });
  if (clean > localDate()) throw new HttpError(400, 'Treatment date cannot be in the future');
  const oldest = new Date();
  oldest.setFullYear(oldest.getFullYear() - 30);
  if (clean < localDate(oldest)) throw new HttpError(400, 'Treatment date cannot be more than 30 years ago');
  return clean;
}

function dateTimeValue(value) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) throw new HttpError(400, 'Enter a valid date and time');
  if (date.getTime() < Date.now() - 60 * 1000) throw new HttpError(400, 'Choose a start time that has not already passed');
  return date;
}

async function assertNoOverlap(client, { dentistId, patientId, startsAt, durationMinutes, ignoreId }) {
  const end = new Date(startsAt.getTime() + durationMinutes * 60000);
  const window = [ignoreId ?? null, startsAt.toISOString(), end.toISOString()];
  const clash = await client.query(
    `SELECT a.starts_at, d.name
     FROM appointments a
     JOIN dentists d ON d.id = a.dentist_id
     WHERE a.dentist_id = $1
       AND a.status NOT IN ('Cancelled', 'No-show')
       AND ($2 IS NULL OR a.id <> $2)
       AND a.starts_at < $4
       AND iso_add_minutes(a.starts_at, a.duration_minutes) > $3
     LIMIT 1`,
    [dentistId, ...window],
  );
  if (clash.rows[0]) {
    const when = new Date(clash.rows[0].starts_at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    throw new HttpError(409, `${clash.rows[0].name} already has an appointment at ${when} that overlaps this time.`, 'OVERLAP');
  }
  const patientClash = await client.query(
    `SELECT a.starts_at, p.name
     FROM appointments a
     JOIN patients p ON p.id = a.patient_id
     WHERE a.patient_id = $1
       AND a.status NOT IN ('Cancelled', 'No-show')
       AND ($2 IS NULL OR a.id <> $2)
       AND a.starts_at < $4
       AND iso_add_minutes(a.starts_at, a.duration_minutes) > $3
     LIMIT 1`,
    [patientId, ...window],
  );
  if (patientClash.rows[0]) {
    const when = new Date(patientClash.rows[0].starts_at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    throw new HttpError(409, `${patientClash.rows[0].name} already has an appointment at ${when} that overlaps this time.`, 'OVERLAP');
  }
}

async function assertBookableTime(client, dentist, startsAt, durationMinutes) {
  const end = new Date(startsAt.getTime() + durationMinutes * 60000);
  const clinic = await client.query(`SELECT working_hours FROM clinic_settings WHERE id = 1`);
  const clinicHours = clinic.rows[0]?.working_hours || '';
  if (visitOutsideHours(clinicHours, startsAt, end)) {
    throw new HttpError(400, `That time is outside clinic hours${clinicHours ? ` (${clinicHours})` : ''}. The visit must start and finish inside one working period.`);
  }
  const dentistHours = dentist.working_hours || '';
  if (visitOutsideHours(dentistHours, startsAt, end)) {
    throw new HttpError(400, `That time is outside ${dentist.name}'s hours${dentistHours ? ` (${dentistHours})` : ''}. The visit must start and finish inside one working period.`);
  }
}

clinicalRouter.get('/appointments', route(async (req, res) => {
  const params = [];
  const filters = [];
  if (req.query.patientId) {
    params.push(idParam(req.query.patientId));
    filters.push(`a.patient_id = $${params.length}`);
  }
  if (req.user.role === 'dentist') {
    if (!req.user.dentistId) throw new HttpError(403, 'Your login is not linked to a dentist profile.');
    params.push(req.user.dentistId);
    filters.push(`a.dentist_id = $${params.length}`);
  } else if (req.query.dentistId) {
    params.push(idParam(req.query.dentistId));
    filters.push(`a.dentist_id = $${params.length}`);
  }
  if (req.query.status) {
    const status = text(req.query.status, { max: 40, field: 'Status' });
    if (!APPOINTMENT_STATUSES.includes(status)) throw new HttpError(400, 'Unknown appointment status');
    params.push(status);
    filters.push(`a.status = $${params.length}`);
  }
  if (req.query.date) {
    const day = dateOnly(req.query.date, { required: true, field: 'Date' });
    const [year, month, date] = day.split('-').map(Number);
    const start = new Date(year, month - 1, date);
    const end = new Date(year, month - 1, date + 1);
    params.push(start.toISOString(), end.toISOString());
    filters.push(`a.starts_at >= $${params.length - 1} AND a.starts_at < $${params.length}`);
  } else if (!req.query.patientId && req.query.all !== '1') {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    params.push(start.toISOString(), end.toISOString());
    filters.push(`a.starts_at >= $${params.length - 1} AND a.starts_at < $${params.length}`);
  }
  const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
  const result = await withTx((client) => client.query(
    `${APPOINTMENT_SELECT} ${where} ORDER BY a.starts_at, a.id LIMIT 300`,
    params,
  ));
  res.json({ appointments: result.rows.map(appointmentDto) });
}));

clinicalRouter.post('/appointments', route(async (req, res) => {
  if (!['admin', 'receptionist'].includes(req.user.role)) {
    throw new HttpError(403, 'Dentists cannot book or change appointments. Reception manages the book.');
  }
  const appointment = await withTx(async (client) => {
    const patient = await mustPatient(client, idParam(req.body?.patientId), true);
    if (patient.archived) throw new HttpError(409, 'This patient file is archived.');
    const dentistResult = await client.query(`SELECT * FROM dentists WHERE id = $1 FOR UPDATE`, [idParam(req.body?.dentistId)]);
    const dentist = dentistResult.rows[0];
    if (!dentist) throw new HttpError(404, 'That dentist is not in the directory');
    if (!dentist.active) throw new HttpError(409, 'That dentist is inactive and cannot be booked');
    const startsAt = dateTimeValue(req.body?.startsAt);
    const treatments = await chosenTreatments(client, req.body);
    let catalogId = null;
    let reason;
    let durationMinutes = req.body?.durationMinutes != null ? durationValue(req.body.durationMinutes) : null;
    if (treatments.length) {
      catalogId = treatments[0].id;
      reason = treatments.map((item) => item.name).join(', ');
      if (durationMinutes == null) {
        durationMinutes = durationValue(treatments.reduce((sum, item) => sum + Number(item.duration_minutes), 0));
      }
    } else {
      reason = text(req.body?.reason, { required: true, max: 200, field: 'Treatment' });
      durationMinutes = durationMinutes ?? 30;
    }
    const notes = text(req.body?.notes || '', { max: 2000, field: 'Notes', multiline: true });
    await assertNoOverlap(client, { dentistId: dentist.id, patientId: patient.id, startsAt, durationMinutes });
    await assertBookableTime(client, dentist, startsAt, durationMinutes);
    const inserted = await client.query(
      `INSERT INTO appointments (patient_id, dentist_id, starts_at, duration_minutes, reason, catalog_id, notes, created_by, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8) RETURNING id`,
      [patient.id, dentist.id, startsAt.toISOString(), durationMinutes, reason, catalogId, notes, req.user.id],
    );
    for (const [index, item] of treatments.entries()) {
      await client.query(
        `INSERT INTO appointment_treatments (appointment_id, catalog_id, sort_order) VALUES ($1,$2,$3)`,
        [inserted.rows[0].id, item.id, index],
      );
    }
    const full = await client.query(`${APPOINTMENT_SELECT} WHERE a.id = $1`, [inserted.rows[0].id]);
    await writeAudit(client, req.user, {
      type: 'appointment.create',
      recordType: 'appointment',
      recordId: inserted.rows[0].id,
      details: { patientId: patient.id, dentistId: dentist.id, startsAt, durationMinutes },
    });
    return appointmentDto(full.rows[0]);
  });
  res.status(201).json({ appointment });
}));

clinicalRouter.patch('/appointments/:id', route(async (req, res) => {
  if (!['admin', 'receptionist'].includes(req.user.role)) {
    throw new HttpError(403, 'Dentists cannot book or change appointments. Reception manages the book.');
  }
  const appointment = await withTx(async (client) => {
    const currentResult = await client.query(`SELECT * FROM appointments WHERE id = $1 FOR UPDATE`, [idParam(req.params.id)]);
    const current = currentResult.rows[0];
    if (!current) throw new HttpError(404, 'Appointment not found');
    if (req.body?.status === 'Cancelled') {
      throw new HttpError(400, 'Cancel an appointment with confirmation. Do not change the status directly.');
    }
    const dentistId = req.body?.dentistId ? idParam(req.body.dentistId) : current.dentist_id;
    const dentistResult = await client.query(`SELECT * FROM dentists WHERE id = $1 FOR UPDATE`, [dentistId]);
    const dentist = dentistResult.rows[0];
    if (!dentist) throw new HttpError(404, 'That dentist is not in the directory');
    if (!dentist.active && dentistId !== current.dentist_id) throw new HttpError(409, 'That dentist is inactive and cannot be booked');
    const startsAt = req.body?.startsAt ? dateTimeValue(req.body.startsAt) : new Date(current.starts_at);
    const durationMinutes = req.body?.durationMinutes != null ? durationValue(req.body.durationMinutes) : current.duration_minutes;
    const reason = req.body?.reason != null ? text(req.body.reason, { required: true, max: 200, field: 'Reason' }) : current.reason;
    const notes = req.body?.notes != null ? text(req.body.notes, { max: 2000, field: 'Notes', multiline: true }) : current.notes;
    const status = req.body?.status != null ? text(req.body.status, { max: 40, field: 'Status' }) : current.status;
    if (!APPOINTMENT_STATUSES.includes(status) || status === 'Cancelled') {
      throw new HttpError(400, 'Choose Scheduled, Confirmed, Arrived, In Progress, Completed or No-show');
    }
    let cancelReason = current.cancel_reason;
    if (status === 'No-show') {
      cancelReason = shortReason(req.body?.noShowReason || '', 'No-show reason');
    }
    if (req.body?.startsAt || req.body?.durationMinutes != null) {
      await assertBookableTime(client, dentist, startsAt, durationMinutes);
    }
    if (ACTIVE_APPOINTMENT_STATUSES.includes(status)) {
      await assertNoOverlap(client, { dentistId, patientId: current.patient_id, startsAt, durationMinutes, ignoreId: current.id });
    }
    await client.query(
      `UPDATE appointments
       SET dentist_id=$1, starts_at=$2, duration_minutes=$3, reason=$4, notes=$5, status=$6, updated_by=$7, cancel_reason=$8
       WHERE id=$9`,
      [dentistId, startsAt.toISOString(), durationMinutes, reason, notes, status, req.user.id, cancelReason, current.id],
    );
    const full = await client.query(`${APPOINTMENT_SELECT} WHERE a.id = $1`, [current.id]);
    await writeAudit(client, req.user, {
      type: 'appointment.update',
      recordType: 'appointment',
      recordId: current.id,
      details: { before: { status: current.status, startsAt: current.starts_at }, after: { status, startsAt } },
    });
    return appointmentDto(full.rows[0]);
  });
  res.json({ appointment });
}));

clinicalRouter.post('/appointments/:id/cancel', route(async (req, res) => {
  if (!['admin', 'receptionist'].includes(req.user.role)) {
    throw new HttpError(403, 'Dentists cannot cancel appointments. Reception manages the book.');
  }
  if (req.body?.confirm !== true) throw new HttpError(400, 'Confirmation is required before cancelling an appointment');
  const reason = shortReason(req.body?.reason || '', 'Cancellation reason');
  const appointment = await withTx(async (client) => {
    const currentResult = await client.query(`SELECT * FROM appointments WHERE id = $1 FOR UPDATE`, [idParam(req.params.id)]);
    const current = currentResult.rows[0];
    if (!current) throw new HttpError(404, 'Appointment not found');
    if (current.status === 'Cancelled') throw new HttpError(409, 'This appointment is already cancelled');
    await client.query(
      `UPDATE appointments SET status = 'Cancelled', cancel_reason = $1, updated_by = $2 WHERE id = $3`,
      [reason, req.user.id, current.id],
    );
    const full = await client.query(`${APPOINTMENT_SELECT} WHERE a.id = $1`, [current.id]);
    await writeAudit(client, req.user, {
      type: 'appointment.cancel',
      recordType: 'appointment',
      recordId: current.id,
      details: { reason },
    });
    return appointmentDto(full.rows[0]);
  });
  res.json({ appointment });
}));

function catalogDto(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    price: Number(row.price),
    durationMinutes: row.duration_minutes,
    active: row.active,
  };
}

clinicalRouter.get('/treatments/catalog', route(async (req, res) => {
  const onlyActive = req.query.active === 'true';
  const result = await withTx((client) => client.query(
    `SELECT * FROM treatment_catalog ${onlyActive ? 'WHERE active = TRUE' : ''} ORDER BY name`,
  ));
  res.json({ catalog: result.rows.map(catalogDto) });
}));

clinicalRouter.post('/treatments/catalog', route(async (req, res) => {
  if (req.user.role !== 'admin') throw new HttpError(403, 'Only an admin can add procedures to the catalog');
  const name = labeledName(req.body?.name, { required: true, max: 80, field: 'Procedure name' });
  const description = text(req.body?.description || '', { max: 400, field: 'Description' });
  const price = moneyToCents(req.body?.price ?? 0) / 100;
  const durationMinutes = durationValue(req.body?.durationMinutes ?? 30);
  const created = await withTx(async (client) => {
    const existing = await client.query(`SELECT id FROM treatment_catalog WHERE LOWER(name) = LOWER($1)`, [name]);
    if (existing.rows[0]) throw new HttpError(409, 'That procedure is already in the catalog');
    const inserted = await client.query(
      `INSERT INTO treatment_catalog (name, description, price, duration_minutes) VALUES ($1,$2,$3,$4) RETURNING *`,
      [name, description, moneyString(moneyToCents(price)), durationMinutes],
    );
    await writeAudit(client, req.user, { type: 'catalog.create', recordType: 'treatment_catalog', recordId: inserted.rows[0].id, details: { name } });
    return catalogDto(inserted.rows[0]);
  });
  res.status(201).json({ item: created });
}));

clinicalRouter.patch('/treatments/catalog/:id', route(async (req, res) => {
  if (req.user.role !== 'admin') throw new HttpError(403, 'Only an admin can change the treatment catalog');
  const item = await withTx(async (client) => {
    const currentResult = await client.query(`SELECT * FROM treatment_catalog WHERE id = $1 FOR UPDATE`, [idParam(req.params.id)]);
    const current = currentResult.rows[0];
    if (!current) throw new HttpError(404, 'Catalog procedure not found');
    const name = req.body?.name != null ? labeledName(req.body.name, { required: true, max: 80, field: 'Procedure name' }) : current.name;
    const description = req.body?.description != null ? text(req.body.description, { max: 400, field: 'Description' }) : current.description;
    const price = req.body?.price != null ? moneyToCents(req.body.price) / 100 : Number(current.price);
    const durationMinutes = req.body?.durationMinutes != null ? durationValue(req.body.durationMinutes) : current.duration_minutes;
    const active = req.body?.active != null ? Boolean(req.body.active) : current.active;
    const clash = await client.query(`SELECT id FROM treatment_catalog WHERE LOWER(name) = LOWER($1) AND id <> $2`, [name, current.id]);
    if (clash.rows[0]) throw new HttpError(409, 'That procedure is already in the catalog');
    const updated = await client.query(
      `UPDATE treatment_catalog SET name=$1, description=$2, price=$3, duration_minutes=$4, active=$5 WHERE id=$6 RETURNING *`,
      [name, description, moneyString(moneyToCents(price)), durationMinutes, active, current.id],
    );
    await writeAudit(client, req.user, { type: 'catalog.update', recordType: 'treatment_catalog', recordId: current.id, details: { name, active } });
    return catalogDto(updated.rows[0]);
  });
  res.json({ item });
}));

function treatmentDto(row) {
  return {
    id: row.id,
    patientId: row.patient_id,
    dentistId: row.dentist_id,
    dentistName: row.dentist_name,
    catalogId: row.catalog_id,
    catalogName: row.catalog_name,
    toothNumber: row.tooth_number,
    diagnosis: row.diagnosis,
    notes: row.notes,
    cost: Number(row.cost),
    treatmentDate: row.treatment_date,
    status: row.status,
    billed: Boolean(row.billed),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const TREATMENT_SELECT = `
  SELECT t.*, d.name AS dentist_name, c.name AS catalog_name,
    EXISTS (
      SELECT 1 FROM invoice_lines il
      JOIN invoices i ON i.id = il.invoice_id
      WHERE il.treatment_id = t.id AND i.status <> 'void'
    ) AS billed
  FROM patient_treatments t
  JOIN dentists d ON d.id = t.dentist_id
  LEFT JOIN treatment_catalog c ON c.id = t.catalog_id
`;

function toothOrBlank(value) {
  const tooth = text(value || '', { max: 2, field: 'Tooth' });
  if (tooth && !FDI_TEETH.includes(tooth)) throw new HttpError(400, 'Use an adult FDI tooth number, or leave the tooth blank');
  return tooth;
}

async function authorDentist(client, user, requestedId, { requiredActive = true } = {}) {
  let dentistId = requestedId;
  if (user.role === 'dentist') {
    if (!user.dentistId) throw new HttpError(403, 'Your login is not linked to a dentist profile. Ask an admin to link it.');
    if (requestedId && Number(requestedId) !== user.dentistId) {
      throw new HttpError(403, 'You can record clinical work under your own dentist profile');
    }
    dentistId = user.dentistId;
  }
  if (!dentistId) throw new HttpError(400, 'Choose a dentist');
  const result = await client.query(`SELECT * FROM dentists WHERE id = $1`, [idParam(dentistId)]);
  if (!result.rows[0]) throw new HttpError(404, 'That dentist is not in the directory');
  if (requiredActive && !result.rows[0].active) throw new HttpError(409, 'That dentist is inactive');
  return result.rows[0];
}

clinicalRouter.get('/patients/:id/treatments', route(async (req, res) => {
  const id = idParam(req.params.id);
  const result = await withTx(async (client) => {
    await mustPatient(client, id);
    await assertDentistPatient(client, req.user, id);
    return client.query(`${TREATMENT_SELECT} WHERE t.patient_id = $1 ORDER BY t.treatment_date DESC, t.id DESC`, [id]);
  });
  res.json({ treatments: result.rows.map(treatmentDto) });
}));

clinicalRouter.post('/treatments', route(async (req, res) => {
  if (!['admin', 'dentist'].includes(req.user.role)) {
    throw new HttpError(403, 'Reception can view treatment records but cannot change the diagnosis or clinical notes.');
  }
  const treatment = await withTx(async (client) => {
    const patient = await mustPatient(client, idParam(req.body?.patientId));
    await assertDentistPatient(client, req.user, patient.id);
    if (patient.archived) throw new HttpError(409, 'This patient file is archived.');
    const dentist = await authorDentist(client, req.user, req.body?.dentistId);
    const status = text(req.body?.status, { required: true, max: 40, field: 'Status' });
    if (!TREATMENT_STATUSES.includes(status)) throw new HttpError(400, 'Treatment status must be Planned, In progress, Completed or Cancelled');
    const diagnosis = clinicalPhrase(req.body?.diagnosis, { required: true, max: 500, field: 'Diagnosis' });
    const notes = text(req.body?.notes || '', { max: 4000, field: 'Notes', multiline: true });
    const treatmentDate = treatmentDateValue(req.body?.treatmentDate);
    const lines = Array.isArray(req.body?.procedures) && req.body.procedures.length
      ? req.body.procedures
      : [{ catalogId: req.body?.catalogId, toothNumber: req.body?.toothNumber, cost: req.body?.cost }];
    if (lines.length > 12) throw new HttpError(400, 'Record up to 12 procedures at once');
    const seen = new Set();
    const created = [];
    for (const line of lines) {
      let catalogId = null;
      let cost = line?.cost == null || line?.cost === '' ? 0 : moneyToCents(line.cost);
      if (line?.catalogId) {
        const catalog = await client.query(`SELECT id, price FROM treatment_catalog WHERE id = $1 AND active = TRUE`, [idParam(line.catalogId)]);
        if (!catalog.rows[0]) throw new HttpError(404, 'That catalog procedure was not found');
        catalogId = catalog.rows[0].id;
        if (seen.has(catalogId)) throw new HttpError(409, 'That procedure is already on this visit');
        seen.add(catalogId);
        if (line?.cost == null || line?.cost === '') cost = moneyToCents(catalog.rows[0].price);
      }
      const toothNumber = toothOrBlank(line?.toothNumber);
      const inserted = await client.query(
        `INSERT INTO patient_treatments (
          patient_id, dentist_id, catalog_id, tooth_number, diagnosis, notes, cost, treatment_date, status, created_by, updated_by
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10) RETURNING id`,
        [patient.id, dentist.id, catalogId, toothNumber, diagnosis, notes, moneyString(cost), treatmentDate, status, req.user.id],
      );
      const full = await client.query(`${TREATMENT_SELECT} WHERE t.id = $1`, [inserted.rows[0].id]);
      await writeAudit(client, req.user, {
        type: 'treatment.create',
        recordType: 'treatment',
        recordId: inserted.rows[0].id,
        details: { patientId: patient.id, diagnosis, status, catalogId },
      });
      created.push(treatmentDto(full.rows[0]));
    }
    return created;
  });
  res.status(201).json({ treatment: treatment[0], treatments: treatment });
}));

clinicalRouter.patch('/treatments/:id', route(async (req, res) => {
  if (!['admin', 'dentist'].includes(req.user.role)) {
    throw new HttpError(403, 'Reception can view treatment records but cannot change the diagnosis or clinical notes.');
  }
  const treatment = await withTx(async (client) => {
    const currentResult = await client.query(`SELECT * FROM patient_treatments WHERE id = $1 FOR UPDATE`, [idParam(req.params.id)]);
    const current = currentResult.rows[0];
    if (!current) throw new HttpError(404, 'Treatment record not found');
    const dentist = await authorDentist(client, req.user, req.body?.dentistId ?? current.dentist_id, { requiredActive: false });
    const status = req.body?.status != null ? text(req.body.status, { required: true, max: 40, field: 'Status' }) : current.status;
    if (!TREATMENT_STATUSES.includes(status)) throw new HttpError(400, 'Treatment status must be Planned, In progress, Completed or Cancelled');
    const diagnosis = req.body?.diagnosis != null ? clinicalPhrase(req.body.diagnosis, { required: true, max: 500, field: 'Diagnosis' }) : current.diagnosis;
    const notes = req.body?.notes != null ? text(req.body.notes, { max: 4000, field: 'Notes', multiline: true }) : current.notes;
    const cost = req.body?.cost != null ? moneyToCents(req.body.cost) : moneyToCents(current.cost);
    const treatmentDate = req.body?.treatmentDate != null ? treatmentDateValue(req.body.treatmentDate) : current.treatment_date;
    const toothNumber = req.body?.toothNumber != null ? toothOrBlank(req.body.toothNumber) : current.tooth_number;
    await client.query(
      `UPDATE patient_treatments
       SET dentist_id=$1, tooth_number=$2, diagnosis=$3, notes=$4, cost=$5, treatment_date=$6, status=$7, updated_by=$8
       WHERE id=$9`,
      [dentist.id, toothNumber, diagnosis, notes, moneyString(cost), treatmentDate, status, req.user.id, current.id],
    );
    const full = await client.query(`${TREATMENT_SELECT} WHERE t.id = $1`, [current.id]);
    await writeAudit(client, req.user, { type: 'treatment.update', recordType: 'treatment', recordId: current.id, details: { status, diagnosis } });
    return treatmentDto(full.rows[0]);
  });
  res.json({ treatment });
}));

clinicalRouter.delete('/treatments/:id', route(async (req, res) => {
  if (req.user.role !== 'admin') throw new HttpError(403, 'Only an admin can delete a treatment record');
  await withTx(async (client) => {
    const currentResult = await client.query(`SELECT * FROM patient_treatments WHERE id = $1 FOR UPDATE`, [idParam(req.params.id)]);
    const current = currentResult.rows[0];
    if (!current) throw new HttpError(404, 'Treatment record not found');
    const linked = await client.query(`SELECT id FROM invoice_lines WHERE treatment_id = $1 LIMIT 1`, [current.id]);
    if (linked.rows[0]) throw new HttpError(409, 'This treatment is already on an invoice and cannot be deleted');
    await client.query(`DELETE FROM patient_treatments WHERE id = $1`, [current.id]);
    await writeAudit(client, req.user, { type: 'treatment.delete', recordType: 'treatment', recordId: current.id, details: { diagnosis: current.diagnosis } });
  });
  res.json({ ok: true });
}));

function medicineDto(row) {
  return {
    id: row.id,
    medicineName: row.medicine_name,
    dosage: row.dosage,
    frequency: row.frequency,
    duration: row.duration,
    instructions: row.instructions,
  };
}

function readMedicines(body) {
  if (!Array.isArray(body?.medicines) || body.medicines.length === 0) throw new HttpError(400, 'Add at least one medicine');
  if (body.medicines.length > 20) throw new HttpError(400, 'A prescription can list at most 20 medicines');
  return body.medicines.map((item, index) => ({
    medicineName: labeledName(item?.medicineName, { required: true, max: 120, field: 'Medicine name' }),
    dosage: dosageValue(item?.dosage),
    frequency: frequencyValue(item?.frequency),
    duration: durationPhrase(item?.duration),
    instructions: instructionValue(item?.instructions),
    sortOrder: index,
  }));
}

async function loadPrescription(client, id) {
  const result = await client.query(
    `SELECT pr.*, d.name AS dentist_name, p.name AS patient_name, p.file_number
     FROM prescriptions pr
     JOIN dentists d ON d.id = pr.dentist_id
     JOIN patients p ON p.id = pr.patient_id
     WHERE pr.id = $1`,
    [id],
  );
  if (!result.rows[0]) throw new HttpError(404, 'Prescription not found');
  const items = await client.query(
    `SELECT * FROM prescription_items WHERE prescription_id = $1 ORDER BY sort_order, id`,
    [id],
  );
  const row = result.rows[0];
  const newest = await client.query(
    `SELECT id FROM prescriptions WHERE patient_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
    [row.patient_id],
  );
  return {
    id: row.id,
    rxNumber: row.rx_number,
    patientId: row.patient_id,
    patientName: row.patient_name,
    fileNumber: row.file_number,
    dentistId: row.dentist_id,
    dentistName: row.dentist_name,
    diagnosis: row.diagnosis,
    notes: row.notes,
    createdAt: row.created_at,
    latest: newest.rows[0]?.id === row.id,
    medicines: items.rows.map(medicineDto),
  };
}

clinicalRouter.get('/patients/:id/prescriptions', route(async (req, res) => {
  const id = idParam(req.params.id);
  const prescriptions = await withTx(async (client) => {
    await mustPatient(client, id);
    await assertDentistPatient(client, req.user, id);
    const rows = await client.query(`SELECT id FROM prescriptions WHERE patient_id = $1 ORDER BY created_at DESC, id DESC`, [id]);
    const list = [];
    for (const row of rows.rows) list.push(await loadPrescription(client, row.id));
    return list;
  });
  res.json({ prescriptions });
}));

clinicalRouter.get('/prescriptions', route(async (req, res) => {
  const patientId = req.query.patientId ? idParam(req.query.patientId) : null;
  const prescriptions = await withTx(async (client) => {
    if (patientId && req.user.role === 'dentist') await assertDentistPatient(client, req.user, patientId);
    const rows = patientId
      ? await client.query(`SELECT id FROM prescriptions WHERE patient_id = $1 ORDER BY created_at DESC, id DESC LIMIT 100`, [patientId])
      : req.user.role === 'dentist'
        ? await client.query(`SELECT id FROM prescriptions WHERE dentist_id = $1 ORDER BY created_at DESC, id DESC LIMIT 100`, [req.user.dentistId])
        : await client.query(`SELECT id FROM prescriptions ORDER BY created_at DESC, id DESC LIMIT 100`);
    const list = [];
    for (const row of rows.rows) list.push(await loadPrescription(client, row.id));
    return list;
  });
  res.json({ prescriptions });
}));

clinicalRouter.get('/prescriptions/:id', route(async (req, res) => {
  const prescription = await withTx(async (client) => {
    const row = await loadPrescription(client, idParam(req.params.id));
    await assertDentistPatient(client, req.user, row.patientId);
    return row;
  });
  res.json({ prescription });
}));

clinicalRouter.post('/prescriptions', route(async (req, res) => {
  if (req.user.role !== 'dentist') {
    throw new HttpError(403, 'Only a dentist can write a prescription. Reception and admin can view and print it.');
  }
  const prescription = await withTx(async (client) => {
    const patient = await mustPatient(client, idParam(req.body?.patientId));
    await assertDentistPatient(client, req.user, patient.id);
    if (patient.archived) throw new HttpError(409, 'This patient file is archived.');
    const dentist = await authorDentist(client, req.user, req.body?.dentistId);
    const diagnosis = clinicalPhrase(req.body?.diagnosis, { required: true, max: 500, field: 'Diagnosis' });
    const notes = text(req.body?.notes || '', { max: 2000, field: 'Notes', multiline: true });
    const medicines = readMedicines(req.body);
    const number = await client.query(`SELECT 'RX-' || LPAD(nextval('rx_number_seq')::text, 6, '0') AS rx_number`);
    const inserted = await client.query(
      `INSERT INTO prescriptions (rx_number, patient_id, dentist_id, diagnosis, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [number.rows[0].rx_number, patient.id, dentist.id, diagnosis, notes, req.user.id],
    );
    for (const medicine of medicines) {
      await client.query(
        `INSERT INTO prescription_items (prescription_id, medicine_name, dosage, frequency, duration, instructions, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [inserted.rows[0].id, medicine.medicineName, medicine.dosage, medicine.frequency, medicine.duration, medicine.instructions, medicine.sortOrder],
      );
    }
    await writeAudit(client, req.user, {
      type: 'prescription.create',
      recordType: 'prescription',
      recordId: inserted.rows[0].id,
      details: { rxNumber: number.rows[0].rx_number, patientId: patient.id },
    });
    return loadPrescription(client, inserted.rows[0].id);
  });
  res.status(201).json({ prescription });
}));

clinicalRouter.patch('/prescriptions/:id', route(async (req, res) => {
  if (req.user.role !== 'dentist') {
    throw new HttpError(403, 'Only a dentist can edit a prescription. Reception and admin can view and print it.');
  }
  const prescription = await withTx(async (client) => {
    const existing = await client.query(`SELECT * FROM prescriptions WHERE id = $1 FOR UPDATE`, [idParam(req.params.id)]);
    if (!existing.rows[0]) throw new HttpError(404, 'Prescription not found');
    const newest = await client.query(
      `SELECT id FROM prescriptions WHERE patient_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
      [existing.rows[0].patient_id],
    );
    if (newest.rows[0]?.id !== existing.rows[0].id) {
      throw new HttpError(403, 'You can edit only the most recent prescription for this patient.');
    }
    if (Number(existing.rows[0].dentist_id) !== req.user.dentistId) {
      throw new HttpError(403, 'You can edit only the most recent prescription recorded under your name.');
    }
    const dentist = await authorDentist(client, req.user, req.body?.dentistId ?? existing.rows[0].dentist_id, { requiredActive: false });
    const diagnosis = req.body?.diagnosis != null ? clinicalPhrase(req.body.diagnosis, { required: true, max: 500, field: 'Diagnosis' }) : existing.rows[0].diagnosis;
    const notes = req.body?.notes != null ? text(req.body.notes, { max: 2000, field: 'Notes', multiline: true }) : existing.rows[0].notes;
    const medicines = req.body?.medicines != null ? readMedicines(req.body) : null;
    await client.query(
      `UPDATE prescriptions SET dentist_id=$1, diagnosis=$2, notes=$3 WHERE id=$4`,
      [dentist.id, diagnosis, notes, existing.rows[0].id],
    );
    if (medicines) {
      await client.query(`DELETE FROM prescription_items WHERE prescription_id = $1`, [existing.rows[0].id]);
      for (const medicine of medicines) {
        await client.query(
          `INSERT INTO prescription_items (prescription_id, medicine_name, dosage, frequency, duration, instructions, sort_order)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [existing.rows[0].id, medicine.medicineName, medicine.dosage, medicine.frequency, medicine.duration, medicine.instructions, medicine.sortOrder],
        );
      }
    }
    await writeAudit(client, req.user, { type: 'prescription.update', recordType: 'prescription', recordId: existing.rows[0].id });
    return loadPrescription(client, existing.rows[0].id);
  });
  res.json({ prescription });
}));

clinicalRouter.delete('/prescriptions/:id', route(async (req, res) => {
  throw new HttpError(403, 'A prescription stays on the file. Reception and admin can view and print it.');
}));

clinicalRouter.get('/prescriptions/:id/pdf', route(async (req, res) => {
  const prescription = await withTx((client) => loadPrescription(client, idParam(req.params.id)));
  const buffer = await prescriptionPdf(prescription);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${prescription.rxNumber}.pdf"`);
  res.send(buffer);
}));
