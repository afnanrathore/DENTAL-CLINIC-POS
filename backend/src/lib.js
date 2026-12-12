export const APP_VERSION = '1.0.0';
export const MIN_CLIENT_VERSION = '1.0.0';
export const SESSION_HOURS = 12;

export const ROLES = ['admin', 'dentist', 'receptionist'];
export const TOOTH_CONDITIONS = ['Healthy', 'Caries', 'Filling', 'Crown', 'Missing', 'Root Canal', 'Extraction', 'Implant'];
export const APPOINTMENT_STATUSES = ['Scheduled', 'Confirmed', 'Arrived', 'In Progress', 'Completed', 'Cancelled', 'No-show'];
export const ACTIVE_APPOINTMENT_STATUSES = ['Scheduled', 'Confirmed', 'Arrived', 'In Progress', 'Completed'];
export const TREATMENT_STATUSES = ['Planned', 'In progress', 'Completed', 'Cancelled'];
export const PAYMENT_METHODS = ['Cash', 'Card', 'Bank Transfer', 'Other'];
export const BLOOD_GROUPS = ['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'Unknown'];
export const ADMIN_FIELDS = ['name', 'guardian', 'phone', 'cnic', 'dateOfBirth', 'gender', 'address'];
export const CLINICAL_FIELDS = ['bloodGroup', 'allergies', 'medications', 'medicalHistory', 'notes'];

export const FDI_TEETH = [];
for (const quadrant of [1, 2, 3, 4]) {
  for (let position = 1; position <= 8; position += 1) {
    FDI_TEETH.push(`${quadrant}${position}`);
  }
}

export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const route = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

export function text(value, { max = 2000, field = 'Value', required = false, multiline = false } = {}) {
  const raw = String(value ?? '').replace(/\r\n/g, '\n');
  const clean = (multiline ? raw : raw.replace(/\s+/g, ' ')).trim();
  if (required && !clean) throw new HttpError(400, `${field} is required`);
  if (clean.length > max) throw new HttpError(400, `${field} must be ${max} characters or fewer`);
  return clean;
}

export function idParam(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'That record id is not valid');
  return id;
}

export function personName(value, { field = 'Name', required = false, max = 120 } = {}) {
  const clean = text(value, { max, field, required });
  if (!clean) return '';
  if (clean.length < 2) throw new HttpError(400, `${field} must be at least 2 characters`);
  if (!/\p{L}/u.test(clean) || /[^\p{L}\p{M}\s.'-]/u.test(clean)) {
    throw new HttpError(400, `${field} can use letters, spaces, apostrophes, periods and hyphens`);
  }
  return clean;
}

export function titleName(value, { field = 'Specialization', required = false, max = 120 } = {}) {
  const clean = text(value, { max, field, required });
  if (!clean) return '';
  if (!/\p{L}/u.test(clean) || /[^\p{L}\p{M}\s&/'.-]/u.test(clean)) {
    throw new HttpError(400, `${field} can use letters, spaces and hyphens`);
  }
  return clean;
}

export function clinicalPhrase(value, { field = 'Diagnosis', required = true, max = 500, min = 3 } = {}) {
  const clean = text(value, { max, field, required });
  if (!clean) return '';
  if (clean.length < min || !/\p{L}/u.test(clean)) {
    throw new HttpError(400, `${field} must be at least ${min} characters and include a word`);
  }
  return clean;
}

export function clinicName(value) {
  const clean = text(value, { required: true, max: 120, field: 'Clinic name' });
  if (clean.length < 2 || !/\p{L}/u.test(clean) || /[^\p{L}\p{M}\p{N}\s&/'.-]/u.test(clean)) {
    throw new HttpError(400, 'Clinic name can use letters and numbers, such as Clinic 24');
  }
  return clean;
}

export function labeledName(value, { field = 'Name', required = false, max = 120 } = {}) {
  const clean = text(value, { max, field, required });
  if (!clean) return '';
  if (!/\p{L}/u.test(clean)) throw new HttpError(400, `${field} must include letters`);
  return clean;
}

const MOBILE_NUMBER = /^(030[0-9]|031[0-8]|032[0-5]|033[0-7]|034[0-9]|0355)\d{7}$/;
// Keep this list identical to frontend/src/format.js. Longest code wins, so 5828 is not read as 58.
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

export function phoneValue(value, { required = false, max = 20 } = {}) {
  const clean = text(value, { max, field: 'Phone', required });
  if (!clean) return '';
  if (clean.replace(/[0-9-]/g, '') !== '') {
    throw new HttpError(400, 'Enter a mobile such as 0300-1234567 or a landline such as 042-35781234');
  }
  const digits = clean.replace(/\D/g, '');
  if (digits.startsWith('03')) {
    if (digits.length !== 11) throw new HttpError(400, 'Enter an 11-digit mobile number, such as 0300-1234567');
    if (!MOBILE_NUMBER.test(digits)) throw new HttpError(400, 'Use a mobile prefix such as 0300, 0321, 0333 or 0345');
    if (/^(\d)\1+$/.test(digits.slice(4))) throw new HttpError(400, 'Enter a real number, not a row of the same digit');
    return `${digits.slice(0, 4)}-${digits.slice(4)}`;
  }
  const landline = landlineParts(digits);
  if (!landline) throw new HttpError(400, 'Enter a landline with an area code such as 042, 021, 051 or 0992');
  if (landline.subscriber.length < (landline.group >= 5 ? 5 : 6)) throw new HttpError(400, 'Enter the full landline, such as 042-35781234');
  if (/^(\d)\1+$/.test(landline.subscriber)) throw new HttpError(400, 'Enter a real number, not a row of the same digit');
  return `${digits.slice(0, landline.group)}-${digits.slice(landline.group)}`;
}

export function emailValue(value) {
  const clean = text(value || '', { max: 120, field: 'Email' });
  if (!clean) return '';
  if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(clean)) {
    throw new HttpError(400, 'Enter an email like clinic@example.com');
  }
  return clean;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function clockMinutes(value) {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 6 || hours > 23 || (minutes !== 0 && minutes !== 30)) return null;
  if (hours === 23 && minutes !== 0) return null;
  return hours * 60 + minutes;
}

const DAY_LIST = '(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:-(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun))?(?:, (?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:-(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun))?)*';
const HOURS_SEGMENT = new RegExp(`(${DAY_LIST}) (\\d{2}:\\d{2})-(\\d{2}:\\d{2})(?: & (\\d{2}:\\d{2})-(\\d{2}:\\d{2}))?`, 'y');

function readRanges(match) {
  const start = clockMinutes(match[2]);
  const end = clockMinutes(match[3]);
  if (start == null || end == null || end <= start) return null;
  const ranges = [{ start: match[2], end: match[3] }];
  if (!match[4]) return ranges;
  const afternoonStart = clockMinutes(match[4]);
  const afternoonEnd = clockMinutes(match[5]);
  if (afternoonStart == null || afternoonEnd == null || afternoonEnd <= afternoonStart || afternoonStart < end) return null;
  ranges.push({ start: match[4], end: match[5] });
  return ranges;
}

function canonicalHours(slots) {
  const groups = [];
  slots.forEach((slot, day) => {
    if (!slot) return;
    const key = slot.ranges.map((range) => `${range.start}-${range.end}`).join('&');
    const last = groups[groups.length - 1];
    if (last && last.to === day - 1 && last.key === key) last.to = day;
    else groups.push({ from: day, to: day, key, ranges: slot.ranges });
  });
  return groups.map((group) => {
    const days = group.from === group.to ? WEEKDAYS[group.from] : `${WEEKDAYS[group.from]}–${WEEKDAYS[group.to]}`;
    const times = group.ranges.map((range) => `${range.start}–${range.end}`).join(' & ');
    return `${days} ${times}`;
  }).join(', ');
}

function scheduleSlots(value, field = 'Working hours', max = 300) {
  const clean = text(value || '', { max, field }).replace(/[–—]/g, '-');
  const slots = Array(7).fill(null);
  if (!clean) return slots;
  let index = 0;
  let seen = false;
  while (index < clean.length) {
    if (seen) {
      if (!clean.startsWith(', ', index)) throw new HttpError(400, `${field} must be chosen as days and a start and end time`);
      index += 2;
    }
    HOURS_SEGMENT.lastIndex = index;
    const match = HOURS_SEGMENT.exec(clean);
    const ranges = match ? readRanges(match) : null;
    if (!ranges) {
      throw new HttpError(400, `${field} need a finish time after the start, in 30-minute steps from 06:00 to 23:00. A lunch break is written as 09:00-13:00 & 16:00-20:00`);
    }
    for (const piece of match[1].split(', ')) {
      const [fromName, toName] = piece.split('-');
      const from = WEEKDAYS.indexOf(fromName);
      const to = toName ? WEEKDAYS.indexOf(toName) : from;
      if (from < 0 || to < from) throw new HttpError(400, `${field} has a day that is out of order`);
      for (let day = from; day <= to; day += 1) {
        if (slots[day]) throw new HttpError(400, `${field} repeats a day`);
        slots[day] = { ranges };
      }
    }
    index = HOURS_SEGMENT.lastIndex;
    seen = true;
  }
  return slots;
}

export function scheduleText(value, { field = 'Working hours', max = 300 } = {}) {
  const clean = text(value || '', { max, field }).replace(/[–—]/g, '-');
  if (!clean) return '';
  return canonicalHours(scheduleSlots(clean, field, max));
}

export function visitOutsideHours(schedule, start, end) {
  if (!String(schedule || '').trim()) return false;
  const slots = scheduleSlots(schedule);
  const startDate = new Date(start);
  const endDate = new Date(end);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) return true;
  if (startDate.toDateString() !== endDate.toDateString()) return true;
  const slot = slots[(startDate.getDay() + 6) % 7];
  if (!slot) return true;
  const startMin = startDate.getHours() * 60 + startDate.getMinutes();
  const endMin = endDate.getHours() * 60 + endDate.getMinutes();
  if (endMin <= startMin) return true;
  return !slot.ranges.some((range) => {
    const open = clockMinutes(range.start);
    const close = clockMinutes(range.end);
    return open != null && close != null && startMin >= open && endMin <= close;
  });
}

export function dosageValue(value) {
  const clean = text(value, { required: true, max: 80, field: 'Dosage' });
  if (!/^\d+(\.\d{1,2})?\s*(mg|mcg|g|ml|iu|units?|tablets?|capsules?|drops?|puffs?|tsp|tbsp|sachets?)$/i.test(clean)) {
    throw new HttpError(400, 'Dosage needs an amount and a unit, such as 500 mg or 1 tablet');
  }
  return clean;
}

export function frequencyValue(value) {
  const clean = text(value, { required: true, max: 80, field: 'Frequency' });
  const abbrev = /^(od|bd|tds|qid|hs|sos|prn|stat)$/i.test(clean);
  const everyHours = /\bevery\s+\d{1,2}\s+hours?\b/i.test(clean);
  const timesDaily = /\b(once|twice|thrice|one|two|three|four|\d+)\s+times?\s+(a\s+day|daily)\b/i.test(clean);
  const daily = /\b(once|twice|thrice)\s+daily\b/i.test(clean);
  if (!abbrev && !everyHours && !timesDaily && !daily) {
    throw new HttpError(400, 'Frequency should be a schedule such as twice daily, every 8 hours, or BD');
  }
  return clean;
}

export function durationPhrase(value) {
  const clean = text(value, { required: true, max: 80, field: 'Duration' });
  if (/^(ongoing|continuous|stat)$/i.test(clean)) return clean;
  if (/\d/.test(clean) && /\b(day|days|week|weeks|month|months|hour|hours)\b/i.test(clean)) return clean;
  throw new HttpError(400, 'Duration should include a time, such as 5 days or 1 week');
}

export function instructionValue(value) {
  const clean = text(value, { required: true, max: 300, field: 'Instructions' });
  const words = clean.split(/\s+/).filter((word) => /\p{L}/u.test(word));
  if (words.length < 2 || clean.length < 8) {
    throw new HttpError(400, 'Instructions should say how to take it, such as after food');
  }
  return clean;
}

export function shortReason(value, field) {
  const clean = text(value, { required: true, max: 300, field });
  if (clean.length < 3 || !/\p{L}/u.test(clean)) {
    throw new HttpError(400, `${field} needs a few words, not only numbers or symbols`);
  }
  return clean;
}

export function dateOnly(value, { required = false, field = 'Date' } = {}) {
  if (value == null || value === '') {
    if (required) throw new HttpError(400, `${field} is required`);
    return null;
  }
  const clean = String(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) throw new HttpError(400, `${field} must use YYYY-MM-DD`);
  const [year, month, day] = clean.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    throw new HttpError(400, `${field} is not a real date`);
  }
  return clean;
}

export function localDate(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function todayRange(now = new Date()) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start, end };
}

export function dayRange(from, to) {
  const startDate = dateOnly(from, { required: true, field: 'From date' });
  const endDate = dateOnly(to, { required: true, field: 'To date' });
  if (startDate > endDate) throw new HttpError(400, 'The from date must be on or before the to date');
  const [startYear, startMonth, startDay] = startDate.split('-').map(Number);
  const [endYear, endMonth, endDay] = endDate.split('-').map(Number);
  return {
    from: startDate,
    to: endDate,
    start: new Date(startYear, startMonth - 1, startDay, 0, 0, 0, 0),
    end: new Date(endYear, endMonth - 1, endDay + 1, 0, 0, 0, 0),
  };
}

export function userDto(row) {
  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    role: row.role,
    dentistId: row.dentist_id,
    active: row.active,
  };
}
