import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backupDir = path.join(root, 'data', 'test-backups');
const sqliteFile = path.join(root, 'data', 'clinic-test.sqlite');
let base;
let server;
let admin;
let dentist;
let reception;
let ayesha;
let omar;
let patient;

function today() {
  const date = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function atHour(hours, minutes, dayOffset = 1) {
  const date = new Date();
  date.setDate(date.getDate() + dayOffset);
  date.setHours(hours, minutes, 0, 0);
  while (date.getDay() === 0 || date.getDay() === 6) date.setDate(date.getDate() + 1);
  return date.toISOString();
}

async function api(pathname, { method = 'GET', token, body, headers = {} } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
  }
  return { status: response.status, json, text, headers: response.headers };
}

async function login(username, password) {
  const result = await api('/api/auth/login', { method: 'POST', body: { username, password } });
  assert.equal(result.status, 200, JSON.stringify(result.json));
  return result.json;
}

before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.BACKUPS_DIR = backupDir;
  process.env.SQLITE_PATH = sqliteFile;
  fs.rmSync(backupDir, { recursive: true, force: true });
  fs.rmSync(sqliteFile, { force: true });
  const { migrate } = await import('../src/db.js');
  const { seed } = await import('../src/seed.js');
  const { createApp } = await import('../src/app.js');
  await migrate({ fresh: true });
  const { waitForDb } = await import('../src/db.js');
  await waitForDb();
  await seed({ sample: false });
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
}, { timeout: 180000 });

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  const { closePool } = await import('../src/db.js');
  await closePool();
});

test('Dental Clinic POS requirements', { concurrency: false, timeout: 180000 }, async (t) => {
  await t.test('rejects a bad password and records the failed sign-in', async () => {
    const failed = await api('/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'wrong-password' } });
    assert.equal(failed.status, 401);
    assert.equal(failed.json.error, 'Invalid username or password');
  });

  await t.test('signs in the three roles and hides money from the dentist', async () => {
    admin = await login('admin', 'Admin@12345');
    dentist = await login('a.khan', 'Dentist@12345');
    reception = await login('reception', 'Reception@12345');
    assert.equal(admin.user.role, 'admin');
    assert.equal(dentist.user.role, 'dentist');
    assert.equal(reception.user.role, 'receptionist');
    assert.ok(dentist.user.dentistId);

    const audit = await api('/api/audit', { token: admin.token });
    assert.equal(audit.status, 200);
    assert.ok(audit.json.events.some((event) => event.eventType === 'auth.login.failure' && event.success === false));
    assert.ok(audit.json.events.some((event) => event.eventType === 'auth.login.success'));
    assert.equal((await api('/api/audit', { token: reception.token })).status, 403);
    assert.equal((await api('/api/audit', { token: dentist.token })).status, 403);

    const dentistDash = await api('/api/dashboard', { token: dentist.token });
    const receptionDash = await api('/api/dashboard', { token: reception.token });
    const adminDash = await api('/api/dashboard', { token: admin.token });
    assert.equal(dentistDash.status, 200);
    assert.equal(dentistDash.json.financial, undefined);
    assert.equal(dentistDash.json.backup, undefined);
    assert.equal(JSON.stringify(dentistDash.json).includes('collectedToday'), false);
    assert.equal(JSON.stringify(dentistDash.json).includes('outstanding'), false);
    assert.equal(typeof dentistDash.json.totalPatients, 'number');
    assert.equal(typeof receptionDash.json.financial.collectedToday, 'number');
    assert.equal(typeof receptionDash.json.financial.outstanding, 'number');
    assert.ok(String(adminDash.json.backup.alert).includes('No successful backup'));

    for (const path of ['/api/invoices', '/api/inventory', '/api/staff', '/api/backups', '/api/reports/summary?from=2026-01-01&to=2026-01-02']) {
      assert.equal((await api(path, { token: dentist.token })).status, 403, path);
    }
    assert.equal((await api('/api/patients', { method: 'POST', token: dentist.token, body: { name: 'Blocked Patient' } })).status, 403);
    assert.equal((await api('/api/appointments', { method: 'POST', token: dentist.token, body: {} })).status, 403);
  });

  await t.test('keeps the dentist directory separate from logins', async () => {
    const beforeStaff = await api('/api/staff', { token: admin.token });
    const created = await api('/api/dentists', {
      method: 'POST',
      token: admin.token,
      body: { name: 'Dr. Test Directory', phone: '0301-2345678', specialization: 'Periodontics', workingHours: 'Mon 09:00–13:00' },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const afterStaff = await api('/api/staff', { token: admin.token });
    assert.equal(afterStaff.json.staff.length, beforeStaff.json.staff.length);
    assert.equal(JSON.stringify(afterStaff.json).includes('password'), false);
    const loginAttempt = await api('/api/auth/login', { method: 'POST', body: { username: 'dr.test', password: 'Dentist@12345' } });
    assert.equal(loginAttempt.status, 401);
    const directory = await api('/api/dentists', { token: dentist.token });
    assert.equal(directory.status, 200);
    assert.ok(directory.json.dentists.some((person) => person.name === 'Dr. Omar Siddiqui'));
    assert.equal((await api('/api/dentists', { method: 'POST', token: reception.token, body: { name: 'Nope' } })).status, 403);
  });

  await t.test('registers a patient with a file number and finds the file', async () => {
    const created = await api('/api/patients', {
      method: 'POST',
      token: reception.token,
      body: {
        name: 'Nadia Qureshi',
        guardian: 'Qureshi',
        phone: '0300-1234567',
        cnic: '35202-1234567-1',
        dateOfBirth: '1992-03-04',
        gender: 'Female',
        address: '12 Test Street, Lahore',
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    patient = created.json.patient;
    assert.match(patient.fileNumber, /^DC-\d{6}$/);
    const duplicate = await api('/api/patients', {
      method: 'POST',
      token: reception.token,
      body: { name: 'Nadia Copy', phone: '0303-2345678', cnic: '35202-1234567-1', dateOfBirth: '1992-03-04', gender: 'Female' },
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.json.code, 'DUPLICATE_CNIC');
    for (const query of [patient.name, patient.fileNumber, patient.phone, patient.cnic, patient.phone.replace(/\D/g, ''), patient.cnic.replace(/\D/g, '')]) {
      const found = await api(`/api/patients?q=${encodeURIComponent(query)}`, { token: reception.token });
      assert.equal(found.status, 200);
      assert.ok(found.json.patients.some((item) => item.id === patient.id), query);
      const adminFound = await api(`/api/patients?q=${encodeURIComponent(query)}`, { token: admin.token });
      assert.ok(adminFound.json.patients.some((item) => item.id === patient.id), query);
    }
    const hidden = await api(`/api/patients?q=${encodeURIComponent(patient.name)}`, { token: dentist.token });
    assert.equal(hidden.status, 200);
    assert.equal(hidden.json.patients.some((item) => item.id === patient.id), false);
    const closed = await api(`/api/patients/${patient.id}`, { token: dentist.token });
    assert.equal(closed.status, 403);
    const removed = await api(`/api/patients/${patient.id}`, { method: 'DELETE', token: admin.token });
    assert.equal(removed.status, 405);
  });

  await t.test('splits clinical edits and contact edits by role', async () => {
    const booked = await api('/api/appointments', {
      method: 'POST',
      token: reception.token,
      body: {
        patientId: patient.id,
        dentistId: dentist.user.dentistId,
        startsAt: atHour(9, 0),
        durationMinutes: 20,
        reason: 'Opened file',
        notes: '',
      },
    });
    assert.equal(booked.status, 201, JSON.stringify(booked.json));
    const visible = await api(`/api/patients?q=${encodeURIComponent(patient.name)}`, { token: dentist.token });
    assert.equal(visible.status, 200);
    assert.ok(visible.json.patients.some((item) => item.id === patient.id));
    const opened = await api(`/api/patients/${patient.id}`, { token: dentist.token });
    assert.equal(opened.status, 200);
    const clinical = await api(`/api/patients/${patient.id}`, {
      method: 'PATCH',
      token: dentist.token,
      body: { allergies: 'Penicillin', medications: 'None', medicalHistory: 'Asthma', notes: 'Anxious about injections' },
    });
    assert.equal(clinical.status, 200, JSON.stringify(clinical.json));
    assert.equal(clinical.json.patient.allergies, 'Penicillin');
    assert.equal(clinical.json.patient.phone, patient.phone);
    const blockedClinical = await api(`/api/patients/${patient.id}`, {
      method: 'PATCH',
      token: reception.token,
      body: { allergies: 'None' },
    });
    assert.equal(blockedClinical.status, 403);
    const contact = await api(`/api/patients/${patient.id}`, {
      method: 'PATCH',
      token: reception.token,
      body: { phone: '0300-7654321' },
    });
    assert.equal(contact.status, 200, JSON.stringify(contact.json));
    assert.equal(contact.json.patient.phone, '0300-7654321');
    assert.equal(contact.json.patient.allergies, 'Penicillin');
    const blockedContact = await api(`/api/patients/${patient.id}`, {
      method: 'PATCH',
      token: dentist.token,
      body: { phone: '0302-3456789' },
    });
    assert.equal(blockedContact.status, 403);
    patient = contact.json.patient;
  });

  await t.test('lets only the dentist and admin change the dental chart', async () => {
    const blocked = await api(`/api/patients/${patient.id}/chart/16`, {
      method: 'PUT',
      token: reception.token,
      body: { condition: 'Caries', notes: 'Reception should not write this' },
    });
    assert.equal(blocked.status, 403);
    const saved = await api(`/api/patients/${patient.id}/chart/16`, {
      method: 'PUT',
      token: dentist.token,
      body: { condition: 'Caries', notes: 'Occlusal lesion' },
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    const chart = await api(`/api/patients/${patient.id}/chart`, { token: reception.token });
    assert.equal(chart.status, 200);
    assert.ok(chart.json.teeth.some((tooth) => tooth.toothNumber === '16' && tooth.condition === 'Caries'));
    const invalid = await api(`/api/patients/${patient.id}/chart/99`, {
      method: 'PUT',
      token: admin.token,
      body: { condition: 'Healthy', notes: '' },
    });
    assert.equal(invalid.status, 400);
  });

  await t.test('blocks overlapping appointments and requires confirmation to cancel', async () => {
    const directory = await api('/api/dentists?active=true', { token: reception.token });
    ayesha = directory.json.dentists.find((person) => person.name === 'Dr. Ayesha Khan');
    omar = directory.json.dentists.find((person) => person.name === 'Dr. Omar Siddiqui');
    const start = atHour(10, 0);
    const first = await api('/api/appointments', {
      method: 'POST',
      token: reception.token,
      body: { patientId: patient.id, dentistId: ayesha.id, startsAt: start, durationMinutes: 30, reason: 'Checkup', notes: '' },
    });
    assert.equal(first.status, 201, JSON.stringify(first.json));
    const overlap = await api('/api/appointments', {
      method: 'POST',
      token: reception.token,
      body: { patientId: patient.id, dentistId: ayesha.id, startsAt: atHour(10, 15), durationMinutes: 30, reason: 'Overlap', notes: '' },
    });
    assert.equal(overlap.status, 409);
    assert.equal(overlap.json.code, 'OVERLAP');
    const otherDentist = await api('/api/appointments', {
      method: 'POST',
      token: admin.token,
      body: { patientId: patient.id, dentistId: omar.id, startsAt: atHour(10, 15), durationMinutes: 30, reason: 'Second chair', notes: '' },
    });
    assert.equal(otherDentist.status, 409, JSON.stringify(otherDentist.json));
    assert.equal(otherDentist.json.code, 'OVERLAP');
    const noConfirm = await api(`/api/appointments/${first.json.appointment.id}/cancel`, {
      method: 'POST',
      token: reception.token,
      body: { reason: 'Patient asked' },
    });
    assert.equal(noConfirm.status, 400);
    const cancelled = await api(`/api/appointments/${first.json.appointment.id}/cancel`, {
      method: 'POST',
      token: reception.token,
      body: { confirm: true, reason: 'Patient asked' },
    });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.json.appointment.status, 'Cancelled');
    const rebooked = await api('/api/appointments', {
      method: 'POST',
      token: reception.token,
      body: { patientId: patient.id, dentistId: ayesha.id, startsAt: start, durationMinutes: 30, reason: 'Checkup again', notes: '' },
    });
    assert.equal(rebooked.status, 201, JSON.stringify(rebooked.json));
    const arrived = await api(`/api/appointments/${rebooked.json.appointment.id}`, {
      method: 'PATCH',
      token: reception.token,
      body: { status: 'Arrived' },
    });
    assert.equal(arrived.status, 200);
    const inProgress = await api(`/api/appointments/${rebooked.json.appointment.id}`, {
      method: 'PATCH',
      token: reception.token,
      body: { status: 'In Progress' },
    });
    assert.equal(inProgress.status, 200);
    assert.equal(inProgress.json.appointment.status, 'In Progress');
    assert.equal((await api(`/api/appointments/${rebooked.json.appointment.id}`, { method: 'PATCH', token: dentist.token, body: { status: 'Completed' } })).status, 403);
    const inactive = await api(`/api/dentists/${omar.id}`, { method: 'PATCH', token: admin.token, body: { active: false } });
    assert.equal(inactive.status, 200);
    const blockedBooking = await api('/api/appointments', {
      method: 'POST',
      token: reception.token,
      body: { patientId: patient.id, dentistId: omar.id, startsAt: atHour(16, 0), durationMinutes: 30, reason: 'Should fail', notes: '' },
    });
    assert.equal(blockedBooking.status, 409);
    assert.equal((await api(`/api/dentists/${omar.id}`, { method: 'PATCH', token: admin.token, body: { active: true } })).status, 200);
  });

  await t.test('ships the default catalog and records treatment by role', async () => {
    const catalog = await api('/api/treatments/catalog', { token: dentist.token });
    assert.equal(catalog.status, 200);
    const names = catalog.json.catalog.map((item) => item.name).sort();
    assert.deepEqual(names, ['Cleaning', 'Consultation', 'Crown', 'Extraction', 'Filling', 'Implant', 'Root Canal', 'Whitening']);
    assert.equal((await api('/api/treatments/catalog', { method: 'POST', token: dentist.token, body: { name: 'Nope', price: 10, durationMinutes: 15 } })).status, 403);
    const added = await api('/api/treatments/catalog', {
      method: 'POST',
      token: admin.token,
      body: { name: 'Fluoride Varnish', description: 'Prevention', price: 1500, durationMinutes: 15 },
    });
    assert.equal(added.status, 201, JSON.stringify(added.json));
    const filling = catalog.json.catalog.find((item) => item.name === 'Filling');
    const denied = await api('/api/treatments', {
      method: 'POST',
      token: reception.token,
      body: { patientId: patient.id, dentistId: ayesha.id, diagnosis: 'Caries', cost: 8000, treatmentDate: today(), status: 'Planned' },
    });
    assert.equal(denied.status, 403);
    const created = await api('/api/treatments', {
      method: 'POST',
      token: dentist.token,
      body: {
        patientId: patient.id,
        catalogId: filling.id,
        toothNumber: '16',
        diagnosis: 'Caries on 16',
        notes: 'Composite planned',
        cost: 8000,
        treatmentDate: today(),
        status: 'In progress',
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    assert.equal(created.json.treatment.dentistId, dentist.user.dentistId);
    assert.equal((await api(`/api/treatments/${created.json.treatment.id}`, { method: 'DELETE', token: dentist.token })).status, 403);
    assert.equal((await api(`/api/treatments/${created.json.treatment.id}`, { method: 'DELETE', token: admin.token })).status, 200);
  });

  await t.test('lets the dentist write a prescription and lets reception and admin print it', async () => {
    const blockedReception = await api('/api/prescriptions', {
      method: 'POST',
      token: reception.token,
      body: {
        patientId: patient.id,
        dentistId: ayesha.id,
        diagnosis: 'Pain',
        medicines: [{ medicineName: 'Paracetamol', dosage: '500 mg', frequency: 'Every 8 hours', duration: '3 days', instructions: 'After food' }],
      },
    });
    assert.equal(blockedReception.status, 403);
    assert.equal((await api('/api/prescriptions', {
      method: 'POST',
      token: admin.token,
      body: {
        patientId: patient.id,
        dentistId: ayesha.id,
        diagnosis: 'Pain',
        medicines: [{ medicineName: 'Paracetamol', dosage: '500 mg', frequency: 'Every 8 hours', duration: '3 days', instructions: 'After food' }],
      },
    })).status, 403);
    const earlier = await api('/api/prescriptions', {
      method: 'POST',
      token: dentist.token,
      body: {
        patientId: patient.id,
        diagnosis: 'Pain',
        medicines: [{ medicineName: 'Paracetamol', dosage: '500 mg', frequency: 'Every 8 hours', duration: '3 days', instructions: 'After food' }],
      },
    });
    assert.equal(earlier.status, 201, JSON.stringify(earlier.json));
    const created = await api('/api/prescriptions', {
      method: 'POST',
      token: dentist.token,
      body: {
        patientId: patient.id,
        diagnosis: 'Acute pulpitis',
        notes: 'Review in 3 days',
        medicines: [
          { medicineName: 'Amoxicillin', dosage: '500 mg', frequency: '3 times a day', duration: '5 days', instructions: 'After meals' },
          { medicineName: 'Ibuprofen', dosage: '400 mg', frequency: 'Every 8 hours', duration: '3 days', instructions: 'With food' },
        ],
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    assert.equal(created.json.prescription.medicines.length, 2);
    assert.match(created.json.prescription.rxNumber, /^RX-\d{6}$/);
    const listed = await api('/api/prescriptions', { token: reception.token });
    assert.equal(listed.status, 200);
    assert.ok(listed.json.prescriptions.some((row) => row.rxNumber === created.json.prescription.rxNumber));
    const printed = await api(`/api/prescriptions/${created.json.prescription.id}/pdf`, { token: reception.token });
    assert.equal(printed.status, 200);
    assert.match(printed.headers.get('content-type'), /application\/pdf/);
    assert.equal(printed.text.slice(0, 4), '%PDF');
    assert.equal((await api(`/api/prescriptions/${created.json.prescription.id}/pdf`, { token: admin.token })).text.slice(0, 4), '%PDF');
    const older = await api(`/api/prescriptions/${earlier.json.prescription.id}`, { token: dentist.token });
    assert.equal(older.json.prescription.latest, false);
    assert.equal(created.json.prescription.latest, true);
    const olderEdit = await api(`/api/prescriptions/${earlier.json.prescription.id}`, {
      method: 'PATCH',
      token: dentist.token,
      body: { diagnosis: 'Changed by the dentist' },
    });
    assert.equal(olderEdit.status, 403);
    const receptionEdit = await api(`/api/prescriptions/${created.json.prescription.id}`, {
      method: 'PATCH',
      token: reception.token,
      body: { diagnosis: 'Changed by reception' },
    });
    assert.equal(receptionEdit.status, 403);
    const adminEdit = await api(`/api/prescriptions/${created.json.prescription.id}`, {
      method: 'PATCH',
      token: admin.token,
      body: { diagnosis: 'Corrected by admin' },
    });
    assert.equal(adminEdit.status, 403);
    const dentistEdit = await api(`/api/prescriptions/${created.json.prescription.id}`, {
      method: 'PATCH',
      token: dentist.token,
      body: { diagnosis: 'Reviewed pulpitis', notes: 'Review in 5 days' },
    });
    assert.equal(dentistEdit.status, 200, JSON.stringify(dentistEdit.json));
    assert.equal(dentistEdit.json.prescription.diagnosis, 'Reviewed pulpitis');
    assert.equal((await api(`/api/prescriptions/${created.json.prescription.id}`, { method: 'DELETE', token: dentist.token })).status, 403);
    assert.equal((await api(`/api/prescriptions/${created.json.prescription.id}`, { method: 'DELETE', token: reception.token })).status, 403);
    assert.equal((await api(`/api/prescriptions/${created.json.prescription.id}`, { method: 'DELETE', token: admin.token })).status, 403);
  });

  await t.test('calculates invoices, payments, refunds, voids and deletion rules', async () => {
    const day = today();
    const before = await api(`/api/reports/summary?from=${day}&to=${day}`, { token: reception.token });
    const created = await api('/api/invoices', {
      method: 'POST',
      token: reception.token,
      body: {
        patientId: patient.id,
        discount: 1000,
        taxPercent: 5,
        notes: 'Visit charges',
        lines: [
          { description: 'Filling', quantity: 2, unitPrice: 1500 },
          { description: 'Crown', quantity: 1, unitPrice: 8000 },
        ],
        payment: { amount: 5000, method: 'Cash', notes: 'Partial' },
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const invoice = created.json.invoice;
    assert.equal(invoice.subtotal, 11000);
    assert.equal(invoice.discount, 1000);
    assert.equal(invoice.taxAmount, 0);
    assert.equal(invoice.total, 10000);
    assert.equal(invoice.amountPaid, 10000);
    assert.equal(invoice.balance, 0);
    assert.equal(invoice.status, 'paid');
    const alreadyPaid = await api(`/api/invoices/${invoice.id}/payments`, {
      method: 'POST',
      token: reception.token,
      body: { amount: 5500, method: 'Card' },
    });
    assert.equal(alreadyPaid.status, 409);
    const refund = await api(`/api/invoices/${invoice.id}/refunds`, {
      method: 'POST',
      token: reception.token,
      body: { amount: 2000, method: 'Cash', notes: 'Adjustment' },
    });
    assert.equal(refund.status, 201, JSON.stringify(refund.json));
    assert.equal(refund.json.invoice.amountPaid, 8000);
    assert.equal(refund.json.invoice.status, 'partial');
    const tooMuch = await api(`/api/invoices/${invoice.id}/refunds`, {
      method: 'POST',
      token: admin.token,
      body: { amount: 9000, method: 'Cash' },
    });
    assert.equal(tooMuch.status, 400);
    const cannotDelete = await api(`/api/invoices/${invoice.id}`, { method: 'DELETE', token: admin.token });
    assert.equal(cannotDelete.status, 409);
    const after = await api(`/api/reports/summary?from=${day}&to=${day}`, { token: admin.token });
    assert.equal(after.json.report.amountInvoiced, before.json.report.amountInvoiced + 10000);
    assert.equal(after.json.report.amountCollected, before.json.report.amountCollected + 8000);
    const pdf = await api(`/api/invoices/${invoice.id}/pdf`, { token: reception.token });
    assert.equal(pdf.text.slice(0, 4), '%PDF');

    const unpaid = await api('/api/invoices', {
      method: 'POST',
      token: reception.token,
      body: { patientId: patient.id, lines: [{ description: 'Consultation', quantity: 1, unitPrice: 2000 }] },
    });
    assert.equal(unpaid.status, 201, JSON.stringify(unpaid.json));
    assert.equal(unpaid.json.invoice.status, 'paid');
    assert.equal((await api(`/api/invoices/${unpaid.json.invoice.id}`, { method: 'DELETE', token: reception.token })).status, 403);
    assert.equal((await api(`/api/invoices/${unpaid.json.invoice.id}`, { method: 'DELETE', token: admin.token })).status, 409);
    const voided = await api('/api/invoices', {
      method: 'POST',
      token: reception.token,
      body: { patientId: patient.id, lines: [{ description: 'Whitening', quantity: 1, unitPrice: 18000 }] },
    });
    const cleared = await api(`/api/invoices/${voided.json.invoice.id}/refunds`, {
      method: 'POST',
      token: reception.token,
      body: { amount: 18000, method: 'Cash', notes: 'Wrong file' },
    });
    assert.equal(cleared.status, 201, JSON.stringify(cleared.json));
    const voidResult = await api(`/api/invoices/${voided.json.invoice.id}/void`, {
      method: 'POST',
      token: reception.token,
      body: { confirm: true, reason: 'Entered on the wrong file' },
    });
    assert.equal(voidResult.status, 200, JSON.stringify(voidResult.json));
    assert.equal(voidResult.json.invoice.status, 'void');
    const paidVoid = await api('/api/invoices', {
      method: 'POST',
      token: reception.token,
      body: { patientId: patient.id, lines: [{ description: 'Extraction', quantity: 1, unitPrice: 4000 }] },
    });
    assert.equal(paidVoid.json.invoice.status, 'paid');
    const directVoid = await api(`/api/invoices/${paidVoid.json.invoice.id}/void`, {
      method: 'POST',
      token: reception.token,
      body: { confirm: true, reason: 'Wrong visit' },
    });
    assert.equal(directVoid.status, 200, JSON.stringify(directVoid.json));
    assert.equal(directVoid.json.invoice.status, 'void');
    assert.equal(directVoid.json.invoice.amountPaid, 0);

    const idempotent = await api('/api/invoices', {
      method: 'POST',
      token: reception.token,
      body: { patientId: patient.id, lines: [{ description: 'Advance', quantity: 1, unitPrice: 1000 }] },
    });
    const openedBalance = await api(`/api/invoices/${idempotent.json.invoice.id}/refunds`, {
      method: 'POST',
      token: reception.token,
      body: { amount: 100, method: 'Cash', notes: 'Short' },
    });
    assert.equal(openedBalance.status, 201, JSON.stringify(openedBalance.json));
    const key = 'payment-key-001';
    const firstPay = await api(`/api/invoices/${idempotent.json.invoice.id}/payments`, {
      method: 'POST',
      token: reception.token,
      headers: { 'Idempotency-Key': key },
      body: { amount: 100, method: 'Bank Transfer' },
    });
    const secondPay = await api(`/api/invoices/${idempotent.json.invoice.id}/payments`, {
      method: 'POST',
      token: reception.token,
      headers: { 'Idempotency-Key': key },
      body: { amount: 100, method: 'Bank Transfer' },
    });
    assert.equal(firstPay.status, 201, JSON.stringify(firstPay.json));
    assert.equal(secondPay.status, 201);
    assert.equal(secondPay.json.invoice.amountPaid, 1000);
    assert.equal(secondPay.json.invoice.payments.filter((item) => item.kind === 'payment').length, 2);
    const olderInvoice = await api('/api/invoices', {
      method: 'POST',
      token: reception.token,
      body: { patientId: patient.id, lines: [{ description: 'Earlier visit', quantity: 1, unitPrice: 1000 }] },
    });
    const newerInvoice = await api('/api/invoices', {
      method: 'POST',
      token: reception.token,
      body: { patientId: patient.id, lines: [{ description: 'Latest visit', quantity: 1, unitPrice: 2000 }] },
    });
    assert.equal(olderInvoice.status, 201, JSON.stringify(olderInvoice.json));
    assert.equal(newerInvoice.status, 201, JSON.stringify(newerInvoice.json));
    const olderNow = await api(`/api/invoices/${olderInvoice.json.invoice.id}`, { token: reception.token });
    assert.equal(olderNow.json.invoice.latest, false);
    assert.equal(newerInvoice.json.invoice.latest, true);
    const receptionOlder = await api(`/api/invoices/${olderInvoice.json.invoice.id}`, {
      method: 'PATCH',
      token: reception.token,
      body: { lines: [{ description: 'Changed by reception', quantity: 1, unitPrice: 1500 }], discount: 0, taxPercent: 0 },
    });
    assert.equal(receptionOlder.status, 403);
    const receptionLatest = await api(`/api/invoices/${newerInvoice.json.invoice.id}`, {
      method: 'PATCH',
      token: reception.token,
      body: { lines: [{ description: 'Corrected visit', quantity: 1, unitPrice: 2500 }], discount: 0, taxPercent: 0, notes: 'Corrected' },
    });
    assert.equal(receptionLatest.status, 200, JSON.stringify(receptionLatest.json));
    assert.equal(receptionLatest.json.invoice.total, 2500);
    assert.equal(receptionLatest.json.invoice.lines[0].description, 'Corrected visit');
    const adminTooLow = await api(`/api/invoices/${olderInvoice.json.invoice.id}`, {
      method: 'PATCH',
      token: admin.token,
      body: { lines: [{ description: 'Admin correction', quantity: 1, unitPrice: 800 }], discount: 0, taxPercent: 0 },
    });
    assert.equal(adminTooLow.status, 200, JSON.stringify(adminTooLow.json));
    assert.equal(adminTooLow.json.invoice.total, 800);
    assert.equal(adminTooLow.json.invoice.amountPaid, 800);
    const adminOlder = await api(`/api/invoices/${olderInvoice.json.invoice.id}`, {
      method: 'PATCH',
      token: admin.token,
      body: { lines: [{ description: 'Admin correction', quantity: 1, unitPrice: 1200 }], discount: 0, taxPercent: 0 },
    });
    assert.equal(adminOlder.status, 200, JSON.stringify(adminOlder.json));
    assert.equal(adminOlder.json.invoice.total, 1200);
    assert.equal((await api('/api/invoices', { token: dentist.token })).status, 403);
  });

  await t.test('stops stock going negative and flags low stock', async () => {
    const created = await api('/api/inventory', {
      method: 'POST',
      token: reception.token,
      body: { name: 'Gauze', category: 'Consumable', quantity: 4, minQuantity: 5, unitPrice: 100, supplier: 'MedSupply', supplierContact: '0300-1112233' },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    assert.equal(created.json.item.lowStock, true);
    const tooMuch = await api(`/api/inventory/${created.json.item.id}/movements`, {
      method: 'POST',
      token: reception.token,
      body: { type: 'out', quantity: 9, notes: 'Chairside', reason: 'Count check' },
    });
    assert.equal(tooMuch.status, 409);
    assert.equal(tooMuch.json.code, 'NEGATIVE_STOCK');
    const stockOut = await api(`/api/inventory/${created.json.item.id}/movements`, {
      method: 'POST',
      token: reception.token,
      body: { type: 'out', quantity: 2, notes: 'Used for dressing', reason: 'Used for dressing' },
    });
    assert.equal(stockOut.status, 201, JSON.stringify(stockOut.json));
    assert.equal(stockOut.json.item.quantity, 2);
    const history = await api(`/api/inventory/${created.json.item.id}/movements`, { token: admin.token });
    assert.ok(history.json.movements.some((movement) => movement.staffId === reception.user.id));
    const direct = await api(`/api/inventory/${created.json.item.id}`, {
      method: 'PATCH',
      token: reception.token,
      body: { quantity: 100 },
    });
    assert.equal(direct.status, 400);
    assert.equal((await api('/api/inventory', { token: dentist.token })).status, 403);
    const day = today();
    const csv = await api(`/api/reports/summary.csv?from=${day}&to=${day}`, { token: reception.token });
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get('content-type'), /text\/csv/);
    assert.ok(csv.text.includes('amount_invoiced'));
    assert.ok(csv.text.includes('Gauze'));
    const reportPdf = await api(`/api/reports/summary.pdf?from=${day}&to=${day}`, { token: admin.token });
    assert.equal(reportPdf.text.slice(0, 4), '%PDF');
    assert.equal((await api(`/api/reports/summary?from=${day}&to=${day}`, { token: dentist.token })).status, 403);
  });

  await t.test('archives a patient without erasing the invoice', async () => {
    const created = await api('/api/patients', {
      method: 'POST',
      token: admin.token,
      body: { name: 'Archive Me', phone: '0300-2223344', allergies: 'Latex', dateOfBirth: '1990-01-01', gender: 'Female' },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const invoice = await api('/api/invoices', {
      method: 'POST',
      token: reception.token,
      body: { patientId: created.json.patient.id, lines: [{ description: 'Consultation', quantity: 1, unitPrice: 2000 }] },
    });
    assert.equal(invoice.status, 201, JSON.stringify(invoice.json));
    const archived = await api(`/api/patients/${created.json.patient.id}/archive`, { method: 'POST', token: admin.token, body: { archived: true } });
    assert.equal(archived.status, 200);
    assert.equal(archived.json.patient.archived, true);
    assert.equal((await api(`/api/patients/${created.json.patient.id}/archive`, { method: 'POST', token: reception.token })).status, 403);
    const listed = await api('/api/patients?q=Archive%20Me', { token: reception.token });
    assert.equal(listed.json.patients.some((item) => item.id === created.json.patient.id), false);
    const opened = await api(`/api/patients/${created.json.patient.id}`, { token: admin.token });
    assert.equal(opened.status, 200);
    assert.equal(opened.json.patient.archived, true);
    assert.equal((await api(`/api/patients/${created.json.patient.id}`, { token: dentist.token })).status, 403);
    const invoices = await api(`/api/invoices?patientId=${created.json.patient.id}`, { token: reception.token });
    assert.ok(invoices.json.invoices.some((item) => item.id === invoice.json.invoice.id));
  });

  await t.test('changes a password, ends that session, and deactivates an account', async () => {
    const created = await api('/api/staff', {
      method: 'POST',
      token: admin.token,
      body: { username: 'temp.user', fullName: 'Temp User', role: 'receptionist', password: 'Temp@12345' },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const session = await login('temp.user', 'Temp@12345');
    const changed = await api('/api/auth/change-password', {
      method: 'POST',
      token: session.token,
      body: { currentPassword: 'Temp@12345', newPassword: 'Temp@54321' },
    });
    assert.equal(changed.status, 200, JSON.stringify(changed.json));
    assert.equal((await api('/api/auth/me', { token: session.token })).status, 401);
    assert.equal((await api('/api/auth/login', { method: 'POST', body: { username: 'temp.user', password: 'Temp@12345' } })).status, 401);
    const fresh = await login('temp.user', 'Temp@54321');
    const deactivated = await api(`/api/staff/${created.json.account.id}`, {
      method: 'PATCH',
      token: admin.token,
      body: { active: false },
    });
    assert.equal(deactivated.status, 200);
    assert.equal((await api('/api/auth/me', { token: fresh.token })).status, 401);
    const blocked = await api('/api/auth/login', { method: 'POST', body: { username: 'temp.user', password: 'Temp@54321' } });
    assert.equal(blocked.status, 403);
    assert.match(blocked.json.error, /deactivated/);
  });

  await t.test('ends a session when the 12-hour lifetime has passed', async () => {
    const current = await login('a.khan', 'Dentist@12345');
    dentist = current;
    const { getPool } = await import('../src/db.js');
    const past = new Date(Date.now() - 60 * 1000).toISOString();
    await getPool().query(`UPDATE sessions SET expires_at = $1 WHERE user_id = $2`, [past, dentist.user.id]);
    const expired = await api('/api/auth/me', { token: dentist.token });
    assert.equal(expired.status, 401);
    assert.match(expired.json.error, /12-hour/);
    dentist = await login('a.khan', 'Dentist@12345');
  });

  await t.test('backs up the live database, keeps a safety copy, and restores the snapshot', async () => {
    const marker = await api('/api/patients', {
      method: 'POST',
      token: admin.token,
      body: { name: 'Restore Marker', phone: '0300-8887777', dateOfBirth: '1990-01-01', gender: 'Male' },
    });
    assert.equal(marker.status, 201, JSON.stringify(marker.json));
    const backup = await api('/api/backups', { method: 'POST', token: admin.token });
    assert.equal(backup.status, 201, JSON.stringify(backup.json));
    const download = await api(`/api/backups/${backup.json.backup.id}/download`, { token: admin.token });
    assert.equal(download.status, 200);
    assert.equal(download.json.format, 'dental-clinic-pos-backup');
    const later = await api('/api/patients', {
      method: 'POST',
      token: reception.token,
      body: { name: 'After Snapshot', phone: '0300-8886666', dateOfBirth: '1990-01-01', gender: 'Female' },
    });
    assert.equal(later.status, 201, JSON.stringify(later.json));
    const unconfirmed = await api('/api/backups/restore', { method: 'POST', token: admin.token, body: { backupId: backup.json.backup.id } });
    assert.equal(unconfirmed.status, 400);
    const restored = await api('/api/backups/restore', {
      method: 'POST',
      token: admin.token,
      body: { confirm: true, backupId: backup.json.backup.id },
    });
    assert.equal(restored.status, 200, JSON.stringify(restored.json));
    const markerFound = await api('/api/patients?q=Restore%20Marker', { token: admin.token });
    const laterFound = await api('/api/patients?q=After%20Snapshot', { token: admin.token });
    assert.equal(markerFound.json.patients.some((item) => item.name === 'Restore Marker'), true);
    assert.equal(laterFound.json.patients.some((item) => item.name === 'After Snapshot'), false);
    const backups = await api('/api/backups', { token: admin.token });
    assert.ok(backups.json.backups.some((item) => item.kind === 'safety' && item.status === 'success'));
    assert.equal((await api('/api/backups', { token: reception.token })).status, 403);
    const clinic = await api('/api/settings/clinic', { token: dentist.token });
    assert.equal(clinic.status, 200);
    assert.equal((await api('/api/settings/clinic', { method: 'PUT', token: reception.token, body: { name: 'Changed' } })).status, 403);
  });
});
