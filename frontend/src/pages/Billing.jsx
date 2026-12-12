import { useEffect, useState } from 'react';
import { setUnsaved } from '../unsaved.js';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, openPdf } from '../api.js';
import { useAuth } from '../context.jsx';
import { blockNumberKey, blockNumberWheel, money, moneyInput, positiveQuantityError, quoteInvoice, reasonError, todayInput, when, wholeNumberInput } from '../format.js';
import { Banner, Button, Card, ConfirmModal, Field, Modal, PatientPicker, Pill, control, offlineTitle, statusTone } from '../ui.jsx';

export default function Billing() {
  const { id } = useParams();
  return id ? <InvoiceDetail id={id} /> : <InvoiceDesk />;
}

function canEditInvoice(user, invoice) {
  if (!invoice || invoice.status === 'void') return false;
  if (user.role === 'admin') return true;
  return user.role === 'receptionist' && invoice.latest;
}

function InvoiceDesk() {
  const { user, clinic, online } = useAuth();
  const [params] = useSearchParams();
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [lines, setLines] = useState([]);
  const [chargesReady, setChargesReady] = useState(false);
  const [form, setForm] = useState({ patientId: params.get('patientId') || '' });
  const [confirmPay, setConfirmPay] = useState(false);
  const quote = quoteInvoice(lines, 0, 0);
  const invoiceDirty = Boolean(form.patientId);
  useEffect(() => {
    setUnsaved('invoice', invoiceDirty);
    return () => setUnsaved('invoice', false);
  }, [invoiceDirty]);

  async function load() {
    setRows((await api('/api/invoices')).invoices);
  }
  useEffect(() => { load().catch((err) => setError(err.message)); }, []);
  useEffect(() => {
    if (!form.patientId) {
      setLines([]);
      setChargesReady(false);
      return undefined;
    }
    let cancelled = false;
    setChargesReady(false);
    api(`/api/appointments?patientId=${form.patientId}&date=${todayInput()}`).then((data) => {
      if (cancelled) return;
      const visits = data.appointments.filter((item) => item.status !== 'Cancelled' && item.status !== 'No-show');
      const nextLines = [];
      for (const item of visits) {
        const treatments = (item.treatments || []).filter((treatment) => treatment.price != null);
        if (treatments.length) {
          for (const treatment of treatments) {
            nextLines.push({
              catalogId: treatment.catalogId || '',
              description: treatment.name,
              quantity: 1,
              unitPrice: treatment.price,
            });
          }
        } else if (item.catalogPrice != null) {
          nextLines.push({
            catalogId: item.catalogId || '',
            description: item.catalogName || item.reason,
            quantity: 1,
            unitPrice: item.catalogPrice,
          });
        }
      }
      setLines(nextLines);
      setChargesReady(true);
    }).catch((err) => setError(err.message));
    return () => { cancelled = true; };
  }, [form.patientId]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-serif text-4xl text-branddark">Billing</h1>
        <p className="text-sm text-ink/70">Choose a patient to fill the invoice from today's appointment, then generate the invoice. It is saved as paid on the patient file.</p>
      </div>
      {notice && <Banner>{notice}</Banner>}
      {error && <Banner tone="error">{error}</Banner>}
      <Card title="New invoice">
        <form className="space-y-3" onSubmit={(event) => {
          event.preventDefault();
          if (!form.patientId) {
            setError('Choose a patient from the search list.');
            return;
          }
          if (lines.length === 0) {
            setError('This patient has no appointment with a treatment booked for today.');
            return;
          }
          setError('');
          setConfirmPay(true);
        }}>
          <div className="md:max-w-xl">
            <PatientPicker value={form.patientId} onChange={(patientId) => setForm({ ...form, patientId })} />
          </div>
          {form.patientId && chargesReady && lines.length === 0 && <p className="text-sm text-ink/60">This patient has no appointment with a treatment booked for today.</p>}
          {lines.map((line) => (
            <div key={`${line.catalogId}-${line.description}`} className="grid grid-cols-[1fr_auto] gap-3 border-b border-line py-2 text-sm">
              <span>{line.description}</span>
              <span>{money(line.unitPrice, clinic?.currency)}</span>
            </div>
          ))}
          <div className="rounded-md bg-paper p-3 text-sm">
            <p className="font-semibold">Total {money(quote.total, clinic?.currency)}</p>
          </div>
          <Button explain disabled={!online || !form.patientId || lines.length === 0} title={!form.patientId ? 'Choose a patient who has a treatment booked today.' : lines.length === 0 ? 'This patient has no appointment with a treatment booked for today.' : offlineTitle(online)}>Generate invoice</Button>
          {(!form.patientId || lines.length === 0) && <p className="text-sm text-ink/70">Choose a patient who has a treatment booked today. The invoice lines fill from that appointment, and the invoice is saved as paid.</p>}
        </form>
        {confirmPay && (
          <ConfirmModal
            title="Save this invoice as paid"
            confirmLabel="Save and mark paid"
            onClose={() => setConfirmPay(false)}
            onConfirm={async () => {
              try {
                await api('/api/invoices', {
                  method: 'POST',
                  body: {
                    patientId: Number(form.patientId),
                    discount: 0,
                    method: 'Cash',
                    lines: lines.map((line) => ({
                      description: line.description,
                      quantity: Number(line.quantity),
                      unitPrice: Number(line.unitPrice),
                      catalogId: line.catalogId ? Number(line.catalogId) : null,
                      treatmentId: null,
                    })),
                  },
                });
                setConfirmPay(false);
                setForm({ patientId: '' });
                setError('');
                setNotice('Invoice saved and marked paid.');
                await load();
              } catch (err) {
                setConfirmPay(false);
                setError(err.message);
              }
            }}
          >
            The total is {money(quote.total, clinic?.currency)}. This writes a paid invoice on the patient file.
          </ConfirmModal>
        )}
      </Card>
      <Card title="Invoices">
        <div className="overflow-x-auto">
        {rows.map((row) => (
          <div key={row.id} className="grid gap-2 border-b border-line py-2 text-sm md:grid-cols-4">
            <Link className="underline" to={`/billing/${row.id}`}>{row.invoiceNumber}</Link>
            <span>{row.patientName}</span>
            <span>{money(row.total, clinic?.currency)}</span>
            <div className="flex items-center gap-2">
              <Pill tone={statusTone(row.status)}>{row.status}</Pill>
              {canEditInvoice(user, row) && <Link className="text-sm underline" to={`/billing/${row.id}?edit=1`}>Edit</Link>}
              <Button variant="ghost" onClick={() => openPdf(`/api/invoices/${row.id}/pdf`)}>Print</Button>
            </div>
          </div>
        ))}
        </div>
      </Card>
    </div>
  );
}

function InvoiceDetail({ id }) {
  const { user, clinic, online } = useAuth();
  const [params] = useSearchParams();
  const [invoice, setInvoice] = useState(null);
  const [error, setError] = useState('');
  const [voidOpen, setVoidOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [editing, setEditing] = useState(params.get('edit') === '1');
  const [catalog, setCatalog] = useState([]);
  const [draft, setDraft] = useState(null);

  async function load() {
    const next = (await api(`/api/invoices/${id}`)).invoice;
    setInvoice(next);
    setDraft({
      notes: next.notes || '',
      lines: next.lines.map((line) => ({
        description: line.description,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        catalogId: line.catalogId ? String(line.catalogId) : '',
      })),
    });
  }
  useEffect(() => { load().catch((err) => setError(err.message)); }, [id]);
  useEffect(() => {
    if (!editing) return;
    api('/api/treatments/catalog?active=true').then((data) => setCatalog(data.catalog)).catch((err) => setError(err.message));
  }, [editing]);
  if (!invoice) return error ? <Banner tone="error">{error}</Banner> : <p>Opening invoice…</p>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link className="text-sm underline" to="/billing">Back to billing</Link>
          <h1 className="font-serif text-4xl text-branddark">{invoice.invoiceNumber}</h1>
          <p className="text-sm">{invoice.patientName} · {invoice.fileNumber} · {when(invoice.createdAt)}</p>
        </div>
        <div className="flex gap-2">
          <Pill tone={statusTone(invoice.status)}>{invoice.status}</Pill>
          <Button variant="ghost" onClick={() => openPdf(`/api/invoices/${id}/pdf`)}>Print</Button>
        </div>
      </div>
      {error && <Banner tone="error">{error}</Banner>}
      <Card>
        {invoice.lines.map((line) => (
          <div key={line.id} className="grid grid-cols-4 border-b border-line py-2 text-sm">
            <span>{line.description}</span><span>{line.quantity}</span><span>{money(line.unitPrice, clinic?.currency)}</span><span>{money(line.lineTotal, clinic?.currency)}</span>
          </div>
        ))}
        <div className="mt-3 text-sm">
          <p className="font-semibold">Total {money(invoice.total, clinic?.currency)}</p>
        </div>
      </Card>
      {canEditInvoice(user, invoice) && !editing && (
        <Button variant="ghost" onClick={() => setEditing(true)}>Edit invoice</Button>
      )}
      {canEditInvoice(user, invoice) && editing && draft && (
        <Card title="Edit invoice">
          <form className="space-y-3" onSubmit={async (event) => {
            event.preventDefault();
            if (draft.lines.some((line) => !Number.isInteger(Number(line.quantity)) || Number(line.quantity) <= 0)) {
              setError('Each quantity must be a whole number greater than zero.');
              return;
            }
            try {
              await api(`/api/invoices/${id}`, {
                method: 'PATCH',
                body: {
                  discount: 0,
                  notes: draft.notes,
                  lines: draft.lines.map((line) => ({
                    description: line.description,
                    quantity: Number(line.quantity),
                    unitPrice: Number(line.unitPrice),
                    catalogId: line.catalogId ? Number(line.catalogId) : null,
                  })),
                },
              });
              setEditing(false);
              setError('');
              await load();
            } catch (err) {
              setError(err.message);
            }
          }}>
            {draft.lines.map((line, index) => (
              <div key={index} className="grid gap-2 md:grid-cols-4">
                <select className={control} value={line.catalogId} onChange={(event) => {
                  const item = catalog.find((entry) => String(entry.id) === event.target.value);
                  const lines = draft.lines.slice();
                  lines[index] = { ...line, catalogId: event.target.value, description: item?.name || line.description, unitPrice: item?.price ?? line.unitPrice };
                  setDraft({ ...draft, lines });
                }}>
                  <option value="">Catalog or custom</option>
                  {catalog.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
                <input className={control} placeholder="Description" maxLength={160} value={line.description} onChange={(event) => { const lines = draft.lines.slice(); lines[index] = { ...line, description: event.target.value }; setDraft({ ...draft, lines }); }} />
                <input className={control} type="number" min="1" step="1" value={line.quantity} ref={blockNumberWheel} onKeyDown={(event) => blockNumberKey(event, { integer: true })} onChange={(event) => { const lines = draft.lines.slice(); lines[index] = { ...line, quantity: wholeNumberInput(event.target.value) }; setDraft({ ...draft, lines }); }} />
                <input className={control} type="number" min="0" step="0.01" value={line.unitPrice} ref={blockNumberWheel} onKeyDown={blockNumberKey} onChange={(event) => { const lines = draft.lines.slice(); lines[index] = { ...line, unitPrice: moneyInput(event.target.value) }; setDraft({ ...draft, lines }); }} />
              </div>
            ))}
            <Button type="button" variant="ghost" onClick={() => setDraft({ ...draft, lines: [...draft.lines, { description: '', quantity: 1, unitPrice: 0, catalogId: '' }] })}>Add line</Button>
            <Field label="Notes" hint="1000 characters at most."><textarea className={control} rows="2" maxLength={1000} value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} /></Field>
            <p className="text-sm">Total {money(quoteInvoice(draft.lines, 0, 0).total, clinic?.currency)}.</p>
            {draft.lines.some((line) => positiveQuantityError(line.quantity)) && <p className="text-sm text-clay">Each quantity must be a whole number greater than zero.</p>}
            <div className="flex gap-2">
              <Button explain disabled={!online || draft.lines.some((line) => positiveQuantityError(line.quantity))} title={draft.lines.some((line) => positiveQuantityError(line.quantity)) ? 'Each quantity must be a whole number greater than zero.' : offlineTitle(online)}>Save changes</Button>
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
            </div>
          </form>
        </Card>
      )}
      <div className="flex gap-2">
          {invoice.status !== 'void' && invoice.amountPaid === 0 && <Button variant="ghost" onClick={() => setVoidOpen(true)}>Void invoice</Button>}
          {user.role === 'admin' && invoice.status === 'pending' && invoice.amountPaid === 0 && <Button variant="danger" onClick={() => setDeleteOpen(true)}>Delete unpaid invoice</Button>}
          {deleteOpen && (
            <ConfirmModal
              title={`Delete ${invoice.invoiceNumber}`}
              danger
              confirmLabel="Delete"
              onClose={() => setDeleteOpen(false)}
              onConfirm={async () => {
                try {
                  await api(`/api/invoices/${id}`, { method: 'DELETE' });
                  window.location.hash = '#/billing';
                } catch (err) {
                  setDeleteOpen(false);
                  setError(err.message);
                }
              }}
            >
              This removes the unpaid invoice. Paid invoices are voided instead.
            </ConfirmModal>
          )}
      </div>
      {voidOpen && (
        <Modal title="Void invoice" confirmDiscard={Boolean(reason.trim())} onClose={() => setVoidOpen(false)}>
          <form className="space-y-3" onSubmit={async (event) => {
            event.preventDefault();
            try { await api(`/api/invoices/${id}/void`, { method: 'POST', body: { confirm: true, reason } }); setVoidOpen(false); await load(); } catch (err) { setError(err.message); }
          }}>
            <Banner tone="warn">Void keeps the invoice in the history.</Banner>
            <Field label="Reason" required error={reasonError(reason)} hint="A few words, not only numbers."><input className={control} required maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
            <Button variant="danger" explain disabled={!online || Boolean(reasonError(reason) || reason.trim().length < 3)} title={reasonError(reason) || (reason.trim().length < 3 ? 'Enter a reason in words.' : '') || offlineTitle(online)}>Confirm void</Button>
          </form>
        </Modal>
      )}
    </div>
  );
}
