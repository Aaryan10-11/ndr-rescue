export const REASON: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: 'Not reachable', ADDRESS_ISSUE: 'Address problem', FUTURE_DELIVERY_REQUESTED: 'Asked for later',
  CUSTOMER_REFUSED: 'Refused', COD_NOT_READY: 'Cash not ready',
};
export const LANGUAGE: Record<string, string> = { en: 'English', hinglish: 'Hinglish', hi: 'Hindi', ta: 'Tamil' };
export const STATUS: Record<string, string> = {
  needs_desk: 'Needs a person', with_desk: 'With the desk', waiting: 'Waiting for reply', saving: 'Saving to TMS',
  rescued: 'Re-attempt booked', returned: 'Return confirmed', opted_out: 'Opted out', closed: 'Closed',
};
export const EVENT: Record<string, string> = {
  DELIVERY_FAILED: 'Delivery failed', AGENT_MESSAGE: 'Agent wrote', CUSTOMER_MESSAGE: 'Customer wrote', HUMAN_MESSAGE: 'Desk wrote',
  REATTEMPT_SCHEDULED: 'Re-attempt booked in TMS', ADDRESS_UPDATED: 'Address updated in TMS', SWITCHED_TO_PREPAID: 'Switched to prepaid in TMS',
  RTO_CONFIRMED: 'Return confirmed in TMS', CUSTOMER_OPTED_OUT: 'Customer opted out', NOT_CONTACTED: 'Not contacted', REMINDER_SENT: 'Reminder sent',
  SENT_TO_DESK: 'Sent to the desk', HUMAN_TOOK_OVER: 'Desk took over', HANDED_BACK_TO_AGENT: 'Handed back to the agent',
  TMS_WRITE_DELAYED: 'TMS did not answer, will retry', TMS_REJECTED: 'TMS did not accept',
};

const india = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...options });
const clock = india({ hour: 'numeric', minute: '2-digit' }), dayMonth = india({ day: 'numeric', month: 'short' });
const weekdayDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });

export const time = (at: string) => clock.format(new Date(at));
export const day = (at: string) => dayMonth.format(new Date(at));
export const shortTime = (at: string) => (day(at) === dayMonth.format(new Date()) ? time(at) : day(at));
/** "2026-12-26" -> "Sat, 26 Dec" */
export const calendarDay = (date: string) => weekdayDay.format(new Date(`${date}T00:00:00Z`));
export const detail = (text: string) => REASON[text] ?? text.replace(/^\d{4}-\d\d-\d\d/, calendarDay);

export function duration(seconds: number | null): string {
  if (seconds === null) return '–';
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return 'Under 1 min';
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return `${Math.round(minutes / 1440)} days`;
}
export const rupees = (n: number | null) => (n === null ? '–' : `₹${n.toFixed(2)}`);
export const percent = (part: number, whole: number) => (whole ? `${Math.round((100 * part) / whole)}%` : '–');
