import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../context.jsx';
import { cnicError, dobError, earliestBirthdate, formatCnic, formatPersonName, formatPhone, personNameError, phoneError, todayInput } from '../format.js';
import { Banner, Button, Card, Field, Modal, control, offlineTitle } from '../ui.jsx';

const EMPTY = { name: '', guardian: '', phone: '', cnic: '', dateOfBirth: '', gender: '', address: '', bloodGroup: '', allergies: '', medications: '', medicalHistory: '', notes: '', confirmDuplicate: false };

export default function Patients() {
  const { user, online } = useAuth();
  const [query, setQuery] = useState('');
  const [patients, setPatients] = useState([]);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [formError, setFormError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [limited, setLimited] = useState(false);
  const [notice, setNotice] = useState('');
  const canRegister = user.role === 'admin' || user.role === 'receptionist';
  const registerProblem = personNameError(form.name, { required: true, field: 'Patient name' })
    || personNameError(form.guardian, { field: 'Guardian' })
    || phoneError(form.phone, { required: true })
    || cnicError(form.cnic)
    || dobError(form.dateOfBirth, { required: true })
    || (!form.gender && 'Choose Male, Female or Other')
    || '';
  const registerDirty = Boolean(form.name || form.guardian || form.phone || form.cnic || form.dateOfBirth || form.gender || form.address || form.bloodGroup || form.allergies || form.medications || form.medicalHistory);

  async function load(q = query) {
    const data = await api(`/api/patients?q=${encodeURIComponent(q)}`);
    setPatients(data.patients);
    setLimited(Boolean(data.limited));
    setLoaded(true);
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      load(query).catch((err) => setError(err.message));
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);

  function update(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  async function register(event) {
    event.preventDefault();
    setFormError('');
    const problem = personNameError(form.name, { required: true, field: 'Patient name' })
      || personNameError(form.guardian, { field: 'Guardian' })
      || phoneError(form.phone, { required: true })
      || cnicError(form.cnic)
      || dobError(form.dateOfBirth, { required: true })
      || (form.gender ? '' : 'Choose Male, Female or Other');
    if (problem) {
      setFormError(problem);
      return;
    }
    const body = {
      name: form.name, guardian: form.guardian, phone: form.phone, cnic: form.cnic,
      dateOfBirth: form.dateOfBirth, gender: form.gender, address: form.address, confirmDuplicate: form.confirmDuplicate,
    };
    if (user.role === 'admin') {
      Object.assign(body, {
        bloodGroup: form.bloodGroup, allergies: form.allergies, medications: form.medications,
        medicalHistory: form.medicalHistory, notes: form.notes,
      });
    }
    try {
      await api('/api/patients', { method: 'POST', body });
      setOpen(false);
      setForm(EMPTY);
      setNotice('Patient file saved.');
      await load();
    } catch (err) {
      setFormError(err.message);
      if (err.code === 'DUPLICATE_CNIC') update('confirmDuplicate', false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-serif text-4xl text-branddark">Patients</h1>
          <p className="text-sm text-ink/60">
            {user.role === 'dentist'
              ? 'Patients you have treated, prescribed for, or who have an appointment with you.'
              : 'Search by name, file number, phone or CNIC before registering a new file.'}
          </p>
        </div>
        {canRegister && <Button onClick={() => { setForm(EMPTY); setFormError(''); setOpen(true); }}>Register patient</Button>}
      </div>
      {notice && <Banner>{notice}</Banner>}
      {error && <Banner tone="error">{error}</Banner>}
      <Field label="Search the patient file">
        <input className={control} aria-label="Search the patient file" placeholder="Name, phone, file or CNIC" value={query} onChange={(event) => setQuery(event.target.value)} />
      </Field>
      {limited && <p className="text-sm text-ink/70">Showing the latest 200 files. Search by name, phone, file number or CNIC to find an older file.</p>}
      <Card>
        <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] text-left text-sm">
          <thead className="text-ink/50"><tr><th className="py-2">File</th><th>Name</th><th>Phone</th><th>CNIC</th></tr></thead>
          <tbody>
            {patients.map((patient) => (
              <tr key={patient.id} className="border-t border-line">
                <td className="py-2">{patient.fileNumber}</td>
                <td><Link className="font-semibold underline" to={`/patients/${patient.id}`}>{patient.name}</Link></td>
                <td>{patient.phone}</td>
                <td>{patient.cnic}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {loaded && patients.length === 0 && <p className="py-6 text-sm text-ink/70">No active files match that search.</p>}
        </div>
      </Card>
      {open && (
        <Modal title="Register patient" confirmDiscard={registerDirty} onClose={() => setOpen(false)}>
          <form onSubmit={register} className="grid gap-3 md:grid-cols-2">
            {formError && <div className="md:col-span-2"><Banner tone="error">{formError}</Banner></div>}
            <Field label="Name" required error={form.name && personNameError(form.name, { required: true, field: 'Patient name' })} hint="120 characters at most."><input className={control} required maxLength={120} value={form.name} onChange={(event) => update('name', formatPersonName(event.target.value))} /></Field>
            <Field label="Guardian" error={form.guardian && personNameError(form.guardian, { field: 'Guardian' })} hint="120 characters at most."><input className={control} maxLength={120} value={form.guardian} onChange={(event) => update('guardian', formatPersonName(event.target.value))} /></Field>
            <Field label="Phone" required error={phoneError(form.phone, { required: Boolean(form.phone) })} hint="11-digit mobile such as 0300-1234567, or a landline such as 042-35781234."><input className={control} required inputMode="numeric" maxLength={13} value={form.phone} onChange={(event) => update('phone', formatPhone(event.target.value))} /></Field>
            <Field label="CNIC" error={cnicError(form.cnic)} hint="13 digits from the identity card, such as 35202-1234567-1."><input className={control} inputMode="numeric" maxLength={15} placeholder="35202-1234567-1" value={form.cnic} onChange={(event) => update('cnic', formatCnic(event.target.value))} /></Field>
            <Field label="Date of birth" required error={form.dateOfBirth ? dobError(form.dateOfBirth, { required: true }) : ''}><input className={control} type="date" required min={earliestBirthdate()} max={todayInput()} value={form.dateOfBirth} onChange={(event) => update('dateOfBirth', event.target.value)} /></Field>
            <Field label="Gender" required error={form.gender ? '' : 'Choose Male, Female or Other'}>
              <select className={control} required value={form.gender} onChange={(event) => update('gender', event.target.value)}>
                <option value="">Select</option>
                <option>Male</option><option>Female</option><option>Other</option>
              </select>
            </Field>
            <div className="md:col-span-2"><Field label="Address" hint="300 characters at most."><textarea className={control} rows="2" maxLength={300} value={form.address} onChange={(event) => update('address', event.target.value)} /></Field></div>
            {user.role === 'admin' && (
              <>
                <Field label="Blood group">
                  <select className={control} value={form.bloodGroup} onChange={(event) => update('bloodGroup', event.target.value)}>
                    {['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'Unknown'].map((group) => <option key={group || 'blank'} value={group}>{group || 'Not recorded'}</option>)}
                  </select>
                </Field>
                <Field label="Allergies" hint="4000 characters at most."><textarea className={control} rows="2" maxLength={4000} value={form.allergies} onChange={(event) => update('allergies', event.target.value)} /></Field>
                <Field label="Medications" hint="4000 characters at most."><textarea className={control} rows="2" maxLength={4000} value={form.medications} onChange={(event) => update('medications', event.target.value)} /></Field>
                <div className="md:col-span-2"><Field label="Medical history" hint="4000 characters at most."><textarea className={control} rows="3" maxLength={4000} value={form.medicalHistory} onChange={(event) => update('medicalHistory', event.target.value)} /></Field></div>
              </>
            )}
            {user.role === 'receptionist' && <p className="md:col-span-2 text-sm text-ink/60">Allergies, medications and medical history are recorded by the dentist after the file is opened.</p>}
            {formError.includes('CNIC') && (
              <label className="md:col-span-2 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={form.confirmDuplicate} onChange={(event) => update('confirmDuplicate', event.target.checked)} />
                Register a separate file anyway
              </label>
            )}
            <div className="md:col-span-2"><Button explain disabled={!online || Boolean(registerProblem)} title={registerProblem || offlineTitle(online)}>Save file</Button></div>
          </form>
        </Modal>
      )}
    </div>
  );
}
