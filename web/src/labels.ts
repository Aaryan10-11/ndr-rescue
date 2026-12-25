export const REASON: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: 'Customer not reachable', ADDRESS_ISSUE: 'Address problem', FUTURE_DELIVERY_REQUESTED: 'Customer asked for a later day',
  CUSTOMER_REFUSED: 'Customer refused the parcel', COD_NOT_READY: 'Cash not ready',
};
export const LANGUAGE: Record<string, string> = { en: 'English', hinglish: 'Hinglish', hi: 'Hindi', ta: 'Tamil' };
export const STATUS: Record<string, string> = {
  escalated: 'Escalated', needs_desk: 'Needs a person', with_desk: 'With the desk', waiting: 'In rescue', saving: 'Saving to TMS',
  rescued: 'Rescheduled', returned: 'Returning to seller', opted_out: 'Opted out', closed: 'Closed', removed: 'Deleted',
};
export const EVENT: Record<string, string> = {
  DELIVERY_FAILED: 'Delivery attempt failed', AGENT_MESSAGE: 'Message sent', CUSTOMER_MESSAGE: 'Message received', HUMAN_MESSAGE: 'Message sent by the desk',
  REATTEMPT_SCHEDULED: 'Delivery rescheduled', ADDRESS_UPDATED: 'Address updated', SWITCHED_TO_PREPAID: 'Switched to prepaid',
  RTO_CONFIRMED: 'Return to seller confirmed', CUSTOMER_OPTED_OUT: 'Customer opted out', NOT_CONTACTED: 'Not contacted', REMINDER_SENT: 'Reminder sent',
  SENT_TO_DESK: 'Sent to the desk', HUMAN_TOOK_OVER: 'Desk took over', HANDED_BACK_TO_AGENT: 'Handed back to the agent',
  TMS_WRITE_DELAYED: 'TMS did not answer, will retry', TMS_REJECTED: 'TMS did not accept', NOTE_ADDED: 'Note added',
  ESCALATED: 'Escalated', ESCALATION_ENDED: 'Escalation ended', LANGUAGE_CHANGED: 'Language changed',
  REMOVED_FROM_QUEUE: 'Deleted from the queue', BACK_IN_QUEUE: 'Back in the queue', TEST_FAILURE_CREATED: 'Test failure created',
};
/** The filter above the audit trail. */
export const EVENT_GROUPS: Record<string, string[]> = {
  'Saved in TMS': ['REATTEMPT_SCHEDULED', 'ADDRESS_UPDATED', 'SWITCHED_TO_PREPAID', 'RTO_CONFIRMED', 'CUSTOMER_OPTED_OUT', 'TMS_WRITE_DELAYED', 'TMS_REJECTED'],
  Messages: ['AGENT_MESSAGE', 'CUSTOMER_MESSAGE', 'HUMAN_MESSAGE', 'REMINDER_SENT'],
  'Desk work': ['SENT_TO_DESK', 'HUMAN_TOOK_OVER', 'HANDED_BACK_TO_AGENT', 'NOTE_ADDED', 'ESCALATED', 'ESCALATION_ENDED', 'LANGUAGE_CHANGED', 'REMOVED_FROM_QUEUE', 'BACK_IN_QUEUE', 'TEST_FAILURE_CREATED'],
};
export const ESCALATION_REASONS = ['Customer wants a call', 'Courier complaint', 'Address cannot be found', 'Payment problem', 'Other'];

const india = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...options });
const clock = india({ hour: 'numeric', minute: '2-digit' }), dayMonth = india({ day: 'numeric', month: 'short' });
const longDay = india({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const weekdayDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });

export const time = (at: string) => clock.format(new Date(at)).toUpperCase();
export const day = (at: string) => dayMonth.format(new Date(at));
export const fullDay = (at: string) => longDay.format(new Date(at));
export const dayTime = (at: string) => `${day(at)}, ${time(at)}`;
export const shortTime = (at: string) => (day(at) === dayMonth.format(new Date()) ? time(at) : day(at));
/** "2026-12-26" -> "Sat, 26 Dec" */
export const calendarDay = (date: string) => weekdayDay.format(new Date(`${date}T00:00:00Z`));
/** Event details are codes, a language, or a date and slot. */
export const detail = (text: string) => REASON[text] ?? LANGUAGE[text] ?? text.replace(/^\d{4}-\d\d-\d\d/, (date) => `${calendarDay(date)},`);

/** "Asha Verma" -> "A*** V****" */
export const masked = (name: string) => name.split(/\s+/).map((word) => word.charAt(0) + '*'.repeat(Math.max(1, word.length - 1))).join(' ');
/** "Asha Verma" -> "Asha V." */
export const shortName = (name: string) => { const [first, ...rest] = name.split(/\s+/); return rest.length ? `${first} ${rest.at(-1)!.charAt(0)}.` : first!; };
export const initials = (name: string) => name.split(/\s+/).map((word) => word.charAt(0)).slice(0, 2).join('').toUpperCase();

/** "4 min ago" */
export const ago = (at: string) => { const seconds = Math.max(0, (Date.now() - Date.parse(at)) / 1000); return seconds < 60 ? 'just now' : `${duration(seconds)} ago`; };

export function duration(seconds: number | null): string {
  if (seconds === null) return '–';
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return 'Under 1 min';
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return `${Math.round(minutes / 1440)} days`;
}
export const rupees = (n: number | null) => (n === null ? '–' : `₹${n.toFixed(2)}`);
export const wholeRupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;
export const percent = (part: number, whole: number) => (whole ? `${Math.round((100 * part) / whole)}%` : '–');
