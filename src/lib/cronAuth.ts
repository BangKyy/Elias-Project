import { timingSafeEqual } from 'node:crypto';

/**
 * Whether an Authorization header carries `Bearer <secret>`, compared in
 * constant time. False when the secret isn't configured, so an unset
 * CRON_SECRET never opens a route. (docs/MVP.md, Scheduled daily cycle)
 */
export function cronAuthorized(header: string | null, secret: string | undefined): boolean {
  const expected = secret?.trim();
  if (!expected || !header?.startsWith('Bearer ')) return false;
  const given = Buffer.from(header.slice('Bearer '.length).trim());
  const wanted = Buffer.from(expected);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}
