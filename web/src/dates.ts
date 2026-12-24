/** The desk's day and slot choices. The server checks them again in app/agent/dates.py. */
export type Slot = 'morning' | 'afternoon' | 'evening';
export const SLOTS: Slot[] = ['morning', 'afternoon', 'evening'];
/** After this hour in India, today's slot can no longer be promised. */
const TODAY_CUTOFF: Record<Slot, number> = { morning: 10, afternoon: 14, evening: 18 };

/** A time whose UTC fields show the clock in India. */
const inIndia = (now: number) => new Date(now + 5.5 * 3_600_000);
const isSunday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay() === 0;

/** TMS rule: today to 3 days ahead, never Sunday. We add: not a slot that is nearly over. */
export function deliveryChoices(now: number): { date: string; slot: Slot }[] {
  return [0, 1, 2, 3].flatMap((days) => {
    const date = inIndia(now + days * 86_400_000).toISOString().slice(0, 10);
    const open = SLOTS.filter((slot) => days > 0 || inIndia(now).getUTCHours() < TODAY_CUTOFF[slot]);
    return isSunday(date) ? [] : open.map((slot) => ({ date, slot }));
  });
}
