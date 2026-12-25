/** Right column: what the desk can do, its notes, and who did what. */
import { useState } from 'react';
import { deliveryChoices } from './dates.ts';
import { Icon } from './icons.tsx';
import { calendarDay, dayTime, detail, EVENT, EVENT_GROUPS, rupees } from './labels.ts';
import { CardTitle, FormDialog, PincodeCheck } from './parts.tsx';
import type { Act, Detail, Event } from './types.ts';

type Open = 'reschedule' | 'address' | 'prepaid' | 'rto' | null;

export function Actions({ c, act }: { c: Detail; act: Act }) {
  const [open, setOpen] = useState<Open>(null), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false);
  const mine = c.handled_by === 'human', removed = c.status === 'removed', saving = c.status === 'saving' || removed;
  const booked = c.outcome === 'reattempt', returned = c.outcome === 'rto';

  const toggleTakeover = async () => { setBusy(true); setProblem(await act(mine ? 'handback' : 'takeover')); setBusy(false); };
  /** A person may only save changes in a chat they took over, so this takes over first. */
  const save = async (action: string, body?: object) => (mine ? '' : await act('takeover')) || act(action, body);
  const close = () => setOpen(null);

  const note = removed ? 'Restore this chat to work on it again.' : saving ? 'Saving an answer in the TMS. This retries by itself.'
    : returned ? 'The parcel is going back to the seller. Nothing can be changed here.'
    : booked ? 'The delivery is booked. The address and payment can still be changed.'
    : c.opted_out ? 'The customer opted out. You can save a change, but nobody can message them.'
    : mine ? 'You have this chat. The agent stays silent.' : 'The agent has this chat. Saving a change takes it over.';
  return (
    <section className="card" aria-label="Shipment actions">
      <CardTitle icon="bolt">Shipment Actions</CardTitle>
      <div className="actions">
        <button className="takeover" disabled={busy || removed} onClick={() => void toggleTakeover()}><Icon name="person" />{mine ? 'Hand Back to Agent' : 'Human Takeover'}</button>
        <button className="go" disabled={saving || booked || returned} onClick={() => setOpen('reschedule')}><Icon name="calendar" />Reschedule Delivery</button>
        <button disabled={saving || returned} onClick={() => setOpen('address')}><Icon name="pencil" />Edit Address</button>
        <button disabled={saving || returned || c.prepaid} onClick={() => setOpen('prepaid')}><Icon name="card" />{c.prepaid ? 'Already Prepaid' : 'Switch to Prepaid'}</button>
        <button className="return" disabled={saving || booked || returned} onClick={() => setOpen('rto')}><Icon name="back" />Confirm RTO (Return to Origin)</button>
      </div>
      <p className="soft small">{note}</p>
      {problem && <p className="error" role="alert">{problem}</p>}

      {open === 'reschedule' && <Reschedule save={save} onClose={close} />}
      {open === 'address' && <EditAddress c={c} save={save} onClose={close} />}
      {open === 'prepaid' && (
        <FormDialog title="Switch to prepaid?" save="Switch to prepaid" onSave={() => save('prepaid')} onClose={close}>
          <p>The customer pays online instead of ₹{c.amount.toLocaleString('en-IN')} in cash. The TMS creates the payment link. The customer is not told automatically.</p>
        </FormDialog>
      )}
      {open === 'rto' && (
        <FormDialog title="Return the parcel to the seller?" save="Yes, return it" saveClass="danger" onSave={() => save('outcome', { action: 'rto' })} onClose={close}>
          <p>This cancels the delivery of {c.awb}. It is final and cannot be undone here.</p>
        </FormDialog>
      )}
    </section>
  );
}

function Reschedule({ save, onClose }: { save: Act; onClose: () => void }) {
  const [choice, setChoice] = useState('');
  const choices = deliveryChoices(Date.now());
  const [date, slot] = choice.split(' ');
  return (
    <FormDialog title="Reschedule delivery" save="Book this slot" disabled={!choice} onSave={() => save('outcome', { action: 'reattempt', date, slot })} onClose={onClose}>
      <p className="soft">Up to 3 days ahead, never on Sunday. One delivery can be booked once only.</p>
      {[...new Set(choices.map((option) => option.date))].map((day) => (
        <fieldset key={day}>
          <legend>{calendarDay(day)}</legend>
          <div className="slots">
            {choices.filter((option) => option.date === day).map((option) => (
              <label key={option.slot}><input type="radio" name="slot" value={`${day} ${option.slot}`} onChange={(e) => setChoice(e.target.value)} />{option.slot}</label>
            ))}
          </div>
        </fieldset>
      ))}
      <p className="soft small">The customer is not told automatically. Write to them in the chat too.</p>
    </FormDialog>
  );
}

function EditAddress({ c, save, onClose }: { c: Detail; save: Act; onClose: () => void }) {
  const [form, setForm] = useState(c.address);
  const field = (name: keyof typeof form, label: string, extra: object = {}) => (
    <label>{label}<input value={form[name]} onChange={(e) => setForm({ ...form, [name]: e.target.value })} required={name !== 'landmark'} {...extra} /></label>
  );
  return (
    <FormDialog title="Edit address" save="Save in TMS" onSave={() => save('address', form)} onClose={onClose}>
      {field('line1', 'House number and street', { minLength: 3, maxLength: 200 })}
      {field('landmark', 'Landmark (optional)', { maxLength: 100 })}
      {field('city', 'City', { minLength: 2, maxLength: 60 })}
      {field('pincode', 'Pincode', { inputMode: 'numeric', pattern: '[1-9][0-9]{5}', maxLength: 6, title: '6 digits' })}
      <p><PincodeCheck pincode={form.pincode} /></p>
    </FormDialog>
  );
}

const NOTE_LENGTH = 500;
const QUICK_NOTES = ['Customer Confirmed', 'Address Verified', 'Call Attempted'];

export function Notes({ c, act }: { c: Detail; act: Act }) {
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  const add = async () => {
    setBusy(true);
    const answer = await act('notes', { text: text.trim() });
    setBusy(false);
    setProblem(answer);
    if (!answer) setText('');
  };
  return (
    <section className="card" aria-label="Internal notes">
      <CardTitle icon="note">Internal Notes</CardTitle>
      <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={NOTE_LENGTH} rows={3} placeholder="Add a note for the ops team…" aria-label="Note for the ops team" />
      <div className="between note-row">
        <span className="chips">
          {QUICK_NOTES.map((quick) => <button key={quick} onClick={() => setText((old) => (old ? `${old}. ${quick}` : quick).slice(0, NOTE_LENGTH))}><Icon name="plus" size={13} />{quick}</button>)}
        </span>
        <span className="soft small">{text.length} / {NOTE_LENGTH}</span>
      </div>
      {problem && <p className="error" role="alert">{problem}</p>}
      <button className="primary add-note" disabled={busy || !text.trim()} onClick={() => void add()}>Add Note</button>
      {c.notes.length > 0 && (
        <ul className="notes">{c.notes.map((note) => <li key={note.id}><p dir="auto">{note.text}</p><span className="soft small">{note.by_name}, {dayTime(note.at)}</span></li>)}</ul>
      )}
    </section>
  );
}

/** Who did it. Only people from the desk have a name. */
function actor(event: Event): string {
  if (event.by_name) return event.by_name;
  if (event.type.startsWith('CUSTOMER')) return 'Customer';
  if (event.type === 'DELIVERY_FAILED') return 'Courier';
  return 'Agent';
}

export function AuditTrail({ c }: { c: Detail }) {
  const [group, setGroup] = useState('');
  const wanted = group ? EVENT_GROUPS[group]! : null;
  const events = c.timeline.filter((event) => !wanted || wanted.includes(event.type)).reverse();
  return (
    <section className="card audit" aria-label="Audit trail">
      <div className="between">
        <CardTitle icon="history">Audit Trail</CardTitle>
        <select value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Filter the audit trail">
          <option value="">All Actions</option>
          {Object.keys(EVENT_GROUPS).map((name) => <option key={name}>{name}</option>)}
        </select>
      </div>
      <ol>
        {events.map((event, i) => (
          <li key={i}>
            <div><b>{EVENT[event.type] ?? event.type}</b><span className="soft">{actor(event)}{event.detail && ` • ${detail(event.detail)}`}</span></div>
            <time>{dayTime(event.at)}</time>
          </li>
        ))}
      </ol>
      {!events.length && <p className="soft">Nothing of this kind yet.</p>}
      <p className="soft small">AI cost of this chat: {rupees(c.ai_cost_inr)}</p>
    </section>
  );
}
