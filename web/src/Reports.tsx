/** How well the rescue works and what it costs. */
import { useLive } from './api.ts';
import { duration, percent, REASON, rupees } from './labels.ts';

interface Counts { contacted: number; resolved: number; rescued: number; returned: number }
export interface Metrics extends Counts {
  failures: number; opted_out: number; desk: number; resolve_seconds: number | null; chat_seconds: number | null;
  ai_inr: number; whatsapp_inr: number; whatsapp_rate: number; cost_per_rescue: number | null; by_reason: (Counts & { reason: string })[];
}

/** A strip of numbers: label, value, and one line that explains it. */
export const Figures = ({ items }: { items: [string, string, string][] }) => (
  <dl className="card figures">{items.map(([label, value, note]) => <div key={label}><dt>{label}</dt><dd><b>{value}</b><span className="soft">{note}</span></dd></div>)}</dl>
);

export function Reports() {
  const { data: m, error } = useLive<Metrics>('/api/console/metrics', 15_000);
  if (!m) return <main className="center">{error ? <p role="alert">{error.message}</p> : <p>Loading the numbers…</p>}</main>;
  const figures: [string, string, string][] = [
    ['Rescued', percent(m.rescued, m.contacted), `Re-attempts booked: ${m.rescued} of ${m.contacted} contacted`],
    ['Cost per rescue', rupees(m.cost_per_rescue), `AI ${rupees(m.ai_inr)} + WhatsApp ${rupees(m.whatsapp_inr)} in total`],
    ['Failed attempt to outcome', duration(m.resolve_seconds), 'Median. Target: under 2 hours'],
    ['First message to outcome', duration(m.chat_seconds), 'Median'],
    ['Resolved', String(m.resolved), `Saved in the TMS. Re-attempts: ${m.rescued}, returns: ${m.returned}`],
    ['Contacted', String(m.contacted), `of ${m.failures.toLocaleString('en-IN')} failed deliveries seen`],
    ['Waiting for a person', String(m.desk), 'Sent to the desk, taken over or escalated'],
    ['Opted out', String(m.opted_out), 'Never messaged again'],
  ];
  return (
    <main className="page">
      <h1>Reports</h1>
      {error && <p className="notice" role="alert">{error.message} You see the last known numbers.</p>}
      <Figures items={figures} />
      <h2>By failure reason</h2>
      <div className="card table">
        <table>
          <thead><tr><th>Reason</th><th className="right">Contacted</th><th className="right">Re-attempt booked</th><th className="right">Returned</th><th>Rescued</th></tr></thead>
          <tbody>
            {m.by_reason.map((r) => (
              <tr key={r.reason}>
                <td>{REASON[r.reason] ?? r.reason}</td><td className="right">{r.contacted}</td><td className="right">{r.rescued}</td><td className="right">{r.returned}</td>
                <td className="share"><span className="track"><span style={{ width: `${(100 * r.rescued) / r.contacted}%` }} /></span>{percent(r.rescued, r.contacted)}</td>
              </tr>
            ))}
            {!m.by_reason.length && <tr><td colSpan={5}>No customers contacted yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="soft small">Rescued means a new delivery is booked in the TMS. The sandbox does not report whether it was then delivered, so re-attempt success is not shown.
        WhatsApp cost is an estimate: {`₹${m.whatsapp_rate}`} for every message we send, before tax. Test conversations are included.</p>
    </main>
  );
}
