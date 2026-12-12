import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../context.jsx';
import { blockNumberKey, blockNumberWheel, clinicNameError, emailError, formatClinicName, formatPersonName, formatPhone, formatTitle, formatUsername, labeledError, minutesError, money, moneyInput, passwordError, passwordMatchError, personNameError, phoneError, titleError, usernameError, wholeNumberInput } from '../format.js';
import { setUnsaved } from '../unsaved.js';
import { Banner, Button, Card, ConfirmModal, Field, HoursField, Modal, Pill, SecretInput, control, offlineTitle } from '../ui.jsx';

export default function Settings() {
  const { user, clinic, setClinic, online } = useAuth();
  const admin = user.role === 'admin';
  const [error, setError] = useState('');
  const [dentists, setDentists] = useState([]);
  const [staff, setStaff] = useState([]);
  const [catalog, setCatalog] = useState([]);

  async function load() {
    setDentists((await api('/api/dentists')).dentists);
    setCatalog((await api('/api/treatments/catalog')).catalog);
    if (admin) setStaff((await api('/api/staff')).staff);
  }
  useEffect(() => { load().catch((err) => setError(err.message)); }, []);

  return (
    <div className="space-y-4">
      <h1 className="font-serif text-4xl text-branddark">Clinic</h1>
      {!admin && <p className="text-sm text-ink/70">Only an admin can change the clinic profile, the dentist directory, and the treatment catalog.</p>}
      {error && <Banner tone="error">{error}</Banner>}
      {clinic && <ClinicForm clinic={clinic} admin={admin} online={online} onSaved={setClinic} />}
      <DentistDirectory rows={dentists} admin={admin} online={online} onSaved={load} />
      {admin && <Staff rows={staff} dentists={dentists} onSaved={load} />}
      <Catalog rows={catalog} currency={clinic?.currency} admin={admin} onSaved={load} onError={setError} />
    </div>
  );
}

function ClinicForm({ clinic, admin, online, onSaved }) {
  const [form, setForm] = useState(clinic);
  const [notice, setNotice] = useState('');
  const [formError, setFormError] = useState('');
  useEffect(() => setForm(clinic), [clinic]);
  const nameProblem = clinicNameError(form.name);
  const phoneProblem = phoneError(form.phone);
  const phoneUnchanged = String(form.phone || '') === String(clinic.phone || '');
  const phoneBlocks = Boolean(phoneProblem) && !phoneUnchanged;
  const doctorProblem = personNameError(form.doctorName, { field: 'Doctor name' });
  const clinicDirty = ['name', 'address', 'phone', 'email', 'doctorName', 'workingHours', 'receiptFooter'].some((key) => String(form?.[key] || '') !== String(clinic?.[key] || ''));
  useEffect(() => {
    setUnsaved('clinic', Boolean(admin && clinicDirty));
    return () => setUnsaved('clinic', false);
  }, [admin, clinicDirty]);
  return (
    <Card title="Clinic profile">
      <form className="grid gap-3 md:grid-cols-2" onSubmit={async (event) => {
        event.preventDefault();
        setNotice('');
        const problem = nameProblem || phoneBlocks || emailError(form.email) || doctorProblem;
        if (problem) {
          setFormError(problem);
          return;
        }
        setFormError('');
        try {
          const data = await api('/api/settings/clinic', { method: 'PUT', body: form });
          onSaved(data.clinic);
          setNotice('Clinic profile saved.');
        } catch (err) { setFormError(err.message); }
      }}>
        {notice && <div className="md:col-span-2"><Banner>{notice}</Banner></div>}
        {formError && <div className="md:col-span-2"><Banner tone="error">{formError}</Banner></div>}
        <Field label="Name" required={admin} error={form.name && nameProblem ? nameProblem : ''} hint="120 characters at most."><input className={control} required={admin} maxLength={120} disabled={!admin} value={form.name || ''} onChange={(event) => setForm({ ...form, name: formatClinicName(event.target.value) })} /></Field>
        <Field label="Phone" error={phoneProblem} hint="Mobile 0300-1234567, or a landline such as 042-35781234. Leave blank if there is no phone."><input className={control} inputMode="numeric" maxLength={13} disabled={!admin} value={form.phone || ''} onChange={(event) => setForm({ ...form, phone: formatPhone(event.target.value) })} /></Field>
        <Field label="Email" error={emailError(form.email)} hint="Use a full address, such as clinic@example.com."><input className={control} type="email" maxLength={120} disabled={!admin} value={form.email || ''} onChange={(event) => setForm({ ...form, email: event.target.value })} /></Field>
        <Field label="Doctor name" error={form.doctorName && doctorProblem ? doctorProblem : ''} hint="120 characters at most."><input className={control} maxLength={120} disabled={!admin} value={form.doctorName || ''} onChange={(event) => setForm({ ...form, doctorName: formatPersonName(event.target.value) })} /></Field>
        <HoursField value={form.workingHours || ''} disabled={!admin} onChange={(workingHours) => setForm({ ...form, workingHours })} />
        <div className="md:col-span-2"><Field label="Address" hint="300 characters at most."><textarea className={control} rows="2" maxLength={300} disabled={!admin} value={form.address || ''} onChange={(event) => setForm({ ...form, address: event.target.value })} /></Field></div>
        <div className="md:col-span-2"><Field label="Receipt footer" hint="400 characters at most."><textarea className={control} rows="2" maxLength={400} disabled={!admin} value={form.receiptFooter || ''} onChange={(event) => setForm({ ...form, receiptFooter: event.target.value })} /></Field></div>
        {admin && <div><Button explain disabled={!online || Boolean(nameProblem || phoneBlocks || emailError(form.email) || doctorProblem)} title={nameProblem || (phoneBlocks && phoneProblem) || emailError(form.email) || doctorProblem || offlineTitle(online)}>Save clinic profile</Button></div>}
      </form>
    </Card>
  );
}

function DentistDirectory({ rows, admin, online, onSaved }) {
  const [form, setForm] = useState({ name: '', phone: '', specialization: '', workingHours: '' });
  const [formError, setFormError] = useState('');
  const [editing, setEditing] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const phoneProblem = phoneError(form.phone);
  const nameProblem = personNameError(form.name, { required: true, field: 'Dentist name' });
  const specialtyProblem = titleError(form.specialization, { field: 'Specialization' });
  const editingRow = editing && rows.find((row) => row.id === editing.id);
  const editingDirty = Boolean(editingRow && (
    editing.name !== editingRow.name
    || (editing.phone || '') !== (editingRow.phone || '')
    || (editing.specialization || '') !== (editingRow.specialization || '')
    || (editing.workingHours || '') !== (editingRow.workingHours || '')
  ));
  const addDirty = Boolean(form.name || form.phone || form.specialization || form.workingHours);
  useEffect(() => {
    setUnsaved('dentist-add', Boolean(admin && addDirty));
    return () => setUnsaved('dentist-add', false);
  }, [admin, addDirty]);
  return (
    <Card title="Dentist directory">
      <p className="mb-3 text-sm text-ink/60">A directory profile is not a login. Link a staff account to a dentist before that dentist can record treatment.</p>
      {rows.map((row) => (
        <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 text-sm">
          <div>
            <p className="font-semibold">{row.name}</p>
            <p className="text-ink/60">{row.specialization || 'General'} · {row.phone || 'No phone'} · {row.workingHours || 'Hours not set'}</p>
          </div>
          <div className="flex items-center gap-2">
            <Pill tone={row.active ? 'good' : 'bad'}>{row.active ? 'Active' : 'Inactive'}</Pill>
            {admin && <Button variant="ghost" onClick={() => setEditing({ id: row.id, name: row.name, phone: row.phone || '', specialization: row.specialization || '', workingHours: row.workingHours || '', error: '' })}>Edit</Button>}
            {admin && <Button variant="ghost" onClick={() => setConfirm(row)}>{row.active ? 'Deactivate' : 'Activate'}</Button>}
          </div>
        </div>
      ))}
      {admin && (
        <form className="mt-3 grid gap-3 md:grid-cols-2" onSubmit={async (event) => {
          event.preventDefault();
          const problem = nameProblem || phoneProblem || specialtyProblem;
          if (problem) {
            setFormError(problem);
            return;
          }
          setFormError('');
          try {
            await api('/api/dentists', { method: 'POST', body: form });
            setForm({ name: '', phone: '', specialization: '', workingHours: '' });
            await onSaved();
          } catch (err) { setFormError(err.message); }
        }}>
          {formError && <div className="md:col-span-2"><Banner tone="error">{formError}</Banner></div>}
          <Field label="Name" required error={form.name && nameProblem ? nameProblem : ''} hint="120 characters at most."><input className={control} required maxLength={120} value={form.name} onChange={(event) => setForm({ ...form, name: formatPersonName(event.target.value) })} /></Field>
          <Field label="Phone" error={phoneProblem} hint="Mobile 0300-1234567, or a landline such as 042-35781234. Leave blank if there is no phone."><input className={control} inputMode="numeric" maxLength={13} value={form.phone} onChange={(event) => setForm({ ...form, phone: formatPhone(event.target.value) })} /></Field>
          <Field label="Specialization" error={form.specialization && specialtyProblem ? specialtyProblem : ''} hint="Letters only, such as Orthodontics. 120 characters at most."><input className={control} maxLength={120} value={form.specialization} onChange={(event) => setForm({ ...form, specialization: formatTitle(event.target.value) })} /></Field>
          <HoursField value={form.workingHours} onChange={(workingHours) => setForm({ ...form, workingHours })} />
          <div><Button explain disabled={!online || Boolean((form.name && nameProblem) || phoneProblem || (form.specialization && specialtyProblem))} title={(form.name && nameProblem) || phoneProblem || (form.specialization && specialtyProblem) || offlineTitle(online)}>Add dentist</Button></div>
        </form>
      )}
      {editing && (
        <Modal title={`Edit ${editing.name}`} confirmDiscard={editingDirty} onClose={() => setEditing(null)}>
          <form className="grid gap-3 md:grid-cols-2" onSubmit={async (event) => {
            event.preventDefault();
            const problem = personNameError(editing.name, { required: true, field: 'Dentist name' }) || phoneError(editing.phone) || titleError(editing.specialization, { field: 'Specialization' });
            if (problem) {
              setEditing({ ...editing, error: problem });
              return;
            }
            try {
              await api(`/api/dentists/${editing.id}`, { method: 'PATCH', body: { name: editing.name, phone: editing.phone, specialization: editing.specialization, workingHours: editing.workingHours } });
              setEditing(null);
              await onSaved();
            } catch (err) { setEditing({ ...editing, error: err.message }); }
          }}>
            {editing.error && <div className="md:col-span-2"><Banner tone="error">{editing.error}</Banner></div>}
            <Field label="Name" required error={personNameError(editing.name, { required: true, field: 'Dentist name' })} hint="120 characters at most."><input className={control} required maxLength={120} value={editing.name} onChange={(event) => setEditing({ ...editing, name: formatPersonName(event.target.value) })} /></Field>
            <Field label="Phone" error={phoneError(editing.phone)} hint="Mobile 0300-1234567, or a landline such as 042-35781234."><input className={control} inputMode="numeric" maxLength={13} value={editing.phone} onChange={(event) => setEditing({ ...editing, phone: formatPhone(event.target.value) })} /></Field>
            <Field label="Specialization" error={titleError(editing.specialization, { field: 'Specialization' })} hint="Letters only, such as Orthodontics. 120 characters at most."><input className={control} maxLength={120} value={editing.specialization} onChange={(event) => setEditing({ ...editing, specialization: formatTitle(event.target.value) })} /></Field>
            <HoursField value={editing.workingHours} onChange={(workingHours) => setEditing({ ...editing, workingHours })} />
            <div><Button explain disabled={!online || Boolean(personNameError(editing.name, { required: true, field: 'Dentist name' }) || phoneError(editing.phone) || titleError(editing.specialization, { field: 'Specialization' }))} title={personNameError(editing.name, { required: true, field: 'Dentist name' }) || phoneError(editing.phone) || titleError(editing.specialization, { field: 'Specialization' }) || offlineTitle(online)}>Save dentist</Button></div>
          </form>
        </Modal>
      )}
      {confirm && (
        <ConfirmModal
          title={confirm.active ? `Deactivate ${confirm.name}` : `Activate ${confirm.name}`}
          danger={confirm.active}
          confirmLabel={confirm.active ? 'Deactivate' : 'Activate'}
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            try {
              await api(`/api/dentists/${confirm.id}`, { method: 'PATCH', body: { active: !confirm.active } });
              setConfirm(null);
              await onSaved();
            } catch (err) { setFormError(err.message); setConfirm(null); }
          }}
        >
          {confirm.active ? 'They can no longer be booked until you activate them.' : 'They can be booked again.'}
        </ConfirmModal>
      )}
    </Card>
  );
}

function Staff({ rows, dentists, onSaved }) {
  const [form, setForm] = useState({ username: '', fullName: '', role: 'receptionist', password: '', confirm: '', dentistId: '' });
  const [formError, setFormError] = useState('');
  const [saved, setSaved] = useState('');
  const [reset, setReset] = useState(null);
  const [editing, setEditing] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const linked = new Set(rows.map((row) => row.dentistId).filter(Boolean));
  const availableDentists = dentists.filter((dentist) => dentist.active && !linked.has(dentist.id));
  const editingRow = editing && rows.find((row) => row.id === editing.id);
  const editingDirty = Boolean(editingRow && (editing.fullName !== editingRow.fullName || editing.username !== editingRow.username));
  const addDirty = Boolean(form.username || form.fullName || form.password || form.confirm || form.dentistId || form.role !== 'receptionist');
  const passwordProblem = passwordError(form.password);
  const matchProblem = passwordMatchError(form.password, form.confirm);
  const createProblem = personNameError(form.fullName, { required: true, field: 'Full name' })
    || (!form.username ? 'Enter a username' : usernameError(form.username))
    || (!form.password ? 'Enter a password' : passwordProblem)
    || (!form.confirm ? 'Type the password again' : matchProblem)
    || (form.role === 'dentist' && !form.dentistId ? 'Choose the dentist this login belongs to.' : '');
  const resetProblem = reset
    ? (!reset.password ? 'Enter a new password' : passwordError(reset.password) || (!reset.confirm ? 'Type the new password again' : passwordMatchError(reset.password, reset.confirm)))
    : '';
  useEffect(() => {
    setUnsaved('staff-add', addDirty);
    return () => setUnsaved('staff-add', false);
  }, [addDirty]);
  return (
    <Card title="Staff accounts">
      {rows.map((row) => (
        <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 text-sm">
          <div>
            <p className="font-semibold">{row.fullName}</p>
            <p className="text-ink/70">{row.username} · {row.role}{row.dentistName ? ` · ${row.dentistName}` : ''}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={row.active ? 'good' : 'bad'}>{row.active ? 'Active' : 'Inactive'}</Pill>
            <Button variant="ghost" onClick={() => setEditing({ id: row.id, fullName: row.fullName, username: row.username, error: '' })}>Edit</Button>
            <Button variant="ghost" onClick={() => setReset({ id: row.id, username: row.username, password: '', confirm: '', error: '' })}>Reset password</Button>
            <Button variant="ghost" onClick={() => setConfirm(row)}>{row.active ? 'Deactivate' : 'Activate'}</Button>
          </div>
        </div>
      ))}
      <form className="mt-3 grid gap-3 md:grid-cols-2" onSubmit={async (event) => {
        event.preventDefault();
        setFormError('');
        setSaved('');
        if (createProblem) {
          setFormError(form.role === 'dentist' && !form.dentistId
            ? (availableDentists.length ? 'Choose the dentist this login belongs to.' : 'Add a dentist in the directory first. Each dentist profile can have one login.')
            : createProblem);
          return;
        }
        try {
          await api('/api/staff', { method: 'POST', body: { username: form.username, fullName: form.fullName, role: form.role, password: form.password, dentistId: form.dentistId ? Number(form.dentistId) : null } });
          const name = form.fullName;
          setForm({ username: '', fullName: '', role: 'receptionist', password: '', confirm: '', dentistId: '' });
          setSaved(`${name} can sign in with the new username and password.`);
          await onSaved();
        } catch (err) {
          setFormError(err.message);
        }
      }}>
        <Field label="Full name" required error={form.fullName && personNameError(form.fullName, { required: true, field: 'Full name' })} hint="120 characters at most."><input className={control} required maxLength={120} value={form.fullName} onChange={(event) => setForm({ ...form, fullName: formatPersonName(event.target.value) })} /></Field>
        <Field label="Username" required error={form.username && usernameError(form.username)} hint="3 to 32 letters, numbers, dots, underscores or hyphens. Saved in lowercase."><input className={control} required autoComplete="off" maxLength={32} value={form.username} onChange={(event) => setForm({ ...form, username: formatUsername(event.target.value) })} /></Field>
        <Field label="Role">
          <select className={control} value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value, dentistId: '' })}>
            <option value="admin">Admin</option>
            <option value="dentist">Dentist</option>
            <option value="receptionist">Receptionist</option>
          </select>
        </Field>
        <Field label="Password" required error={passwordProblem} hint="At least 8 characters, with a letter and a number.">
          <SecretInput required value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} />
        </Field>
        <Field label="Type the password again" required error={matchProblem}>
          <SecretInput required value={form.confirm} onChange={(event) => setForm({ ...form, confirm: event.target.value })} />
        </Field>
        {form.role === 'dentist' && (
          <Field label="Linked dentist">
            <select className={control} required value={form.dentistId} onChange={(event) => setForm({ ...form, dentistId: event.target.value })}>
              <option value="">Choose a dentist</option>
              {availableDentists.map((dentist) => <option key={dentist.id} value={dentist.id}>{dentist.name}</option>)}
            </select>
          </Field>
        )}
        {formError && <div className="md:col-span-2"><Banner tone="error">{formError}</Banner></div>}
        {saved && <div className="md:col-span-2"><Banner tone="info">{saved}</Banner></div>}
        <div className="md:col-span-2"><Button type="submit" explain disabled={Boolean(createProblem)} title={createProblem || ''}>Create account</Button></div>
      </form>
      {reset && (
        <Modal title={`New password for ${reset.username}`} confirmDiscard={Boolean(reset.password || reset.confirm)} onClose={() => setReset(null)}>
          <form className="space-y-3" onSubmit={async (event) => {
            event.preventDefault();
            const problem = passwordError(reset.password) || passwordMatchError(reset.password, reset.confirm);
            if (problem) {
              setReset({ ...reset, error: problem });
              return;
            }
            try {
              await api(`/api/staff/${reset.id}`, { method: 'PATCH', body: { password: reset.password } });
              setReset(null);
              setSaved(`${reset.username} must sign in with the new password.`);
              await onSaved();
            } catch (err) {
              setReset({ ...reset, error: err.message });
            }
          }}>
            {reset.error && <Banner tone="error">{reset.error}</Banner>}
            <p className="text-sm text-ink/70">This signs that account out. Use at least 8 characters, with a letter and a number.</p>
            <Field label="New password" required error={passwordError(reset.password)} hint="At least 8 characters, with a letter and a number."><SecretInput required value={reset.password} onChange={(event) => setReset({ ...reset, password: event.target.value })} /></Field>
            <Field label="Type it again" required error={passwordMatchError(reset.password, reset.confirm)}><SecretInput required value={reset.confirm} onChange={(event) => setReset({ ...reset, confirm: event.target.value })} /></Field>
            <Button type="submit" explain disabled={Boolean(resetProblem)} title={resetProblem || ''}>Save password</Button>
          </form>
        </Modal>
      )}
      {editing && (
        <Modal title="Edit staff account" confirmDiscard={editingDirty} onClose={() => setEditing(null)}>
          <form className="space-y-3" onSubmit={async (event) => {
            event.preventDefault();
            const problem = personNameError(editing.fullName, { required: true, field: 'Full name' }) || usernameError(editing.username);
            if (problem) {
              setEditing({ ...editing, error: problem });
              return;
            }
            try {
              await api(`/api/staff/${editing.id}`, { method: 'PATCH', body: { fullName: editing.fullName, username: editing.username } });
              setEditing(null);
              setSaved('Staff account updated. A changed username signs that person out.');
              await onSaved();
            } catch (err) { setEditing({ ...editing, error: err.message }); }
          }}>
            {editing.error && <Banner tone="error">{editing.error}</Banner>}
            <Field label="Full name" required error={personNameError(editing.fullName, { required: true, field: 'Full name' })} hint="120 characters at most."><input className={control} required maxLength={120} value={editing.fullName} onChange={(event) => setEditing({ ...editing, fullName: formatPersonName(event.target.value) })} /></Field>
            <Field label="Username" required error={usernameError(editing.username)} hint="Changing the username signs that person out."><input className={control} required maxLength={32} value={editing.username} onChange={(event) => setEditing({ ...editing, username: formatUsername(event.target.value) })} /></Field>
            <Button type="submit">Save account</Button>
          </form>
        </Modal>
      )}
      {confirm && (
        <ConfirmModal
          title={confirm.active ? `Deactivate ${confirm.fullName}` : `Activate ${confirm.fullName}`}
          danger={confirm.active}
          confirmLabel={confirm.active ? 'Deactivate' : 'Activate'}
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            try {
              await api(`/api/staff/${confirm.id}`, { method: 'PATCH', body: { active: !confirm.active } });
              setConfirm(null);
              await onSaved();
            } catch (err) { setFormError(err.message); setConfirm(null); }
          }}
        >
          {confirm.active ? 'They will be signed out and cannot sign in until an admin activates the account.' : 'They can sign in again.'}
        </ConfirmModal>
      )}
    </Card>
  );
}

function Catalog({ rows, currency, admin, onSaved, onError }) {
  const blank = { name: '', description: '', price: '', durationMinutes: 30 };
  const [form, setForm] = useState(blank);
  const [editingId, setEditingId] = useState(null);
  const [formError, setFormError] = useState('');
  const nameProblem = labeledError(form.name, { required: true, max: 80, field: 'Procedure name' });
  const editingRow = editingId ? rows.find((row) => row.id === editingId) : null;
  const catalogDirty = editingRow
    ? form.name !== editingRow.name || (form.description || '') !== (editingRow.description || '') || String(form.price) !== String(editingRow.price) || Number(form.durationMinutes) !== Number(editingRow.durationMinutes)
    : Boolean(form.name || form.description || String(form.price || '') || Number(form.durationMinutes) !== 30);
  useEffect(() => {
    setUnsaved('catalog', Boolean(admin && catalogDirty));
    return () => setUnsaved('catalog', false);
  }, [admin, catalogDirty]);
  return (
    <Card title="Treatment catalog">
      {rows.map((row) => (
        <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 text-sm">
          <div>
            <p className="font-semibold">{row.name}</p>
            <p className="text-ink/60">{money(row.price, currency)} · {row.durationMinutes} min{row.description ? ` · ${row.description}` : ''}</p>
          </div>
          <div className="flex items-center gap-2">
            <Pill tone={row.active ? 'good' : 'neutral'}>{row.active ? 'Active' : 'Inactive'}</Pill>
            {admin && (
              <Button type="button" variant="ghost" onClick={() => {
                setFormError('');
                setEditingId(row.id);
                setForm({ name: row.name, description: row.description || '', price: row.price, durationMinutes: row.durationMinutes });
              }}>Edit</Button>
            )}
            {admin && <Button type="button" variant="ghost" onClick={async () => { try { await api(`/api/treatments/catalog/${row.id}`, { method: 'PATCH', body: { active: !row.active } }); await onSaved(); } catch (err) { onError(err.message); } }}>{row.active ? 'Retire' : 'Restore'}</Button>}
          </div>
        </div>
      ))}
      {admin && (
        <form className="mt-3 grid gap-3 md:grid-cols-2" onSubmit={async (event) => {
          event.preventDefault();
          setFormError('');
          if (nameProblem || minutesError(form.durationMinutes)) {
            setFormError(nameProblem || minutesError(form.durationMinutes));
            return;
          }
          const body = { name: form.name, description: form.description, price: Number(form.price), durationMinutes: Number(form.durationMinutes) };
          try {
            if (editingId) {
              await api(`/api/treatments/catalog/${editingId}`, { method: 'PATCH', body });
            } else {
              await api('/api/treatments/catalog', { method: 'POST', body });
            }
            setEditingId(null);
            setForm(blank);
            await onSaved();
          } catch (err) { setFormError(err.message); }
        }}>
          <Field label="Procedure" error={form.name ? nameProblem : ''} hint="80 characters at most."><input className={control} required maxLength={80} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value.slice(0, 80) })} /></Field>
          <Field label="Price"><input className={control} type="number" min="0" step="0.01" required value={form.price} ref={blockNumberWheel} onKeyDown={blockNumberKey} onChange={(event) => setForm({ ...form, price: moneyInput(event.target.value) })} /></Field>
          <Field label="Minutes" error={minutesError(form.durationMinutes)} hint="5 to 480."><input className={control} type="number" min="5" max="480" step="1" required value={form.durationMinutes} ref={blockNumberWheel} onKeyDown={(event) => blockNumberKey(event, { integer: true })} onChange={(event) => setForm({ ...form, durationMinutes: wholeNumberInput(event.target.value, { max: 480 }) })} /></Field>
          <div className="md:col-span-2"><Field label="Description" hint="400 characters at most."><textarea className={control} rows="2" maxLength={400} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value.slice(0, 400) })} /></Field></div>
          {formError && <div className="md:col-span-2"><Banner tone="error">{formError}</Banner></div>}
          <div className="flex gap-2">
            <Button type="submit" explain disabled={Boolean((form.name && nameProblem) || minutesError(form.durationMinutes))} title={(form.name && nameProblem) || minutesError(form.durationMinutes) || ''}>{editingId ? 'Save changes' : 'Add procedure'}</Button>
            {editingId && <Button type="button" variant="ghost" onClick={() => { setEditingId(null); setForm(blank); setFormError(''); }}>Cancel</Button>}
          </div>
        </form>
      )}
    </Card>
  );
}
