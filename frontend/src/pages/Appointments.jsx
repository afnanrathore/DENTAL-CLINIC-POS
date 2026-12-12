import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../context.jsx';
import { blockNumberKey, blockNumberWheel, fromLocalInput, minutesError, nowLocalInput, reasonError, when, wholeNumberInput } from '../format.js';
import { Banner, Button, Card, Field, Modal, PatientPicker, Pill, control, offlineTitle, statusTone } from '../ui.jsx';
import { APPOINTMENT_STATUSES } from '../format.js';

function bookingProblem(form) {
  const startPast = form.startsAt && new Date(form.startsAt).getTime() < Date.now() - 60000;
  return (!form.patientId && 'Choose a patient from the search list.')
    || (!form.dentistId && 'Choose a dentist.')
    || (!form.startsAt && 'Choose a start time.')
    || (startPast && 'Choose a start time that has not already passed.')
    || minutesError(form.durationMinutes)
    || (!form.catalogIds.some(Boolean) && 'Choose at least one treatment.')
    || '';
}

export default function Appointments() {
  const { user, online } = useAuth();
  const canEdit = user.role === 'admin' || user.role === 'receptionist';
  const [rows, setRows] = useState([]);
  const [dentists, setDentists] = useState([]);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ patientId: '', dentistId: '', startsAt: '', durationMinutes: 30, catalogIds: [''], notes: '' });
  const [catalog, setCatalog] = useState([]);
  const [cancelId, setCancelId] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState('');
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [statusDraft, setStatusDraft] = useState({});
  const [noShowReason, setNoShowReason] = useState({});
  const [statusError, setStatusError] = useState({});
  const [earliest, setEarliest] = useState(nowLocalInput());
  const [loaded, setLoaded] = useState(false);

  async function load() {
    const data = await api('/api/appointments?all=1');
    setRows(data.appointments);
    setLoaded(true);
  }
  useEffect(() => { load().catch((err) => setError(err.message)); }, []);
  useEffect(() => { api('/api/dentists?active=true').then((data) => setDentists(data.dentists)).catch(() => {}); api('/api/treatments/catalog?active=true').then((data) => setCatalog(data.catalog)).catch(() => {}); }, []);
  useEffect(() => {
    if (!open) return undefined;
    setEarliest(nowLocalInput());
    const timer = setInterval(() => setEarliest(nowLocalInput()), 30000);
    return () => clearInterval(timer);
  }, [open]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-serif text-4xl text-branddark">Appointments</h1>
          <p className="text-sm text-ink/70">Every booked visit is listed here. The dashboard keeps today's schedule.</p>
          {!canEdit && <p className="text-sm text-ink/70">Reception books and changes appointments. This list is the book for your chair.</p>}
        </div>
        {canEdit && <Button onClick={() => { setFormError(''); setForm({ patientId: '', dentistId: '', startsAt: '', durationMinutes: 30, catalogIds: [''], notes: '' }); setOpen(true); }}>Book appointment</Button>}
      </div>
      {notice && <Banner>{notice}</Banner>}
      {error && <Banner tone="error">{error}</Banner>}
      <Card>
        {loaded && rows.length === 0 && <p className="text-sm text-ink/60">No appointments booked.</p>}
        <div className="space-y-3">
          {rows.map((row) => (
            <article key={row.id} className="grid gap-2 border-b border-line py-3 md:grid-cols-[180px_1fr_auto]">
              <div>
                <p className="font-semibold">{when(row.startsAt)}</p>
                <p className="text-xs text-ink/50">{row.durationMinutes} min</p>
              </div>
              <div className="text-sm">
                <Link className="font-semibold underline" to={`/patients/${row.patient.id}`}>{row.patient.name}</Link>
                <p>{row.dentist.name} · {row.reason}</p>
                {row.notes && <p className="text-ink/70">{row.notes}</p>}
                {row.cancelReason && <p className="text-ink/70">Reason: {row.cancelReason}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Pill tone={statusTone(row.status)}>{row.status}</Pill>
                {canEdit && row.status !== 'Cancelled' && (
                  <>
                    <select className={control} aria-label={`Status for ${row.patient.name}`} value={statusDraft[row.id] || row.status} onChange={(event) => setStatusDraft({ ...statusDraft, [row.id]: event.target.value })}>
                      {APPOINTMENT_STATUSES.map((status) => <option key={status}>{status}</option>)}
                    </select>
                    {(statusDraft[row.id] || row.status) === 'No-show' && statusDraft[row.id] && statusDraft[row.id] !== row.status && (
                      <Field label="No-show reason" error={(noShowReason[row.id] || '').trim() ? reasonError(noShowReason[row.id]) : ''} hint="A few words, not only numbers.">
                        <input className={control} aria-label="No-show reason" maxLength={300} value={noShowReason[row.id] || ''} onChange={(event) => setNoShowReason({ ...noShowReason, [row.id]: event.target.value })} />
                      </Field>
                    )}
                    {statusError[row.id] && <p className="text-sm text-clay">{statusError[row.id]}</p>}
                    {statusDraft[row.id] && statusDraft[row.id] !== row.status && (
                      <Button type="button" explain title={(statusDraft[row.id] === 'No-show' && (reasonError(noShowReason[row.id]) || ((noShowReason[row.id] || '').trim() ? '' : 'Enter a no-show reason in words.'))) || offlineTitle(online)} disabled={!online || (statusDraft[row.id] === 'No-show' && Boolean(reasonError(noShowReason[row.id]) || !(noShowReason[row.id] || '').trim()))} onClick={async () => {
                        const noShowProblem = statusDraft[row.id] === 'No-show'
                          ? (reasonError(noShowReason[row.id]) || ((noShowReason[row.id] || '').trim() ? '' : 'Enter a no-show reason in words.'))
                          : '';
                        if (noShowProblem) {
                          setStatusError({ ...statusError, [row.id]: noShowProblem });
                          return;
                        }
                        try {
                          await api(`/api/appointments/${row.id}`, { method: 'PATCH', body: { status: statusDraft[row.id], noShowReason: noShowReason[row.id] || '' } });
                          setNotice(`${row.patient.name} is now ${statusDraft[row.id]}.`);
                          setError('');
                          setStatusError((current) => { const next = { ...current }; delete next[row.id]; return next; });
                          setStatusDraft((current) => { const next = { ...current }; delete next[row.id]; return next; });
                          await load();
                        } catch (err) { setStatusError({ ...statusError, [row.id]: err.message }); }
                      }}>Update status</Button>
                    )}
                    <Button variant="ghost" onClick={() => { setCancelId(row.id); setCancelReason(''); setCancelError(''); }}>Cancel</Button>
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      </Card>
      {open && (
        <Modal title="Book appointment" confirmDiscard={Boolean(form.patientId || form.dentistId || form.startsAt || form.notes || form.catalogIds.some(Boolean) || String(form.durationMinutes) !== '30')} onClose={() => setOpen(false)}>
          <form className="grid gap-3 md:grid-cols-2" onSubmit={async (event) => {
            event.preventDefault();
            setFormError('');
            const problem = bookingProblem(form);
            if (problem) {
              setFormError(problem);
              if (form.startsAt && new Date(form.startsAt).getTime() < Date.now() - 60000) setEarliest(nowLocalInput());
              return;
            }
            const catalogIds = form.catalogIds.filter(Boolean);
            try {
              await api('/api/appointments', { method: 'POST', body: { patientId: Number(form.patientId), dentistId: Number(form.dentistId), catalogIds: catalogIds.map(Number), startsAt: fromLocalInput(form.startsAt), durationMinutes: Number(form.durationMinutes), notes: form.notes } });
              setOpen(false);
              setNotice(`Appointment saved for ${when(fromLocalInput(form.startsAt))}.`);
              await load();
            } catch (err) { setFormError(err.message); }
          }}>
            {formError && <div className="md:col-span-2"><Banner tone="error">{formError}</Banner></div>}
            <div className="md:col-span-2">
              <PatientPicker value={form.patientId} onChange={(patientId) => setForm({ ...form, patientId })} />
            </div>
            <Field label="Dentist" required>
              <select className={control} required value={form.dentistId} onChange={(event) => setForm({ ...form, dentistId: event.target.value })}>
                <option value="">Select</option>
                {dentists.map((dentist) => <option key={dentist.id} value={dentist.id}>{dentist.name}</option>)}
              </select>
            </Field>
            <Field label="Start" required error={form.startsAt && new Date(form.startsAt).getTime() < Date.now() - 60000 ? 'Choose a start time that has not already passed.' : ''}><input className={control} required type="datetime-local" min={earliest} value={form.startsAt} onChange={(event) => setForm({ ...form, startsAt: event.target.value })} /></Field>
            <Field label="Duration (minutes)" error={minutesError(form.durationMinutes)} hint="Minutes fill from the treatments you choose. You can still change them. Use a whole number from 5 to 480. The visit must finish before closing."><input className={control} type="number" min="5" max="480" step="1" required value={form.durationMinutes} ref={blockNumberWheel} onKeyDown={(event) => blockNumberKey(event, { integer: true })} onChange={(event) => setForm({ ...form, durationMinutes: wholeNumberInput(event.target.value, { max: 480 }) })} /></Field>
            <div className="space-y-2 md:col-span-2">
              <p className="text-sm font-semibold">Treatments <span className="text-clay">*</span></p>
              {form.catalogIds.map((catalogId, index) => (
                <div key={index} className="flex gap-2">
                  <select className={control} value={catalogId} aria-label={`Treatment ${index + 1}`} onChange={(event) => {
                    const catalogIds = form.catalogIds.slice();
                    catalogIds[index] = event.target.value;
                    const minutes = catalogIds.reduce((sum, id) => {
                      const item = catalog.find((entry) => String(entry.id) === String(id));
                      return sum + (item ? Number(item.durationMinutes) : 0);
                    }, 0);
                    setForm({ ...form, catalogIds, durationMinutes: minutes || form.durationMinutes });
                  }}>
                    <option value="">Select</option>
                    {catalog.filter((item) => String(item.id) === String(catalogId) || !form.catalogIds.some((id) => String(id) === String(item.id))).map((item) => (
                      <option key={item.id} value={item.id}>{item.name}</option>
                    ))}
                  </select>
                  {form.catalogIds.length > 1 && (
                    <Button type="button" variant="ghost" onClick={() => {
                      const catalogIds = form.catalogIds.filter((_, item) => item !== index);
                      const minutes = catalogIds.reduce((sum, id) => {
                        const item = catalog.find((entry) => String(entry.id) === String(id));
                        return sum + (item ? Number(item.durationMinutes) : 0);
                      }, 0);
                      setForm({ ...form, catalogIds, durationMinutes: minutes || 30 });
                    }}>Remove</Button>
                  )}
                </div>
              ))}
              <Button type="button" variant="ghost" onClick={() => setForm({ ...form, catalogIds: [...form.catalogIds, ''] })}>Add treatment</Button>
            </div>
            <div className="md:col-span-2"><Field label="Notes" hint="2000 characters at most."><textarea className={control} rows="2" maxLength={2000} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></Field></div>
            <Button explain disabled={!online || Boolean(bookingProblem(form))} title={bookingProblem(form) || offlineTitle(online)}>Save appointment</Button>
          </form>
        </Modal>
      )}
      {cancelId && (
        <Modal title="Cancel appointment" confirmDiscard={Boolean(cancelReason.trim())} onClose={() => setCancelId(null)}>
          <form className="space-y-3" onSubmit={async (event) => {
            event.preventDefault();
            setCancelError('');
            try {
              await api(`/api/appointments/${cancelId}/cancel`, { method: 'POST', body: { confirm: true, reason: cancelReason } });
              setCancelId(null);
              setNotice('Appointment cancelled.');
              await load();
            } catch (err) {
              setCancelError(err.message);
            }
          }}>
            {cancelError && <Banner tone="error">{cancelError}</Banner>}
            <Banner tone="warn">The time is released only after you confirm the cancellation.</Banner>
            <Field label="Reason" required error={reasonError(cancelReason)} hint="At least a few words, such as patient asked to move the visit."><input className={control} required minLength={3} maxLength={300} value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} /></Field>
            <Button variant="danger" explain disabled={!online || Boolean(reasonError(cancelReason) || cancelReason.trim().length < 3)} title={reasonError(cancelReason) || (cancelReason.trim().length < 3 ? 'Enter a reason in words.' : '') || offlineTitle(online)}>Confirm cancellation</Button>
          </form>
        </Modal>
      )}
    </div>
  );
}
