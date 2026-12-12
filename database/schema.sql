-- Dental Clinic POS schema for SQLite.
-- The backend is the only application allowed to open this file.

PRAGMA foreign_keys = ON;

CREATE TABLE dentists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  specialization TEXT NOT NULL DEFAULT '',
  working_hours TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (now()),
  updated_at TEXT NOT NULL DEFAULT (now())
);

CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'dentist', 'receptionist')),
  full_name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  dentist_id INTEGER UNIQUE REFERENCES dentists (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (now()),
  updated_at TEXT NOT NULL DEFAULT (now())
);
CREATE UNIQUE INDEX users_username_lower_idx ON users (LOWER(username));

CREATE TABLE sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (now()),
  revoked_at TEXT
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

CREATE TABLE clinic_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  doctor_name TEXT NOT NULL DEFAULT '',
  working_hours TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'PKR',
  receipt_footer TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (now())
);

CREATE TABLE app_sequences (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL,
  is_called INTEGER NOT NULL DEFAULT 0
);
INSERT INTO app_sequences (name, value) VALUES
  ('patient_file_seq', 0),
  ('rx_number_seq', 0),
  ('invoice_number_seq', 0);

CREATE TABLE patients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_number TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  guardian TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  cnic TEXT NOT NULL DEFAULT '',
  date_of_birth TEXT,
  gender TEXT NOT NULL DEFAULT '' CHECK (gender IN ('', 'Male', 'Female', 'Other')),
  address TEXT NOT NULL DEFAULT '',
  blood_group TEXT NOT NULL DEFAULT '',
  allergies TEXT NOT NULL DEFAULT '',
  medications TEXT NOT NULL DEFAULT '',
  medical_history TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  archived INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  created_by INTEGER REFERENCES users (id),
  updated_by INTEGER REFERENCES users (id),
  created_at TEXT NOT NULL DEFAULT (now()),
  updated_at TEXT NOT NULL DEFAULT (now())
);
CREATE INDEX patients_name_idx ON patients (LOWER(name));
CREATE INDEX patients_cnic_idx ON patients (cnic);

CREATE TABLE dental_charts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients (id),
  tooth_number TEXT NOT NULL,
  condition TEXT NOT NULL CHECK (condition IN (
    'Healthy', 'Caries', 'Filling', 'Crown', 'Missing', 'Root Canal', 'Extraction', 'Implant'
  )),
  notes TEXT NOT NULL DEFAULT '',
  updated_by INTEGER REFERENCES users (id),
  updated_at TEXT NOT NULL DEFAULT (now()),
  UNIQUE (patient_id, tooth_number)
);

CREATE TABLE treatment_catalog (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  price REAL NOT NULL CHECK (price >= 0),
  duration_minutes INTEGER NOT NULL DEFAULT 30 CHECK (duration_minutes BETWEEN 5 AND 480),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (now()),
  updated_at TEXT NOT NULL DEFAULT (now())
);

CREATE TABLE appointments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients (id),
  dentist_id INTEGER NOT NULL REFERENCES dentists (id),
  starts_at TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes BETWEEN 5 AND 480),
  reason TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Scheduled' CHECK (status IN (
    'Scheduled', 'Confirmed', 'Arrived', 'In Progress', 'Completed', 'Cancelled', 'No-show'
  )),
  cancel_reason TEXT NOT NULL DEFAULT '',
  catalog_id INTEGER REFERENCES treatment_catalog (id),
  created_by INTEGER REFERENCES users (id),
  updated_by INTEGER REFERENCES users (id),
  created_at TEXT NOT NULL DEFAULT (now()),
  updated_at TEXT NOT NULL DEFAULT (now())
);
CREATE INDEX appointments_dentist_start_idx ON appointments (dentist_id, starts_at);
CREATE INDEX appointments_patient_idx ON appointments (patient_id);

CREATE TABLE appointment_treatments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  appointment_id INTEGER NOT NULL REFERENCES appointments (id) ON DELETE CASCADE,
  catalog_id INTEGER NOT NULL REFERENCES treatment_catalog (id),
  sort_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE (appointment_id, catalog_id)
);
CREATE INDEX appointment_treatments_appointment_idx ON appointment_treatments (appointment_id);

CREATE TABLE patient_treatments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients (id),
  dentist_id INTEGER NOT NULL REFERENCES dentists (id),
  catalog_id INTEGER REFERENCES treatment_catalog (id),
  tooth_number TEXT NOT NULL DEFAULT '',
  diagnosis TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  cost REAL NOT NULL CHECK (cost >= 0),
  treatment_date TEXT NOT NULL DEFAULT (local_date()),
  status TEXT NOT NULL CHECK (status IN ('Planned', 'In progress', 'Completed', 'Cancelled')),
  created_by INTEGER REFERENCES users (id),
  updated_by INTEGER REFERENCES users (id),
  created_at TEXT NOT NULL DEFAULT (now()),
  updated_at TEXT NOT NULL DEFAULT (now())
);
CREATE INDEX treatments_patient_idx ON patient_treatments (patient_id);

CREATE TABLE prescriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rx_number TEXT NOT NULL UNIQUE,
  patient_id INTEGER NOT NULL REFERENCES patients (id),
  dentist_id INTEGER NOT NULL REFERENCES dentists (id),
  diagnosis TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES users (id),
  created_at TEXT NOT NULL DEFAULT (now()),
  updated_at TEXT NOT NULL DEFAULT (now())
);
CREATE INDEX prescriptions_patient_idx ON prescriptions (patient_id);

CREATE TABLE prescription_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prescription_id INTEGER NOT NULL REFERENCES prescriptions (id) ON DELETE CASCADE,
  medicine_name TEXT NOT NULL,
  dosage TEXT NOT NULL,
  frequency TEXT NOT NULL,
  duration TEXT NOT NULL,
  instructions TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_number TEXT NOT NULL UNIQUE,
  patient_id INTEGER NOT NULL REFERENCES patients (id),
  status TEXT NOT NULL CHECK (status IN ('pending', 'partial', 'paid', 'void')),
  subtotal REAL NOT NULL,
  discount REAL NOT NULL DEFAULT 0 CHECK (discount >= 0),
  tax_percent REAL NOT NULL DEFAULT 0 CHECK (tax_percent >= 0),
  tax_amount REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL,
  amount_paid REAL NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  void_reason TEXT NOT NULL DEFAULT '',
  voided_at TEXT,
  voided_by INTEGER REFERENCES users (id),
  created_by INTEGER REFERENCES users (id),
  created_at TEXT NOT NULL DEFAULT (now()),
  updated_at TEXT NOT NULL DEFAULT (now())
);
CREATE INDEX invoices_patient_idx ON invoices (patient_id);

CREATE TABLE invoice_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices (id) ON DELETE CASCADE,
  catalog_id INTEGER REFERENCES treatment_catalog (id),
  treatment_id INTEGER REFERENCES patient_treatments (id),
  description TEXT NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_price REAL NOT NULL CHECK (unit_price >= 0),
  line_total REAL NOT NULL
);

CREATE TABLE payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices (id),
  amount REAL NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL CHECK (method IN ('Cash', 'Card', 'Bank Transfer', 'Other')),
  kind TEXT NOT NULL CHECK (kind IN ('payment', 'refund')),
  notes TEXT NOT NULL DEFAULT '',
  recorded_by INTEGER REFERENCES users (id),
  paid_at TEXT NOT NULL DEFAULT (now()),
  refund_of INTEGER REFERENCES payments (id)
);
CREATE INDEX payments_invoice_idx ON payments (invoice_id);

CREATE TABLE idempotency_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users (id),
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  response_status INTEGER NOT NULL,
  response_body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (now()),
  UNIQUE (user_id, scope, key)
);

CREATE TABLE inventory_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  quantity REAL NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  min_quantity REAL NOT NULL DEFAULT 0 CHECK (min_quantity >= 0),
  expiry_date TEXT,
  supplier TEXT NOT NULL DEFAULT '',
  supplier_contact TEXT NOT NULL DEFAULT '',
  unit_price REAL NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  created_at TEXT NOT NULL DEFAULT (now()),
  updated_at TEXT NOT NULL DEFAULT (now())
);

CREATE TABLE inventory_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES inventory_items (id),
  movement_type TEXT NOT NULL CHECK (movement_type IN ('in', 'out', 'adjustment')),
  quantity REAL NOT NULL CHECK (quantity > 0),
  direction TEXT NOT NULL CHECK (direction IN ('increase', 'decrease')),
  quantity_after REAL NOT NULL CHECK (quantity_after >= 0),
  notes TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  staff_id INTEGER REFERENCES users (id),
  created_at TEXT NOT NULL DEFAULT (now())
);
CREATE INDEX inventory_movements_item_idx ON inventory_movements (item_id, created_at DESC);

CREATE TABLE inventory_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES inventory_items (id) ON DELETE CASCADE,
  quantity REAL NOT NULL CHECK (quantity >= 0),
  expiry_date TEXT,
  received_at TEXT NOT NULL DEFAULT (now())
);
CREATE INDEX inventory_batches_item_idx ON inventory_batches (item_id, received_at);

CREATE TABLE audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER,
  actor_username TEXT NOT NULL DEFAULT '',
  event_type TEXT NOT NULL,
  record_type TEXT NOT NULL DEFAULT '',
  record_id TEXT NOT NULL DEFAULT '',
  success INTEGER NOT NULL DEFAULT 1,
  details TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (now())
);
CREATE INDEX audit_events_created_idx ON audit_events (created_at DESC);

CREATE TABLE backups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  filename TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL CHECK (kind IN ('manual', 'automatic', 'safety')),
  status TEXT NOT NULL CHECK (status IN ('success', 'failed')),
  byte_size INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users (id),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (now())
);
