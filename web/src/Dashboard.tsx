/** The home page: the four numbers that matter, then the queue. */
import { useState } from 'react';
import { useLive } from './api.ts';
import { Icon } from './icons.tsx';
import { duration, percent, rupees } from './labels.ts';
import { Queue, TestFailure } from './Queue.tsx';
import { Figures, type Metrics } from './Reports.tsx';

export function Dashboard({ onChange }: { onChange: () => void }) {
  const [creating, setCreating] = useState(false);
  const { data: m, error, reload } = useLive<Metrics>('/api/console/metrics', 15_000);
  return (
    <main className="page">
      <div className="between">
        <h1>Dashboard</h1>
        <button className="primary" onClick={() => setCreating(true)}><Icon name="plus" size={16} />New test failure</button>
      </div>
      {error && <p className="error" role="alert">{error.message}</p>}
      <Figures items={[
        ['Waiting for a person', m ? String(m.desk) : '–', 'Chats the desk should answer'],
        ['Rescued', m ? percent(m.rescued, m.contacted) : '–', m ? `${m.rescued} of ${m.contacted} customers contacted` : 'Loading…'],
        ['Time to outcome', m ? duration(m.resolve_seconds) : '–', 'Median. Target: under 2 hours'],
        ['Cost per rescue', m ? rupees(m.cost_per_rescue) : '–', 'AI and messages together'],
      ]} />
      <Queue onChange={() => { onChange(); void reload(); }} />
      {creating && <TestFailure onClose={() => setCreating(false)} />}
    </main>
  );
}
