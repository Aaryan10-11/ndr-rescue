/**
 * Scores the 300 pilot conversations, or 100 new ones, and prints what the messages cost. Offline: a fake TMS that loses the response
 * to every third write, and no Claude calls. A stand-in only counts how often the agent would have asked Claude.
 * With `live` the questions really go to Claude. That needs ANTHROPIC_API_KEY and costs a little.
 */
import { ClaudeInterpreter, type AiResult, type Interpreter } from '../src/ai/claude.ts';
import { readConfig } from '../src/config.ts';
import { makeApp } from '../test/helpers.ts';
import { playSample, samples as pilot, unseen, type Played, type Sample } from '../test/play-sample.ts';

/** `npm run eval -- unseen` scores our own 100 chats. Add `all` to also read the held-back misses. */
const onUnseen = process.argv.includes('unseen'), showAll = !onUnseen || process.argv.includes('all');
const samples = onUnseen ? unseen : pilot;
const { whatsappInrPerMessage: rate, usdToInr } = readConfig({ TMS_BASE_URL: '-', TMS_API_KEY: '-', CONSOLE_PASSWORD: '-' });
const live = process.argv.includes('live');
if (live && !process.env.ANTHROPIC_API_KEY) throw new Error('Put ANTHROPIC_API_KEY in .env first');
const claude: Interpreter = live ? new ClaudeInterpreter(process.env.ANTHROPIC_API_KEY!, usdToInr) : { interpret: async () => null };
const asked: { text: string; result: AiResult | null; ms: number }[] = [];
const app = await makeApp({ ai: { interpret: async (text, question, today) => {
  const start = performance.now(), result = await claude.interpret(text, question, today);
  asked.push({ text, result, ms: performance.now() - start });
  return result;
} } });
app.tms.loseEveryNthWrite = 3;

const played: (Played & { sample: Sample; sent: number })[] = [];
for (const sample of samples) played.push({ ...await playSample(app, sample), sample, sent: 0 });

// Two quiet hours: one reminder. Two more: the desk. Then a last run to prove there is no second reminder.
for (let i = 0; i < 3; i++) {
  app.clock.time += 121 * 60_000;
  await app.jobs.followUp();
}
for (const p of played) {
  const c = await app.conversation(p.id);
  const { rows } = await app.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1 AND author = 'agent'`, [p.id]);
  p.sent = rows[0]!.n;
  if (p.sample.gold.action === 'no_reply' && (p.sent !== 2 || !c.needs_human)) p.wrong.push(`expected one reminder, then the desk; sent ${p.sent}`);
}

const sum = (list: { sent: number }[]) => list.reduce((n, p) => n + p.sent, 0);
const inr = (n: number) => `₹${n.toFixed(2)}`;
const table = (title: string, group: (p: (typeof played)[number]) => string) => {
  console.log(`\n| ${title} | Correct | Accuracy | Messages per chat |\n|---|---|---|---|`);
  for (const name of [...new Set(played.map(group))].sort()) {
    const list = played.filter((p) => group(p) === name), ok = list.filter((p) => !p.wrong.length).length;
    console.log(`| ${name} | ${ok} of ${list.length} | ${((ok / list.length) * 100).toFixed(1)}% | ${(sum(list) / list.length).toFixed(2)} |`);
  }
};
table('All', () => 'All');
table('Expected outcome', (p) => p.sample.gold.action);
table('Language', (p) => p.sample.language);
table('Failure reason', (p) => p.sample.reason_code);
if (onUnseen) table('Part', (p) => p.sample.held_back ? 'Held back' : 'Used for fixes');

const booked = played.filter((p) => p.writes.includes('reattempt'));
const fixed = played.filter((p) => p.writes.some((w) => ['reattempt', 'address', 'payment-mode'].includes(w)));
const silent = played.filter((p) => p.sample.gold.action === 'no_reply');
const total = sum(played) * rate, perBooked = (sum(booked) / booked.length) * rate, perSilent = (sum(silent) / silent.length) * rate;
console.log(`\nMessages sent: ${sum(played)} at ${rate} = ${inr(total)}`);
console.log(`Booked re-attempts: ${booked.length}, all costs ÷ booked: ${inr(total / booked.length)}`);
console.log(`Booked, address fixed or prepaid: ${fixed.length}, all costs ÷ fixed: ${inr(total / fixed.length)}`);
if (silent.length) {
  console.log(`A booked chat costs ${perBooked.toFixed(3)}, a silent one ${perSilent.toFixed(3)}`);
  for (const share of [0.5, 0.35, 0.2, 0.1, 0.05]) console.log(`If ${share * 100}% are rescued and the rest stay silent: ${inr(perBooked + (perSilent * (1 - share)) / share)}`);
  console.log(`₹10 is reached at ${((perSilent / (10 - perBooked + perSilent)) * 100).toFixed(1)}% rescued`);
}
console.log(`Customer messages: ${samples.reduce((n, s) => n + s.customer_turns.length, 0)}, ${live ? 'asked' : 'would have asked'} Claude: ${asked.length}`);
if (live && asked.length) {
  const cost = asked.reduce((n, a) => n + (a.result?.costInr ?? 0), 0), times = asked.map((a) => a.ms).sort((a, b) => a - b);
  console.log(`Claude: ₹${cost.toFixed(3)} in total, ₹${(cost / asked.length).toFixed(4)} per question, ${asked.filter((a) => !a.result).length} without an answer`);
  console.log(`Wait: ${(times[Math.floor(times.length / 2)]! / 1000).toFixed(1)} s typical, ${(times.at(-1)! / 1000).toFixed(1)} s longest`);
  console.log(`Messages and Claude ÷ booked: ${inr((total + cost) / booked.length)}`);
  for (const a of asked) console.log(`  ${a.text} => ${a.result ? Object.entries(a.result.meaning).filter(([, v]) => v).map(([k, v]) => v === true ? k : `${k}=${v}`).join(', ') || 'unclear' : 'NO ANSWER'}`);
}
console.log(`Different scripts: ${new Set(samples.map((s) => s.customer_turns.join('\n'))).size}`);

const wrong = played.filter((p) => p.wrong.length);
console.log(`\nWrong: ${wrong.length}`);
for (const p of wrong) if (showAll || !p.sample.held_back) console.log(`${p.sample.conversation_id} ${p.sample.gold.action} [${p.sample.language}]: ${p.wrong.join('; ')} | ${p.sample.customer_turns.join(' / ')} | ${p.replies.join(' / ')}`);
await app.db.close();
process.exitCode = wrong.length ? 1 : 0;
