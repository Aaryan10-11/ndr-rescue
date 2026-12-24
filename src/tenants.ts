import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Tms } from './agent/agent.ts';
import type { Db } from './db/db.ts';
import { TmsClient, type TmsClientOptions } from './tms/client.ts';
import { WriteBack } from './tms/write-back.ts';

/**
 * One TMS connection per API key. The pilot has one key; each tester brings their own.
 * One connection per key also means one shared rate limiter per key.
 */
export class Tenants {
  private readonly connections = new Map<string, Tms>();
  constructor(
    private readonly db: Db,
    private readonly tms: Omit<TmsClientOptions, 'apiKey' | 'limiter'>,
    private readonly appSecret: string | null,
  ) {}

  /** A hash, so the key itself never appears in our tables or logs. */
  static idFor(apiKey: string): string {
    return createHash('sha256').update(`tenant:${apiKey}`).digest('hex').slice(0, 24);
  }

  connect(apiKey: string): Tms {
    const id = Tenants.idFor(apiKey);
    let tms = this.connections.get(id);
    if (!tms) {
      const client = new TmsClient({ ...this.tms, apiKey });
      tms = { client, writeBack: new WriteBack(this.db, client, id) };
      this.connections.set(id, tms);
    }
    return tms;
  }

  /** Forgets a key the TMS did not accept. */
  forget(apiKey: string) { this.connections.delete(Tenants.idFor(apiKey)); }

  /** Keeps a working tester key, encrypted, so their chat survives a restart. */
  async remember(apiKey: string): Promise<void> {
    if (!this.appSecret) return;
    await this.db.query('INSERT INTO tenant_keys (tenant_id, sealed_key) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [Tenants.idFor(apiKey), seal(apiKey, this.appSecret)]);
  }

  /** Loads all remembered keys. */
  async restore(): Promise<void> {
    if (!this.appSecret) return;
    const { rows } = await this.db.query<{ sealed_key: string }>('SELECT sealed_key FROM tenant_keys');
    for (const row of rows) {
      const apiKey = unseal(row.sealed_key, this.appSecret);
      if (apiKey) this.connect(apiKey);
    }
  }

  find = async (tenantId: string): Promise<Tms> => {
    if (!this.connections.has(tenantId)) await this.restore(); // Another copy of the app may have received this key.
    const tms = this.connections.get(tenantId);
    if (!tms) throw new Error('No TMS key for this tenant');
    return tms;
  };

  ids(): string[] { return [...this.connections.keys()]; }
}

const cipherKey = (secret: string) => createHash('sha256').update(secret).digest();

export function seal(text: string, secret: string): string {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', cipherKey(secret), iv);
  const sealed = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString('base64');
}

/** Returns null if the secret changed or the text was altered. */
export function unseal(sealed: string, secret: string): string | null {
  try {
    const bytes = Buffer.from(sealed, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', cipherKey(secret), bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
  } catch { return null; }
}
