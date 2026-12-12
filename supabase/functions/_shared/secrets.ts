/**
 * Passwords for the scheduler and for Postmark live only in Supabase Vault
 * (migration 20261214000000_secrets_in_vault.sql). The Edge Functions keep no
 * copy: they ask the database whether the one they were sent is right.
 */

export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>;

/** "Authorization: Bearer <password>" (the scheduler). */
export function bearerToken(req: Request): string | null {
  const h = req.headers.get('authorization') ?? '';
  const m = /^Bearer (\S{1,200})$/.exec(h);
  return m ? m[1] : null;
}

/** "Authorization: Basic …" (Postmark, from https://teamhome:<password>@…): the password part. */
export function basicPassword(req: Request): string | null {
  const h = req.headers.get('authorization') ?? '';
  if (!h.startsWith('Basic ')) return null;
  try {
    const pw = atob(h.slice(6)).split(':').slice(1).join(':');
    return pw && pw.length <= 200 ? pw : null;
  } catch {
    return null;
  }
}

/** Asks the database; anything going wrong counts as no. */
export async function passwordOk(
  rpc: Rpc,
  check: 'cron_secret_ok' | 'inbound_secret_ok',
  given: string | null,
): Promise<boolean> {
  if (!given) return false;
  try {
    return (await rpc(check, { p_secret: given })) === true;
  } catch {
    return false;
  }
}
