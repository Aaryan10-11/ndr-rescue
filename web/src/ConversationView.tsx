import { useEffect, useRef, useState, type FormEvent } from 'react';
import { addDays, dateProblem, indiaDate, SLOTS } from '../../src/agent/dates.ts';
import { api, useLive, type ApiError } from './api.ts';
import { calendarDay, day, detail, EVENT, LANGUAGE, REASON, rupees, STATUS, time } from './labels.ts';

interface Detail {
  id: string; awb: string; brand: string; status: string; language: string; needs_human: string | null; handled_by: 'agent' | 'human';
  outcome: string | null; opted_out: boolean; ai_cost_inr: number; customer: { name: string; phone: string }; address: string; item: string; amount: number;
  reason: string; remark: string; attempted_at: string; attempt_no: number;
  messages: { id: string; author: 'customer' | 'agent' | 'human'; text: string; at: string }[];
  timeline: { type: string; detail: string; at: string }[];
}

export function ConversationView({ id }: { id: string }) {
  const path = `/api/console/conversations/${id}`;
  const { data: c, error, set } = useLive<Detail>(path, 3000);
  const [problem, setProblem] = useState(''), [busy, setBusy] = useState(false), [draft, setDraft] = useState('');
  const messages = useRef<HTMLDivElement>(null);
  useEffect(() => { messages.current?.scrollTo(0, messages.current.scrollHeight); }, [c?.messages.length]);

  const act = async (action: string, body: object = {}): Promise<boolean> => {
    setBusy(true);
    setProblem('');
    try { set(await api<Detail>(`${path}/${action}`, body)); return true; }
    catch (e) { setProblem((e as ApiError).message); return false; }
    finally { setBusy(false); }
  };
  const send = async (event: FormEvent) => { event.preventDefault(); if (await act('messages', { text: draft.trim() })) setDraft(''); };

  if (!c) return <p className="empty muted">{error ? error.message : 'Loading…'}</p>;
  const mine = c.handled_by === 'human', final = c.outcome === 'reattempt' || c.outcome === 'rto';
  return (
    <>
      <section className="chat" aria-label={`Chat with ${c.customer.name}`}>
        <header>
          <a className="back" href="#/" aria-label="Back to the list">‹</a>
          <div className="grow"><h1>{c.customer.name}</h1><span className={`status ${c.status}`}>{STATUS[c.status]}</span></div>
          {mine
            ? <button disabled={busy} onClick={() => void act('handback')}>Hand back to agent</button>
            : <button className="primary" disabled={busy} onClick={() => void act('takeover')}>Take over</button>}
        </header>
        {c.needs_human && <p className="notice">{c.needs_human}</p>}
        <div className="messages" ref={messages} role="log">
          {c.messages.map((m) => (
            <div key={m.id} className={`message ${m.author}`}>
              <p dir="auto">{m.text}</p>
              <small>{m.author === 'customer' ? c.customer.name.split(' ')[0] : m.author === 'human' ? 'Desk' : 'Agent'}, {day(m.at)} {time(m.at)}</small>
            </div>
          ))}
          {!c.messages.length && <p className="muted">No message was sent.</p>}
        </div>
        {(problem || error) && <p className="error pad" role="alert">{problem || error!.message}</p>}
        {c.opted_out ? <p className="foot muted">This customer opted out. Nobody can message them.</p>
          : mine ? (
            <form className="foot" onSubmit={send}>
              <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={`Write to ${c.customer.name.split(' ')[0]}`} aria-label="Message" maxLength={2000} />
              <button className="primary" disabled={busy || !draft.trim()}>Send</button>
            </form>
          ) : <p className="foot muted">The agent is replying. Take over to write yourself.</p>}
      </section>

      <aside className="facts">
        {mine && !final && <Outcome busy={busy} saving={c.status === 'saving'} onSave={(body) => void act('outcome', body)} />}
        <h2>Shipment</h2>
        <dl>
          <dt>AWB</dt><dd>{c.awb}</dd>
          <dt>Brand</dt><dd>{c.brand}</dd>
          <dt>Item</dt><dd>{c.item}, ₹{c.amount} on delivery</dd>
          <dt>Failed</dt><dd>{REASON[c.reason] ?? c.reason}, attempt {c.attempt_no}{c.remark && <span className="muted"> “{c.remark}”</span>}</dd>
          <dt>Address</dt><dd>{c.address}</dd>
          <dt>Phone</dt><dd>{c.customer.phone}</dd>
          <dt>Language</dt><dd>{LANGUAGE[c.language]}</dd>
          <dt>AI cost</dt><dd>{rupees(c.ai_cost_inr)}</dd>
        </dl>
        <a href={`/chat/${c.id}`} target="_blank" rel="noreferrer">Open the customer's chat</a>
        <h2>Timeline</h2>
        <ol className="timeline">
          {c.timeline.map((e, i) => (
            <li key={i} className={e.type.endsWith('_MESSAGE') ? 'minor' : ''}>
              <span>{EVENT[e.type] ?? e.type}{e.detail && <em>{detail(e.detail)}</em>}</span>
              <time>{day(e.at)} {time(e.at)}</time>
            </li>
          ))}
        </ol>
      </aside>
    </>
  );
}

/** What the desk agreed with the customer. Both choices are final, so the return asks twice. */
function Outcome({ busy, saving, onSave }: { busy: boolean; saving: boolean; onSave: (body: object) => void }) {
  const now = Date.now(), today = indiaDate(now);
  const choices = [0, 1, 2, 3].map((n) => addDays(today, n))
    .flatMap((date) => SLOTS.filter((slot) => !dateProblem(date, slot, now)).map((slot) => ({ date, slot })));
  const [choice, setChoice] = useState(''), [returning, setReturning] = useState(false);
  if (saving) return <div className="outcome"><h2>Record the outcome</h2><p className="muted">Saving to the TMS. This retries by itself.</p></div>;
  return (
    <div className="outcome">
      <h2>Record the outcome</h2>
      <label>Delivery slot
        <select value={choice} onChange={(e) => setChoice(e.target.value)}>
          <option value="">Choose a day and time</option>
          {choices.map(({ date, slot }) => <option key={date + slot} value={`${date} ${slot}`}>{calendarDay(date)}, {slot}</option>)}
        </select>
      </label>
      <button className="primary" disabled={busy || !choice} onClick={() => { const [date, slot] = choice.split(' '); onSave({ action: 'reattempt', date, slot }); }}>Book re-attempt</button>
      <p className="muted small">The customer is not told automatically. Write to them in the chat too.</p>
      {returning
        ? <p>Return the parcel to the seller? This cannot be undone here. <button disabled={busy} className="danger" onClick={() => onSave({ action: 'rto' })}>Yes, return it</button> <button className="quiet" onClick={() => setReturning(false)}>No</button></p>
        : <button className="quiet" onClick={() => setReturning(true)}>Confirm return</button>}
    </div>
  );
}
