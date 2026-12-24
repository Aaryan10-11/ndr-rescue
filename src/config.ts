type Env = Record<string, string | undefined>;

/** All settings, read once at startup. A missing or wrong setting stops the app with a clear message. */
export function readConfig(env: Env) {
  const required = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`Set ${name} (see .env.example)`);
    return value;
  };
  const number = (name: string, fallback: number) => {
    const value = env[name] ? Number(env[name]) : fallback;
    if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a positive number`);
    return value;
  };
  const optOutBy = env.OPT_OUT_BY || 'phone';
  if (optOutBy !== 'phone' && optOutBy !== 'shipment') throw new Error('OPT_OUT_BY must be phone or shipment');

  // A host wipes the local disk on every deploy, so opt-outs and bookings would be forgotten.
  if (env.NODE_ENV === 'production') { required('DATABASE_URL'); required('APP_SECRET'); }

  return {
    port: number('PORT', 3000),
    databaseUrl: env.DATABASE_URL || null,
    tmsBaseUrl: required('TMS_BASE_URL'),
    tmsApiKey: required('TMS_API_KEY'),
    /** Without a Claude key the agent still works, using rules only. */
    anthropicApiKey: env.ANTHROPIC_API_KEY || null,
    /** Encrypts the TMS keys testers send, so they survive a restart. */
    appSecret: env.APP_SECRET || null,
    consolePassword: required('CONSOLE_PASSWORD'),
    webhookToken: env.WEBHOOK_TOKEN || null,
    /** Lets an outside scheduler run the background jobs. Needed on Vercel only. */
    jobsToken: env.JOBS_TOKEN || null,
    evalHooks: env.EVAL_HOOKS === 'true',
    /** What STOP covers. All sandbox NDRs share one phone number, so the sandbox needs `shipment`. */
    optOutBy: optOutBy as 'phone' | 'shipment',
    pollMinutes: number('POLL_MINUTES', 10),
    outreachMaxAgeHours: number('OUTREACH_MAX_AGE_HOURS', 48),
    /** New chats per hour. Lets the pilot start small; 0 turns outreach off. */
    outreachPerHour: number('OUTREACH_PER_HOUR', 300),
    reminderMinutes: number('REMINDER_MINUTES', 120),
    deskMinutes: number('DESK_MINUTES', 120),
    usdToInr: number('USD_TO_INR', 90),
    /** Meta's India rate since 1 Oct 2026, before tax. Templates and normal replies cost the same. */
    whatsappInrPerMessage: number('WHATSAPP_INR_PER_MESSAGE', 0.115),
  };
}
export type Config = ReturnType<typeof readConfig>;
