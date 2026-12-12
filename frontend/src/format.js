export const CONDITIONS = ['Healthy', 'Caries', 'Filling', 'Crown', 'Missing', 'Root Canal', 'Extraction', 'Implant'];
export const TOOTH_COLORS = {
  Healthy: '#1f8a70',
  Caries: '#d64545',
  Filling: '#3b6ea5',
  Crown: '#6b4f1d',
  Missing: '#4b5560',
  'Root Canal': '#7b4b94',
  Extraction: '#8c3f2a',
  Implant: '#2a9d8f',
};
export const UPPER = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28];
export const LOWER = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];
export const APPOINTMENT_STATUSES = ['Scheduled', 'Confirmed', 'Arrived', 'In Progress', 'Completed', 'No-show'];
export const TREATMENT_STATUSES = ['Planned', 'In progress', 'Completed', 'Cancelled'];
export const PAYMENT_METHODS = ['Cash', 'Card', 'Bank Transfer', 'Other'];

const MOBILE_NUMBER = /^(030[0-9]|031[0-8]|032[0-5]|033[0-7]|034[0-9]|0355)\d{7}$/;
// PTCL national dialing codes, without the leading 0. The longest match wins, so 5828 is not read as 58.
const LANDLINE_AREA2 = new Set(['21', '22', '25', '40', '41', '42', '44', '46', '47', '48', '49', '51', '52', '53', '55', '56', '57', '58', '61', '62', '63', '64', '65', '66', '67', '68', '71', '74', '81', '86', '91']);
const LANDLINE_AREA3 = new Set(['232', '233', '235', '238', '242', '243', '244', '297', '298', '453', '454', '457', '459', '542', '543', '544', '546', '547', '574', '604', '606', '608', '722', '723', '726', '822', '823', '824', '825', '826', '828', '829', '832', '833', '835', '837', '838', '843', '844', '847', '848', '852', '853', '855', '856', '922', '923', '924', '925', '926', '927', '928', '932', '937', '938', '939', '942', '943', '944', '945', '946', '963', '965', '966', '969', '992', '995', '996', '997', '998']);
const LANDLINE_AREA4 = new Set(['5811', '5812', '5813', '5814', '5815', '5816', '5817', '5821', '5822', '5823', '5824', '5825', '5826', '5827', '5828']);

function landlineGroup(digits) {
  if (!digits.startsWith('0') || digits.startsWith('03')) return 0;
  if (digits.length >= 5 && LANDLINE_AREA4.has(digits.slice(1, 5))) return 5;
  if (digits.length >= 4 && LANDLINE_AREA3.has(digits.slice(1, 4))) return 4;
  if (digits.length >= 3 && LANDLINE_AREA2.has(digits.slice(1, 3))) return 3;
  return 0;
}

function landlineParts(digits) {
  if (digits.length !== 10 && digits.length !== 11) return null;
  const group = landlineGroup(digits);
  if (!group) return null;
  return { group, subscriber: digits.slice(group) };
}

export function formatPhone(value) {
  const digits = String(value || '').replace(/\D/g, '').slice(0, 11);
  if (!digits.startsWith('0') || digits.startsWith('03')) {
    if (digits.length <= 4) return digits;
    return `${digits.slice(0, 4)}-${digits.slice(4)}`;
  }
  const group = landlineGroup(digits);
  if (!group || digits.length <= group) return digits;
  return `${digits.slice(0, group)}-${digits.slice(group)}`;
}

export function phoneError(value, { required = false } = {}) {
  const digits = String(value || '').replace(/\D/g, '');
  if (!digits) return required ? 'Enter a phone number' : '';
  if (digits.length > 11) return 'This number has too many digits. Use 0300-1234567 or 042-35781234.';
  if (digits.startsWith('03')) {
    if (digits.length !== 11) return 'Enter all 11 digits, such as 0300-1234567';
    if (!MOBILE_NUMBER.test(digits)) return 'Use a mobile prefix such as 0300, 0321, 0333 or 0345';
    if (/^(\d)\1+$/.test(digits.slice(4))) return 'Enter a real number, not a row of the same digit';
    return '';
  }
  if (!digits.startsWith('0')) return 'Start with 03 for a mobile, or an area code such as 042';
  if (digits.length < 10) return 'Enter the full landline, such as 042-35781234';
  const landline = landlineParts(digits);
  if (!landline) return 'Enter a landline with an area code such as 042, 021, 051 or 0992';
  if (landline.subscriber.length < (landline.group >= 5 ? 5 : 6)) return 'Enter the full landline, such as 042-35781234';
  if (/^(\d)\1+$/.test(landline.subscriber)) return 'Enter a real number, not a row of the same digit';
  return '';
}

export function emailError(value) {
  const clean = String(value || '').trim();
  if (!clean) return '';
  if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(clean)) return 'Enter an email like clinic@example.com';
  return '';
}

export function formatClinicName(value) {
  return String(value || '').replace(/[^\p{L}\p{M}\p{N}\s&/'.-]/gu, '').slice(0, 120);
}

export function clinicNameError(value) {
  const clean = String(value || '').trim();
  if (!clean) return 'Clinic name is required';
  if (clean.length > 120) return 'Clinic name is 120 characters at most';
  if (clean.length < 2 || !/\p{L}/u.test(clean)) return 'Clinic name needs letters. Numbers are allowed, as in Clinic 24';
  return '';
}

export function reasonError(value) {
  const clean = String(value || '').trim();
  if (!clean) return '';
  if (clean.length < 3 || !/\p{L}/u.test(clean)) return 'Use a few words, not only numbers or symbols';
  if (clean.length > 300) return 'Use 300 characters or fewer';
  return '';
}

export function wholeNumberInput(value, { max = 100000 } = {}) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  const match = raw.match(/^(\d+)/);
  if (!match) return '';
  return String(Math.min(Number(match[1]), max));
}

export function moneyInput(value, { max = 10000000 } = {}) {
  let raw = String(value ?? '').replace(/[^\d.]/g, '');
  const dot = raw.indexOf('.');
  if (dot !== -1) raw = `${raw.slice(0, dot + 1)}${raw.slice(dot + 1).replace(/\./g, '')}`;
  const [whole, fraction] = raw.split('.');
  const capped = whole ? String(Math.min(Number(whole), max)) : '';
  if (fraction === undefined) return capped;
  return `${capped || '0'}.${fraction.slice(0, 2)}`;
}

export function cnicError(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length !== 13) return 'Enter all 13 digits, such as 35202-1234567-1';
  const region = digits.slice(0, 5);
  const serial = digits.slice(5, 12);
  const repeated = /^(\d)\1+$/;
  if (!/^[1-7]/.test(digits) || repeated.test(digits) || repeated.test(region) || repeated.test(serial)) {
    return 'Enter the CNIC from the identity card, such as 35202-1234567-1';
  }
  return '';
}

export function formatPersonName(value) {
  return String(value || '').replace(/[^\p{L}\p{M}\s.'-]/gu, '').slice(0, 120);
}

export function personNameError(value, { required = false, field = 'Name', max = 120 } = {}) {
  const clean = String(value || '').trim();
  if (!clean) return required ? `${field} is required` : '';
  if (clean.length > max) return `${field} is ${max} characters at most`;
  if (clean.length < 2) return `${field} must be at least 2 characters`;
  if (!/\p{L}/u.test(clean) || /[^\p{L}\p{M}\s.'-]/u.test(clean)) {
    return `${field} can use letters, spaces, apostrophes, periods and hyphens`;
  }
  return '';
}

export function formatTitle(value) {
  return String(value || '').replace(/[^\p{L}\p{M}\s&/'.-]/gu, '').slice(0, 120);
}

export function labeledError(value, { required = false, field = 'Name', max = 120 } = {}) {
  const clean = String(value || '').trim();
  if (!clean) return required ? `${field} is required` : '';
  if (clean.length > max) return `${field} is ${max} characters at most`;
  if (!/\p{L}/u.test(clean)) return `${field} must include letters`;
  return '';
}

export function titleError(value, { required = false, field = 'Specialization', max = 120 } = {}) {
  const clean = String(value || '').trim();
  if (!clean) return required ? `${field} is required` : '';
  if (clean.length > max) return `${field} is ${max} characters at most`;
  if (!/\p{L}/u.test(clean) || /[^\p{L}\p{M}\s&/'.-]/u.test(clean)) {
    return `${field} can use letters, spaces and hyphens`;
  }
  return '';
}

export function formatUsername(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 32);
}

export function usernameError(value) {
  if (!/^[a-z0-9._-]{3,32}$/.test(formatUsername(value))) {
    return 'Use 3 to 32 letters, numbers, dots, underscores or hyphens';
  }
  return '';
}

export function diagnosisError(value) {
  const clean = String(value || '').trim();
  if (clean.length < 3 || !/\p{L}/u.test(clean)) return 'Diagnosis must be at least 3 characters and include a word';
  if (clean.length > 500) return 'Diagnosis must be 500 characters or fewer';
  return '';
}

export const MEDICINE_LIMITS = { medicineName: 120, dosage: 80, frequency: 80, duration: 80, instructions: 300 };

export function medicineProblems(medicine) {
  const problems = {};
  const name = String(medicine?.medicineName || '').trim();
  if (name && (!/\p{L}/u.test(name) || name.length > 120)) problems.medicineName = 'Medicine name must include letters and stay within 120 characters';
  const dosage = String(medicine?.dosage || '').trim();
  if (dosage && !/^\d+(\.\d{1,2})?\s*(mg|mcg|g|ml|iu|units?|tablets?|capsules?|drops?|puffs?|tsp|tbsp|sachets?)$/i.test(dosage)) {
    problems.dosage = 'Dosage needs an amount and a unit, such as 500 mg or 1 tablet';
  }
  const frequency = String(medicine?.frequency || '').trim();
  if (frequency) {
    const abbrev = /^(od|bd|tds|qid|hs|sos|prn|stat)$/i.test(frequency);
    const everyHours = /\bevery\s+\d{1,2}\s+hours?\b/i.test(frequency);
    const timesDaily = /\b(once|twice|thrice|one|two|three|four|\d+)\s+times?\s+(a\s+day|daily)\b/i.test(frequency);
    const daily = /\b(once|twice|thrice)\s+daily\b/i.test(frequency);
    if (!abbrev && !everyHours && !timesDaily && !daily) problems.frequency = 'Frequency should be a schedule such as twice daily, every 8 hours, or BD';
  }
  const duration = String(medicine?.duration || '').trim();
  if (duration && !/^(ongoing|continuous|stat)$/i.test(duration) && !(/\d/.test(duration) && /\b(day|days|week|weeks|month|months|hour|hours)\b/i.test(duration))) {
    problems.duration = 'Duration should include a time, such as 5 days or 1 week';
  }
  const instructions = String(medicine?.instructions || '').trim();
  if (instructions) {
    const words = instructions.split(/\s+/).filter((word) => /\p{L}/u.test(word));
    if (words.length < 2 || instructions.length < 8) problems.instructions = 'Instructions should say how to take it, such as after food';
  }
  return problems;
}

export function medicineError(medicine) {
  const problems = medicineProblems(medicine);
  return problems.medicineName || problems.dosage || problems.frequency || problems.duration || problems.instructions || '';
}

const MEDICINE_KEYS = ['medicineName', 'dosage', 'frequency', 'duration', 'instructions'];

export function prescriptionProblem(form, { requirePatient = false } = {}) {
  if (requirePatient && !form?.patientId) return 'Choose the patient.';
  const diagnosis = String(form?.diagnosis || '').trim();
  if (!diagnosis) return 'Enter a diagnosis.';
  const diagnosisProblem = diagnosisError(form.diagnosis);
  if (diagnosisProblem) return diagnosisProblem;
  const rows = (form?.medicines || []).filter((item) => MEDICINE_KEYS.some((key) => String(item?.[key] || '').trim()));
  if (rows.length === 0) return 'Add at least one medicine.';
  if (rows.some((item) => MEDICINE_KEYS.some((key) => !String(item?.[key] || '').trim()))) {
    return 'Each medicine needs a name, dosage, frequency, duration and instructions.';
  }
  return rows.map(medicineError).find(Boolean) || '';
}

export function earliestBirthdate() {
  const date = new Date();
  date.setFullYear(date.getFullYear() - 120);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function dobError(value, { required = false } = {}) {
  if (!value) return required ? 'Date of birth is required' : '';
  if (value > todayInput()) return 'Date of birth cannot be in the future';
  if (value < earliestBirthdate()) return 'Date of birth is too far in the past';
  return '';
}

export function earliestTreatmentDate() {
  const date = new Date();
  date.setFullYear(date.getFullYear() - 30);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function treatmentDateError(value) {
  if (!value) return 'Treatment date is required';
  if (value > todayInput()) return 'Treatment date cannot be in the future';
  if (value < earliestTreatmentDate()) return 'Treatment date cannot be more than 30 years ago';
  return '';
}

export function blockNumberKey(event, { integer = false } = {}) {
  if (['e', 'E', '+', '-', 'ArrowUp', 'ArrowDown'].includes(event.key) || (integer && event.key === '.')) event.preventDefault();
}

export function minutesError(value) {
  if (value === '' || value == null) return 'Enter a whole number from 5 to 480';
  const minutes = Number(value);
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 480) return 'Use a whole number from 5 to 480 minutes';
  return '';
}

export function positiveQuantityError(value) {
  if (value === '' || value == null) return 'Enter a whole number greater than zero';
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) return 'Quantity must be a whole number greater than zero';
  if (number > 100000) return 'Quantity cannot be more than 100000';
  return '';
}

export function serverAddressError(value) {
  const clean = String(value || '').trim();
  if (!clean) return 'Enter the server address, such as http://192.168.1.20:5000';
  let url;
  try { url = new URL(clean); } catch { return 'Use an address such as http://192.168.1.20:5000'; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'Start the address with http://';
  if (!url.hostname || (url.pathname && url.pathname !== '/')) return 'Use only the server address, such as http://192.168.1.20:5000';
  if (url.port && (Number(url.port) < 1 || Number(url.port) > 65535)) return 'The port must be from 1 to 65535';
  return '';
}

export function passwordError(value) {
  const clean = String(value || '');
  if (!clean) return '';
  if (clean.length < 8 || clean.length > 72) return 'Use 8 to 72 characters';
  if (!/[A-Za-z]/.test(clean) || !/\d/.test(clean)) return 'Include a letter and a number';
  return '';
}

export function passwordMatchError(password, confirm) {
  if (!confirm) return '';
  if (password !== confirm) return 'Type the same password in both boxes';
  return '';
}

export function blockNumberWheel(element) {
  if (!element?.dataset || element.dataset.wheelGuard) return;
  element.dataset.wheelGuard = '1';
  element.addEventListener('wheel', (wheel) => {
    if (document.activeElement !== element) return;
    wheel.preventDefault();
    element.blur();
  }, { passive: false });
}

export function formatCnic(value) {
  const digits = String(value || '').replace(/\D/g, '').slice(0, 13);
  if (digits.length <= 5) return digits;
  if (digits.length <= 12) return `${digits.slice(0, 5)}-${digits.slice(5)}`;
  return `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}`;
}

export function money(value, currency = 'PKR') {
  return `${currency} ${Number(value || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function when(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function timeOnly(value) {
  return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function todayInput() {
  const date = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function nowLocalInput() {
  const date = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${todayInput()}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function displayDate(value) {
  if (!value) return '';
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return String(value);
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function fromLocalInput(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

export function quoteInvoice(lines, discount, taxPercent) {
  const toCents = (value) => Math.round(Number(value || 0) * 100);
  const subtotal = lines.reduce((sum, line) => sum + Math.round(Number(line.quantity || 0) * toCents(line.unitPrice)), 0);
  const discountCents = Math.max(0, toCents(discount));
  const taxable = subtotal - discountCents;
  const taxCents = Math.round((Math.max(taxable, 0) * Number(taxPercent || 0)) / 100);
  return {
    subtotal: subtotal / 100,
    discount: discountCents / 100,
    tax: taxCents / 100,
    total: taxable / 100,
    discountTooHigh: discountCents > subtotal,
  };
}

export function versionLess(left, right) {
  const a = String(left || '').split('.').map(Number);
  const b = String(right || '').split('.').map(Number);
  for (let index = 0; index < 3; index += 1) {
    if ((a[index] || 0) < (b[index] || 0)) return true;
    if ((a[index] || 0) > (b[index] || 0)) return false;
  }
  return false;
}
