import { withTx, getPool } from './db.js';
import { hashPassword } from './passwords.js';

const CATALOG = [
  ['Consultation', 'New or follow-up examination', 2000, 20],
  ['Cleaning', 'Scaling and polishing', 5000, 45],
  ['Filling', 'Composite restoration', 8000, 40],
  ['Root Canal', 'Root canal treatment', 15000, 60],
  ['Extraction', 'Simple extraction', 4000, 30],
  ['Crown', 'Porcelain crown', 25000, 45],
  ['Whitening', 'In-clinic whitening', 18000, 60],
  ['Implant', 'Single implant placement', 80000, 90],
];

function atToday(hours, minutes) {
  const date = new Date();
  date.setHours(hours, minutes, 0, 0);
  return date.toISOString();
}

function dayOffset(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export async function seed({ sample = true } = {}) {
  const blank = sample === 'blank';
  const userCount = await getPool().query(`SELECT COUNT(*)::int AS n FROM users`);
  const createdUsers = userCount.rows[0].n === 0;
  const hashes = createdUsers
    ? await Promise.all(blank
      ? [hashPassword('Admin@12345')]
      : [hashPassword('Admin@12345'), hashPassword('Dentist@12345'), hashPassword('Reception@12345')])
    : [];

  await withTx(async (client) => {
    await client.query(
      `INSERT INTO clinic_settings (id, name, address, phone, email, doctor_name, working_hours, currency, receipt_footer)
       VALUES (1, $1, $2, $3, $4, $5, $6, 'PKR', $7)
       ON CONFLICT (id) DO NOTHING`,
      blank
        ? ['Dental Clinic', '', '', '', '', '', '']
        : [
          'Noor Dental Clinic',
          '18-C, Gulberg III, Lahore',
          '042-35781234',
          'frontdesk@noordental.local',
          'Dr. Ayesha Khan',
          'Mon–Sat 09:00–18:00',
          'Thank you for trusting Noor Dental Clinic. Please retain this receipt.',
        ],
    );

    const dentists = await client.query(`SELECT COUNT(*)::int AS n FROM dentists`);
    if (!blank && dentists.rows[0].n === 0) {
      await client.query(
        `INSERT INTO dentists (name, phone, specialization, working_hours) VALUES
         ('Dr. Ayesha Khan', '0300-1112233', 'Restorative Dentistry', 'Mon–Sat 09:00–17:00'),
         ('Dr. Omar Siddiqui', '0300-4445566', 'Oral Surgery', 'Mon–Fri 11:00–18:00')`,
      );
    }

    const catalog = await client.query(`SELECT COUNT(*)::int AS n FROM treatment_catalog`);
    if (catalog.rows[0].n === 0) {
      for (const [name, description, price, duration] of CATALOG) {
        await client.query(
          `INSERT INTO treatment_catalog (name, description, price, duration_minutes) VALUES ($1, $2, $3, $4)`,
          [name, description, price, duration],
        );
      }
    }

    if (createdUsers && blank) {
      await client.query(
        `INSERT INTO users (username, password_hash, role, full_name, dentist_id) VALUES
         ('admin', $1, 'admin', 'Clinic Admin', NULL)`,
        [hashes[0]],
      );
    } else if (createdUsers) {
      const ayesha = await client.query(`SELECT id FROM dentists WHERE name = 'Dr. Ayesha Khan'`);
      await client.query(
        `INSERT INTO users (username, password_hash, role, full_name, dentist_id) VALUES
         ('admin', $1, 'admin', 'Clinic Admin', NULL),
         ('a.khan', $2, 'dentist', 'Dr. Ayesha Khan', $4),
         ('reception', $3, 'receptionist', 'Sana Reception', NULL)`,
        [...hashes, ayesha.rows[0].id],
      );
    }

    if (blank || !sample) return;
    const patients = await client.query(`SELECT COUNT(*)::int AS n FROM patients`);
    if (patients.rows[0].n > 0) return;

    const ayesha = await client.query(`SELECT id FROM dentists WHERE name = 'Dr. Ayesha Khan'`);
    const omar = await client.query(`SELECT id FROM dentists WHERE name = 'Dr. Omar Siddiqui'`);
    const reception = await client.query(`SELECT id FROM users WHERE username = 'reception'`);
    const dentistUser = await client.query(`SELECT id FROM users WHERE username = 'a.khan'`);
    const filling = await client.query(`SELECT id, price FROM treatment_catalog WHERE name = 'Filling'`);
    const cleaning = await client.query(`SELECT id, price FROM treatment_catalog WHERE name = 'Cleaning'`);
    const ayeshaId = ayesha.rows[0].id;
    const omarId = omar.rows[0].id;
    const receptionId = reception.rows[0].id;
    const dentistUserId = dentistUser.rows[0].id;

    async function addPatient(values) {
      const file = await client.query(`SELECT 'DC-' || LPAD(nextval('patient_file_seq')::text, 6, '0') AS file_number`);
      const inserted = await client.query(
        `INSERT INTO patients (
          file_number, name, guardian, phone, cnic, date_of_birth, gender, address,
          blood_group, allergies, medications, medical_history, notes, created_by, updated_by
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$14) RETURNING id`,
        [file.rows[0].file_number, ...values, receptionId],
      );
      return inserted.rows[0].id;
    }

    const hina = await addPatient(['Hina Malik', 'Malik Riaz', '0300-5123456', '35202-8456123-1', '1994-04-12', 'Female', 'House 12, Block C, Gulberg, Lahore', 'O+', 'Penicillin', 'None', 'No major surgery', 'Prefers morning visits']);
    const bilal = await addPatient(['Bilal Ahmed', '', '0321-6677889', '35201-1122334-5', '1988-01-20', 'Male', 'Flat 4, Model Town, Lahore', 'B+', '', '', '', '']);
    const sara = await addPatient(['Sara Iqbal', 'Iqbal Hussain', '0333-9090909', '35202-9988776-3', '2001-09-02', 'Female', '22-B, DHA Phase 4, Lahore', 'A+', '', '', '', '']);
    await addPatient(['Usman Raza', '', '0301-4455667', '35202-5566778-9', '1979-12-15', 'Male', '9 Garden Town, Lahore', 'AB+', 'Ibuprofen', '', 'Hypertension', '']);

    await client.query(
      `INSERT INTO dental_charts (patient_id, tooth_number, condition, notes, updated_by) VALUES
       ($1, '16', 'Caries', 'Occlusal lesion', $2),
       ($1, '26', 'Filling', 'Composite placed in 2024', $2),
       ($1, '36', 'Root Canal', 'Completed previously', $2)`,
      [hina, dentistUserId],
    );

    await client.query(
      `INSERT INTO appointments (patient_id, dentist_id, starts_at, duration_minutes, reason, notes, status, created_by, updated_by) VALUES
       ($1, $4, $5, 30, 'Tooth pain', 'Upper right molar', 'Scheduled', $8, $8),
       ($2, $4, $6, 45, 'Cleaning', '', 'Confirmed', $8, $8),
       ($3, $7, $9, 30, 'Wisdom tooth review', 'Patient has arrived', 'Arrived', $8, $8)`,
      [hina, bilal, sara, ayeshaId, atToday(9, 30), atToday(11, 0), omarId, receptionId, atToday(14, 0)],
    );

    await client.query(
      `INSERT INTO patient_treatments (
        patient_id, dentist_id, catalog_id, tooth_number, diagnosis, notes, cost, treatment_date, status, created_by, updated_by
      ) VALUES ($1,$2,$3,'16','Caries on 16','Watch occlusion', $4, $5, 'In progress', $6, $6)`,
      [hina, ayeshaId, filling.rows[0].id, filling.rows[0].price, dayOffset(0), dentistUserId],
    );

    const rx = await client.query(`SELECT 'RX-' || LPAD(nextval('rx_number_seq')::text, 6, '0') AS rx_number`);
    const prescription = await client.query(
      `INSERT INTO prescriptions (rx_number, patient_id, dentist_id, diagnosis, notes, created_by)
       VALUES ($1,$2,$3,'Acute pulpitis','Review in 3 days',$4) RETURNING id`,
      [rx.rows[0].rx_number, hina, ayeshaId, dentistUserId],
    );
    await client.query(
      `INSERT INTO prescription_items (prescription_id, medicine_name, dosage, frequency, duration, instructions, sort_order) VALUES
       ($1, 'Amoxicillin', '500 mg', '3 times a day', '5 days', 'After meals', 0),
       ($1, 'Ibuprofen', '400 mg', 'Every 8 hours', '3 days', 'With food', 1)`,
      [prescription.rows[0].id],
    );

    const invoiceNumber = await client.query(`SELECT 'INV-' || LPAD(nextval('invoice_number_seq')::text, 6, '0') AS invoice_number`);
    const invoice = await client.query(
      `INSERT INTO invoices (invoice_number, patient_id, status, subtotal, discount, tax_percent, tax_amount, total, amount_paid, notes, created_by)
       VALUES ($1,$2,'partial',5000,0,0,0,5000,2000,'Advance toward cleaning',$3) RETURNING id`,
      [invoiceNumber.rows[0].invoice_number, bilal, receptionId],
    );
    await client.query(
      `INSERT INTO invoice_lines (invoice_id, catalog_id, description, quantity, unit_price, line_total)
       VALUES ($1,$2,'Cleaning',1,5000,5000)`,
      [invoice.rows[0].id, cleaning.rows[0].id],
    );
    await client.query(
      `INSERT INTO payments (invoice_id, amount, method, kind, notes, recorded_by) VALUES ($1,2000,'Cash','payment','Advance', $2)`,
      [invoice.rows[0].id, receptionId],
    );

    const items = [
      ['Composite Resin A2', 'Consumable', 2, 5, null, 'DentalMart', '042-1112223', 2500],
      ['Lidocaine cartridges', 'Medicine', 20, 10, dayOffset(20), 'City Pharma', '0300-7008009', 180],
      ['Examination gloves', 'Consumable', 3, 10, dayOffset(-1), 'MedSupply', '042-3599001', 950],
      ['Alginate powder', 'Consumable', 8, 2, null, 'DentalMart', '042-1112223', 1400],
    ];
    for (const item of items) {
      const inserted = await client.query(
        `INSERT INTO inventory_items (name, category, quantity, min_quantity, expiry_date, supplier, supplier_contact, unit_price)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, quantity`,
        item,
      );
      await client.query(
        `INSERT INTO inventory_movements (item_id, movement_type, quantity, direction, quantity_after, notes, reason, staff_id)
         VALUES ($1, 'in', $2, 'increase', $2, 'Opening stock', 'Opening stock', $3)`,
        [inserted.rows[0].id, inserted.rows[0].quantity, receptionId],
      );
    }
  });

  return { createdUsers, blank };
}
