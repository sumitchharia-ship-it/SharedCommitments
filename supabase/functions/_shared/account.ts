/**
 * Delete account (You > Delete account). App Store guideline 5.1.1(v).
 *
 * Order matters: first undo what lives outside our database while we still
 * hold the tokens (Google Calendar, Sign in with Apple), then delete the data
 * (delete_account_data in the 20261212 migration, which also tells the
 * partner), then the sign-in itself. Every step is safe to run again, so a
 * failed run can simply be retried by the person tapping Delete again.
 *
 * All I/O comes in through `deps`, so tests run this with fakes.
 */

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface AppleConfig {
  teamId: string;
  keyId: string;
  /** Services/App ID the tokens were issued to, e.g. app.teamhome. */
  clientId: string;
  /** The .p8 key's contents (PEM, "-----BEGIN PRIVATE KEY-----..."). */
  privateKey: string;
}

export interface DeleteDeps {
  /** Revoke Google Calendar access and remove the TeamHome calendar there. No-op if not connected. */
  removeGoogleCalendar(memberId: string): Promise<void>;
  /** Revoke Sign in with Apple with the authorization code the phone just got. */
  revokeApple(authorizationCode: string): Promise<void>;
  /** delete_account_data(p_user). */
  deleteData(userId: string): Promise<{ found: boolean; space_deleted?: boolean; items_released?: number }>;
  deleteAuthUser(userId: string): Promise<void>;
  log?(msg: string): void;
}

export interface DeleteRequest {
  userId: string;
  memberId: string | null;
  usesApple: boolean;
  appleAuthorizationCode: string | null;
}

export interface DeleteResult {
  ok: true;
  spaceDeleted: boolean;
  itemsReleased: number;
  googleCalendar: 'removed' | 'not_connected' | 'failed';
  apple: 'revoked' | 'not_used' | 'no_code' | 'failed';
}

export async function deleteAccount(deps: DeleteDeps, req: DeleteRequest): Promise<DeleteResult> {
  let googleCalendar: DeleteResult['googleCalendar'] = 'not_connected';
  if (req.memberId) {
    try {
      await deps.removeGoogleCalendar(req.memberId);
      googleCalendar = 'removed';
    } catch (e) {
      // Never block deleting the account; the token is deleted with the data either way.
      googleCalendar = 'failed';
      deps.log?.(`google calendar: ${(e as Error).message}`);
    }
  }

  let apple: DeleteResult['apple'] = 'not_used';
  if (req.usesApple) {
    if (!req.appleAuthorizationCode) apple = 'no_code';
    else {
      try {
        await deps.revokeApple(req.appleAuthorizationCode);
        apple = 'revoked';
      } catch (e) {
        apple = 'failed';
        deps.log?.(`apple revoke: ${(e as Error).message}`);
      }
    }
  }

  const data = await deps.deleteData(req.userId);
  await deps.deleteAuthUser(req.userId);
  return {
    ok: true,
    spaceDeleted: !!data.space_deleted,
    itemsReleased: data.items_released ?? 0,
    googleCalendar,
    apple,
  };
}

// ---------------------------------------------------------------------------
// Sign in with Apple: https://developer.apple.com/documentation/sign_in_with_apple/revoke_tokens

function b64url(bytes: Uint8Array | string): string {
  const b = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(body);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The short-lived client secret Apple wants: a JWT signed with the .p8 key (ES256). */
export async function appleClientSecret(cfg: AppleConfig, nowSec = Math.floor(Date.now() / 1000)): Promise<string> {
  const header = { alg: 'ES256', kid: cfg.keyId, typ: 'JWT' };
  const claims = { iss: cfg.teamId, iat: nowSec, exp: nowSec + 300, aud: 'https://appleid.apple.com', sub: cfg.clientId };
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(cfg.privateKey),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  // WebCrypto returns r||s (64 bytes), which is exactly the JWS ES256 format.
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(input)));
  return `${input}.${b64url(sig)}`;
}

/**
 * Swap the authorization code for a refresh token, then revoke it. Revoking
 * removes TeamHome from the person's Apple ID ("Sign in with Apple" apps).
 */
export async function revokeAppleSignIn(cfg: AppleConfig, code: string, fetchFn: Fetch): Promise<void> {
  if (!cfg.teamId || !cfg.keyId || !cfg.privateKey) throw new Error('apple_not_configured');
  const secret = await appleClientSecret(cfg);
  const form = (o: Record<string, string>) => ({
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(o).toString(),
  });
  const tokenRes = await fetchFn(
    'https://appleid.apple.com/auth/token',
    form({ client_id: cfg.clientId, client_secret: secret, code, grant_type: 'authorization_code' }),
  );
  if (!tokenRes.ok) throw new Error(`apple token ${tokenRes.status}`);
  const t = (await tokenRes.json()) as { refresh_token?: string; access_token?: string };
  const token = t.refresh_token ?? t.access_token;
  if (!token) throw new Error('apple returned no token');
  const revokeRes = await fetchFn(
    'https://appleid.apple.com/auth/revoke',
    form({
      client_id: cfg.clientId,
      client_secret: secret,
      token,
      token_type_hint: t.refresh_token ? 'refresh_token' : 'access_token',
    }),
  );
  if (!revokeRes.ok) throw new Error(`apple revoke ${revokeRes.status}`);
}
