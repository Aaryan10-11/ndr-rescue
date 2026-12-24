import { useEffect, useState, type FormEvent } from 'react';
import { api, useLive, type ApiError } from './api.ts';
import { ConversationView } from './ConversationView.tsx';
import { LANGUAGE, REASON, shortTime, STATUS } from './labels.ts';
import { Numbers, type Metrics } from './Numbers.tsx';

interface Row {
  id: string; awb: string; brand: string; reason: string; city: string; name: string; language: string; status: string;
  needs_human: string | null; last_text: string | null; last_by: string; last_at: string;
}
interface List { rows: Row[]; total: number; page_size: number; brands: string[]; counts: Record<string, number> }

const useHash = () => {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const update = () => setHash(location.hash);
    addEventListener('hashchange', update);
    return () => removeEventListener('hashchange', update);
  }, []);
  return hash;
};

export function Console() {
  const hash = useHash();
  const metrics = useLive<Metrics>('/api/console/metrics', 15_000);
  const [creating, setCreating] = useState(false);
  // Fresh numbers when the results page opens, including what was just booked.
  useEffect(() => { if (hash === '#/numbers') void metrics.reload(); }, [hash, metrics.reload]);
  if (metrics.error?.status === 401) return <Login onDone={metrics.reload} />;
  if (!metrics.data) return <main className="center">{metrics.error ? <p role="alert">{metrics.error.message}</p> : <p>Loading…</p>}</main>;

  const openId = hash.match(/^#\/c\/([\w-]+)$/)?.[1];
  const logout = async () => { await api('/api/logout', {}).catch(() => {}); await metrics.reload(); };
  return (
    <div className="app">
      <header className="top">
        <strong>NDR Rescue</strong>
        <nav>
          <a href="#/" aria-current={hash !== '#/numbers' ? 'page' : undefined}>Conversations</a>
          <a href="#/numbers" aria-current={hash === '#/numbers' ? 'page' : undefined}>Results</a>
        </nav>
        <span className="grow" />
        {metrics.data.can_create_test && <button onClick={() => setCreating(true)}>New test failure</button>}
        <button className="quiet" onClick={() => void logout()}>Log out</button>
      </header>
      {hash === '#/numbers' ? <Numbers m={metrics.data} /> : <Conversations openId={openId} />}
      {creating && <TestFailure onClose={() => setCreating(false)} />}
    </div>
  );
}

function Login({ onDone }: { onDone: () => Promise<void> }) {
  const [password, setPassword] = useState(''), [error, setError] = useState('');
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    try { await api('/api/login', { password }); await onDone(); } catch (e) { setError((e as ApiError).message); }
  };
  return (
    <main className="center">
      <form className="login" onSubmit={submit}>
        <h1>NDR Rescue</h1>
        <p>For the delivery desk.</p>
        <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" autoFocus required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary">Log in</button>
      </form>
    </main>
  );
}

const NO_FILTERS = { status: '', reason: '', brand: '', language: '', search: '' };

function Conversations({ openId }: { openId?: string }) {
  const [filters, setFilters] = useState(NO_FILTERS), [page, setPage] = useState(1), [search, setSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => { setFilters((f) => ({ ...f, search: search.trim() })); setPage(1); }, 250);
    return () => clearTimeout(timer);
  }, [search]);
  const query = new URLSearchParams(Object.entries({ ...filters, page: String(page) }).filter(([, value]) => value));
  const { data, error } = useLive<List>(`/api/console/conversations?${query}`, 5000);
  // Keeps the filter choices steady while a new filter loads.
  const [options, setOptions] = useState<Pick<List, 'brands' | 'counts'>>({ brands: [], counts: {} });
  useEffect(() => { if (data) setOptions(data); }, [data]);

  const pick = (name: keyof typeof NO_FILTERS, label: string, choices: [string, string][]) => (
    <select aria-label={label} value={filters[name]} onChange={(e) => { setFilters({ ...filters, [name]: e.target.value }); setPage(1); }}>
      <option value="">{label}</option>
      {choices.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
    </select>
  );
  const filtered = Object.values(filters).some(Boolean);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;

  return (
    <div className={`split ${openId ? 'has-open' : ''}`}>
      <section className="list" aria-label="Conversations">
        <div className="filters">
          <input type="search" placeholder="Search AWB or name" aria-label="Search AWB or name" value={search} maxLength={80} onChange={(e) => setSearch(e.target.value)} />
          {pick('status', 'Any status', Object.entries(STATUS).map(([k, v]) => [k, `${v} (${options.counts[k] ?? 0})`]))}
          {pick('reason', 'Any reason', Object.entries(REASON))}
          {pick('brand', 'Any brand', options.brands.map((b) => [b, b]))}
          {pick('language', 'Any language', Object.entries(LANGUAGE))}
        </div>
        {error && <p className="error pad" role="alert">{error.message}</p>}
        {!data && !error && <p className="muted pad">Loading…</p>}
        {data && !data.rows.length && (
          <p className="muted pad">{filtered
            ? <>Nothing matches these filters. <button className="link" onClick={() => { setFilters(NO_FILTERS); setSearch(''); }}>Clear filters</button></>
            : 'No conversations yet. They appear here when the agent writes to a customer.'}</p>
        )}
        <ul>
          {data?.rows.map((row) => (
            <li key={row.id}>
              <a href={`#/c/${row.id}`} aria-current={row.id === openId ? 'true' : undefined}>
                <span className="row-top"><b>{row.name}</b><time>{shortTime(row.last_at)}</time></span>
                <span className="muted">{row.brand} · {REASON[row.reason] ?? row.reason} · {row.city}</span>
                <span className="last" dir="auto">{row.last_by === 'customer' ? '' : row.last_by === 'human' ? 'Desk: ' : 'Agent: '}{row.last_text ?? 'No message sent'}</span>
                <span className={`status ${row.status}`}>{row.status === 'needs_desk' && row.needs_human ? row.needs_human : STATUS[row.status]}</span>
              </a>
            </li>
          ))}
        </ul>
        {pages > 1 && (
          <div className="pager">
            <button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
            <span>Page {page} of {pages}</span>
            <button disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
          </div>
        )}
      </section>
      {openId ? <ConversationView key={openId} id={openId} /> : <p className="empty muted">Choose a conversation to read it.</p>}
    </div>
  );
}

function TestFailure({ onClose }: { onClose: () => void }) {
  const [form, setForm] = useState({ reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'en', customer_name: 'Asha Verma' });
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const { id } = await api<{ id: string }>('/api/console/test-failures', form);
      location.hash = `#/c/${id}`;
      onClose();
    } catch (e) { setError((e as ApiError).message); setBusy(false); }
  };
  const change = (name: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [name]: e.target.value });
  return (
    <dialog ref={(d) => { if (d && !d.open) d.showModal(); }} onClose={onClose}>
      <form onSubmit={submit}>
        <h2>New test failure</h2>
        <p className="muted">Creates a failed delivery in the TMS sandbox. The agent writes to the customer straight away.</p>
        <label>Reason<select value={form.reason_code} onChange={change('reason_code')}>{Object.entries(REASON).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Customer's language<select value={form.language} onChange={change('language')}><option value="en">English</option><option value="hi">Hindi</option><option value="ta">Tamil</option></select></label>
        <label>Customer name<input value={form.customer_name} onChange={change('customer_name')} maxLength={60} required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button type="button" className="quiet" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{busy ? 'Creating…' : 'Create failure'}</button></div>
      </form>
    </dialog>
  );
}
