import type { ReasonCode, Slot, WriteCommand } from '../tms/types.ts';
import { cityForPincode, type AddressField } from './address.ts';
import { dateProblem, nearestDate } from './dates.ts';
import type { Say } from './replies.ts';
import type { Meaning } from './understand.ts';

/**
 * What a plain "yes" or "no" refers to.
 * delivery: when should we come? | address | payment: pay online? | keep: do you still want it?
 */
type Topic = 'delivery' | 'address' | 'payment' | 'keep';

export interface State {
  status: 'open' | 'confirming' | 'saving' | 'done' | 'closed';
  topic: Topic;
  draft: {
    date?: string; slot?: Slot; line1?: string; landmark?: string; pincode?: string; city?: string;
    prepaid?: boolean; returnReason?: string;
  };
  /** The last question asked, so it can be repeated after a detour. */
  question: Say;
  expect?: AddressField;
  /** What the customer is confirming. The number makes the idempotency key. */
  proposal?: { number: number; commands: WriteCommand[] };
  proposals: number;
  misses: number;
  booked?: { date: string; slot: Slot };
}

export interface Decision {
  state: State;
  say: Say[];
  /** The customer said yes: send `state.proposal` to the TMS. */
  execute?: boolean;
  /** Why a person should look at this. */
  needsHuman?: string;
}

export interface DecideContext {
  now: number;
  city: string;
  checkPincode: (pincode: string) => Promise<'ok' | 'invalid' | 'not_serviceable'>;
}

const TOPIC: Record<ReasonCode, Topic> = {
  CUSTOMER_NOT_REACHABLE: 'delivery', FUTURE_DELIVERY_REQUESTED: 'delivery',
  ADDRESS_ISSUE: 'address', CUSTOMER_REFUSED: 'keep', COD_NOT_READY: 'payment',
};
const FIRST_QUESTION: Record<Topic, Say> = {
  delivery: { say: 'askWhen' }, address: { say: 'askAddress' }, keep: { say: 'askKeepOrReturn' }, payment: { say: 'askWhen' },
};

export function startState(reason: ReasonCode): State {
  const topic = TOPIC[reason];
  return { status: 'open', topic, draft: {}, question: FIRST_QUESTION[topic], proposals: 0, misses: 0 };
}

const hasDetails = (m: Meaning) => Boolean(m.date || m.slot || m.address || m.wantsReturn || m.wantsPrepaid);

export async function decide(previous: State, m: Meaning, context: DecideContext): Promise<Decision> {
  const state = structuredClone(previous);
  const actionable = hasDetails(m);

  if (state.status === 'done') return afterOutcome(state, m, actionable);
  if (m.human) return { state, say: [{ say: 'handoff' }], needsHuman: 'Customer asked for a person' };
  if (m.abuse && !actionable) {
    const alreadyClosed = state.status === 'closed';
    state.status = 'closed';
    delete state.proposal;
    return { state, say: alreadyClosed ? [] : [{ say: 'closePolitely' }] };
  }
  if (state.status === 'closed') state.status = 'open';

  const notes: Say[] = m.discount ? [{ say: 'noPromise' }] : m.offTopic && !actionable ? [{ say: 'offTopic' }] : [];

  // The customer insists on a return we already asked about: that is a yes.
  const confirming = state.status === 'confirming' ? state.proposal : undefined;
  const confirmingReturn = confirming?.commands[0]?.action === 'rto';
  if (confirming && !m.discount && (m.yes && !actionable || confirmingReturn && m.wantsReturn)) return { state, say: [], execute: true };

  if (actionable) {
    applyDetails(state, m);
  } else if (m.no && !m.discount && !m.offTopic) {
    answerNo(state);
  } else if ((m.yes || m.wantsDelivery || m.addressIsFine) && !m.offTopic) {
    // "I still want it" cancels a return, but does not confirm a date.
    if (confirming && !confirmingReturn) return { state, say: [...notes, state.question] };
    answerYes(state, m);
  } else {
    if (notes.length) return { state, say: [...notes, state.question] };
    state.misses++;
    if (state.misses >= 3) { state.misses = 0; return { state, say: [{ say: 'handoff' }], needsHuman: 'Agent could not understand the customer' }; }
    return { state, say: [{ say: 'unclear' }, state.question] };
  }

  state.misses = 0;
  const next = await nextStep(state, context);
  // "Yes, tomorrow evening" when we just proposed tomorrow evening.
  if (confirming && m.yes && !m.discount && sameCommands(confirming.commands, state.proposal?.commands)) {
    state.proposal = confirming;
    state.proposals = previous.proposals;
    return { state, say: [], execute: true };
  }
  return { ...next, say: [...notes, ...next.say] };
}

const sameCommands = (a: WriteCommand[], b?: WriteCommand[]) => JSON.stringify(a) === JSON.stringify(b);

function afterOutcome(state: State, m: Meaning, actionable: boolean): Decision {
  const same = state.booked && (!m.date || m.date === state.booked.date) && (!m.slot || m.slot === state.booked.slot);
  const wantsChange = m.human || m.address || m.wantsPrepaid
    || (state.booked ? m.wantsReturn || !same || (m.no && !m.yes) : m.date || m.slot || m.wantsDelivery);
  if (wantsChange) return { state, say: [{ say: 'changeToDesk' }], needsHuman: 'Customer wants a change after the outcome was saved' };
  if (m.abuse && !actionable) return { state, say: [{ say: 'closePolitely' }] };
  const status: Say = state.booked ? { say: 'alreadyBooked', ...state.booked } : { say: 'alreadyReturned' };
  return { state, say: m.discount ? [{ say: 'noPromise' }, status] : [status] };
}

function applyDetails(state: State, m: Meaning) {
  const { draft } = state;
  if (m.wantsReturn && !m.date && !m.slot && !m.address) { draft.returnReason = 'Customer does not want the order'; return; }
  delete draft.returnReason;
  if (m.date) draft.date = m.date;
  if (m.slot) draft.slot = m.slot;
  if (m.wantsPrepaid) draft.prepaid = true;
  if (m.address) { state.topic = 'address'; Object.assign(draft, m.address); }
  else if ((m.date || m.slot) && state.topic !== 'address') state.topic = 'delivery';
}

function answerNo(state: State) {
  const { draft } = state;
  if (state.status !== 'confirming') {
    if (state.topic === 'keep') draft.returnReason = 'Customer does not want the order';
    else if (state.topic === 'payment') state.topic = 'delivery';
    else if (state.topic === 'delivery') { state.topic = 'keep'; draft.date = draft.slot = undefined; }
    return;
  }
  // "No" to a summary: ask again for the main thing in it.
  if (draft.returnReason) state.topic = 'delivery';
  else if (state.topic === 'address') draft.line1 = draft.landmark = draft.pincode = draft.city = undefined;
  else draft.date = draft.slot = undefined;
  delete draft.returnReason;
  delete draft.prepaid;
}

function answerYes(state: State, m: Meaning) {
  delete state.draft.returnReason;
  if (state.topic === 'payment' && m.yes) state.draft.prepaid = true;
  else if (state.topic !== 'address' || m.addressIsFine) state.topic = 'delivery';
}

/** Looks at what we know and either asks for the next missing thing or asks for a confirmation. */
export async function nextStep(state: State, context: DecideContext): Promise<Decision> {
  const { draft } = state;
  delete state.proposal;
  delete state.expect;
  state.status = 'open';
  const ask = (question: Say, ...before: Say[]): Decision => {
    state.question = question;
    return { state, say: [...before, question] };
  };
  const propose = (commands: WriteCommand[], question: Say, ...before: Say[]): Decision => {
    state.status = 'confirming';
    state.proposal = { number: ++state.proposals, commands };
    return ask(question, ...before);
  };

  if (draft.returnReason) return propose([{ action: 'rto', payload: { reason: draft.returnReason } }], { say: 'confirmReturn' });

  const commands: WriteCommand[] = [];
  let addressText: string | undefined;
  if (state.topic === 'address') {
    if (draft.pincode) {
      const pincode = draft.pincode, result = await context.checkPincode(pincode);
      if (result !== 'ok') {
        delete draft.pincode;
        state.expect = 'pincode';
        return ask({ say: result === 'invalid' ? 'badPincode' : 'notServiceable', pincode });
      }
    }
    const { line1, landmark, pincode } = draft;
    if (!line1 && !landmark && !pincode) return ask({ say: 'askAddress' });
    if (!line1) { state.expect = 'line1'; return ask({ say: 'askLine1' }); }
    if (!landmark) { state.expect = 'landmark'; return ask({ say: 'askLandmark' }); }
    if (!pincode) { state.expect = 'pincode'; return ask({ say: 'askPincode' }); }
    const city = cityForPincode(pincode) ?? draft.city ?? context.city;
    commands.push({ action: 'address', payload: { line1, landmark, city, pincode } });
    addressText = `${line1}, ${landmark}, ${city} ${pincode}`;
  }
  if (draft.prepaid) commands.push({ action: 'payment-mode', payload: { mode: 'prepaid' } });

  const before: Say[] = [];
  if (draft.date) {
    const problem = dateProblem(draft.date, draft.slot, context.now);
    if (problem) {
      draft.date = nearestDate(draft.date, draft.slot, context.now);
      before.push({ say: 'dateProblem', problem, date: draft.date });
    }
  }
  const { date, slot } = draft;
  if (date && slot) commands.push({ action: 'reattempt', payload: { date, slot } });
  if (commands.length) {
    return propose(commands, {
      say: 'confirm', ...(date && slot && { date, slot }), ...(addressText && { address: addressText }), ...(draft.prepaid && { prepaid: true }),
    }, ...before);
  }
  if (date) return ask({ say: 'askSlot', date }, ...before);
  if (slot) return ask({ say: 'askDate' });
  return ask(FIRST_QUESTION[state.topic]);
}

/** After one confirmed command is saved, forget it so only the rest is asked for. */
export function markSaved(state: State, command: WriteCommand): Say {
  const { draft } = state;
  switch (command.action) {
    case 'address':
      draft.line1 = draft.landmark = draft.pincode = draft.city = undefined;
      state.topic = 'delivery';
      return { say: 'addressSaved' };
    case 'payment-mode':
      delete draft.prepaid;
      state.topic = 'delivery';
      return { say: 'prepaidSaved' };
    case 'reattempt':
      state.status = 'done';
      state.booked = { date: command.payload.date, slot: command.payload.slot };
      return { say: 'booked', ...state.booked };
    default:
      state.status = 'done';
      return { say: 'returnBooked' };
  }
}
