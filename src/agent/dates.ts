import type { Slot } from '../tms/types.ts';

export const SLOTS: Slot[] = ['morning', 'afternoon', 'evening'];
/** After this hour in India, today's slot can no longer be promised. */
const TODAY_CUTOFF: Record<Slot, number> = { morning: 10, afternoon: 14, evening: 18 };
const INDIA_OFFSET_MS = 5.5 * 3_600_000;

export const indiaDate = (now: number) => new Date(now + INDIA_OFFSET_MS).toISOString().slice(0, 10);
export const indiaHour = (now: number) => new Date(now + INDIA_OFFSET_MS).getUTCHours();
export const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
export const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export type DateProblem = 'sunday' | 'past' | 'too_far' | 'slot_over';

/** TMS rule: today to 3 days ahead, never Sunday. We add: not a slot that is nearly over. */
export function dateProblem(date: string, slot: Slot | undefined, now: number): DateProblem | null {
  const today = indiaDate(now);
  if (date < today) return 'past';
  if (date > addDays(today, 3)) return 'too_far';
  if (weekday(date) === 0) return 'sunday';
  if (date === today && indiaHour(now) >= TODAY_CUTOFF[slot ?? 'evening']) return 'slot_over';
  return null;
}

/** The allowed date closest to the one asked for. Later wins a tie. */
export function nearestDate(wanted: string, slot: Slot | undefined, now: number): string {
  const today = indiaDate(now);
  const distance = (date: string) => Math.abs(Date.parse(date) - Date.parse(wanted));
  return [3, 2, 1, 0].map((n) => addDays(today, n))
    .filter((date) => !dateProblem(date, slot, now))
    .sort((a, b) => distance(a) - distance(b))[0]!;
}
