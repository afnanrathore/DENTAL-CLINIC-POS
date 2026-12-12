import { useEffect, useState } from 'react';
import { api, download, openPdf } from '../api.js';
import { useAuth } from '../context.jsx';
import { displayDate, money, todayInput } from '../format.js';
import { Banner, Button, Card, Field, Pill, control } from '../ui.jsx';

export default function Reports() {
  const { clinic } = useAuth();
  const [from, setFrom] = useState(`${todayInput().slice(0, 8)}01`);
  const [to, setTo] = useState(todayInput());
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const rangeProblem = from && to && from > to ? 'The from date must be on or before the to date.' : '';

  async function load() {
    setBusy('report');
    setError('');
    setNotice('');
    try {
      const next = (await api(`/api/reports/summary?from=${from}&to=${to}`)).report;
      setReport(next);
      setNotice(`Report ready for ${displayDate(from)} to ${displayDate(to)}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  async function saveCsv() {
    setBusy('csv');
    setError('');
    try {
      const saved = await download(`/api/reports/summary.csv?from=${from}&to=${to}`, `clinic-report-${from}-to-${to}.csv`);
      if (saved) setNotice(`CSV download started for ${from} to ${to}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  async function savePdf() {
    setBusy('pdf');
    setError('');
    try {
      await openPdf(`/api/reports/summary.pdf?from=${from}&to=${to}`);
      setNotice(`PDF opened for ${from} to ${to}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  useEffect(() => { load(); }, []);

  return (
    <div className="space-y-4">
      <h1 className="font-serif text-4xl text-branddark">Reports</h1>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="From"><input className={control} type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></Field>
        <Field label="To" error={rangeProblem}><input className={control} type="date" value={to} onChange={(event) => setTo(event.target.value)} /></Field>
        <Button type="button" explain onClick={load} disabled={Boolean(busy) || Boolean(rangeProblem)} title={rangeProblem}>{busy === 'report' ? 'Running report…' : 'Run report'}</Button>
        <Button type="button" variant="ghost" explain onClick={saveCsv} disabled={Boolean(busy) || Boolean(rangeProblem)} title={rangeProblem}>{busy === 'csv' ? 'Saving CSV…' : 'CSV'}</Button>
        <Button type="button" variant="ghost" explain onClick={savePdf} disabled={Boolean(busy) || Boolean(rangeProblem)} title={rangeProblem}>{busy === 'pdf' ? 'Opening PDF…' : 'PDF'}</Button>
      </div>
      {error && <Banner tone="error">{error}</Banner>}
      {notice && <Banner>{notice}</Banner>}
      {report && (
        <>
          <div className="grid gap-3 md:grid-cols-3">
            {[
              ['Patients registered', report.patientsRegistered],
              ['Appointments', report.appointments.total],
              ['Treatments', `${report.treatments.count} / ${money(report.treatments.value, clinic?.currency)}`],
              ['Invoiced', money(report.amountInvoiced, clinic?.currency)],
              ['Collected', money(report.amountCollected, clinic?.currency)],
              ['Outstanding in period', money(report.outstandingOnPeriodInvoices, clinic?.currency)],
            ].map(([label, value]) => <Card key={label}><p className="text-sm text-ink/60">{label}</p><p className="font-serif text-2xl">{value}</p></Card>)}
          </div>
          <Card title="Treatments by count and value">
            {report.treatments.byName.length === 0 && <p className="text-sm text-ink/60">No treatments in this range.</p>}
            {report.treatments.byName.map((row) => <p key={row.name} className="text-sm">{row.name}: {row.count} · {money(row.value, clinic?.currency)}</p>)}
          </Card>
          <Card title="Daily collections">
            {report.dailyCollections.length === 0 && <p className="text-sm text-ink/60">No collections in this range.</p>}
            {report.dailyCollections.map((row) => <p key={row.date} className="text-sm">{row.date}: {money(row.amount, clinic?.currency)}</p>)}
          </Card>
          <Card title="Low stock">
            {report.lowStock.length === 0 && <p className="text-sm text-ink/60">No item is at or below its minimum.</p>}
            {report.lowStock.map((item) => <p key={item.id} className="text-sm">{item.name}: {item.quantity} / min {item.minQuantity}</p>)}
          </Card>
          <Card title="Expiring and expired">
            {!report.expiryAlerts?.length && <p className="text-sm text-ink/60">Nothing is expired or due within the next month.</p>}
            {report.expiryAlerts?.length > 0 && (
              <table className="w-full text-left text-sm">
                <thead className="text-ink/50"><tr><th className="py-2">Item</th><th>Quantity</th><th>Expiry</th><th></th></tr></thead>
                <tbody>
                  {report.expiryAlerts.map((item) => (
                    <tr key={item.id} className="border-t border-line">
                      <td className="py-2 font-semibold">{item.name}</td>
                      <td>{item.quantity}</td>
                      <td>{displayDate(item.expiryDate)}</td>
                      <td className="space-x-2 py-2">
                        {item.expired && <Pill tone="bad">Expired</Pill>}
                        {item.oldStock && <Pill tone="warn">Old stock</Pill>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
