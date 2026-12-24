import { parseAddress, PHONE } from '../agent/address.ts';
import { matcher, normalise } from '../agent/words.ts';

export interface KnownDetails { name: string; line1: string }
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Removes personal data before text leaves our server for the AI provider. */
export function maskPersonalData(message: string, known: KnownDetails): string {
  let text = normalise(message)
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[EMAIL]')
    .replace(/[\w.-]{2,}@[a-z]{2,}/gi, '[UPI]')
    .replace(PHONE, '[PHONE]');
  const { spans } = parseAddress(text, { collecting: false });
  for (const span of [known.line1, ...spans].filter((s) => s.length > 2).sort((a, b) => b.length - a.length)) {
    text = text.replace(new RegExp(escape(span), 'gi'), '[ADDRESS]');
  }
  for (const part of known.name.split(/\s+/).filter((p) => p.length > 2)) text = text.replace(matcher(escape(part)), '[NAME]');
  // Anything numeric that is left and long enough to identify someone.
  return text.replace(/\d(?:[ -]?\d){3,}/g, '[NUMBER]');
}
