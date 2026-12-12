import { HttpError } from './lib.js';

const MAX_CENTS = 1000000000;

function cappedCents(cents) {
  if (cents > MAX_CENTS) throw new HttpError(400, 'Enter an amount up to PKR 10,000,000');
  return cents;
}

export function moneyToCents(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) throw new HttpError(400, 'Enter a valid amount');
    const cents = Math.round(value * 100);
    if (Math.abs(value * 100 - cents) > 1e-6) throw new HttpError(400, 'Amounts can have at most 2 decimal places');
    return cappedCents(cents);
  }
  const raw = String(value ?? '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) throw new HttpError(400, 'Enter a valid amount');
  const [whole, fraction = ''] = raw.split('.');
  return cappedCents(Number(whole) * 100 + Number(fraction.padEnd(2, '0')));
}

export function moneyString(cents) {
  const abs = Math.abs(Math.trunc(cents));
  return `${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export function quantityValue(value, { allowZero = false, field = 'Quantity' } = {}) {
  const number = Number(value);
  if (!Number.isFinite(number) || (allowZero ? number < 0 : number <= 0)) {
    throw new HttpError(400, allowZero ? `${field} cannot be negative` : `${field} must be greater than zero`);
  }
  if (!Number.isInteger(number)) throw new HttpError(400, `${field} must be a whole number`);
  if (number > 100000) throw new HttpError(400, `${field} cannot be more than 100000`);
  return number;
}

export function priceInvoice({ lines, discount = 0, taxPercent = 0 }) {
  if (!Array.isArray(lines) || lines.length === 0) throw new HttpError(400, 'Add at least one invoice line');
  if (lines.length > 50) throw new HttpError(400, 'An invoice can have at most 50 lines');
  const priced = lines.map((line) => {
    const quantity = quantityValue(line.quantity, { field: 'Quantity' });
    const unitCents = moneyToCents(line.unitPrice);
    const lineCents = Math.round(quantity * unitCents);
    return { ...line, quantity, unitCents, lineCents };
  });
  const subtotalCents = priced.reduce((sum, line) => sum + line.lineCents, 0);
  const discountCents = moneyToCents(discount || 0);
  if (discountCents > subtotalCents) throw new HttpError(400, 'Discount cannot exceed the subtotal');
  const tax = Number(taxPercent || 0);
  if (!Number.isFinite(tax) || tax < 0 || tax > 100) throw new HttpError(400, 'Tax percent must be between 0 and 100');
  const taxable = subtotalCents - discountCents;
  const taxCents = Math.round((taxable * tax) / 100);
  return {
    lines: priced,
    subtotalCents,
    discountCents,
    taxPercent: tax,
    taxCents,
    totalCents: taxable + taxCents,
  };
}

export function invoiceStatus(totalCents, paidCents) {
  if (totalCents <= 0 || paidCents >= totalCents) return 'paid';
  if (paidCents <= 0) return 'pending';
  return 'partial';
}
