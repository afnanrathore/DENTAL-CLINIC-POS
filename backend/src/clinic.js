import { getPool } from './db.js';
import { HttpError } from './lib.js';

export async function getClinic() {
  const result = await getPool().query(`SELECT * FROM clinic_settings WHERE id = 1`);
  if (!result.rows[0]) throw new HttpError(500, 'Clinic profile is not configured');
  return clinicDto(result.rows[0]);
}

export function clinicDto(row) {
  return {
    name: row.name,
    address: row.address,
    phone: row.phone,
    email: row.email,
    doctorName: row.doctor_name,
    workingHours: row.working_hours,
    currency: row.currency,
    receiptFooter: row.receipt_footer,
    updatedAt: row.updated_at,
  };
}
