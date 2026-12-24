import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, useLive } from './api.ts';
import { day, time } from './labels.ts';

interface ChatData { brand: string; messages: { id: string; author: 'customer' | 'company'; text: string; at: string }[] }

/** The customer's side, laid out like WhatsApp. */
export function CustomerChat({ id }: { id: string }) {
  const { data, error, set } = useLive<ChatData>(`/api/chat/${id}`, 2500);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState<{ text: string; client_id: string; failed?: string } | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [data?.messages.length, sending]);
  useEffect(() => { if (data) document.title = `${data.brand} delivery`; }, [data?.brand]);

  const send = async (message: { text: string; client_id: string }) => {
    setSending(message);
    try {
      set(await api<ChatData>(`/api/chat/${id}/messages`, message));
      setSending(null);
    } catch (e) { setSending({ ...message, failed: (e as Error).message }); }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!draft.trim() || (sending && !sending.failed)) return;
    setDraft('');
    void send({ text: draft.trim(), client_id: crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}` });
  };

  if (!data) return <main className="center">{error ? <p role="alert">{error.message}</p> : <p>Opening your chat…</p>}</main>;
  return (
    <main className="wa">
      <header>
        <span className="wa-avatar" aria-hidden>{data.brand[0]}</span>
        <div><h1>{data.brand}</h1><p>Delivery help</p></div>
      </header>
      <div className="wa-messages" role="log" aria-label="Messages">
        <p className="wa-note">Demo chat. No real WhatsApp message is sent.</p>
        {data.messages.map((m, i) => (
          <div key={m.id} className="wa-row">
            {day(m.at) !== (data.messages[i - 1] && day(data.messages[i - 1]!.at)) && <p className="wa-day">{day(m.at)}</p>}
            <p className={`wa-bubble ${m.author}`} dir="auto">{m.text}<time>{time(m.at)}</time></p>
          </div>
        ))}
        {sending && <div className="wa-row"><p className="wa-bubble customer" dir="auto">{sending.text}<time>{sending.failed ? 'Not sent' : 'Sending…'}</time></p></div>}
        {sending?.failed && <p className="wa-failed" role="alert">{sending.failed} <button onClick={() => void send({ text: sending.text, client_id: sending.client_id })}>Send again</button></p>}
        <div ref={end} />
      </div>
      <form onSubmit={submit}>
        <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Message" aria-label="Message" maxLength={2000} autoComplete="off" autoFocus />
        <button aria-label="Send" disabled={!draft.trim()}><svg viewBox="0 0 24 24" width="22" aria-hidden><path fill="currentColor" d="M3 20.5 21.5 12 3 3.5v6.6L15 12 3 13.9z" /></svg></button>
      </form>
    </main>
  );
}
