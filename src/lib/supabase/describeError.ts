// What a failed Supabase request says about itself, for logs. Logging the
// error object as-is can print just "{}": supabase-js passes on an error
// response's JSON body unchanged, and a gateway may answer with an empty one,
// so the status is the only clue left. No imports: scripts/store.test.mjs runs
// this file directly.

type SupabaseError = { message?: unknown; code?: unknown; details?: unknown; hint?: unknown } | null | undefined;

/**
 * "HTTP 502, empty error body", "no response: TypeError: fetch failed (caused
 * by ECONNRESET)", "HTTP 409 23505: duplicate key … (hint: …)".
 */
export function describeError(error: SupabaseError, status?: number): string {
  const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : '');
  const message = text(error?.message);
  const code = text(error?.code);
  const hint = text(error?.hint);
  // The first line only: for a failed fetch it is the cause, the rest is a stack
  const detail = text(error?.details)
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line && line !== message);
  const where = status ? `HTTP ${status}` : 'no response';
  if (!message && !code && !hint && !detail) return `${where}, empty error body`;
  return `${where}${code ? ` ${code}` : ''}${message ? `: ${message}` : ''}${detail ? ` (${detail})` : ''}${hint ? ` (hint: ${hint})` : ''}`;
}

/**
 * Whether trying the same request again may work: no response at all, a
 * timeout, a rate limit or a server error. A database error (a constraint, a
 * missing column) would only fail again.
 */
export function isTransient(error: SupabaseError, status?: number): boolean {
  if (!status) return true;
  if (status === 408 || status === 429 || status >= 500) return true;
  // An error status with nothing in the body came from in front of the database, not from it
  return !(error && (error.code || error.message));
}
