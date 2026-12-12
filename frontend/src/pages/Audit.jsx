import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { when } from '../format.js';
import { Banner, Card, Pill } from '../ui.jsx';

export default function Audit() {
  const [events, setEvents] = useState([]);
  const [error, setError] = useState('');
  useEffect(() => {
    api('/api/audit?limit=500').then((data) => setEvents(data.events)).catch((err) => setError(err.message));
  }, []);
  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-serif text-4xl text-branddark">Audit log</h1>
        <p className="text-sm text-ink/60">The latest 500 events. Failed sign-ins are recorded here as well.</p>
      </div>
      {error && <Banner tone="error">{error}</Banner>}
      <Card>
        <div className="overflow-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="text-ink/50"><tr><th className="py-2">When</th><th>Who</th><th>Event</th><th>Record</th><th>Result</th></tr></thead>
            <tbody>
              {events.map((event) => (
                <tr key={event.id} className="border-t border-line align-top">
                  <td className="py-2 whitespace-nowrap">{when(event.createdAt)}</td>
                  <td>{event.actorUsername || 'system'}</td>
                  <td>{event.eventType}</td>
                  <td>{event.recordType} {event.recordId ?? ''}<div className="max-w-md truncate text-xs text-ink/50">{event.details ? JSON.stringify(event.details) : ''}</div></td>
                  <td><Pill tone={event.success ? 'good' : 'bad'}>{event.success ? 'Success' : 'Failed'}</Pill></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
