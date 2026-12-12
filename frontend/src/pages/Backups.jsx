import { useEffect, useState } from 'react';
import { api, download } from '../api.js';
import { useAuth } from '../context.jsx';
import { when } from '../format.js';
import { Banner, Button, Card, Field, control } from '../ui.jsx';

export default function Backups() {
  const { online } = useAuth();
  const [rows, setRows] = useState([]);
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [selected, setSelected] = useState('');
  const [uploaded, setUploaded] = useState(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    const data = await api('/api/backups');
    setRows(data.backups);
    setStatus(data.status);
  }
  useEffect(() => { load().catch((err) => setError(err.message)); }, []);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-serif text-4xl text-branddark">Backups</h1>
          <p className="text-sm text-ink/60">A safety copy is written before any restore replaces the live clinic data.</p>
        </div>
        <Button disabled={!online || busy} onClick={async () => {
          setBusy(true);
          setError('');
          try {
            await api('/api/backups', { method: 'POST', body: {} });
            setMessage('A live backup was saved.');
            await load();
          } catch (err) { setError(err.message); }
          finally { setBusy(false); }
        }}>Create backup</Button>
      </div>
      {status?.alert && <Banner tone="warn">{status.alert}</Banner>}
      {error && <Banner tone="error">{error}</Banner>}
      {message && <Banner>{message}</Banner>}
      <Card title="Stored backups">
        {rows.length === 0 && <p className="text-sm text-ink/60">No backup has been recorded yet.</p>}
        {rows.map((row) => (
          <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 text-sm">
            <div>
              <p className="font-semibold">{row.filename}</p>
              <p className="text-xs text-ink/50">{when(row.createdAt)} · {row.kind} · {row.status} · {Math.round((row.byteSize || 0) / 1024)} KB</p>
            </div>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => download(`/api/backups/${row.id}/download`, row.filename)}>Download</Button>
              <Button variant="ghost" onClick={() => setSelected(String(row.id))}>Use for restore</Button>
            </div>
          </div>
        ))}
      </Card>
      <Card title="Restore">
        <form className="space-y-3" onSubmit={async (event) => {
          event.preventDefault();
          if (!confirm) return;
          setBusy(true);
          setError('');
          try {
            const body = { confirm: true };
            if (uploaded) body.backup = uploaded;
            else body.backupId = Number(selected);
            await api('/api/backups/restore', { method: 'POST', body });
            setMessage('Restore finished. The safety copy is listed with the backups.');
            setUploaded(null);
            setConfirm(false);
            await load();
          } catch (err) { setError(err.message); }
          finally { setBusy(false); }
        }}>
          <Field label="Stored backup">
            <select className={control} value={selected} onChange={(event) => { setSelected(event.target.value); setUploaded(null); }}>
              <option value="">Select a stored backup</option>
              {rows.filter((row) => row.status === 'success').map((row) => <option key={row.id} value={row.id}>{row.filename}</option>)}
            </select>
          </Field>
          <Field label="Or upload a backup file">
            <input className={control} type="file" accept="application/json,.json" onChange={async (event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              setUploaded(JSON.parse(await file.text()));
              setSelected('');
            }} />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={confirm} onChange={(event) => setConfirm(event.target.checked)} />
            I understand this replaces the live clinic data. A safety copy is kept first.
          </label>
          <Button variant="danger" disabled={!online || busy || !confirm || (!selected && !uploaded)}>Restore clinic data</Button>
        </form>
      </Card>
    </div>
  );
}
