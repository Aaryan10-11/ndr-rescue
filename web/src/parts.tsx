/** Small building blocks that several screens use. */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api } from './api.ts';
import { Icon, type IconName } from './icons.tsx';
import { STATUS } from './labels.ts';

export const Status = ({ value }: { value: string }) => <span className={`pill ${value}`}>{STATUS[value] ?? value}</span>;

export const CardTitle = ({ icon, children }: { icon: IconName; children: ReactNode }) => <h2><Icon name={icon} />{children}</h2>;

/** A button that opens a small panel. A click outside, Escape or a choice closes it. */
export function Menu({ label, name, className, children }: { label: ReactNode; name?: string; className?: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPress = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); box.current?.querySelector('button')?.focus(); } };
    addEventListener('pointerdown', onPress);
    addEventListener('keydown', onKey);
    return () => { removeEventListener('pointerdown', onPress); removeEventListener('keydown', onKey); };
  }, [open]);
  return (
    <div className="menu" ref={box}>
      <button type="button" className={className} aria-label={name} title={name} aria-expanded={open} onClick={() => setOpen(!open)}>{label}</button>
      {open && <div className="menu-panel">{children(() => setOpen(false))}</div>}
    </div>
  );
}

/** A pop-up form. `onSave` returns the problem as text, or an empty string when it worked. */
export function FormDialog({ title, save, saveClass = 'primary', disabled, onSave, onClose, children }: {
  title: string; save: string; saveClass?: string; disabled?: boolean; onSave: () => Promise<string>; onClose: () => void; children: ReactNode;
}) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    const answer = await onSave();
    if (answer) { setProblem(answer); setBusy(false); } else onClose();
  };
  return (
    <dialog ref={(d) => { if (d && !d.open) d.showModal(); }} onClose={onClose} aria-label={title}>
      <form onSubmit={submit}>
        <h2>{title}</h2>
        {children}
        {problem && <p className="error" role="alert">{problem}</p>}
        <div className="buttons">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className={saveClass} disabled={busy || disabled}>{busy ? 'Saving…' : save}</button>
        </div>
      </form>
    </dialog>
  );
}

type Serviceable = 'yes' | 'no' | 'invalid' | 'unknown';
const SERVICEABLE: Record<Serviceable, string> = {
  yes: 'Pincode serviceable', no: 'Pincode not serviceable', invalid: 'Not a valid pincode', unknown: 'Pincode not checked',
};

/** Asks the TMS whether Dellivery delivers to this pincode. */
export function PincodeCheck({ pincode, short }: { pincode: string; short?: boolean }) {
  const [answer, setAnswer] = useState<{ pincode: string; serviceable: Serviceable }>();
  const complete = /^[1-9]\d{5}$/.test(pincode);
  useEffect(() => {
    if (!complete) return;
    let stillWanted = true;
    api<{ serviceable: Serviceable }>(`/api/console/pincodes/${pincode}`)
      .catch(() => ({ serviceable: 'unknown' as const }))
      .then(({ serviceable }) => { if (stillWanted) setAnswer({ pincode, serviceable }); });
    return () => { stillWanted = false; };
  }, [pincode, complete]);
  if (!complete) return null;
  if (answer?.pincode !== pincode) return <span className="serviceable unknown">Checking pincode…</span>;
  const { serviceable } = answer;
  return (
    <span className={`serviceable ${serviceable}`} title="Checked in the Dellivery TMS">
      <Icon name={serviceable === 'yes' ? 'check' : 'info'} size={16} />
      {short && serviceable === 'yes' ? 'Serviceable' : `${SERVICEABLE[serviceable]} (${pincode})`}
    </span>
  );
}
