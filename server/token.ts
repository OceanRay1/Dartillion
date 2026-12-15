/**
 * Start tokens: an HMAC-signed record of which prompt a device started and
 * when its answer clock began. Stateless, so any server instance can verify.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export interface StartClaims {
  /** Date key of the climb. */
  d: string;
  /** Prompt index within the day. */
  i: number;
  /** Prompt id. */
  p: string;
  /** Device id. */
  v: string;
  /** Server time the answer clock starts (ms). */
  s: number;
  /** Relaxed timer. */
  r: boolean;
}

const b64 = (buf: Buffer) => buf.toString('base64url');
const sign = (body: string, secret: string) => createHmac('sha256', secret).update(body).digest();

export function signToken(claims: StartClaims, secret: string): string {
  const body = b64(Buffer.from(JSON.stringify(claims)));
  return `${body}.${b64(sign(body, secret))}`;
}

export function verifyToken(token: unknown, secret: string): StartClaims | null {
  if (typeof token !== 'string' || token.length > 2048) return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1), 'base64url');
  const expected = sign(body, secret);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const c = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as StartClaims;
    if (typeof c.d !== 'string' || typeof c.p !== 'string' || typeof c.v !== 'string') return null;
    if (!Number.isInteger(c.i) || typeof c.s !== 'number' || typeof c.r !== 'boolean') return null;
    return c;
  } catch {
    return null;
  }
}
