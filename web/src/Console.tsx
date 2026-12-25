/** The frame around every desk screen: login, menu, and which screen to show. */
import { useEffect, useState, type FormEvent } from 'react';
import { api, useLive, type ApiError } from './api.ts';
import { Icon, Lifebuoy } from './icons.tsx';
import { Dashboard } from './Dashboard.tsx';
import { ago, initials, shortName, shortTime } from './labels.ts';
import { GuestContext, Menu } from './parts.tsx';
import { Reports } from './Reports.tsx';
import type { Alerts, Waiting } from './types.ts';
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
  const openId = hash.match(/^#\/c\/([\w-]+)$/)?.[1];
  const urgentCount = alerts.data?.urgent ?? 0;
  useEffect(() => { document.title = `${urgentCount ? `(${urgentCount}) ` : ''}NDR Rescue`; }, [urgentCount]);

  if (alerts.error?.status === 401) return <Login onDone={alerts.reload} />;
  if (!alerts.data) return <main className="center">{alerts.error ? <p role="alert">{alerts.error.message}</p> : <p>Loading…</p>}</main>;

  const { person, guest, waiting, urgent, rows } = alerts.data;
  const screen = openId ? 'workspace' : hash === '#/reports' ? 'reports' : 'dashboard';
  const reload = () => void alerts.reload();
  const current = (name: string) => (name === screen ? 'page' : undefined);
  const logout = async () => { await api('/api/logout', {}).catch(() => {}); await alerts.reload(); };
  return (
    <GuestContext value={guest}>
    <div className="app">
      <header className="top">
        <Brand />
        <nav aria-label="Main">
          <a href="#/" aria-current={current('dashboard')}><Icon name="home" />Dashboard</a>
          <a href="#/reports" aria-current={current('reports')}><Icon name="bars" />Reports</a>
        </nav>
        <Menu className="bell" name={urgent ? `${urgent} chats need a person` : 'Nothing needs a person'} label={<><Icon name="bell" size={24} />{urgent > 0 && <span className="alert-dot" />}</>}>
          {(close) => (
            <>
              <p className="menu-note">{urgent ? 'These chats need a person' : 'Nothing needs a person right now.'}</p>
              {rows.map((row) => <a key={row.id} href={`#/c/${row.id}`} onClick={close}><b>{row.reason}</b><span className="soft">{shortName(row.name)}, {row.awb}, {shortTime(row.last_at)}</span></a>)}
              {urgent > rows.length && <a href="#/" onClick={close}>See all {urgent}</a>}
            </>
          )}
        </Menu>
        <Menu className="avatar" name={`Logged in as ${person}`} label={initials(person)}>
          {() => (
            <>
              <p className="menu-note">{guest ? 'You are a guest. Phone numbers and addresses are hidden.' : `Logged in as ${person}`}</p>
              <button onClick={() => void logout()}>{guest ? 'Leave the demo' : 'Log out'}</button>
            </>
          )}
        </Menu>
      </header>
      <WaitingBanner waiting={waiting.filter((row) => row.id !== openId)} />
      {openId ? <Workspace key={openId} id={openId} onChange={reload} /> : screen === 'reports' ? <Reports /> : <Dashboard onChange={reload} />}
    </div>
    </GuestContext>
  );
}

const Brand = () => (
  <div className="brand">
    <span className="wordmark"><Icon name="box" size={36} />Dellivery</span>
    <Lifebuoy />
    <span className="product-name"><b>NDR Rescue</b><span>Recover failed deliveries • Reduce RTO • Improve completion</span></span>
  </div>
);

/** One line under the menu while a customer waits for a person. It goes away when someone takes over the chat. */
function WaitingBanner({ waiting }: { waiting: Waiting[] }) {
  const [dismissed, setDismissed] = useState<string[]>([]);
  // A customer who asks again later has a new time, so the banner returns.
  const key = (row: Waiting) => `${row.id} ${row.since}`;
  const open = waiting.filter((row) => !dismissed.includes(key(row)));
  const first = open[0];
  return (
    <div role="status">
      {first && (
        <div className="waiting-banner">
          <Icon name="person" />
          <p><b>{shortName(first.name)} {first.reason === 'Customer asked for a person' ? 'wants to talk to a team member' : 'wants to change a finished delivery'}</b> <span className="soft">{first.awb}, {ago(first.since)}{open.length > 1 && `, and ${open.length - 1} more waiting`}</span></p>
          <a className="button" href={`#/c/${first.id}`}>Open chat</a>
          <button className="icon-button" aria-label="Dismiss" title="Dismiss" onClick={() => setDismissed([...dismissed, ...open.map(key)])}><Icon name="close" size={18} /></button>
        </div>
      )}
    </div>
  );
}

function Login({ onDone }: { onDone: () => Promise<void> }) {
  const [form, setForm] = useState({ name: '', password: '' }), [error, setError] = useState('');
  const [guestAccess, setGuestAccess] = useState(false);
  useEffect(() => { api<{ guest: boolean }>('/api/login').then((ways) => setGuestAccess(ways.guest), () => {}); }, []);
  const enter = async (path: string, body: object) => {
    try { await api(path, body); await onDone(); } catch (e) { setError((e as ApiError).message); }
  };
  const submit = (event: FormEvent) => { event.preventDefault(); void enter('/api/login', form); };
  return (
    <div className="app">
      <header className="top"><Brand /></header>
      <main className="center">
        <form className="card login" onSubmit={submit}>
          <h1>NDR Rescue console</h1>
          {guestAccess && (
            <>
              <button type="button" className="primary guest" onClick={() => void enter('/api/login/guest', {})}>Open demo console</button>
              <p className="soft small">No password needed. Phone numbers and addresses are hidden.</p>
              <p className="or">or log in as desk staff</p>
            </>
          )}
          <label>Your name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoComplete="name" maxLength={40} pattern=".*\S.*" required /></label>
          <p className="soft small">Shown in the audit trail next to what you do.</p>
          <label>Password<input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="current-password" required /></label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className={guestAccess ? '' : 'primary'}>Log in</button>
        </form>
      </main>
    </div>
  );
}
