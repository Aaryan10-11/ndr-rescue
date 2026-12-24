/** The frame around every desk screen: login, menu, and which screen to show. */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, useLive, type ApiError } from './api.ts';
import { Icon, Lifebuoy } from './icons.tsx';
import { initials, shortName, shortTime } from './labels.ts';
import { Menu } from './parts.tsx';
import { Queue } from './Queue.tsx';
import { Reports } from './Reports.tsx';
import type { Alerts, List } from './types.ts';
import { Workspace } from './Workspace.tsx';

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
  const alerts = useLive<Alerts>('/api/console/alerts', 10_000);
  const lastOpened = useRef('');
  const openId = hash.match(/^#\/c\/([\w-]+)$/)?.[1];
  if (openId) lastOpened.current = openId;

  if (alerts.error?.status === 401) return <Login onDone={alerts.reload} />;
  if (!alerts.data) return <main className="center">{alerts.error ? <p role="alert">{alerts.error.message}</p> : <p>Loading…</p>}</main>;

  const { person, queue, urgent, rows } = alerts.data;
  const screen = hash === '#/queue' ? 'queue' : hash === '#/reports' ? 'reports' : 'workspace';
  const current = (name: string) => (name === screen ? 'page' : undefined);
  const logout = async () => { await api('/api/logout', {}).catch(() => {}); await alerts.reload(); };
  return (
    <div className="app">
      <header className="top">
        <Brand />
        <nav aria-label="Main">
          <a href={lastOpened.current ? `#/c/${lastOpened.current}` : '#/'} aria-current={current('workspace')}><Icon name="home" />Workspace</a>
          <a href="#/queue" aria-current={current('queue')}><Icon name="layers" />Queue ({queue})</a>
          <a href="#/reports" aria-current={current('reports')}><Icon name="bars" />Reports</a>
        </nav>
        <Menu className="bell" name={urgent ? `${urgent} chats need a person` : 'Nothing needs a person'} label={<><Icon name="bell" size={24} />{urgent > 0 && <span className="alert-dot" />}</>}>
          {(close) => (
            <>
              <p className="menu-note">{urgent ? 'These chats need a person' : 'Nothing needs a person right now.'}</p>
              {rows.map((row) => <a key={row.id} href={`#/c/${row.id}`} onClick={close}><b>{row.reason}</b><span className="soft">{shortName(row.name)}, {row.awb}, {shortTime(row.last_at)}</span></a>)}
              {urgent > rows.length && <a href="#/queue" onClick={close}>See all {urgent}</a>}
            </>
          )}
        </Menu>
        <Menu className="avatar" name={`Logged in as ${person}`} label={initials(person)}>
          {() => <><p className="menu-note">Logged in as {person}</p><button onClick={() => void logout()}>Log out</button></>}
        </Menu>
      </header>
      {screen === 'queue' ? <Queue /> : screen === 'reports' ? <Reports />
        : openId ? <Workspace key={openId} id={openId} onChange={() => void alerts.reload()} /> : <FirstShipment />}
    </div>
  );
}

const Brand = () => (
  <div className="brand">
    <span className="wordmark"><Icon name="box" size={36} />Dellivery</span>
    <Lifebuoy />
    <span className="product-name"><b>NDR Rescue</b><span>Recover failed deliveries • Reduce RTO • Improve completion</span></span>
  </div>
);

/** Without a chosen shipment, open the first one in the queue. */
function FirstShipment() {
  const { data, error } = useLive<List>('/api/console/conversations', 10_000);
  const first = data?.rows[0]?.id;
  useEffect(() => { if (first) location.replace(`#/c/${first}`); }, [first]);
  if (error) return <main className="center"><p role="alert">{error.message}</p></main>;
  return <main className="center">{data && !first ? <p>No shipments yet. <a href="#/queue">Create a test failure in the queue</a> to try the agent.</p> : <p>Loading…</p>}</main>;
}

function Login({ onDone }: { onDone: () => Promise<void> }) {
  const [form, setForm] = useState({ name: '', password: '' }), [error, setError] = useState('');
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    try { await api('/api/login', form); await onDone(); } catch (e) { setError((e as ApiError).message); }
  };
  return (
    <div className="app">
      <header className="top"><Brand /></header>
      <main className="center">
        <form className="card login" onSubmit={submit}>
          <h1>Log in to the delivery desk</h1>
          <label>Your name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoComplete="name" maxLength={40} pattern=".*\S.*" autoFocus required /></label>
          <p className="soft small">Shown in the audit trail next to what you do.</p>
          <label>Password<input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="current-password" required /></label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary">Log in</button>
        </form>
      </main>
    </div>
  );
}
