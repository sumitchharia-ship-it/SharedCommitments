/** Your own calendar (FR13): scopes, time windows, what is written, busy checks, and the database side. */
import type { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import {
  busyText,
  eventText,
  firstOverlap,
  googleEvent,
  inScope,
  openToken,
  sealToken,
  syncPlan,
  windowOf,
  zonedInstant,
  type CalCommitment,
} from '../supabase/functions/_shared/calendar';
import {
  busyAt,
  consentUrl,
  GOOGLE_SCOPES,
  runGoogleSync,
  type GoogleClient,
} from '../supabase/functions/_shared/google';
import { newDatabase, rpc, signIn, USERS } from './drivers';

const TZ = 'Europe/London';
const cm = (o: Partial<CalCommitment> = {}): CalCommitment => ({
  id: 'c1',
  title: 'Dentist',
  date: '2026-12-10',
  startTime: '10:00',
  endTime: null,
  location: null,
  note: null,
  ownerId: 'priya',
  needsGotIt: false,
  gotItAt: null,
  handoffRequestedAt: null,
  doneAt: null,
  deletedAt: null,
  version: 1,
  ...o,
});

describe('Google access', () => {
  it('asks for exactly the two allowed scopes (PRD section 10, item 19)', () => {
    expect([...GOOGLE_SCOPES].sort()).toEqual([
      'https://www.googleapis.com/auth/calendar.app.created',
      'https://www.googleapis.com/auth/calendar.freebusy',
    ]);
    const url = new URL(consentUrl({ clientId: 'id', redirectUri: 'https://x/cb' }, 'abc'));
    expect(url.searchParams.get('scope')!.split(' ').sort()).toEqual([...GOOGLE_SCOPES].sort());
    expect(url.searchParams.get('access_type')).toBe('offline');
  });

  it('keeps tokens encrypted at rest', async () => {
    const sealed = await sealToken('1//refresh-token', 'secret-key');
    expect(sealed).not.toContain('refresh');
    expect(await openToken(sealed, 'secret-key')).toBe('1//refresh-token');
    await expect(openToken(sealed, 'other-key')).rejects.toThrow();
  });
});

describe('time', () => {
  it('reads wall-clock times in the couple’s zone, across clock changes', () => {
    expect(zonedInstant('2026-12-10', '10:00', TZ).toISOString()).toBe('2026-12-10T10:00:00.000Z');
    expect(zonedInstant('2026-07-01', '10:00', TZ).toISOString()).toBe('2026-07-01T09:00:00.000Z');
    expect(zonedInstant('2026-03-29', '03:00', TZ).toISOString()).toBe('2026-03-29T02:00:00.000Z');
    expect(zonedInstant('2026-12-10', '10:00', 'America/New_York').toISOString()).toBe('2026-12-10T15:00:00.000Z');
  });

  it('an item without an end is an hour; all-day items never clash', () => {
    const w = windowOf(cm(), TZ)!;
    expect([w.start.toISOString(), w.end.toISOString()]).toEqual([
      '2026-12-10T10:00:00.000Z',
      '2026-12-10T11:00:00.000Z',
    ]);
    expect(windowOf(cm({ startTime: null }), TZ)).toBeNull();
  });

  it('finds an overlapping busy block and describes it by time only', () => {
    const w = windowOf(cm(), TZ)!;
    const blocks = [
      { start: '2026-12-10T08:00:00Z', end: '2026-12-10T10:00:00Z' }, // ends as it starts: fine
      { start: '2026-12-10T10:30:00Z', end: '2026-12-10T12:00:00Z' },
    ];
    expect(firstOverlap(blocks, w)).toEqual(blocks[1]);
    expect(busyText(blocks[1], TZ)).toBe('10:30–12:00');
    expect(firstOverlap(blocks.slice(0, 1), w)).toBeNull();
  });
});

describe('what goes in the TeamHome calendar', () => {
  it('everything, or only what is yours once you said Got it', () => {
    expect(inScope(cm({ ownerId: null }), 'all', 'priya')).toBe(true);
    expect(inScope(cm({ deletedAt: 'x' }), 'all', 'priya')).toBe(false);
    expect(inScope(cm({ ownerId: 'daniel' }), 'got_it', 'priya')).toBe(false);
    expect(inScope(cm({ needsGotIt: true }), 'got_it', 'priya')).toBe(false);
    expect(inScope(cm({ needsGotIt: true, gotItAt: 'x' }), 'got_it', 'priya')).toBe(true);
    expect(inScope(cm(), 'got_it', 'priya')).toBe(true); // took it yourself
  });

  it('names who has it', () => {
    const names = { priya: 'Priya', daniel: 'Daniel' };
    expect(eventText(cm({ ownerId: 'daniel', needsGotIt: true }), 'priya', names).title).toBe('Dentist · Daniel');
    expect(eventText(cm({ ownerId: 'daniel', needsGotIt: true }), 'priya', names).notes).toContain(
      'Waiting for Got it',
    );
    expect(eventText(cm({ ownerId: null }), 'priya', names).title).toBe('Dentist · Not decided');
    expect(eventText(cm(), 'priya', names).title).toBe('Dentist · You');
  });

  it('writes timed items in the couple’s zone and all-day items as dates; never shows you as busy', () => {
    expect(googleEvent(cm({ endTime: '10:45' }), 'priya', {}, TZ)).toMatchObject({
      start: { dateTime: '2026-12-10T10:00:00', timeZone: TZ },
      end: { dateTime: '2026-12-10T10:45:00', timeZone: TZ },
      transparency: 'transparent',
    });
    expect(googleEvent(cm({ startTime: '23:30' }), 'priya', {}, TZ).end).toEqual({
      dateTime: '2026-12-11T00:30:00',
      timeZone: TZ,
    });
    expect(googleEvent(cm({ startTime: null }), 'priya', {}, TZ)).toMatchObject({
      start: { date: '2026-12-10' },
      end: { date: '2026-12-11' },
    });
  });

  it('plans creates, updates and removals', () => {
    const plan = syncPlan(
      [cm({ id: 'new' }), cm({ id: 'changed', version: 3 }), cm({ id: 'same' }), cm({ id: 'deleted', deletedAt: 'x' })],
      [
        { commitmentId: 'changed', externalId: 'e1', version: 2 },
        { commitmentId: 'same', externalId: 'e2', version: 1 },
        { commitmentId: 'deleted', externalId: 'e3', version: 1 },
        { commitmentId: 'undone', externalId: 'e4', version: 1, gone: true },
        { commitmentId: 'old', externalId: 'e5', version: 1 },
      ],
      'all',
      'priya',
    );
    expect(plan.create.map((c) => c.id)).toEqual(['new']);
    expect(plan.update.map((u) => u.externalId)).toEqual(['e1']);
    expect(plan.remove.map((r) => r.externalId)).toEqual(['e3', 'e4']);
  });
});

// ---------------------------------------------------------------------------
// Database + a stand-in Google

async function world() {
  const db = await newDatabase();
  await db.query(`select set_config('th.now', '2026-12-07T09:00:00Z', false)`);
  for (const id of [USERS.priya, USERS.daniel, USERS.outsider])
    await db.query('insert into auth.users (id) values ($1)', [id]);
  await signIn(db, USERS.priya);
  const s = await rpc<{ space_id: string; member_id: string; partner_id: string; invite_code: string }>(
    db,
    `select public.create_space('Home', 'Europe/London', 'Priya', 'Daniel') as j`,
    [],
  );
  await signIn(db, USERS.daniel);
  await rpc(db, 'select public.join_space($1) as j', [s.invite_code]);
  return { db, s };
}

const call =
  (db: PGlite) =>
  async <T>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
    const keys = Object.keys(args);
    const sql = `select public.${fn}(${keys
      .map((k, i) => `${k} => $${i + 1}${args[k] !== null && typeof args[k] === 'object' ? '::json' : ''}`)
      .join(', ')}) as j`;
    const res = await db.query<{ j: T }>(
      sql,
      keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k])),
    );
    return res.rows[0]?.j as T;
  };

function fakeGoogle() {
  const events = new Map<string, { summary: string; start: unknown }>();
  const busy: { start: string; end: string }[] = [];
  let n = 0;
  let revoked = false;
  const g: GoogleClient = {
    clientId: 'id',
    clientSecret: 'secret',
    redirectUri: 'https://x/cb',
    async fetch(url, init) {
      const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (url.includes('oauth2.googleapis.com/token')) {
        return revoked ? new Response('{"error":"invalid_grant"}', { status: 400 }) : ok({ access_token: 'at' });
      }
      if (url.endsWith('/freeBusy')) return ok({ calendars: { primary: { busy } } });
      const m = /calendars\/([^/]+)\/events(?:\/([^/?]+))?/.exec(url);
      if (m) {
        const id = m[2] ? decodeURIComponent(m[2]) : null;
        if (init?.method === 'POST') {
          const e = JSON.parse(String(init.body));
          const eid = `ev${++n}`;
          events.set(eid, e);
          return ok({ id: eid });
        }
        if (init?.method === 'PUT') {
          if (!events.has(id!)) return new Response('', { status: 404 });
          events.set(id!, JSON.parse(String(init.body)));
          return ok({ id });
        }
        if (init?.method === 'DELETE') {
          events.delete(id!);
          return new Response(null, { status: 204 });
        }
      }
      return new Response('', { status: 404 });
    },
  };
  return { g, events, busy, revoke: () => (revoked = true) };
}

describe('connecting', () => {
  it('Google: one-time state, saved token, asked once', async () => {
    const { db, s } = await world();
    await signIn(db, USERS.priya);
    const before = await rpc<{ provider: string | null; prompted: boolean }>(
      db,
      'select public.my_calendar() as j',
      [],
    );
    expect(before).toMatchObject({ provider: null, prompted: false });
    const state = await rpc<string>(db, 'select public.start_google_calendar() as j', []);
    expect(state).toMatch(/^[a-f0-9]{64}$/);
    await signIn(db, null);
    const q = call(db);
    expect(await q('calendar_oauth_take', { p_state: state })).toBe(s.member_id);
    expect(await q('calendar_oauth_take', { p_state: state })).toBeNull(); // one use
    await q('google_calendar_save', {
      p_member: s.member_id,
      p_token: 'sealed',
      p_calendar_id: 'cal1',
      p_label: 'Google Calendar',
    });
    await signIn(db, USERS.priya);
    expect(await rpc(db, 'select public.my_calendar() as j', [])).toMatchObject({
      provider: 'google',
      scope: 'all',
      prompted: true,
    });
    await signIn(db, USERS.daniel);
    expect(await rpc(db, 'select public.my_calendar() as j', [])).toMatchObject({
      provider: null,
      partner_provider: 'google',
    });
    // Partner can't read the token.
    await expect(
      db.query('set role authenticated; select google_token from public.calendar_connections'),
    ).rejects.toThrow();
    await db.query('reset role');
  });

  it('expired states are refused', async () => {
    const { db } = await world();
    await signIn(db, USERS.priya);
    const state = await rpc<string>(db, 'select public.start_google_calendar() as j', []);
    await db.query(`select set_config('th.now', '2026-12-07T09:11:00Z', false)`);
    expect(await call(db)('calendar_oauth_take', { p_state: state })).toBeNull();
  });

  it('iPhone: busy blocks from the phone answer the partner’s checks, times only', async () => {
    const { db, s } = await world();
    await signIn(db, USERS.daniel);
    await expect(
      rpc(db, `select public.upload_calendar_busy(now(), now() + interval '1 day', '[]') as j`, []),
    ).rejects.toMatchObject({ code: 'not_allowed' });
    await db.query('select public.connect_apple_calendar()');
    const n = await rpc<number>(db, 'select public.upload_calendar_busy($1, $2, $3) as j', [
      '2026-12-07T00:00:00Z',
      '2027-02-05T00:00:00Z',
      JSON.stringify([
        { start: '2026-12-08T09:00:00Z', end: '2026-12-08T17:00:00Z' },
        { start: '2026-12-09T09:00:00Z', end: '2026-12-09T08:00:00Z' }, // backwards: ignored
      ]),
    ]);
    expect(n).toBe(1);
    await signIn(db, USERS.priya);
    const hit = await rpc<Record<string, unknown>>(db, 'select public.calendar_busy_lookup($1, $2, $3) as j', [
      s.partner_id,
      '2026-12-08T10:00:00Z',
      '2026-12-08T11:00:00Z',
    ]);
    expect(hit).toMatchObject({ provider: 'apple', busy: true });
    expect(Object.keys(hit).sort()).toEqual(['as_of', 'busy', 'busy_from', 'busy_to', 'provider']);
    expect(
      await rpc(db, 'select public.calendar_busy_lookup($1, $2, $3) as j', [
        s.partner_id,
        '2026-12-08T18:00:00Z',
        '2026-12-08T19:00:00Z',
      ]),
    ).toMatchObject({ busy: false });
    // Someone outside the space can't ask.
    await signIn(db, USERS.outsider);
    await expect(
      rpc(db, 'select public.calendar_busy_lookup($1, $2, $3) as j', [
        s.partner_id,
        '2026-12-08T10:00:00Z',
        '2026-12-08T11:00:00Z',
      ]),
    ).rejects.toMatchObject({ code: 'not_found' });
    // Google can't be connected on top of the iPhone calendar.
    await signIn(db, USERS.daniel);
    await expect(rpc(db, 'select public.start_google_calendar() as j', [])).rejects.toMatchObject({
      code: 'not_allowed',
    });
    await db.query('select public.disconnect_apple_calendar()');
    expect(await rpc(db, 'select public.my_calendar() as j', [])).toMatchObject({ provider: null });
  });
});

describe('Google busy checks and writing', () => {
  const KEY = 'token-key';

  async function connected() {
    const w = await world();
    const q = call(w.db);
    await q('google_calendar_save', {
      p_member: w.s.partner_id,
      p_token: await sealToken('refresh', KEY),
      p_calendar_id: 'teamhome-cal',
      p_label: 'Google Calendar',
    });
    return { ...w, q };
  }

  it('asks Google live and returns only times', async () => {
    const { db, s, q } = await connected();
    const fake = fakeGoogle();
    fake.busy.push({ start: '2026-12-08T09:30:00Z', end: '2026-12-08T10:30:00Z' });
    await signIn(db, USERS.priya);
    const deps = {
      lookup: (m: string, f: Date, t: Date) =>
        q<never>('calendar_busy_lookup', { p_member: m, p_from: f.toISOString(), p_to: t.toISOString() }),
      token: (m: string) => q<{ token: string }>('google_calendar_token', { p_member: m }),
      google: fake.g,
      tokenKey: KEY,
    };
    expect(
      await busyAt(deps, s.partner_id, new Date('2026-12-08T10:00:00Z'), new Date('2026-12-08T11:00:00Z')),
    ).toEqual({
      status: 'busy',
      provider: 'google',
      from: '2026-12-08T09:30:00Z',
      to: '2026-12-08T10:30:00Z',
    });
    expect(await busyAt(deps, s.member_id, new Date('2026-12-08T10:00:00Z'), new Date('2026-12-08T11:00:00Z'))).toEqual(
      {
        status: 'not_connected',
      },
    );
    fake.revoke();
    expect(
      (await busyAt(deps, s.partner_id, new Date('2026-12-08T10:00:00Z'), new Date('2026-12-08T11:00:00Z'))).status,
    ).toBe('failed');
  });

  it('writes, updates and removes events as commitments change', async () => {
    const { db, s, q } = await connected();
    const fake = fakeGoogle();
    const deps = { rpc: q, google: fake.g, tokenKey: KEY, now: () => new Date('2026-12-07T09:01:00Z') };
    await signIn(db, USERS.priya);
    const a = await rpc<{ id: string; version: number }>(
      db,
      `select row_to_json(x) as j from public.create_commitment($1, 'Dentist', '2026-12-10', '10:00', null, null, null, 'partner') x`,
      [s.space_id],
    );
    await rpc(
      db,
      `select row_to_json(x) as j from public.create_commitment($1, 'Bins', '2026-12-09', null, null, null, null, 'later') x`,
      [s.space_id],
    );
    await signIn(db, null);
    expect((await runGoogleSync(deps)).calendars).toBe(1);
    expect([...fake.events.values()].map((e) => e.summary).sort()).toEqual(['Bins · Not decided', 'Dentist · You']);
    // Nothing changed: nothing to do.
    await db.query(`select set_config('th.now', '2026-12-07T09:02:00Z', false)`);
    expect((await runGoogleSync(deps)).calendars).toBe(0);

    // Edited and deleted.
    await signIn(db, USERS.priya);
    await rpc(
      db,
      `select row_to_json(x) as j from public.update_commitment($1, $2, 'Dentist (Maya)', '2026-12-10', '10:00', null, null, null) x`,
      [a.id, a.version],
    );
    await signIn(db, null);
    await runGoogleSync(deps);
    expect([...fake.events.values()].map((e) => e.summary).sort()).toEqual([
      'Bins · Not decided',
      'Dentist (Maya) · You',
    ]);
    await signIn(db, USERS.priya);
    await rpc(db, 'select row_to_json(x) as j from public.delete_commitment($1, $2) x', [a.id, a.version + 1]);
    await signIn(db, null);
    await db.query(`select set_config('th.now', '2026-12-07T09:03:00Z', false)`);
    await runGoogleSync(deps);
    expect([...fake.events.values()].map((e) => e.summary)).toEqual(['Bins · Not decided']);
  });

  it('stops writing when access was removed in Google', async () => {
    const { db, s, q } = await connected();
    const fake = fakeGoogle();
    fake.revoke();
    await runGoogleSync({ rpc: q, google: fake.g, tokenKey: KEY, now: () => new Date() });
    await signIn(db, USERS.daniel);
    expect(await rpc(db, 'select public.my_calendar() as j', [])).toMatchObject({ provider: null });
    expect(s).toBeTruthy();
  });
});
