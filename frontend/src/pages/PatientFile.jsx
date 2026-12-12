import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, openPdf } from '../api.js';
import { useAuth } from '../context.jsx';
import { CONDITIONS, LOWER, MEDICINE_LIMITS, TOOTH_COLORS, TREATMENT_STATUSES, UPPER, blockNumberKey, blockNumberWheel, cnicError, diagnosisError, displayDate, dobError, earliestBirthdate, earliestTreatmentDate, formatCnic, formatPersonName, formatPhone, medicineProblems, money, moneyInput, personNameError, phoneError, prescriptionProblem, todayInput, treatmentDateError, when } from '../format.js';
import { hasUnsaved, setUnsaved } from '../unsaved.js';
import { Banner, Button, Card, ConfirmModal, Field, Pill, control, offlineTitle, statusTone } from '../ui.jsx';

const TABS = ['Profile', 'Dental Chart', 'Appointments', 'Treatments', 'Prescriptions', 'Billing'];
const ADMIN_FIELDS = ['name', 'guardian', 'phone', 'cnic', 'dateOfBirth', 'gender', 'address'];
const CLINICAL_FIELDS = ['bloodGroup', 'allergies', 'medications', 'medicalHistory', 'notes'];

export default function PatientFile() {
  const { id } = useParams();
  const { user, clinic, online } = useAuth();
  const [tab, setTab] = useState('Profile');
  const [pendingTab, setPendingTab] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [archiveOpen, setArchiveOpen] = useState(false);

  async function load() {
    const patient = await api(`/api/patients/${id}`);
    const chart = await api(`/api/patients/${id}/chart`);
    const appointments = await api(`/api/appointments?patientId=${id}`);
    const treatments = await api(`/api/patients/${id}/treatments`);
    const prescriptions = await api(`/api/patients/${id}/prescriptions`);
    let invoices = [];
    if (user.role !== 'dentist') invoices = (await api(`/api/invoices?patientId=${id}`)).invoices;
    setData({ ...patient, ...chart, ...appointments, ...treatments, ...prescriptions, invoices });
  }

  useEffect(() => {
    load().catch((err) => setError(err.message));
  }, [id]);

  if (error) return <Banner tone="error">{error}</Banner>;
  if (!data?.patient) return <p className="text-sm">Opening the file…</p>;
  const { patient } = data;
  const visibleTabs = TABS.filter((item) => item !== 'Billing' || user.role !== 'dentist');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-[0.16em] text-brass">{patient.fileNumber}</p>
          <h1 className="font-serif text-4xl text-branddark">{patient.name}</h1>
          <p className="text-sm text-ink/70">{patient.phone} · {patient.cnic || 'No CNIC'} · {patient.gender || 'Gender not recorded'}</p>
        </div>
        {user.role === 'admin' && (
          <Button variant="ghost" onClick={() => setArchiveOpen(true)}>{patient.archived ? 'Restore file' : 'Archive file'}</Button>
        )}
      </div>
      {patient.allergies && <Banner tone="error">Allergy: {patient.allergies}</Banner>}
      {patient.archived && <Banner tone="warn">This file is archived. History is preserved.</Banner>}
      <div className="flex gap-2 overflow-auto">
        {visibleTabs.map((item) => (
          <button key={item} type="button" onClick={() => { if (item === tab) return; if (hasUnsaved()) { setPendingTab(item); return; } setTab(item); }} className={`rounded-full px-3 py-1 text-sm ${tab === item ? 'bg-brand text-white' : 'bg-white border border-line'}`}>{item}</button>
        ))}
      </div>
      {tab === 'Profile' && <Profile patient={patient} user={user} online={online} onSaved={load} />}
      {tab === 'Dental Chart' && <Chart patientId={id} teeth={data.teeth} user={user} online={online} onSaved={load} />}
      {tab === 'Appointments' && <AppointmentList rows={data.appointments} />}
      {tab === 'Treatments' && <Treatments patientId={id} rows={data.treatments} user={user} online={online} currency={clinic?.currency} onSaved={load} />}
      {tab === 'Prescriptions' && <Prescriptions patientId={id} rows={data.prescriptions} user={user} online={online} onSaved={load} />}
      {tab === 'Billing' && <BillingList patientId={id} rows={data.invoices} currency={clinic?.currency} />}
      {archiveOpen && (
        <ConfirmModal
          title={patient.archived ? 'Restore file' : 'Archive file'}
          danger={!patient.archived}
          confirmLabel={patient.archived ? 'Restore' : 'Archive'}
          onClose={() => setArchiveOpen(false)}
          onConfirm={async () => {
            await api(`/api/patients/${id}/archive`, { method: 'POST', body: { archived: !patient.archived } });
            setArchiveOpen(false);
            await load();
          }}
        >
          {patient.archived ? 'Return this file to the active list?' : 'Clinical and billing history stays on the file.'}
        </ConfirmModal>
      )}
      {pendingTab && (
        <ConfirmModal title="Discard these changes?" danger confirmLabel="Discard" onClose={() => setPendingTab('')} onConfirm={() => { const next = pendingTab; setPendingTab(''); setTab(next); }}>
          This page has entries that are not saved.
        </ConfirmModal>
      )}
    </div>
  );
}

function Profile({ patient, user, online, onSaved }) {
  const writable = new Set(user.role === 'admin' ? [...ADMIN_FIELDS, ...CLINICAL_FIELDS] : user.role === 'dentist' ? CLINICAL_FIELDS : ADMIN_FIELDS);
  const [form, setForm] = useState(patient);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => setForm(patient), [patient]);
  async function save(event) {
    event.preventDefault();
    const problem = (writable.has('name') && personNameError(form.name, { required: true, field: 'Patient name' }))
      || (writable.has('guardian') && personNameError(form.guardian, { field: 'Guardian' }))
      || (writable.has('phone') && phoneError(form.phone, { required: true }))
      || (writable.has('cnic') && cnicError(form.cnic))
      || (writable.has('dateOfBirth') && dobError(form.dateOfBirth, { required: true }))
      || (writable.has('gender') && !form.gender && 'Choose Male, Female or Other');
    if (problem) {
      setNotice('');
      setError(problem);
      return;
    }
    const body = {};
    for (const field of writable) body[field] = form[field] ?? '';
    try {
      await api(`/api/patients/${patient.id}`, { method: 'PATCH', body });
      setError('');
      setNotice('Profile saved.');
      await onSaved();
    } catch (err) {
      setError(err.message);
    }
  }
  const profileDirty = ['name', 'guardian', 'phone', 'cnic', 'dateOfBirth', 'gender', 'address', 'bloodGroup', 'allergies', 'medications', 'medicalHistory', 'notes'].some((key) => String(form?.[key] ?? '') !== String(patient?.[key] ?? ''));
  useEffect(() => {
    setUnsaved('patient-profile', profileDirty);
    return () => setUnsaved('patient-profile', false);
  }, [profileDirty]);
  const profileProblem = (writable.has('name') && personNameError(form.name, { required: true, field: 'Patient name' }))
    || (writable.has('guardian') && personNameError(form.guardian, { field: 'Guardian' }))
    || (writable.has('phone') && phoneError(form.phone, { required: true }))
    || (writable.has('cnic') && cnicError(form.cnic))
    || (writable.has('dateOfBirth') && dobError(form.dateOfBirth, { required: true }))
    || (writable.has('gender') && !form.gender && 'Choose Male, Female or Other')
    || '';
  const field = (name, label) => (
    <Field label={label} hint="4000 characters at most.">
      <textarea className={control} rows="2" maxLength={4000} disabled={!writable.has(name)} value={form[name] || ''} onChange={(event) => setForm({ ...form, [name]: event.target.value })} />
    </Field>
  );
  return (
    <Card title="Profile">
      <form onSubmit={save} className="grid gap-3 md:grid-cols-2">
        {user.role === 'dentist' && <p className="md:col-span-2 text-sm text-ink/70">Contact details stay with reception. You can update the clinical fields.</p>}
        {user.role === 'receptionist' && <p className="md:col-span-2 text-sm text-ink/70">You can update contact details. Allergies, medications and medical history stay with the dentist.</p>}
        {notice && <div className="md:col-span-2"><Banner>{notice}</Banner></div>}
        {error && <div className="md:col-span-2"><Banner tone="error">{error}</Banner></div>}
        <Field label="Name" required={writable.has('name')} error={writable.has('name') && form.name ? personNameError(form.name, { required: true, field: 'Patient name' }) : ''} hint="120 characters at most."><input className={control} required={writable.has('name')} maxLength={120} disabled={!writable.has('name')} value={form.name || ''} onChange={(event) => setForm({ ...form, name: formatPersonName(event.target.value) })} /></Field>
        <Field label="Guardian" error={writable.has('guardian') && form.guardian ? personNameError(form.guardian, { field: 'Guardian' }) : ''} hint="120 characters at most."><input className={control} maxLength={120} disabled={!writable.has('guardian')} value={form.guardian || ''} onChange={(event) => setForm({ ...form, guardian: formatPersonName(event.target.value) })} /></Field>
        <Field label="Phone" required={writable.has('phone')} error={writable.has('phone') ? phoneError(form.phone, { required: Boolean(form.phone) }) : ''} hint="11-digit mobile such as 0300-1234567, or a landline such as 042-35781234."><input className={control} required={writable.has('phone')} inputMode="numeric" maxLength={13} disabled={!writable.has('phone')} value={form.phone || ''} onChange={(event) => setForm({ ...form, phone: formatPhone(event.target.value) })} /></Field>
        <Field label="CNIC" error={writable.has('cnic') ? cnicError(form.cnic) : ''} hint="13 digits from the identity card, such as 35202-1234567-1."><input className={control} inputMode="numeric" maxLength={15} disabled={!writable.has('cnic')} value={form.cnic || ''} onChange={(event) => setForm({ ...form, cnic: formatCnic(event.target.value) })} /></Field>
        <Field label="Date of birth" required={writable.has('dateOfBirth')} error={writable.has('dateOfBirth') && form.dateOfBirth ? dobError(form.dateOfBirth, { required: true }) : ''}><input className={control} type="date" required={writable.has('dateOfBirth')} min={earliestBirthdate()} max={todayInput()} disabled={!writable.has('dateOfBirth')} value={form.dateOfBirth || ''} onChange={(event) => setForm({ ...form, dateOfBirth: event.target.value })} /></Field>
        <Field label="Gender" required={writable.has('gender')} error={writable.has('gender') && !form.gender ? 'Choose Male, Female or Other' : ''}>
          <select className={control} required={writable.has('gender')} disabled={!writable.has('gender')} value={form.gender || ''} onChange={(event) => setForm({ ...form, gender: event.target.value })}>
            <option value="">Select</option>
            <option>Male</option><option>Female</option><option>Other</option>
          </select>
        </Field>
        <div className="md:col-span-2"><Field label="Address" hint="300 characters at most."><textarea className={control} rows="2" maxLength={300} disabled={!writable.has('address')} value={form.address || ''} onChange={(event) => setForm({ ...form, address: event.target.value })} /></Field></div>
        <Field label="Blood group">
          <select className={control} disabled={!writable.has('bloodGroup')} value={form.bloodGroup || ''} onChange={(event) => setForm({ ...form, bloodGroup: event.target.value })}>
            {['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'Unknown'].map((group) => <option key={group || 'blank'} value={group}>{group || 'Not recorded'}</option>)}
          </select>
        </Field>
        {field('allergies', 'Allergies')}
        {field('medications', 'Medications')}
        {field('medicalHistory', 'Medical history')}
        <div className="md:col-span-2"><Field label="Notes" hint="4000 characters at most."><textarea className={control} rows="3" maxLength={4000} disabled={!writable.has('notes')} value={form.notes || ''} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></Field></div>
        <div className="md:col-span-2"><Button explain disabled={!online || Boolean(profileProblem)} title={profileProblem || offlineTitle(online)}>Save profile</Button></div>
      </form>
    </Card>
  );
}

function Chart({ patientId, teeth, user, online, onSaved }) {
  const canEdit = user.role === 'admin' || user.role === 'dentist';
  const map = Object.fromEntries(teeth.map((tooth) => [tooth.toothNumber, tooth]));
  const [selected, setSelected] = useState('16');
  const current = map[selected] || { condition: 'Healthy', notes: '' };
  const [condition, setCondition] = useState(current.condition);
  const [notes, setNotes] = useState(current.notes);
  const [error, setError] = useState('');
  const [pendingTooth, setPendingTooth] = useState('');
  const savedTooth = map[selected] || { condition: 'Healthy', notes: '' };
  const chartDirty = canEdit && (condition !== savedTooth.condition || (notes || '') !== (savedTooth.notes || ''));
  useEffect(() => {
    setUnsaved('chart', chartDirty);
    return () => setUnsaved('chart', false);
  }, [chartDirty]);
  useEffect(() => {
    const next = map[selected] || { condition: 'Healthy', notes: '' };
    setCondition(next.condition);
    setNotes(next.notes || '');
  }, [selected, teeth]);
  function pickTooth(number) {
    const next = String(number);
    if (next === selected) return;
    if (chartDirty) {
      setPendingTooth(next);
      return;
    }
    setSelected(next);
  }

  function row(numbers) {
    return (
      <div className="grid gap-1" style={{ gridTemplateColumns: 'repeat(16, minmax(0, 1fr))' }}>
        {numbers.map((number, index) => {
          const tooth = map[String(number)] || { condition: 'Healthy' };
          return (
            <button
              key={number}
              type="button"
              onClick={() => pickTooth(number)}
              className={`rounded-md border px-1 py-2 text-xs ${selected === String(number) ? 'ring-2 ring-branddark' : ''} ${index === 8 ? 'sm:ml-2' : ''}`}
              style={{ background: TOOTH_COLORS[tooth.condition], color: 'white' }}
            >
              {number}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <Card title="Adult FDI chart">
      {!canEdit && <Banner>Reception can view the chart. The dentist records the condition and notes.</Banner>}
      <div className="my-4 space-y-2">{row(UPPER)}{row(LOWER)}</div>
      <div className="mb-3 flex flex-wrap gap-2 text-xs">
        {CONDITIONS.map((item) => <span key={item} className="rounded-full px-2 py-1 text-white" style={{ background: TOOTH_COLORS[item] }}>{item}</span>)}
      </div>
      <form className="grid gap-3 md:grid-cols-[180px_1fr_auto]" onSubmit={async (event) => {
        event.preventDefault();
        try {
          await api(`/api/patients/${patientId}/chart/${selected}`, { method: 'PUT', body: { condition, notes } });
          setError('');
          await onSaved();
        } catch (err) {
          setError(err.message);
        }
      }}>
        {error && <div className="md:col-span-3"><Banner tone="error">{error}</Banner></div>}
        <Field label={`Tooth ${selected}`}>
          <select className={control} disabled={!canEdit} value={condition} onChange={(event) => setCondition(event.target.value)}>
            {CONDITIONS.map((item) => <option key={item}>{item}</option>)}
          </select>
        </Field>
        <Field label="Notes" hint="1000 characters at most."><textarea className={control} rows="2" maxLength={1000} disabled={!canEdit} value={notes} onChange={(event) => setNotes(event.target.value)} /></Field>
        {canEdit && <div className="self-end"><Button disabled={!online}>Save tooth</Button></div>}
      </form>
      {pendingTooth && (
        <ConfirmModal title="Discard these changes?" danger confirmLabel="Discard" onClose={() => setPendingTooth('')} onConfirm={() => { setSelected(pendingTooth); setPendingTooth(''); }}>
          This tooth has notes that are not saved.
        </ConfirmModal>
      )}
    </Card>
  );
}

function AppointmentList({ rows }) {
  return (
    <Card title="Appointments" action={<Link className="text-sm underline" to="/appointments">Open the book</Link>}>
      {rows.length === 0 && <p className="text-sm text-ink/60">No appointments on this file.</p>}
      <ul className="space-y-2 text-sm">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2">
            <span>{when(row.startsAt)} · {row.dentist.name} · {row.reason}</span>
            <Pill tone={statusTone(row.status)}>{row.status}</Pill>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function blankProcedure() {
  return { catalogId: '', toothNumber: '', cost: '' };
}

function Treatments({ patientId, rows, user, online, currency, onSaved }) {
  const canEdit = user.role === 'admin' || user.role === 'dentist';
  const [catalog, setCatalog] = useState([]);
  const [dentists, setDentists] = useState([]);
  const [form, setForm] = useState({ dentistId: user.dentistId || '', diagnosis: '', notes: '', treatmentDate: todayInput(), status: 'Planned', procedures: [blankProcedure()] });
  const [error, setError] = useState('');
  const [pendingDelete, setPendingDelete] = useState(null);
  useEffect(() => {
    if (!canEdit) return;
    api('/api/treatments/catalog?active=true').then((data) => setCatalog(data.catalog));
    api('/api/dentists?active=true').then((data) => setDentists(data.dentists));
  }, [canEdit]);

  const treatmentDirty = Boolean(
    form.diagnosis || form.notes || form.status !== 'Planned' || form.treatmentDate !== todayInput()
    || (user.role === 'admin' && form.dentistId)
    || form.procedures.some((line) => line.catalogId || line.toothNumber || String(line.cost || '') !== '')
  );
  useEffect(() => {
    setUnsaved('treatment', canEdit && treatmentDirty);
    return () => setUnsaved('treatment', false);
  }, [canEdit, treatmentDirty]);
  function updateProcedure(index, patch) {
    const procedures = form.procedures.map((line, item) => (item === index ? { ...line, ...patch } : line));
    setForm({ ...form, procedures });
  }

  return (
    <div className="space-y-4">
      {canEdit && (
        <Card title="Record treatment">
          <form className="grid gap-3 md:grid-cols-2" onSubmit={async (event) => {
            event.preventDefault();
            const problem = diagnosisError(form.diagnosis) || treatmentDateError(form.treatmentDate);
            if (problem) {
              setError(problem);
              return;
            }
            try {
              const procedures = form.procedures.map((line) => ({
                catalogId: line.catalogId ? Number(line.catalogId) : null,
                toothNumber: line.toothNumber,
                cost: line.cost === '' ? '' : Number(line.cost || 0),
              }));
              await api('/api/treatments', {
                method: 'POST',
                body: {
                  patientId: Number(patientId),
                  dentistId: Number(form.dentistId),
                  diagnosis: form.diagnosis,
                  notes: form.notes,
                  treatmentDate: form.treatmentDate,
                  status: form.status,
                  procedures,
                },
              });
              setError('');
              setForm({ ...form, diagnosis: '', notes: '', procedures: [blankProcedure()] });
              await onSaved();
            } catch (err) {
              setError(err.message);
            }
          }}>
            {error && <div className="md:col-span-2"><Banner tone="error">{error}</Banner></div>}
            {user.role === 'admin' && (
              <Field label="Dentist">
                <select className={control} required value={form.dentistId} onChange={(event) => setForm({ ...form, dentistId: event.target.value })}>
                  <option value="">Select</option>
                  {dentists.map((dentist) => <option key={dentist.id} value={dentist.id}>{dentist.name}</option>)}
                </select>
              </Field>
            )}
            <Field label="Diagnosis" required error={form.diagnosis && diagnosisError(form.diagnosis)} hint="At least a short clinical word, such as caries on 16. 500 characters at most."><textarea className={control} rows="2" required maxLength={500} value={form.diagnosis} onChange={(event) => setForm({ ...form, diagnosis: event.target.value })} /></Field>
            <Field label="Date" required error={treatmentDateError(form.treatmentDate)}><input className={control} type="date" required min={earliestTreatmentDate()} max={todayInput()} value={form.treatmentDate} onChange={(event) => setForm({ ...form, treatmentDate: event.target.value })} /></Field>
            <Field label="Status">
              <select className={control} value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}>
                {TREATMENT_STATUSES.map((status) => <option key={status}>{status}</option>)}
              </select>
            </Field>
            <div className="md:col-span-2 space-y-3">
              {form.procedures.map((line, index) => (
                <div key={index} className="grid gap-3 rounded-md border border-line p-3 md:grid-cols-[1.4fr_0.6fr_0.8fr_auto] md:items-end">
                  <Field label={`Procedure ${index + 1}`}>
                    <select className={control} value={line.catalogId} onChange={(event) => {
                      const item = catalog.find((entry) => String(entry.id) === event.target.value);
                      updateProcedure(index, { catalogId: event.target.value, cost: item ? item.price : line.cost });
                    }}>
                      <option value="">Unlisted</option>
                      {catalog.filter((item) => String(item.id) === String(line.catalogId) || !form.procedures.some((other) => String(other.catalogId) === String(item.id))).map((item) => (
                        <option key={item.id} value={item.id}>{item.name}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Tooth">
                    <select className={control} value={line.toothNumber} onChange={(event) => updateProcedure(index, { toothNumber: event.target.value })}>
                      <option value="">Not recorded</option>
                      {[...UPPER, ...LOWER].map((tooth) => <option key={tooth} value={tooth}>{tooth}</option>)}
                    </select>
                  </Field>
                  <Field label="Cost"><input className={control} type="number" min="0" step="0.01" value={line.cost} ref={blockNumberWheel} onKeyDown={blockNumberKey} onChange={(event) => updateProcedure(index, { cost: moneyInput(event.target.value) })} /></Field>
                  {form.procedures.length > 1 && (
                    <Button type="button" variant="ghost" onClick={() => setForm({ ...form, procedures: form.procedures.filter((_, item) => item !== index) })}>Remove</Button>
                  )}
                </div>
              ))}
              <Button type="button" variant="ghost" onClick={() => setForm({ ...form, procedures: [...form.procedures, blankProcedure()] })}>Add treatment</Button>
            </div>
            <div className="md:col-span-2"><Field label="Notes" hint="4000 characters at most."><textarea className={control} rows="2" maxLength={4000} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></Field></div>
            <div><Button type="submit" explain disabled={!online || Boolean(diagnosisError(form.diagnosis) || treatmentDateError(form.treatmentDate))} title={diagnosisError(form.diagnosis) || treatmentDateError(form.treatmentDate) || offlineTitle(online)}>Save treatment</Button></div>
          </form>
        </Card>
      )}
      {!canEdit && <Banner>Reception can read the clinical record. Diagnosis and notes are changed by the dentist.</Banner>}
      <Card title="Treatment record">
        {rows.length === 0 && <p className="text-sm text-ink/60">No treatment recorded.</p>}
        {rows.map((row) => (
          <article key={row.id} className="border-b border-line py-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong>{row.catalogName || 'Unlisted'}</strong>
              <Pill tone={statusTone(row.status)}>{row.status}</Pill>
            </div>
            <p>{row.diagnosis}</p>
            <p>{displayDate(row.treatmentDate)} · {row.dentistName} · tooth {row.toothNumber || '—'} · {money(row.cost, currency)}</p>
            {row.notes && <p className="text-ink/70">{row.notes}</p>}
            {user.role === 'admin' && <button type="button" className="mt-1 text-xs text-clay underline" onClick={() => setPendingDelete(row)}>Delete</button>}
          </article>
        ))}
      </Card>
      {pendingDelete && (
        <ConfirmModal
          title="Delete treatment"
          danger
          confirmLabel="Delete"
          onClose={() => setPendingDelete(null)}
          onConfirm={async () => {
            try {
              await api(`/api/treatments/${pendingDelete.id}`, { method: 'DELETE' });
              setPendingDelete(null);
              setError('');
              await onSaved();
            } catch (err) {
              setError(err.message);
              setPendingDelete(null);
            }
          }}
        >
          Delete {pendingDelete.catalogName || 'Unlisted'} on {displayDate(pendingDelete.treatmentDate)}? This visit is removed from the file.
        </ConfirmModal>
      )}
    </div>
  );
}

function Prescriptions({ patientId, rows, user, online, onSaved }) {
  const canWrite = user.role === 'dentist';
  const blank = { medicineName: '', dosage: '', frequency: '', duration: '', instructions: '' };
  const [form, setForm] = useState({ diagnosis: '', notes: '', medicines: [{ ...blank }, { ...blank }] });
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState('');
  const canEdit = (row) => user.role === 'dentist' && row.latest && Number(row.dentistId) === Number(user.dentistId);
  const writeProblem = prescriptionProblem(form);
  const prescriptionDirty = Boolean(
    form.diagnosis || form.notes
    || form.medicines.some((item) => item.medicineName || item.dosage || item.frequency || item.duration || item.instructions)
  );
  useEffect(() => {
    setUnsaved('prescription', canWrite && prescriptionDirty);
    return () => setUnsaved('prescription', false);
  }, [canWrite, prescriptionDirty]);
  return (
    <div className="space-y-4">
      {canWrite && (
        <Card title="Write prescription">
          <form className="space-y-3" onSubmit={async (event) => {
            event.preventDefault();
            try {
              const problem = prescriptionProblem(form);
              if (problem) {
                setError(problem);
                return;
              }
              const medicines = form.medicines.filter((item) => item.medicineName || item.dosage || item.frequency || item.duration || item.instructions);
              await api('/api/prescriptions', {
                method: 'POST',
                body: { patientId: Number(patientId), diagnosis: form.diagnosis, notes: form.notes, medicines },
              });
              setError('');
              setForm({ diagnosis: '', notes: '', medicines: [{ ...blank }, { ...blank }] });
              await onSaved();
            } catch (err) {
              setError(err.message);
            }
          }}>
            {error && <Banner tone="error">{error}</Banner>}
            <Field label="Diagnosis" required error={form.diagnosis && diagnosisError(form.diagnosis)} hint="At least a short clinical word. 500 characters at most."><textarea className={control} rows="2" required maxLength={500} value={form.diagnosis} onChange={(event) => setForm({ ...form, diagnosis: event.target.value })} /></Field>
            <Field label="Notes" hint="4000 characters at most."><textarea className={control} rows="2" maxLength={4000} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></Field>
            {form.medicines.map((medicine, index) => (
              <div key={index} className="grid gap-2 md:grid-cols-5">
                {[['medicineName', 'Medicine'], ['dosage', 'Dosage, such as 500 mg'], ['frequency', 'Frequency, such as twice daily'], ['duration', 'Duration, such as 5 days'], ['instructions', 'Instructions, such as after food']].map(([key, label]) => (
                  <Field key={key} label={label} required error={medicineProblems(medicine)[key]}>
                    <input className={control} aria-label={label} maxLength={MEDICINE_LIMITS[key]} value={medicine[key]} onChange={(event) => {
                      const medicines = form.medicines.slice();
                      medicines[index] = { ...medicine, [key]: event.target.value };
                      setForm({ ...form, medicines });
                    }} />
                  </Field>
                ))}
              </div>
            ))}
            <div className="flex flex-col items-start gap-3">
              <Button type="button" variant="ghost" onClick={() => setForm({ ...form, medicines: [...form.medicines, { ...blank }] })}>Add medicine</Button>
              <Button type="submit" explain disabled={!online || Boolean(writeProblem)} title={writeProblem || offlineTitle(online)}>Save prescription</Button>
            </div>
          </form>
        </Card>
      )}
      {rows.map((row) => (
        <Card
          key={row.id}
          title={row.rxNumber}
          action={(
            <div className="flex flex-wrap gap-2">
              {canEdit(row) && (
                <Button variant="ghost" onClick={() => setEditing({
                  id: row.id,
                  dentistId: String(row.dentistId || ''),
                  diagnosis: row.diagnosis,
                  notes: row.notes || '',
                  medicines: row.medicines.map((medicine) => ({ ...blank, medicineName: medicine.medicineName, dosage: medicine.dosage, frequency: medicine.frequency, duration: medicine.duration, instructions: medicine.instructions })),
                })}>Edit</Button>
              )}
              <Button variant="ghost" onClick={() => openPdf(`/api/prescriptions/${row.id}/pdf`)}>Print</Button>
            </div>
          )}
        >
          <p className="text-sm">{when(row.createdAt)} · {row.dentistName}</p>
          <p className="mt-1 text-sm font-semibold">{row.diagnosis}</p>
          {editing?.id === row.id && (
            <form className="mt-3 space-y-3" onSubmit={async (event) => {
              event.preventDefault();
              try {
                const problem = prescriptionProblem(editing);
                if (problem) {
                  setError(problem);
                  return;
                }
                const medicines = editing.medicines.filter((item) => item.medicineName || item.dosage || item.frequency || item.duration || item.instructions);
                await api(`/api/prescriptions/${row.id}`, {
                  method: 'PATCH',
                  body: { diagnosis: editing.diagnosis, notes: editing.notes, medicines },
                });
                setEditing(null);
                setError('');
                await onSaved();
              } catch (err) {
                setError(err.message);
              }
            }}>
              <Field label="Diagnosis" required error={editing.diagnosis && diagnosisError(editing.diagnosis)} hint="At least a short clinical word. 500 characters at most."><textarea className={control} rows="2" required maxLength={500} value={editing.diagnosis} onChange={(event) => setEditing({ ...editing, diagnosis: event.target.value })} /></Field>
              <Field label="Notes" hint="4000 characters at most."><textarea className={control} rows="2" maxLength={4000} value={editing.notes} onChange={(event) => setEditing({ ...editing, notes: event.target.value })} /></Field>
              {editing.medicines.map((medicine, index) => (
                <div key={index} className="grid gap-2 md:grid-cols-5">
                  {[['medicineName', 'Medicine'], ['dosage', 'Dosage, such as 500 mg'], ['frequency', 'Frequency, such as twice daily'], ['duration', 'Duration, such as 5 days'], ['instructions', 'Instructions, such as after food']].map(([key, label]) => (
                    <Field key={key} label={label} required error={medicineProblems(medicine)[key]}>
                      <input className={control} aria-label={label} maxLength={MEDICINE_LIMITS[key]} value={medicine[key]} onChange={(event) => {
                        const medicines = editing.medicines.slice();
                        medicines[index] = { ...medicine, [key]: event.target.value };
                        setEditing({ ...editing, medicines });
                      }} />
                    </Field>
                  ))}
                </div>
              ))}
              <div className="flex gap-2">
                <Button type="button" variant="ghost" onClick={() => setEditing({ ...editing, medicines: [...editing.medicines, { ...blank }] })}>Add medicine</Button>
                <Button type="submit" explain disabled={!online || Boolean(prescriptionProblem(editing))} title={prescriptionProblem(editing) || offlineTitle(online)}>Save changes</Button>
                <Button type="button" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
              </div>
            </form>
          )}
          <ul className="mt-2 space-y-1 text-sm">
            {row.medicines.map((medicine) => (
              <li key={medicine.id}>{medicine.medicineName} — {medicine.dosage}, {medicine.frequency}, {medicine.duration}. {medicine.instructions}</li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}

function BillingList({ patientId, rows, currency }) {
  return (
    <Card title="Billing" action={<Link className="text-sm underline" to={`/billing?patientId=${patientId}`}>New invoice</Link>}>
      {rows.length === 0 && <p className="text-sm text-ink/60">No invoices on this file.</p>}
      {rows.map((row) => (
        <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 text-sm">
          <Link className="underline" to={`/billing/${row.id}`}>{row.invoiceNumber}</Link>
          <span>{money(row.total, currency)}</span>
          <Pill tone={statusTone(row.status)}>{row.status}</Pill>
        </div>
      ))}
    </Card>
  );
}
