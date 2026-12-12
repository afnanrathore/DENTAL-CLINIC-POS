import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../context.jsx';
import { blockNumberKey, blockNumberWheel, displayDate, formatPhone, labeledError, money, moneyInput, phoneError, positiveQuantityError, reasonError, todayInput, when, wholeNumberInput } from '../format.js';
import { Banner, Button, Card, ConfirmModal, Field, Modal, Pill, control, offlineTitle } from '../ui.jsx';

const EMPTY = { name: '', category: '', quantity: 0, minQuantity: 0, expiryDate: '', supplier: '', supplierContact: '', unitPrice: 0, notes: '', oldStock: false };

export default function Inventory() {
  const { clinic, online } = useAuth();
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [movement, setMovement] = useState(null);
  const [history, setHistory] = useState(null);
  const [notice, setNotice] = useState('');
  const [formError, setFormError] = useState('');
  const [movementError, setMovementError] = useState('');
  const [removeTarget, setRemoveTarget] = useState(null);
  const today = todayInput();

  async function load() { setItems((await api('/api/inventory')).items); }
  async function removeExpired(item, batch) {
    try {
      await api(`/api/inventory/${item.id}/batches/${batch.id}`, { method: 'DELETE' });
      setRemoveTarget(null);
      setError('');
      await load();
    } catch (err) {
      setRemoveTarget(null);
      setError(err.message);
    }
  }
  useEffect(() => { load().catch((err) => setError(err.message)); }, []);

  return (
    <div className="space-y-4">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="font-serif text-4xl text-branddark">Inventory</h1>
          <p className="text-sm text-ink/60">Materials used in treatment are deducted by an authorized stock-out. When new stock arrives and some is still on the shelf, the old expiry stays listed until that quantity is used.</p>
        </div>
        <Button onClick={() => { setForm(EMPTY); setOpen(true); }}>Add item</Button>
      </div>
      {notice && <Banner>{notice}</Banner>}
      {error && <Banner tone="error">{error}</Banner>}
      <Card>
        <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] text-left text-sm">
          <thead className="text-ink/50"><tr><th className="py-2">Item</th><th>Qty</th><th>Min</th><th>Expiry</th><th>Supplier</th><th></th></tr></thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className="border-t border-line">
                <td className="py-2"><div className="font-semibold">{item.name}</div><div className="text-xs text-ink/50">{item.category} · {money(item.unitPrice, clinic?.currency)}</div></td>
                <td>{item.quantity}</td>
                <td>{item.minQuantity}</td>
                <td>
                  {item.batches?.length > 1 ? (
                    <ul className="space-y-1">
                      {item.batches.map((batch) => (
                        <li key={batch.id}>
                          {batch.label && <span className="font-semibold">{batch.label} · </span>}
                          {batch.quantity}{' · '}{batch.expiryDate ? displayDate(batch.expiryDate) : 'No expiry'}
                          {batch.expiryDate && batch.expiryDate < today && (
                            <button type="button" className="ml-2 text-xs underline" onClick={() => setRemoveTarget({ item, batch })}>Delete</button>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <span>
                      {displayDate(item.batches?.[0]?.expiryDate || item.expiryDate) || '—'}
                      {item.batches?.[0]?.expiryDate && item.batches[0].expiryDate < today && (
                        <button type="button" className="ml-2 text-xs underline" onClick={() => setRemoveTarget({ item, batch: item.batches[0] })}>Delete</button>
                      )}
                    </span>
                  )}
                </td>
                <td>{item.supplier}<div className="text-xs">{item.supplierContact}</div></td>
                <td className="space-x-2">
                  {item.lowStock && <Pill tone="warn">Low</Pill>}
                  {item.expired && <Pill tone="bad">Expired</Pill>}
                  {item.expiringSoon && <Pill tone="info">Expiring</Pill>}
                  <button type="button" className="text-xs underline" onClick={() => setMovement({ item, type: 'in', quantity: 1, direction: 'increase', notes: '', reason: '', expiryDate: '' })}>Move</button>
                  <button type="button" className="text-xs underline" onClick={async () => setHistory({ item, rows: (await api(`/api/inventory/${item.id}/movements`)).movements })}>History</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </Card>
      {open && (
        <Modal title="Stock item" confirmDiscard={Boolean(form.name || form.category || form.supplier || form.supplierContact || form.expiryDate || Number(form.quantity) > 0 || Number(form.unitPrice) > 0)} onClose={() => setOpen(false)}>
          <form className="grid gap-3 md:grid-cols-2" onSubmit={async (event) => {
            event.preventDefault();
            setFormError('');
            if (form.expiryDate && form.expiryDate < today && !form.oldStock) {
              setFormError('This expiry is already past. Tick the box if you are recording old stock still on the shelf.');
              return;
            }
            const problem = labeledError(form.name, { required: true, max: 120, field: 'Item name' })
              || labeledError(form.category, { max: 80, field: 'Category' })
              || labeledError(form.supplier, { max: 120, field: 'Supplier' })
              || phoneError(form.supplierContact)
              || (form.expiryDate && form.expiryDate < today && !form.oldStock ? 'This expiry is already past. Tick the box if you are recording old stock still on the shelf.' : '');
            if (problem) {
              setFormError(problem);
              return;
            }
            if (!Number.isInteger(Number(form.quantity)) || !Number.isInteger(Number(form.minQuantity))) {
              setFormError('Quantity and minimum must be whole numbers.');
              return;
            }
            try {
              await api('/api/inventory', { method: 'POST', body: { name: form.name, category: form.category, supplier: form.supplier, supplierContact: form.supplierContact, quantity: Number(form.quantity), minQuantity: Number(form.minQuantity), unitPrice: Number(form.unitPrice), expiryDate: form.expiryDate || null } });
              setOpen(false);
              setNotice('Stock item saved.');
              await load();
            } catch (err) { setFormError(err.message); }
          }}>
            {formError && <div className="md:col-span-2"><Banner tone="error">{formError}</Banner></div>}
            <Field label="Item name" required error={form.name && labeledError(form.name, { required: true, max: 120, field: 'Item name' })} hint="120 characters at most."><input className={control} required maxLength={120} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value.slice(0, 120) })} /></Field>
            <Field label="Category" error={form.category && labeledError(form.category, { max: 80, field: 'Category' })} hint="80 characters at most."><input className={control} maxLength={80} value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value.slice(0, 80) })} /></Field>
            <Field label="Supplier" error={form.supplier && labeledError(form.supplier, { max: 120, field: 'Supplier' })} hint="120 characters at most."><input className={control} maxLength={120} value={form.supplier} onChange={(event) => setForm({ ...form, supplier: event.target.value.slice(0, 120) })} /></Field>
            <Field label="Supplier phone" error={phoneError(form.supplierContact)} hint="Mobile 0300-1234567, or a landline such as 042-35781234. Leave blank if there is no phone."><input className={control} inputMode="numeric" maxLength={13} value={form.supplierContact} onChange={(event) => setForm({ ...form, supplierContact: formatPhone(event.target.value) })} /></Field>
            <Field label="Opening quantity" hint="Whole number, up to 100000."><input className={control} type="number" min="0" step="1" value={form.quantity} ref={blockNumberWheel} onKeyDown={(event) => blockNumberKey(event, { integer: true })} onChange={(event) => setForm({ ...form, quantity: wholeNumberInput(event.target.value) })} /></Field>
            <Field label="Minimum" hint="Whole number, up to 100000."><input className={control} type="number" min="0" step="1" value={form.minQuantity} ref={blockNumberWheel} onKeyDown={(event) => blockNumberKey(event, { integer: true })} onChange={(event) => setForm({ ...form, minQuantity: wholeNumberInput(event.target.value) })} /></Field>
            <Field label="Expiry"><input className={control} type="date" value={form.expiryDate} onChange={(event) => setForm({ ...form, expiryDate: event.target.value, oldStock: false })} /></Field>
            <Field label="Unit price" hint="Up to PKR 10,000,000."><input className={control} type="number" min="0" step="0.01" value={form.unitPrice} ref={blockNumberWheel} onKeyDown={blockNumberKey} onChange={(event) => setForm({ ...form, unitPrice: moneyInput(event.target.value) })} /></Field>
            {form.expiryDate && form.expiryDate < today && (
              <label className="md:col-span-2 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={form.oldStock} onChange={(event) => setForm({ ...form, oldStock: event.target.checked })} />
                This expiry is already past. Record it as old stock still on the shelf.
              </label>
            )}
            <div className="md:col-span-2"><Button explain disabled={!online || Boolean(labeledError(form.name, { required: true, max: 120, field: 'Item name' }) || labeledError(form.category, { max: 80, field: 'Category' }) || labeledError(form.supplier, { max: 120, field: 'Supplier' }) || phoneError(form.supplierContact) || (form.expiryDate && form.expiryDate < today && !form.oldStock))} title={labeledError(form.name, { required: true, max: 120, field: 'Item name' }) || labeledError(form.category, { max: 80, field: 'Category' }) || labeledError(form.supplier, { max: 120, field: 'Supplier' }) || phoneError(form.supplierContact) || (form.expiryDate && form.expiryDate < today && !form.oldStock ? 'This expiry is already past. Tick the box if you are recording old stock still on the shelf.' : '') || offlineTitle(online)}>Save item</Button></div>
          </form>
        </Modal>
      )}
      {movement && (
        <Modal title={`Stock movement · ${movement.item.name}`} confirmDiscard={Boolean(movement.notes || movement.reason || movement.expiryDate || String(movement.quantity) !== '1' || movement.type !== 'in')} onClose={() => setMovement(null)}>
          <form className="space-y-3" onSubmit={async (event) => {
            event.preventDefault();
            setMovementError('');
            try {
              const incoming = movement.type === 'in' || (movement.type === 'adjustment' && movement.direction === 'increase');
              if (!Number.isInteger(Number(movement.quantity)) || Number(movement.quantity) <= 0) {
                setMovementError('Quantity must be a whole number greater than zero.');
                return;
              }
              if (incoming && movement.expiryDate && movement.expiryDate < today && !movement.oldStock) {
                setMovementError('This expiry is already past. Tick the box if this delivery is old stock still on the shelf.');
                return;
              }
              await api(`/api/inventory/${movement.item.id}/movements`, { method: 'POST', body: { type: movement.type, quantity: Number(movement.quantity), direction: movement.direction, notes: movement.notes, reason: movement.reason, expiryDate: incoming ? (movement.expiryDate || null) : undefined } });
              setMovement(null); await load();
            } catch (err) { setMovementError(err.message); }
          }}>
            {movementError && <Banner tone="error">{movementError}</Banner>}
            <Field label="Type">
              <select className={control} value={movement.type} onChange={(event) => setMovement({ ...movement, type: event.target.value })}>
                <option value="in">Stock in</option><option value="out">Stock out</option><option value="adjustment">Adjustment</option>
              </select>
            </Field>
            {movement.type === 'adjustment' && (
              <Field label="Direction">
                <select className={control} value={movement.direction} onChange={(event) => setMovement({ ...movement, direction: event.target.value })}>
                  <option value="increase">Increase</option><option value="decrease">Decrease</option>
                </select>
              </Field>
            )}
            <Field label="Quantity" error={positiveQuantityError(movement.quantity)} hint="Whole number, up to 100000."><input className={control} type="number" min="1" step="1" value={movement.quantity} ref={blockNumberWheel} onKeyDown={(event) => blockNumberKey(event, { integer: true })} onChange={(event) => setMovement({ ...movement, quantity: wholeNumberInput(event.target.value) })} /></Field>
            {(movement.type === 'in' || (movement.type === 'adjustment' && movement.direction === 'increase')) && (
              <Field label="Expiry of this delivery"><input className={control} type="date" value={movement.expiryDate || ''} onChange={(event) => setMovement({ ...movement, expiryDate: event.target.value })} /></Field>
            )}
            <Field label="Notes" hint="300 characters at most."><textarea className={control} rows="2" maxLength={300} value={movement.notes} onChange={(event) => setMovement({ ...movement, notes: event.target.value })} /></Field>
            <Field label="Reason" required error={reasonError(movement.reason)} hint="A few words, not only numbers. 300 characters at most."><textarea className={control} rows="2" required maxLength={300} value={movement.reason} onChange={(event) => setMovement({ ...movement, reason: event.target.value })} /></Field>
            {(movement.type === 'in' || (movement.type === 'adjustment' && movement.direction === 'increase')) && movement.expiryDate && movement.expiryDate < today && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={Boolean(movement.oldStock)} onChange={(event) => setMovement({ ...movement, oldStock: event.target.checked })} />
                This expiry is already past. Record it as old stock still on the shelf.
              </label>
            )}
            <Button explain disabled={!online || Boolean(reasonError(movement.reason) || !movement.reason.trim() || positiveQuantityError(movement.quantity) || ((movement.type === 'in' || (movement.type === 'adjustment' && movement.direction === 'increase')) && movement.expiryDate && movement.expiryDate < today && !movement.oldStock))} title={positiveQuantityError(movement.quantity) || reasonError(movement.reason) || (movement.reason.trim() ? '' : 'Enter a reason in words.') || ((movement.type === 'in' || (movement.type === 'adjustment' && movement.direction === 'increase')) && movement.expiryDate && movement.expiryDate < today && !movement.oldStock ? 'This expiry is already past. Tick the box if this delivery is old stock still on the shelf.' : '') || offlineTitle(online)}>Record movement</Button>
          </form>
        </Modal>
      )}
      {removeTarget && (
        <ConfirmModal
          title="Remove expired stock"
          danger
          confirmLabel="Remove"
          onClose={() => setRemoveTarget(null)}
          onConfirm={() => removeExpired(removeTarget.item, removeTarget.batch)}
        >
          Remove the expired {removeTarget.item.name} from stock?
        </ConfirmModal>
      )}
      {history && (
        <Modal title={`History · ${history.item.name}`} onClose={() => setHistory(null)}>
          {history.rows.map((row) => <p key={row.id} className="border-b border-line py-2 text-sm">{when(row.createdAt)} · {row.movementType} {row.direction} {row.quantity} → {row.quantityAfter} · {row.staffName || 'Staff'} · {row.reason || row.notes}</p>)}
        </Modal>
      )}
    </div>
  );
}
