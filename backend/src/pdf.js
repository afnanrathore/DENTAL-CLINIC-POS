import PDFDocument from 'pdfkit';
import { getClinic } from './clinic.js';

function pdfBuffer(draw) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    draw(doc);
    doc.end();
  });
}

function money(currency, value) {
  return `${currency} ${Number(value || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function header(doc, clinic, title) {
  doc.fillColor('#0f5f5c').font('Helvetica-Bold').fontSize(18).text(clinic.name, { width: 500 });
  doc.fillColor('#333333').font('Helvetica').fontSize(9);
  if (clinic.address) doc.text(clinic.address, { width: 500 });
  const contact = [clinic.phone, clinic.email].filter(Boolean).join('    ');
  if (contact) doc.text(contact);
  if (clinic.doctorName) doc.text(clinic.doctorName);
  if (clinic.workingHours) doc.text(`Hours: ${clinic.workingHours}`);
  doc.moveDown(0.5);
  doc.fillColor('#1b2424').font('Helvetica-Bold').fontSize(14).text(title);
  doc.moveDown(0.4);
}

function footer(doc, clinic) {
  doc.font('Helvetica').fontSize(8).fillColor('#555555').text(clinic.receiptFooter || '', 48, doc.page.height - 72, { width: 500, align: 'left' });
}

function openSheet(doc, clinic, title, number) {
  const left = 40;
  const right = doc.page.width - 40;
  const contentWidth = right - left;
  let y = 42;
  place(doc, clinic.name, left, y, contentWidth, { font: 'Helvetica-Bold', size: 20, color: '#0f5f5c' });
  y = doc.y + 2;
  const contact = [clinic.address, clinic.phone, clinic.email].filter(Boolean).join('   ·   ');
  if (contact) {
    place(doc, contact, left, y, contentWidth, { size: 9, color: '#3d4746' });
    y = doc.y + 1;
  }
  const extra = [clinic.doctorName, clinic.workingHours].filter(Boolean).join('   ·   ');
  if (extra) {
    place(doc, extra, left, y, contentWidth, { size: 9, color: '#3d4746' });
    y = doc.y + 1;
  }
  y += 8;
  doc.strokeColor('#0f5f5c').lineWidth(1.6).moveTo(left, y).lineTo(right, y).stroke();
  y += 16;
  place(doc, title, left, y, 220, { font: 'Helvetica-Bold', size: 16 });
  place(doc, number, left + 220, y + 2, contentWidth - 220, { font: 'Helvetica-Bold', size: 13, align: 'right' });
  return { left, right, contentWidth, y: y + 28 };
}

function factRows(doc, left, y, contentWidth, rows) {
  for (const [name, value] of rows) {
    place(doc, name, left, y, 90, { size: 10, color: '#5c6564' });
    const height = place(doc, value || '—', left + 98, y, contentWidth - 98, { size: 10 });
    y += Math.max(height, 12) + 4;
  }
  return y;
}

export async function prescriptionPdf(prescription) {
  const clinic = await getClinic();
  return pdfBuffer((doc) => {
    const sheet = openSheet(doc, clinic, 'PRESCRIPTION', prescription.rxNumber);
    const { left, right, contentWidth } = sheet;
    let y = factRows(doc, left, sheet.y, contentWidth, [
      ['Patient', prescription.patientName],
      ['File number', prescription.fileNumber],
      ['Dentist', prescription.dentistName],
      ['Date', written(prescription.createdAt)],
      ['Diagnosis', prescription.diagnosis],
    ]);
    y += 8;

    const columns = [
      { x: left, width: 160, align: 'left' },
      { x: left + 160, width: 110, align: 'left' },
      { x: left + 270, width: 125, align: 'left' },
      { x: left + 395, width: contentWidth - 395, align: 'left' },
    ];
    doc.rect(left, y, contentWidth, 22).fill('#0f5f5c');
    ['Medicine', 'Dosage', 'Frequency', 'Duration'].forEach((heading, index) => {
      place(doc, heading, columns[index].x, y + 6, columns[index].width, {
        font: 'Helvetica-Bold',
        size: 9,
        color: '#ffffff',
        align: columns[index].align,
      });
    });
    y += 30;

    prescription.medicines.forEach((medicine, index) => {
      const cells = [medicine.medicineName, medicine.dosage, medicine.frequency, medicine.duration];
      doc.font('Helvetica').fontSize(10);
      const textHeight = Math.max(
        ...cells.map((value, cell) => doc.heightOfString(String(value), { width: columns[cell].width })),
        12,
      );
      const instruction = `Instructions: ${medicine.instructions}`;
      doc.font('Helvetica').fontSize(9);
      const instructionHeight = doc.heightOfString(instruction, { width: contentWidth - 8 });
      const rowHeight = textHeight + instructionHeight + 6;
      if (index % 2 === 0) doc.rect(left, y - 4, contentWidth, rowHeight + 8).fill('#f6f3ec');
      cells.forEach((value, cell) => {
        place(doc, value, columns[cell].x, y, columns[cell].width, { size: 10, align: columns[cell].align });
      });
      place(doc, instruction, left, y + textHeight + 3, contentWidth, { size: 9, color: '#5c6564' });
      y += rowHeight + 8;
    });

    y += 4;
    doc.strokeColor('#d9d0c2').lineWidth(0.7).moveTo(left, y).lineTo(right, y).stroke();
    if (prescription.notes) {
      y += 12;
      place(doc, 'Notes', left, y, contentWidth, { font: 'Helvetica-Bold', size: 10 });
      y = doc.y + 3;
      place(doc, prescription.notes, left, y, contentWidth, { size: 10 });
      y = doc.y;
    }
    y += 20;
    if (clinic.receiptFooter) place(doc, clinic.receiptFooter, left, y, contentWidth, { size: 8, color: '#5c6564' });
  });
}

function written(value) {
  return new Date(value).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function place(doc, value, x, y, width, options = {}) {
  doc.font(options.font || 'Helvetica').fontSize(options.size || 10).fillColor(options.color || '#1c2422');
  const height = doc.heightOfString(String(value), { width, align: options.align || 'left' });
  doc.text(String(value), x, y, { width, align: options.align || 'left', lineGap: 1 });
  return height;
}

export async function invoicePdf(invoice) {
  const clinic = await getClinic();
  return pdfBuffer((doc) => {
    const sheet = openSheet(doc, clinic, 'INVOICE', invoice.invoiceNumber);
    const { left, right, contentWidth } = sheet;
    const columns = [
      { x: left, width: 240, align: 'left' },
      { x: left + 240, width: 50, align: 'right' },
      { x: left + 295, width: 110, align: 'right' },
      { x: left + 410, width: contentWidth - 410, align: 'right' },
    ];
    const status = String(invoice.status || '').replace(/^./, (letter) => letter.toUpperCase());
    let y = factRows(doc, left, sheet.y, contentWidth, [
      ['Patient', invoice.patientName],
      ['File number', invoice.fileNumber],
      ['Date', written(invoice.createdAt)],
      ['Status', status],
    ]);
    y += 8;

    doc.rect(left, y, contentWidth, 22).fill('#0f5f5c');
    ['Description', 'Qty', 'Price', 'Amount'].forEach((heading, index) => {
      place(doc, heading, columns[index].x, y + 6, columns[index].width, {
        font: 'Helvetica-Bold',
        size: 9,
        color: '#ffffff',
        align: columns[index].align,
      });
    });
    y += 30;

    invoice.lines.forEach((line, index) => {
      const cells = [
        line.description,
        String(line.quantity),
        money(clinic.currency, line.unitPrice),
        money(clinic.currency, line.lineTotal),
      ];
      doc.font('Helvetica').fontSize(10);
      const rowHeight = Math.max(
        ...cells.map((value, cell) => doc.heightOfString(value, { width: columns[cell].width })),
        12,
      );
      if (index % 2 === 0) doc.rect(left, y - 4, contentWidth, rowHeight + 10).fill('#f6f3ec');
      cells.forEach((value, cell) => {
        place(doc, value, columns[cell].x, y, columns[cell].width, { size: 10, align: columns[cell].align });
      });
      y += rowHeight + 10;
    });

    y += 4;
    doc.strokeColor('#d9d0c2').lineWidth(0.7).moveTo(left, y).lineTo(right, y).stroke();
    y += 12;
    const totals = [
      ['Total', money(clinic.currency, invoice.total), true],
    ];
    const labelX = right - 240;
    for (const [name, value, strong] of totals) {
      place(doc, name, labelX, y, 100, { font: strong ? 'Helvetica-Bold' : 'Helvetica', size: strong ? 11 : 10 });
      place(doc, value, labelX + 104, y, 136, {
        font: strong ? 'Helvetica-Bold' : 'Helvetica',
        size: strong ? 11 : 10,
        align: 'right',
      });
      y += strong ? 18 : 16;
    }

    if (invoice.notes) {
      y += 8;
      place(doc, 'Notes', left, y, contentWidth, { font: 'Helvetica-Bold', size: 10 });
      y = doc.y + 3;
      place(doc, invoice.notes, left, y, contentWidth, { size: 10 });
      y = doc.y + 6;
    }

    y += 20;
    if (clinic.receiptFooter) {
      place(doc, clinic.receiptFooter, left, y, contentWidth, { size: 8, color: '#5c6564' });
    }
  });
}

export async function reportPdf(report) {
  const clinic = await getClinic();
  return pdfBuffer((doc) => {
    header(doc, clinic, `Clinic report ${report.from} to ${report.to}`);
    doc.font('Helvetica').fontSize(11).fillColor('#1b2424');
    const rows = [
      ['Patients registered', String(report.patientsRegistered)],
      ['Appointments', String(report.appointments.total)],
      ['Treatments', `${report.treatments.count} / ${money(report.currency, report.treatments.value)}`],
      ['Amount invoiced', money(report.currency, report.amountInvoiced)],
      ['Amount collected', money(report.currency, report.amountCollected)],
      ['Outstanding on period invoices', money(report.currency, report.outstandingOnPeriodInvoices)],
      ['Current outstanding', money(report.currency, report.currentOutstanding)],
    ];
    for (const [label, value] of rows) doc.text(`${label}: ${value}`);
    doc.moveDown(0.5);
    doc.font('Helvetica-Bold').text('Treatments by count and value');
    doc.font('Helvetica');
    for (const row of report.treatments.byName) {
      doc.text(`${row.name}: ${row.count} / ${money(report.currency, row.value)}`);
    }
    doc.moveDown(0.5);
    doc.font('Helvetica-Bold').text('Daily collections');
    doc.font('Helvetica');
    if (!report.dailyCollections.length) doc.text('No collections in this range.');
    for (const row of report.dailyCollections) doc.text(`${row.date}: ${money(report.currency, row.amount)}`);
    doc.moveDown(0.5);
    doc.font('Helvetica-Bold').text('Low stock');
    doc.font('Helvetica');
    if (!report.lowStock.length) doc.text('No items are at or below the minimum quantity.');
    for (const row of report.lowStock) doc.text(`${row.name}: ${row.quantity} on hand, minimum ${row.minQuantity}`);
    doc.moveDown(0.5);
    doc.font('Helvetica-Bold').text('Expiring and expired');
    doc.font('Helvetica');
    if (!report.expiryAlerts?.length) doc.text('Nothing is expired or due within the next month.');
    for (const row of report.expiryAlerts || []) {
      const note = [row.expired ? 'expired' : 'expiring', row.oldStock ? 'old stock' : ''].filter(Boolean).join(', ');
      doc.text(`${row.name}: ${row.quantity}, expiry ${row.expiryDate} (${note})`);
    }
    footer(doc, clinic);
  });
}
