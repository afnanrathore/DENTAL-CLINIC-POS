import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../context.jsx';
import { displayDate, money, timeOnly } from '../format.js';
import { Banner, Card, Pill, statusTone } from '../ui.jsx';

export default function Dashboard() {
  const { user, clinic } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let stop = false;
    async function load() {
      try {
        const next = await api('/api/dashboard');
        if (!stop) {
          setData(next);
          setError('');
        }
      } catch (err) {
        if (!stop) setError(err.message);
      }
    }
    load();
    const timer = setInterval(load, 15000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, []);

  return (
    <div className="space-y-4">
      <div>
        <p className="text-xs uppercase tracking-[0.18em] text-brass">Today</p>
        <h1 className="font-serif text-4xl text-branddark">{data?.clinicName || clinic?.name || 'Clinic'}</h1>
      </div>
      {error && <Banner tone="error">{error}</Banner>}
      {data?.backup?.alert && <Banner tone="warn">{data.backup.alert}</Banner>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card><p className="text-sm text-ink/60">Patients</p><p className="font-serif text-3xl">{data?.totalPatients ?? '—'}</p></Card>
        <Card><p className="text-sm text-ink/60">Appointments today</p><p className="font-serif text-3xl">{data?.todayAppointments ?? '—'}</p></Card>
        <Card><p className="text-sm text-ink/60">Waiting or in chair</p><p className="font-serif text-3xl">{data?.waiting ?? '—'}</p></Card>
        {data?.financial && (
          <Card>
            <p className="text-sm text-ink/60">Collected today</p>
            <p className="font-serif text-3xl">{money(data.financial.collectedToday, data.currency)}</p>
          </Card>
        )}
      </div>
      {data?.financial && (
        <div className="grid gap-3 md:grid-cols-2">
          <Card title="Outstanding balance">
            <p className="font-serif text-3xl">{money(data.financial.outstanding, data.currency)}</p>
          </Card>
          <Card title={`Low stock (${data.financial.lowStockCount})`}>
            {data.financial.lowStock.length === 0 && <p className="text-sm text-ink/60">Stock is above the minimums.</p>}
            <ul className="space-y-1 text-sm">
              {data.financial.lowStock.map((item) => (
                <li key={item.id}>
                  <Link className="underline" to="/inventory">{item.name}</Link>: {item.quantity} on hand, minimum {item.minQuantity}
                  {item.batches?.length > 1 && (
                    <div className="text-xs text-ink/60">
                      {item.batches.map((batch) => `${batch.label} ${batch.quantity}${batch.expiryDate ? `, expires ${displayDate(batch.expiryDate)}` : ''}`).join(' · ')}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}
      {data?.financial && (
        <Card title={`Expiring and expired (${data.financial.expiring.length})`}>
          {data.financial.expiring.length === 0 && <p className="text-sm text-ink/60">Nothing is expired or due within the next month.</p>}
          {data.financial.expiring.length > 0 && (
            <table className="w-full text-left text-sm">
              <thead className="text-ink/70"><tr><th className="py-2">Item</th><th>Quantity</th><th>Expiry</th><th></th></tr></thead>
              <tbody>
                {data.financial.expiring.map((item) => (
                  <tr key={item.id} className="border-t border-line">
                    <td className="py-2 font-semibold"><Link className="underline" to="/inventory">{item.name}</Link></td>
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
      )}
      {user.role === 'dentist' && <Banner>Collected and outstanding amounts are hidden for the dentist desk.</Banner>}
      <Card title="Today's schedule">
        {!data?.schedule?.length && <p className="text-sm text-ink/60">No appointments scheduled today.</p>}
        <div className="overflow-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-ink/50">
              <tr><th className="py-2">Time</th><th>Patient</th><th>Dentist</th><th>Treatment</th><th>Status</th></tr>
            </thead>
            <tbody>
              {data?.schedule?.map((item) => (
                <tr key={item.id} className="border-t border-line">
                  <td className="py-2">{timeOnly(item.startsAt)}</td>
                  <td><Link className="underline" to={`/patients/${item.patient.id}`}>{item.patient.name}</Link><div className="text-xs text-ink/50">{item.patient.fileNumber}</div></td>
                  <td>{item.dentist.name}</td>
                  <td>{item.reason}</td>
                  <td><Pill tone={statusTone(item.status)}>{item.status}</Pill></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
