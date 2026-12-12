import { useEffect, useState } from 'react';
import { setUnsaved } from '../unsaved.js';
import { Link } from 'react-router-dom';
import { api, openPdf } from '../api.js';
import { useAuth } from '../context.jsx';
import { MEDICINE_LIMITS, medicineProblems, prescriptionProblem, when } from '../format.js';
import { Banner, Button, Card, Field, PatientPicker, control, offlineTitle } from '../ui.jsx';

const MEDICINE_FIELDS = [
  ['medicineName', 'Medicine', ''],
  ['dosage', 'Dosage', 'Such as 500 mg'],
  ['frequency', 'Frequency', 'Such as twice daily or BD'],
  ['duration', 'Duration', 'Such as 5 days'],
  ['instructions', 'Instructions', 'Such as after food'],
];

function blankMedicine() {
  return { medicineName: '', dosage: '', frequency: '', duration: '', instructions: '' };
}

function canEditPrescription(user, row) {
  return user.role === 'dentist' && row.latest && Number(row.dentistId) === Number(user.dentistId);
}

function filledMedicines(medicines) {
  const rows = medicines.filter((item) => MEDICINE_FIELDS.some(([key]) => item[key]));
  if (rows.length === 0 || rows.some((item) => MEDICINE_FIELDS.some(([key]) => !item[key]))) return null;
  return rows;
}

export default function Prescriptions() {
  const { user, online } = useAuth();
  const canWrite = user.role === 'dentist';
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const [searchPatientId, setSearchPatientId] = useState('');
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({
    patientId: '',
    dentistId: user.dentistId || '',
    diagnosis: '',
    notes: '',
    medicines: [blankMedicine(), blankMedicine()],
  });

  async function load(patientId = searchPatientId) {
    const query = patientId ? `?patientId=${patientId}` : '';
    setRows((await api(`/api/prescriptions${query}`)).prescriptions);
  }

  const prescriptionDirty = Boolean(
    form.patientId || form.diagnosis || form.notes
    || form.medicines.some((item) => MEDICINE_FIELDS.some(([key]) => item[key]))
  );
  useEffect(() => {
    setUnsaved('prescription', canWrite && prescriptionDirty);
    return () => setUnsaved('prescription', false);
  }, [canWrite, prescriptionDirty]);
  useEffect(() => {
    load(searchPatientId).catch((err) => setError(err.message));
  }, [searchPatientId]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-serif text-4xl text-branddark">Prescriptions</h1>
        <p className="text-sm text-ink/60">The dentist writes a prescription and can change only the most recent one under their name. Admin and reception can view and print it.</p>
      </div>
      {error && <Banner tone="error">{error}</Banner>}
      {canWrite && (
      <Card title="Write prescription">
        <form className="space-y-3" onSubmit={async (event) => {
          event.preventDefault();
          const problem = prescriptionProblem(form, { requirePatient: true });
          if (problem) {
            setError(problem);
            return;
          }
          const medicines = form.medicines.filter((item) => MEDICINE_FIELDS.some(([key]) => item[key]));
          try {
            await api('/api/prescriptions', {
              method: 'POST',
              body: {
                patientId: Number(form.patientId),
                dentistId: form.dentistId ? Number(form.dentistId) : undefined,
                diagnosis: form.diagnosis,
                notes: form.notes,
                medicines,
              },
            });
            setError('');
            setForm({ patientId: '', dentistId: user.dentistId || '', diagnosis: '', notes: '', medicines: [blankMedicine(), blankMedicine()] });
            await load();
          } catch (err) {
            setError(err.message);
          }
        }}>
          <div className="grid gap-3 md:grid-cols-2">
            <PatientPicker value={form.patientId} onChange={(patientId) => setForm({ ...form, patientId })} />
            <Field label="Diagnosis" error={form.diagnosis && diagnosisError(form.diagnosis)} hint="At least a short clinical word. 500 characters at most.">
              <textarea className={control} rows="2" required maxLength={500} value={form.diagnosis} onChange={(event) => setForm({ ...form, diagnosis: event.target.value })} />
            </Field>
          </div>
          <Field label="Notes" hint="4000 characters at most.">
            <textarea className={control} rows="2" maxLength={4000} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} />
          </Field>
          {form.medicines.map((medicine, index) => (
            <div key={index} className="grid gap-2 md:grid-cols-5">
              {MEDICINE_FIELDS.map(([key, label, hint]) => (
                <Field key={key} label={label} required hint={medicineProblems(medicine)[key] ? '' : hint} error={medicineProblems(medicine)[key]}>
                  <input
                    className={control}
                    aria-label={label}
                    maxLength={MEDICINE_LIMITS[key]}
                    value={medicine[key]}
                    onChange={(event) => {
                      const medicines = form.medicines.slice();
                      medicines[index] = { ...medicine, [key]: event.target.value };
                      setForm({ ...form, medicines });
                    }}
                  />
                </Field>
              ))}
            </div>
          ))}
          <div className="flex flex-col items-start gap-3">
            <Button type="button" variant="ghost" onClick={() => setForm({ ...form, medicines: [...form.medicines, blankMedicine()] })}>Add medicine</Button>
            <Button type="submit" explain disabled={!online || Boolean(prescriptionProblem(form, { requirePatient: true }))} title={prescriptionProblem(form, { requirePatient: true }) || offlineTitle(online)}>Save prescription</Button>
          </div>
        </form>
      </Card>
      )}
      <Card title="Recent prescriptions">
        <div className="mb-3 max-w-xl">
          <PatientPicker required={false} value={searchPatientId} onChange={setSearchPatientId} />
        </div>
        {rows.length === 0 && <p className="text-sm text-ink/60">{searchPatientId ? 'This patient has no prescriptions.' : 'No prescriptions yet.'}</p>}
        {rows.map((row) => (
          <article key={row.id} className="border-b border-line py-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-semibold">{row.rxNumber} · {row.diagnosis}</p>
                <p className="text-ink/70">
                  <Link className="underline" to={`/patients/${row.patientId}`}>{row.patientName}</Link>
                  {' · '}{row.fileNumber} · {row.dentistName} · {when(row.createdAt)}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {canEditPrescription(user, row) && (
                  <Button variant="ghost" onClick={() => setEditing({
                    id: row.id,
                    dentistId: String(row.dentistId || ''),
                    diagnosis: row.diagnosis,
                    notes: row.notes || '',
                    medicines: row.medicines.map((medicine) => ({
                      medicineName: medicine.medicineName,
                      dosage: medicine.dosage,
                      frequency: medicine.frequency,
                      duration: medicine.duration,
                      instructions: medicine.instructions,
                    })),
                  })}>Edit</Button>
                )}
                <Button variant="ghost" onClick={() => openPdf(`/api/prescriptions/${row.id}/pdf`)}>Print</Button>
              </div>
            </div>
            {editing?.id === row.id && (
              <form className="mt-3 space-y-3" onSubmit={async (event) => {
                event.preventDefault();
                const problem = prescriptionProblem(editing);
                if (problem) {
                  setError(problem);
                  return;
                }
                const medicines = filledMedicines(editing.medicines);
                try {
                  await api(`/api/prescriptions/${row.id}`, {
                    method: 'PATCH',
                    body: {
                      diagnosis: editing.diagnosis,
                      notes: editing.notes,
                      medicines,
                    },
                  });
                  setEditing(null);
                  setError('');
                  await load();
                } catch (err) {
                  setError(err.message);
                }
              }}>
                <Field label="Diagnosis" error={editing.diagnosis && diagnosisError(editing.diagnosis)} hint="At least a short clinical word. 500 characters at most.">
                  <textarea className={control} rows="2" required maxLength={500} value={editing.diagnosis} onChange={(event) => setEditing({ ...editing, diagnosis: event.target.value })} />
                </Field>
                <Field label="Notes" hint="4000 characters at most.">
                  <textarea className={control} rows="2" maxLength={4000} value={editing.notes} onChange={(event) => setEditing({ ...editing, notes: event.target.value })} />
                </Field>
                {editing.medicines.map((medicine, index) => (
                  <div key={index} className="grid gap-2 md:grid-cols-5">
                    {MEDICINE_FIELDS.map(([key, label, hint]) => (
                      <Field key={key} label={label} required hint={medicineProblems(medicine)[key] ? '' : hint} error={medicineProblems(medicine)[key]}>
                        <input
                          className={control}
                          aria-label={label}
                          maxLength={MEDICINE_LIMITS[key]}
                          value={medicine[key]}
                          onChange={(event) => {
                            const medicines = editing.medicines.slice();
                            medicines[index] = { ...medicine, [key]: event.target.value };
                            setEditing({ ...editing, medicines });
                          }}
                        />
                      </Field>
                    ))}
                  </div>
                ))}
                <div className="flex flex-wrap items-start gap-2">
                  <Button type="button" variant="ghost" onClick={() => setEditing({ ...editing, medicines: [...editing.medicines, blankMedicine()] })}>Add medicine</Button>
                  <Button type="submit" explain disabled={!online || Boolean(prescriptionProblem(editing))} title={prescriptionProblem(editing) || offlineTitle(online)}>Save changes</Button>
                  <Button type="button" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                </div>
              </form>
            )}
            <ul className="mt-2 space-y-1">
              {row.medicines.map((medicine) => (
                <li key={medicine.id}>{medicine.medicineName} — {medicine.dosage}, {medicine.frequency}, {medicine.duration}. {medicine.instructions}</li>
              ))}
            </ul>
          </article>
        ))}
      </Card>
    </div>
  );
}
