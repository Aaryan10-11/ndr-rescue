import { duration, percent, REASON, rupees } from './labels.ts';

interface Counts { contacted: number; resolved: number; rescued: number; returned: number }
export interface Metrics extends Counts {
  failures: number; opted_out: number; desk: number; resolve_seconds: number | null; chat_seconds: number | null;
  ai_inr: number; whatsapp_inr: number; whatsapp_rate: number; cost_per_rescue: number | null; can_create_test: boolean;
  by_reason: (Counts & { reason: string })[];
}

export function Numbers({ m }: { m: Metrics }) {
  const tiles: [string, string, string][] = [
    ['Rescued', percent(m.rescued, m.contacted), `Re-attempts booked: ${m.rescued} of ${m.contacted} contacted`],
    ['Resolved', String(m.resolved), `Saved in the TMS. Re-attempts: ${m.rescued}, returns: ${m.returned}`],
    ['Contacted', String(m.contacted), `of ${m.failures.toLocaleString('en-IN')} failed deliveries seen`],
    ['Cost per rescue', rupees(m.cost_per_rescue), `AI ${rupees(m.ai_inr)} + WhatsApp ${rupees(m.whatsapp_inr)} in total`],
    ['First message to outcome', duration(m.chat_seconds), 'Median'],
    ['Failed attempt to outcome', duration(m.resolve_seconds), 'Median. Target: under 2 hours'],
    ['Waiting for a person', String(m.desk), 'Sent to the desk or taken over'],
    ['Opted out', String(m.opted_out), 'Never messaged again'],
  ];
  return (
    <main className="numbers">
      <h1>Results</h1>
      <dl className="tiles">{tiles.map(([label, value, note]) => <div key={label}><dt>{label}</dt><dd><b>{value}</b><span>{note}</span></dd></div>)}</dl>
      <h2>By failure reason</h2>
      <div className="table"><table>
        <thead><tr><th>Reason</th><th>Contacted</th><th>Re-attempt booked</th><th>Returned</th><th>Rescued</th></tr></thead>
        <tbody>
          {m.by_reason.map((r) => <tr key={r.reason}><th>{REASON[r.reason] ?? r.reason}</th><td>{r.contacted}</td><td>{r.rescued}</td><td>{r.returned}</td><td>{percent(r.rescued, r.contacted)}</td></tr>)}
          {!m.by_reason.length && <tr><td colSpan={5}>No customers contacted yet.</td></tr>}
        </tbody>
      </table></div>
      <p className="muted small">Rescued means a new delivery is booked in the TMS. The sandbox does not report whether it was then delivered, so re-attempt success is not shown.
        WhatsApp cost is an estimate: {rupees(m.whatsapp_rate)} for each first message and reminder. Test conversations are included.</p>
    </main>
  );
}
