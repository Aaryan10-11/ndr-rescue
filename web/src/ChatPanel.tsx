/** Middle column: the conversation, its outcome and the message box. */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { customerLink } from './api.ts';
import { Icon } from './icons.tsx';
import { calendarDay, fullDay, LANGUAGE, time } from './labels.ts';
import { Menu, PincodeCheck } from './parts.tsx';
import type { Act, Detail, Message } from './types.ts';

export function ChatPanel({ c, act }: { c: Detail; act: Act }) {
  const [problem, setProblem] = useState('');
  const messages = useRef<HTMLDivElement>(null);
  useEffect(() => { messages.current?.scrollTo(0, messages.current.scrollHeight); }, [c.messages.length, c.outcome]);
  const writer = (m: Message) => (m.author === 'customer' ? 'Customer' : m.author === 'agent' ? 'Agent' : `${m.by_name || 'Desk'} (desk)`);
  const newDay = (i: number) => i === 0 || fullDay(c.messages[i]!.at) !== fullDay(c.messages[i - 1]!.at);
  return (
    <section className="card chat" aria-label="Conversation">
      <header>
        <h2><Icon name="chat" />Conversation</h2>
        <Menu className="soft-button" label={<>Language: {LANGUAGE[c.language]}<Icon name="down" size={16} /></>}>
          {(close) => (
            <>
              <p className="menu-note">The agent answers in this language until the customer writes in another one.</p>
              {Object.entries(LANGUAGE).map(([code, name]) => (
                <button key={code} aria-current={code === c.language || undefined} onClick={async () => { close(); setProblem(await act('language', { language: code })); }}>{name}</button>
              ))}
            </>
          )}
        </Menu>
      </header>
      <CustomerSide c={c} />

      <div className="messages" ref={messages} role="log" aria-label="Messages" tabIndex={0}>
        {c.messages.map((m, i) => (
          <div key={m.id} className={`line ${m.author}`}>
            {newDay(i) && <p className="date">{fullDay(m.at)}</p>}
            {(newDay(i) || writer(m) !== writer(c.messages[i - 1]!)) && <b className="writer">{writer(m)}</b>}
            <div className="message"><p dir="auto">{m.text}</p><time>{time(m.at)}</time></div>
          </div>
        ))}
        {!c.messages.length && <p className="date">No message was sent</p>}
        <Outcome c={c} />
      </div>

      {problem && <p className="error pad" role="alert">{problem}</p>}
      <Composer c={c} act={act} onProblem={setProblem} />
    </section>
  );
}

/** The way to the customer's page, where a visitor can play the customer. */
function CustomerSide({ c }: { c: Detail }) {
  const closed = c.opted_out || c.status === 'removed'; // Nobody answers there any more.
  return (
    <div className="customer-side">
      <p>{closed ? <b>See what the customer sees</b> : <><b>Try it as the customer</b> <span>Reply in their chat and watch it appear here.</span></>}</p>
      <a className="button" href={customerLink(c.id)} target="_blank" rel="noreferrer"><Icon name="chat" size={18} />Open customer chat<Icon name="open" size={15} /><span className="hidden">(opens in a new tab)</span></a>
    </div>
  );
}

/** Shown when the case is finished. Everything in it is already saved in the TMS. */
function Outcome({ c }: { c: Detail }) {
  if (c.outcome === 'opted_out') return <p className="date">The customer opted out. Nobody can message them.</p>;
  if (!c.outcome) return null;
  const by = c.timeline.find((event) => event.type === 'REATTEMPT_SCHEDULED' || event.type === 'RTO_CONFIRMED')?.by_name;
  const remark = by ? `Agreed with ${by} from the desk` : 'Customer confirmed it in the chat';
  return (
    <section className={`outcome ${c.outcome}`} aria-label="Outcome">
      <h3><span className="badge"><Icon name={c.outcome === 'rto' ? 'back' : 'check'} size={17} /></span>NDR Outcome – {c.outcome === 'rto' ? 'Return to Seller' : 'Rescheduled'}<span className="tag">Resolved</span></h3>
      <dl>
        {c.booked && <><dt><Icon name="calendar" size={18} />New delivery slot</dt><dd>{calendarDay(c.booked.date)}, {c.booked.slot}</dd></>}
        {c.booked && <><dt><Icon name="pin" size={18} />Address</dt><dd>{c.address_changed ? 'Updated' : 'No change'} {c.address.pincode && <>({c.address.pincode}) <PincodeCheck pincode={c.address.pincode} short /></>}</dd></>}
        <dt><Icon name="list" size={18} />Remarks</dt><dd>{remark}</dd>
      </dl>
    </section>
  );
}

const EMOJI = ['🙏', '👍', '😊', '📦', '🚚', '📍', '✅', '🕒', '📞', '💳'];

function Composer({ c, act, onProblem }: { c: Detail; act: Act; onProblem: (text: string) => void }) {
  const [draft, setDraft] = useState(''), [sending, setSending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const removed = c.status === 'removed', blocked = removed || c.opted_out || c.handled_by !== 'human';
  const add = (text: string) => { setDraft((old) => (old ? `${old} ${text}` : text)); input.current?.focus(); };
  const send = async (event: FormEvent) => {
    event.preventDefault();
    setSending(true);
    const problem = await act('messages', { text: draft.trim() });
    setSending(false);
    onProblem(problem);
    if (!problem) setDraft('');
  };
  if (blocked) return (
    <p className="composer closed">{removed ? 'Restore this chat to write in it.' : c.opted_out ? 'This customer sent STOP. Nobody can message them.' : 'The agent is answering. Press Human Takeover to write yourself.'}</p>
  );
  return (
    <form className="composer" onSubmit={send}>
      <Menu className="round" name="Ready replies" label={<Icon name="plus" />}>
        {(close) => <><p className="menu-note">Ready replies in {LANGUAGE[c.language]}</p>{c.ready_replies.map((text) => <button type="button" key={text} onClick={() => { close(); add(text); }}>{text}</button>)}</>}
      </Menu>
      <div className="type">
        <input ref={input} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Type a message…" aria-label="Message" maxLength={2000} />
        <Menu className="icon-button" name="Emoji" label={<Icon name="smile" size={22} />}>
          {(close) => <div className="emoji">{EMOJI.map((emoji) => <button type="button" key={emoji} onClick={() => { close(); add(emoji); }}>{emoji}</button>)}</div>}
        </Menu>
      </div>
      <button className="send" aria-label="Send" disabled={sending || !draft.trim()}><Icon name="send" /></button>
    </form>
  );
}
