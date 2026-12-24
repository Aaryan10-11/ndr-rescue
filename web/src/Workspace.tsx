/** One shipment on one screen: the parcel, the chat and what the desk can do. */
import { useEffect, useState, type FormEvent } from 'react';
import { Actions, AuditTrail, Notes } from './ActionsPanel.tsx';
import { api, useLive, type ApiError } from './api.ts';
import { ChatPanel } from './ChatPanel.tsx';
import { Icon } from './icons.tsx';
import { ESCALATION_REASONS, LANGUAGE, shortName } from './labels.ts';
import { Menu, Status } from './parts.tsx';
import { ShipmentPanel } from './ShipmentPanel.tsx';
import type { Act, Detail, List } from './types.ts';

const TABS = { shipment: 'Shipment', chat: 'Chat', actions: 'Actions' };

export function Workspace({ id, onChange }: { id: string; onChange: () => void }) {
  const path = `/api/console/conversations/${id}`;
  const { data: c, error, set } = useLive<Detail>(path, 3000);
  const [tab, setTab] = useState<keyof typeof TABS>('chat'); // Phones show one column at a time.

  const act: Act = async (action, body = {}) => {
    try { set(await api<Detail>(`${path}/${action}`, body)); onChange(); return ''; }
    catch (e) { return (e as ApiError).message; }
  };

  if (!c) return <main className="center">{error ? <p role="alert">{error.message} <a href="#/queue">Open the queue</a></p> : <p>Loading the shipment…</p>}</main>;
  return (
    <main className="workspace">
      <div className="bar">
        <h1>Shipment Workspace</h1>
        <Search />
        <span className="grow" />
        <span className="pill big plain">AWB: <b>{c.awb}</b></span>
        <Status value={c.status} />
        <span className="pill big rescued"><Icon name="globe" />{LANGUAGE[c.language]}</span>
        <Escalate c={c} act={act} />
      </div>
      {error && <p className="notice" role="alert">{error.message} You see the last known state.</p>}
      {(c.escalated || c.needs_human) && <p className="notice">{c.escalated ? `Escalated: ${c.escalated}` : c.needs_human}</p>}
      <div className="tabs" role="group" aria-label="Part of the workspace">
        {Object.entries(TABS).map(([key, name]) => <button key={key} aria-pressed={tab === key} onClick={() => setTab(key as keyof typeof TABS)}>{name}</button>)}
      </div>
      <div className="columns" data-tab={tab}>
        <ShipmentPanel c={c} />
        <ChatPanel c={c} act={act} />
        <div className="side"><Actions c={c} act={act} /><Notes c={c} act={act} /><AuditTrail c={c} /></div>
      </div>
    </main>
  );
}

function Escalate({ c, act }: { c: Detail; act: Act }) {
  const [problem, setProblem] = useState('');
  const send = async (reason: string | null, close: () => void) => {
    const answer = await act('escalate', { reason });
    setProblem(answer);
    if (!answer) close(); // Stays open to show a problem.
  };
  return (
    <Menu className="escalate" label={<><Icon name="escalate" />{c.escalated ? 'Escalated' : 'Escalate'}<Icon name="down" size={16} /></>}>
      {(close) => (
        <>
          <p className="menu-note">Puts this case on top of the queue for the desk lead. The agent stops answering.</p>
          {ESCALATION_REASONS.map((reason) => <button key={reason} aria-current={reason === c.escalated || undefined} onClick={() => void send(reason, close)}>{reason}</button>)}
          {c.escalated && <button className="menu-end" onClick={() => void send(null, close)}>End the escalation</button>}
          {problem && <p className="error menu-note" role="alert">{problem}</p>}
        </>
      )}
    </Menu>
  );
}

/** Finds a shipment by AWB or customer name and opens it. */
function Search() {
  const [text, setText] = useState(''), [found, setFound] = useState<{ text: string; rows: List['rows'] }>();
  const wanted = text.trim();
  useEffect(() => {
    if (wanted.length < 2) return;
    let stillWanted = true;
    const timer = setTimeout(async () => {
      const list = await api<List>(`/api/console/conversations?${new URLSearchParams({ search: wanted })}`).catch(() => null);
      if (stillWanted && list) setFound({ text: wanted, rows: list.rows.slice(0, 6) });
    }, 250);
    return () => { stillWanted = false; clearTimeout(timer); };
  }, [wanted]);
  const rows = found && found.text === wanted && wanted.length >= 2 ? found.rows : null;
  const open = (event: FormEvent) => { event.preventDefault(); if (rows?.[0]) { location.hash = `#/c/${rows[0].id}`; setText(''); } };
  return (
    <form className="search" role="search" onSubmit={open} onKeyDown={(e) => { if (e.key === 'Escape') setText(''); }}>
      <Icon name="search" />
      <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search AWB or customer name" aria-label="Search AWB or customer name" maxLength={80} />
      {rows && (
        <div className="menu-panel">
          {rows.map((row) => <a key={row.id} href={`#/c/${row.id}`} onClick={() => setText('')}><b>{row.awb}</b><span className="soft">{shortName(row.name)}, {row.city}</span></a>)}
          {!rows.length && <p className="menu-note">No contacted shipment matches “{wanted}”.</p>}
        </div>
      )}
    </form>
  );
}
