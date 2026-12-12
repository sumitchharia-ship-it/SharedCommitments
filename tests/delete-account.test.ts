/** You > Delete account: what happens to the data and the space, the partner's notice, and Apple revocation. */
import { generateKeyPairSync, verify } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { newDatabase, rpc, signIn, USERS } from './drivers';
import {
  appleClientSecret,
  deleteAccount,
  revokeAppleSignIn,
  type DeleteDeps,
} from '../supabase/functions/_shared/account';
import { planDelivery, type RecipientContext } from '../supabase/functions/_shared/plan';
import { emailFor } from '../supabase/functions/_shared/worker';

const at = (db: PGlite, iso: string) => db.query(`select set_config('th.now', $1, false)`, [iso]);

async function space(opts: { danielJoins: boolean }) {
  const db = await newDatabase();
  await at(db, '2026-11-10T09:00:00Z');
  for (const id of Object.values(USERS)) await db.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id}@x.test`]);
  await signIn(db, USERS.priya);
  const s = await rpc<{ space_id: string; member_id: string; partner_id: string; invite_code: string }>(
    db,
    `select public.create_space('Our Home', 'Europe/London', 'Priya', 'Daniel') as j`,
    [],
  );
  if (opts.danielJoins) {
    await signIn(db, USERS.daniel);
    await rpc(db, 'select public.join_space($1) as j', [s.invite_code]);
  }
  return { db, s };
}

async function add(db: PGlite, spaceId: string, title: string, date: string, who: 'me' | 'partner' | 'later') {
  return rpc<{ id: string; version: number }>(
    db,
    `select row_to_json(x) as j from public.create_commitment($1,$2,$3,'10:00',null,null,null,$4) x`,
    [spaceId, title, date, who],
  );
}

const count = async (db: PGlite, sql: string, params: unknown[] = []) =>
  Number((await db.query<{ n: number }>(`select count(*)::int as n from ${sql}`, params)).rows[0].n);

describe('delete_account_data', () => {
  it('partner stays: their upcoming items become Not decided, personal data goes, partner is told', async () => {
    const { db, s } = await space({ danielJoins: true });
    const daniel = s.partner_id;
    const priya = s.member_id;

    // Daniel's things: one upcoming, one he added for Priya, one he'll ask Priya to hand off.
    await signIn(db, USERS.daniel);
    const dentist = await add(db, s.space_id, 'Dentist', '2026-11-14', 'me');
    const forPriya = await add(db, s.space_id, 'Pick up parcel', '2026-11-15', 'partner');
    // Priya asks Daniel to take one of hers.
    await signIn(db, USERS.priya);
    const swim = await add(db, s.space_id, 'Swimming', '2026-11-16', 'me');
    await rpc(db, `select row_to_json(x) as j from public.request_handoff($1, $2) x`, [swim.id, swim.version]);
    // A past one of Daniel's stays as history.
    await db.query(`insert into public.commitments (space_id, title, date, owner_id, created_by) values ($1, 'Old', '2026-11-01', $2, $2)`, [
      s.space_id,
      daniel,
    ]);

    // Daniel's personal data.
    await db.query(`insert into public.member_settings (member_id) values ($1)`, [daniel]);
    await db.query(`insert into public.push_devices (token, member_id, platform) values ('ExponentPushToken[daniel]', $1, 'ios')`, [daniel]);
    await db.query(`insert into public.forwarding_addresses (token, member_id) values ('dan12345', $1)`, [daniel]);
    await db.query(`insert into public.member_senders (member_id, email) values ($1, 'dan@work.test')`, [daniel]);
    await db.query(`insert into public.inbound_emails (member_id, from_email, status) values ($1, 'dan@work.test', 'done')`, [daniel]);
    await db.query(`insert into public.calendar_connections (member_id, provider) values ($1, 'apple')`, [daniel]);
    await db.query(
      `insert into public.calendar_busy (member_id, starts_at, ends_at) values ($1, '2026-11-12T10:00Z', '2026-11-12T11:00Z')`,
      [daniel],
    );
    await db.query(
      `insert into analytics.app_events (space_id, member_id, name, occurred_at) values ($1, $2, 'app_open', now()), ($1, $3, 'app_open', now())`,
      [s.space_id, daniel, priya],
    );
    await db.query(`delete from public.notification_outbox`);

    const r = await rpc<{ found: boolean; space_deleted: boolean; items_released: number }>(
      db,
      'select public.delete_account_data($1) as j',
      [USERS.daniel],
    );
    expect(r).toEqual({ found: true, space_deleted: false, items_released: 1 });

    const items = await db.query<{ title: string; owner_id: string | null; handoff_requested_at: string | null }>(
      'select title, owner_id, handoff_requested_at from public.commitments order by title',
    );
    expect(items.rows).toEqual([
      { title: 'Dentist', owner_id: null, handoff_requested_at: null }, // now Not decided
      { title: 'Old', owner_id: daniel, handoff_requested_at: null }, // history untouched
      { title: 'Pick up parcel', owner_id: priya, handoff_requested_at: null }, // added by Daniel, still Priya's
      { title: 'Swimming', owner_id: priya, handoff_requested_at: null }, // request to Daniel cancelled
    ]);
    const logged = await db.query<{ commitment_id: string }>(
      `select commitment_id from public.commitment_events where kind = 'account_deleted' order by commitment_id`,
    );
    expect(logged.rows.map((x) => x.commitment_id).sort()).toEqual([dentist.id, swim.id].sort());
    expect(forPriya.id).toBeTruthy();

    // Slot is empty again; his name stays on history.
    const slot = await db.query<{ user_id: string | null; joined_at: string | null; left_at: string | null; display_name: string }>(
      'select user_id, joined_at, left_at, display_name from public.space_members where id = $1',
      [daniel],
    );
    expect(slot.rows[0]).toMatchObject({ user_id: null, joined_at: null, display_name: 'Daniel' });
    expect(slot.rows[0].left_at).not.toBeNull();

    for (const t of [
      'public.member_settings',
      'public.push_devices',
      'public.forwarding_addresses',
      'public.member_senders',
      'public.inbound_emails',
      'public.calendar_connections',
      'public.calendar_busy',
      'analytics.app_events',
    ]) {
      expect(await count(db, `${t} where member_id = $1`, [daniel]), t).toBe(0);
    }
    expect(await count(db, 'analytics.app_events where member_id = $1', [priya])).toBe(1);
    expect(await count(db, 'analytics.account_deletions where partner_stayed and items_released = 1')).toBe(1);

    const notices = await db.query<{ kind: string; recipient_id: string; actor_id: string; reason: string }>(
      'select kind, recipient_id, actor_id, reason from public.notification_outbox',
    );
    expect(notices.rows).toEqual([{ kind: 'partner_left', recipient_id: priya, actor_id: daniel, reason: '1' }]);

    // Running it again is harmless.
    expect(await rpc(db, 'select public.delete_account_data($1) as j', [USERS.daniel])).toEqual({ found: false });
  });

  it('the partner can invite again, and joining clears "deleted their account"', async () => {
    const { db, s } = await space({ danielJoins: true });
    await rpc(db, 'select public.delete_account_data($1) as j', [USERS.daniel]);
    await db.query('delete from auth.users where id = $1', [USERS.daniel]);

    await signIn(db, USERS.priya);
    const code = await rpc<string>(db, 'select public.create_invite($1) as j', [s.space_id]);
    await signIn(db, USERS.outsider);
    await rpc(db, 'select public.join_space($1, $2) as j', [code, 'Dan']);
    const slot = await db.query<{ user_id: string; left_at: string | null }>(
      'select user_id, left_at from public.space_members where id = $1',
      [s.partner_id],
    );
    expect(slot.rows[0]).toEqual({ user_id: USERS.outsider, left_at: null });
  });

  it('nobody else joined: the whole space is deleted', async () => {
    const { db, s } = await space({ danielJoins: false });
    await signIn(db, USERS.priya);
    await add(db, s.space_id, 'Dentist', '2026-11-14', 'partner');
    const r = await rpc(db, 'select public.delete_account_data($1) as j', [USERS.priya]);
    expect(r).toEqual({ found: true, space_deleted: true, items_released: 0 });
    expect(await count(db, 'public.spaces')).toBe(0);
    expect(await count(db, 'public.commitments')).toBe(0);
    expect(await count(db, 'public.space_members')).toBe(0);
    expect(await count(db, 'public.invites')).toBe(0);
    expect(await count(db, 'analytics.account_deletions where not partner_stayed')).toBe(1);
  });

  it('only the server can call it', async () => {
    const { db } = await space({ danielJoins: true });
    const can = await db.query<{ a: boolean; s: boolean }>(
      `select has_function_privilege('authenticated', 'public.delete_account_data(uuid)', 'execute') as a,
              has_function_privilege('service_role', 'public.delete_account_data(uuid)', 'execute') as s`,
    );
    expect(can.rows[0]).toEqual({ a: false, s: true });
  });
});

describe('telling the partner', () => {
  const ctx = (o: Partial<RecipientContext> = {}): RecipientContext => ({
    memberId: 'priya',
    partnerName: 'Daniel',
    spaceName: 'Our Home',
    now: { date: '2026-11-10', time: '12:00' },
    nowIso: '2026-11-10T12:00:00Z',
    quietStart: '22:00',
    quietEnd: '07:00',
    hideTitles: false,
    hasPushDevice: true,
    emailUpdates: 'auto',
    email: 'priya@x.test',
    joined: true,
    sentTodayCount: 5, // daily cap already used: this still goes
    capSummarySentToday: true,
    lastAssignmentSentAt: null,
    ...o,
  });
  const left = (reason: string) => ({
    id: 'n1',
    kind: 'partner_left' as const,
    actorName: 'Daniel',
    reason,
    createdAt: '2026-11-10T11:59:00Z',
    commitment: null,
  });

  it('goes by push and by email, even past the daily cap', () => {
    const p = planDelivery(ctx(), [left('2')]);
    expect(p.messages.map((m) => m.channel)).toEqual(['push', 'email']);
    expect(p.messages[0].title).toBe('Daniel deleted their TeamHome account');
    expect(p.messages[0].body).toBe(
      "They've left Our Home. 2 things they had are now Not decided, in your Needs action. You can invite them again from You.",
    );
    expect(p.messages.every((m) => !m.countsTowardCap)).toBe(true);
    expect(p.outcomes).toEqual([{ id: 'n1', status: 'sent' }]);
    const email = emailFor(p.messages[1], 'priya@x.test', 'teamhome://');
    expect(email.text).toContain('We email this as well because it changes your shared space.');
  });

  it('respects email Off, and email-only people still get it', () => {
    expect(planDelivery(ctx({ emailUpdates: 'off' }), [left('0')]).messages.map((m) => m.channel)).toEqual(['push']);
    const p = planDelivery(ctx({ hasPushDevice: false }), [left('0')]);
    expect(p.messages.map((m) => m.channel)).toEqual(['email']);
    expect(p.messages[0].body).toContain('Your shared list is still here.');
  });

  it('waits for quiet hours to end', () => {
    const p = planDelivery(ctx({ now: { date: '2026-11-10', time: '23:00' } }), [left('1')]);
    expect(p.messages).toEqual([]);
    expect(p.outcomes[0].status).toBe('held');
  });
});

describe('deleteAccount (Edge Function steps)', () => {
  const fakes = (o: Partial<DeleteDeps> = {}) => {
    const calls: string[] = [];
    const deps: DeleteDeps = {
      removeGoogleCalendar: async () => void calls.push('google'),
      revokeApple: async (code) => void calls.push(`apple:${code}`),
      deleteData: async () => (calls.push('data'), { found: true, space_deleted: false, items_released: 3 }),
      deleteAuthUser: async () => void calls.push('auth'),
      ...o,
    };
    return { calls, deps };
  };

  it('revokes outside access first, then deletes the data, then the sign-in', async () => {
    const { calls, deps } = fakes();
    const r = await deleteAccount(deps, { userId: 'u', memberId: 'm', usesApple: true, appleAuthorizationCode: 'c1' });
    expect(calls).toEqual(['google', 'apple:c1', 'data', 'auth']);
    expect(r).toEqual({ ok: true, spaceDeleted: false, itemsReleased: 3, googleCalendar: 'removed', apple: 'revoked' });
  });

  it('a failed revoke never stops the deletion', async () => {
    const { calls, deps } = fakes({
      removeGoogleCalendar: async () => {
        throw new Error('google down');
      },
      revokeApple: async () => {
        throw new Error('apple down');
      },
    });
    const r = await deleteAccount(deps, { userId: 'u', memberId: 'm', usesApple: true, appleAuthorizationCode: 'c' });
    expect(calls).toEqual(['data', 'auth']);
    expect(r).toMatchObject({ googleCalendar: 'failed', apple: 'failed' });
  });

  it('a failed data delete keeps the sign-in, so it can be tried again', async () => {
    const { calls, deps } = fakes({
      deleteData: async () => {
        throw new Error('db down');
      },
    });
    await expect(
      deleteAccount(deps, { userId: 'u', memberId: null, usesApple: false, appleAuthorizationCode: null }),
    ).rejects.toThrow('db down');
    expect(calls).toEqual([]);
  });
});

describe('Sign in with Apple revocation', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const cfg = {
    teamId: 'TEAM123456',
    keyId: 'KEY1234567',
    clientId: 'app.teamhome',
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };

  it('signs the client secret Apple expects (ES256)', async () => {
    const jwt = await appleClientSecret(cfg, 1_800_000_000);
    const [h, c, sig] = jwt.split('.');
    const dec = (x: string) => JSON.parse(Buffer.from(x, 'base64url').toString());
    expect(dec(h)).toEqual({ alg: 'ES256', kid: 'KEY1234567', typ: 'JWT' });
    expect(dec(c)).toEqual({
      iss: 'TEAM123456',
      iat: 1_800_000_000,
      exp: 1_800_000_300,
      aud: 'https://appleid.apple.com',
      sub: 'app.teamhome',
    });
    const ok = verify(
      'sha256',
      Buffer.from(`${h}.${c}`),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(sig, 'base64url'),
    );
    expect(ok).toBe(true);
  });

  it('swaps the code for a refresh token and revokes it', async () => {
    const seen: { url: string; body: URLSearchParams }[] = [];
    await revokeAppleSignIn(cfg, 'auth-code', async (url, init) => {
      seen.push({ url, body: new URLSearchParams(String(init?.body)) });
      return url.endsWith('/token')
        ? new Response(JSON.stringify({ refresh_token: 'r1', access_token: 'a1' }))
        : new Response('', { status: 200 });
    });
    expect(seen.map((x) => x.url)).toEqual(['https://appleid.apple.com/auth/token', 'https://appleid.apple.com/auth/revoke']);
    expect(seen[0].body.get('code')).toBe('auth-code');
    expect(seen[0].body.get('grant_type')).toBe('authorization_code');
    expect(seen[1].body.get('token')).toBe('r1');
    expect(seen[1].body.get('token_type_hint')).toBe('refresh_token');
  });

  it('says so when the Apple key is not set up', async () => {
    await expect(revokeAppleSignIn({ ...cfg, keyId: '' }, 'c', async () => new Response(''))).rejects.toThrow(
      'apple_not_configured',
    );
  });
});
