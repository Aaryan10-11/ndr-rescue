/** Left column: what we know about the parcel, the customer and the failed attempt. */
import { useState } from 'react';
import { Icon } from './icons.tsx';
import { calendarDay, dayTime, detail, EVENT, masked, REASON, wholeRupees } from './labels.ts';
import { CardTitle, PincodeCheck } from './parts.tsx';
import type { Detail } from './types.ts';

const HIDDEN = 'Hidden for guests'; // The server leaves these fields empty.

export function ShipmentPanel({ c }: { c: Detail }) {
  const [copied, setCopied] = useState(false), [showName, setShowName] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(c.awb).then(() => setCopied(true), () => {});
    setTimeout(() => setCopied(false), 1500);
  };
  const { line1, landmark, city, pincode } = c.address;
  return (
    <section className="card shipment" aria-label="Shipment">
      <div className="block">
        <div className="between">
          <div>
            <p className="awb">{c.awb}<button className="icon-button" onClick={() => void copy()} aria-label="Copy the AWB">{<Icon name={copied ? 'check' : 'copy'} />}</button><span role="status" className="small">{copied && 'Copied'}</span></p>
            <p className="soft">NDR ID: {c.ndr_id}</p>
          </div>
          <span className={`pill ${c.prepaid ? 'rescued' : 'waiting'}`}>{c.prepaid ? 'Prepaid' : 'COD'}: {wholeRupees(c.amount)}</span>
        </div>
        <details className="product">
          <summary>
            <Icon name="box" size={30} />
            <span><b>{c.items[0]?.name ?? 'Parcel'}{c.items.length > 1 && ` and ${c.items.length - 1} more`}</b><span className="soft">{c.brand} • Qty: {c.items.reduce((sum, item) => sum + item.qty, 0)}</span></span>
            <Icon name="down" />
          </summary>
          <ul>{c.items.map((item) => <li key={item.sku} className="between"><span>{item.name} × {item.qty}</span><span className="soft">{item.sku}</span></li>)}</ul>
        </details>
      </div>

      <div className="block">
        <div className="between">
          <CardTitle icon="person">Customer Details</CardTitle>
          <span className="together">
            <button className="icon-button" onClick={() => setShowName(!showName)} aria-label={showName ? 'Hide the name' : 'Show the name'}><Icon name={showName ? 'eye' : 'eyeOff'} /></button>
            <span className="pill small rescued">{showName ? 'Phone masked' : 'Masked'}</span>
          </span>
        </div>
        <dl className="facts">
          <dt>Name:</dt><dd>{showName ? c.customer.name : masked(c.customer.name)}</dd>
          <dt>Phone:</dt><dd>{c.customer.phone || HIDDEN}</dd>
        </dl>
      </div>

      <div className="block">
        <div className="between">
          <CardTitle icon="pin">Delivery Address</CardTitle>
          {c.address_changed && <span className="pill small rescued">Updated</span>}
        </div>
        {line1 ? (
          <>
            <p className="indent">{line1}{landmark && `, ${landmark}`}, {city} – {pincode}</p>
            <p className="indent"><PincodeCheck pincode={pincode} /></p>
          </>
        ) : <p className="indent">{HIDDEN}, {city}</p>}
      </div>

      <div className="block">
        <div className="between">
          <CardTitle icon="info">NDR / Failure Reason</CardTitle>
          <span className="pill small waiting">Attempt {c.attempt_no} failed</span>
        </div>
        <p className="indent">{REASON[c.reason] ?? c.reason}</p>
        {c.remark && <p className="indent soft">Courier: “{c.remark}”</p>}
        <p className="indent soft">Failed on: {dayTime(c.attempted_at)}</p>
      </div>

      <div className="block">
        <CardTitle icon="list">Shipment Timeline</CardTitle>
        <Timeline c={c} />
      </div>
    </section>
  );
}

/** Only what happened to the parcel. Who did what is in the audit trail. */
const PARCEL_EVENTS = ['DELIVERY_FAILED', 'ADDRESS_UPDATED', 'SWITCHED_TO_PREPAID', 'REATTEMPT_SCHEDULED', 'RTO_CONFIRMED', 'CUSTOMER_OPTED_OUT', 'NOT_CONTACTED'];

function Timeline({ c }: { c: Detail }) {
  const steps = c.timeline.filter((event) => PARCEL_EVENTS.includes(event.type)).map((event) => ({
    title: EVENT[event.type]!, when: dayTime(event.at), at: event.at, tag: detail(event.detail), kind: event.type === 'DELIVERY_FAILED' ? 'failed' : 'done',
  }));
  steps.push({ title: 'NDR rescue started', when: dayTime(c.created_at), at: c.created_at, tag: '', kind: 'done' });
  steps.sort((a, b) => a.at.localeCompare(b.at));
  // What comes next, in grey.
  if (c.booked) steps.push({ title: 'Next delivery attempt', when: `${calendarDay(c.booked.date)}, ${c.booked.slot}`, at: '', tag: '', kind: 'next' });
  else if (!c.outcome) steps.push({ title: c.status === 'saving' ? 'Saving in the TMS' : 'Waiting for an outcome', when: c.handled_by === 'human' ? 'With the desk' : 'With the agent', at: '', tag: '', kind: 'next' });
  return (
    <ol className="steps">
      {steps.map((step, i) => (
        <li key={i} className={step.kind}>
          <span className="dot">{step.kind === 'done' && <Icon name="check" size={13} />}</span>
          <div><b>{step.title}</b><time>{step.when}</time></div>
          {step.tag && <span className={`pill small ${step.kind === 'failed' ? 'waiting' : 'rescued'}`}>{step.tag}</span>}
        </li>
      ))}
    </ol>
  );
}
