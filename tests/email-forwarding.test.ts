/** Email forwarding (FR12): the database side, against the real migrations. */
import type { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { newDatabase, rpc, signIn, USERS } from './drivers';

interface Lookup {
  found: boolean;
  member_id: string;
  space_id: string;
  my_name: string;
  partner_name: string;
  timezone: string;
  today: string;
  now_time: string;
  sender_ok: boolean;
  over_daily_limit: boolean;
}

async function setup() {
  const db = await newDatabase();
  await db.query(`select set_config('th.now', '2026-11-10T09:00:00Z', false)`);
  await db.query(`insert into auth.users (id, email) values ($1, 'Priya@Example.com'), ($2, 'daniel@example.com')`, [
    USERS.priya,
    USERS.daniel,
  ]);
  await signIn(db, USERS.priya);
  const s = await rpc<{ space_id: string; member_id: string; partner_id: string; invite_code: string }>(
    db,
    `select public.create_space('Priya & Daniel''s Home', 'Europe/London', 'Priya', 'Daniel') as j`,
    [],
  );
  await signIn(db, USERS.daniel);
  await rpc(db, 'select public.join_space($1) as j', [s.invite_code]);
  await signIn(db, USERS.priya);
  const fwd = await rpc<{ token: string; name: string; account_email: string }>(
    db,
    'select public.my_forwarding() as j',
    [],
  );
  return { db, s, fwd };
}

const lookup = (db: PGlite, token: string, from: string) =>
  rpc<Lookup>(db, 'select public.inbound_lookup($1, $2) as j', [token, from]);
const record = (db: PGlite, member: string, from: string, status: string, payload: unknown = { text: 'hi' }) =>
  rpc<string>(db, `select public.inbound_record($1, $2, 'School trip', $3, null, $4) as j`, [
    member,
    from,
    status,
    JSON.stringify(payload),
  ]);
const createFrom = (db: PGlite, inbound: string, events: unknown[]) =>
  rpc<{ created: string[]; skipped: number }>(db, 'select public.create_commitments_from_email($1, $2) as j', [
    inbound,
    JSON.stringify(events),
  ]);
const outbox = async (db: PGlite) =>
  (
    await db.query<{ kind: string; reason: string | null; recipient: string; status: string }>(
      `select o.kind, o.reason, m.display_name as recipient, o.status
         from public.notification_outbox o join public.space_members m on m.id = o.recipient_id order by o.id`,
    )
  ).rows;
const row = async (db: PGlite, id: string) =>
  (
    await db.query<{
      version: number;
      ai_created: boolean;
      ai_flags: Record<string, unknown>;
      source: string;
      owner_id: string | null;
      got_it_at: string | null;
      start_time: string | null;
    }>(
      'select version, ai_created, ai_flags, source, owner_id, got_it_at, start_time from public.commitments where id = $1',
      [id],
    )
  ).rows[0];

const TRIP = {
  title: 'Year 3 trip to the museum',
  date: '2026-11-20',
  start_time: '08:30',
  end_time: null,
  location: 'Science Museum',
  note: 'Packed lunch',
  owner: 'partner',
  flags: {
    start_time: {
      reason: 'Two times in the email',
      sentence: 'Drop off 8:30 (or 8:15 for coach)',
      alternatives: ['08:15'],
    },
  },
  uid: null,
};

describe('forwarding address', () => {
  it('is made on first look, and a new one retires the old', async () => {
    const { db, s, fwd } = await setup();
    expect(fwd.token).toMatch(/^[a-z2-9]{8}$/);
    expect(fwd.name).toBe('priya');
    expect(fwd.account_email).toBe('priya@example.com');
    const again = await rpc<{ token: string }>(db, 'select public.my_forwarding() as j', []);
    expect(again.token).toBe(fwd.token);

    const l = await lookup(db, fwd.token.toUpperCase(), ' PRIYA@example.com ');
    expect(l).toMatchObject({
      found: true,
      member_id: s.member_id,
      my_name: 'Priya',
      partner_name: 'Daniel',
      sender_ok: true,
      today: '2026-11-10',
      now_time: '09:00',
    });

    const fresh = await rpc<string>(db, 'select public.regenerate_forwarding_address() as j', []);
    expect(fresh).not.toBe(fwd.token);
    expect((await lookup(db, fwd.token, 'priya@example.com')).found).toBe(false);
    expect((await lookup(db, fresh, 'priya@example.com')).found).toBe(true);
  });

  it('holds mail from an unknown address until the person says it is theirs', async () => {
    const { db, s, fwd } = await setup();
    expect((await lookup(db, fwd.token, 'priya.work@corp.com')).sender_ok).toBe(false);
    const id = await record(db, s.member_id, 'Priya.Work@corp.com', 'held_sender');
    await record(db, s.member_id, 'priya.work@corp.com', 'held_sender');
    // One question, not two.
    expect((await outbox(db)).filter((o) => o.kind === 'email_sender_check')).toEqual([
      { kind: 'email_sender_check', reason: 'priya.work@corp.com', recipient: 'Priya', status: 'pending' },
    ]);
    const mine = await rpc<{ pending_senders: { from: string }[] }>(db, 'select public.my_forwarding() as j', []);
    expect(mine.pending_senders.map((p) => p.from)).toEqual(['priya.work@corp.com', 'priya.work@corp.com']);

    // Daniel can't answer for Priya.
    await signIn(db, USERS.daniel);
    await expect(rpc(db, 'select public.answer_sender_check($1, true) as j', [id])).rejects.toMatchObject({
      code: 'not_found',
    });

    await signIn(db, USERS.priya);
    const res = await rpc<{ released: string[] }>(db, 'select public.answer_sender_check($1, true) as j', [id]);
    expect(res.released).toHaveLength(2);
    expect((await lookup(db, fwd.token, 'priya.work@corp.com')).sender_ok).toBe(true);
    const released = await rpc<{ id: string; context: { my_name: string; today: string } }[]>(
      db,
      'select public.inbound_take_released() as j',
      [],
    );
    expect(released).toHaveLength(2);
    expect(released[0].context).toMatchObject({ my_name: 'Priya', today: '2026-11-10' });
    // Claimed: not handed out twice.
    expect(await rpc(db, 'select public.inbound_take_released() as j', [])).toEqual([]);
    expect((await outbox(db)).find((o) => o.kind === 'email_sender_check')?.status).toBe('skipped');

    await db.query(`select public.remove_sender('priya.work@corp.com')`);
    expect((await lookup(db, fwd.token, 'priya.work@corp.com')).sender_ok).toBe(false);
  });

  it('"Not mine" drops the held mail', async () => {
    const { db, s } = await setup();
    const id = await record(db, s.member_id, 'someone@else.com', 'held_sender');
    expect(await rpc(db, 'select public.answer_sender_check($1, false) as j', [id])).toEqual({ released: [] });
    const e = (
      await db.query<{ status: string; payload: unknown }>('select status, payload from public.inbound_emails')
    ).rows[0];
    expect(e).toEqual({ status: 'rejected', payload: null });
    expect(await rpc(db, 'select public.inbound_take_released() as j', [])).toEqual([]);
  });

  it('a reader that stopped part way is retried, three times at most', async () => {
    const { db, s } = await setup();
    await record(db, s.member_id, 'priya@example.com', 'received');
    expect(await rpc(db, 'select public.inbound_take_released() as j', [])).toEqual([]); // being read
    for (const t of ['09:06', '09:12']) {
      await db.query(`select set_config('th.now', $1, false)`, [`2026-11-10T${t}:00Z`]);
      expect(await rpc<unknown[]>(db, 'select public.inbound_take_released() as j', [])).toHaveLength(1);
    }
    await db.query(`select set_config('th.now', '2026-11-10T09:18:00Z', false)`);
    expect(await rpc(db, 'select public.inbound_take_released() as j', [])).toEqual([]);
    const e = (await db.query<{ status: string; reason: string }>('select status, reason from public.inbound_emails'))
      .rows[0];
    expect(e).toEqual({ status: 'failed', reason: 'gave_up' });
  });

  it('counts mail toward a daily limit', async () => {
    const { db, s, fwd } = await setup();
    for (let i = 0; i < 50; i++) await record(db, s.member_id, 'priya@example.com', 'rejected');
    expect((await lookup(db, fwd.token, 'priya@example.com')).over_daily_limit).toBe(true);
  });
});

describe('commitments from an email', () => {
  it('creates them as the forwarder, assigned as asked, labelled as AI', async () => {
    const { db, s } = await setup();
    const inbound = await record(db, s.member_id, 'priya@example.com', 'received');
    await signIn(db, null); // the Edge Function has no user
    const res = await createFrom(db, inbound, [TRIP, { ...TRIP, title: 'Bake sale', owner: 'me', flags: {} }]);
    expect(res.created).toHaveLength(2);
    const trip = await row(db, res.created[0]);
    expect(trip).toMatchObject({ ai_created: true, source: 'email_forward', owner_id: s.partner_id, got_it_at: null });
    expect(Object.keys(trip.ai_flags)).toEqual(['start_time']);
    expect((await row(db, res.created[1])).owner_id).toBe(s.member_id);

    const notices = await outbox(db);
    expect(notices).toContainEqual({ kind: 'assigned', reason: 'from_email', recipient: 'Daniel', status: 'pending' });
    expect(notices).toContainEqual({
      kind: 'email_added',
      reason: '2:start_time',
      recipient: 'Priya',
      status: 'pending',
    });
    const e = (
      await db.query<{ status: string; payload: unknown; events_created: number }>(
        'select status, payload, events_created from public.inbound_emails',
      )
    ).rows[0];
    expect(e).toEqual({ status: 'done', payload: null, events_created: 2 });
  });

  it('skips past events and duplicates, and says when nothing was found', async () => {
    const { db, s } = await setup();
    const first = await record(db, s.member_id, 'priya@example.com', 'received');
    await createFrom(db, first, [{ ...TRIP, uid: 'abc@school' }]);
    const second = await record(db, s.member_id, 'priya@example.com', 'received');
    const res = await createFrom(db, second, [
      { ...TRIP, uid: 'abc@school', title: 'Renamed' },
      { ...TRIP, title: 'YEAR 3 TRIP TO THE MUSEUM', uid: null },
      { ...TRIP, title: 'Last week', date: '2026-11-01' },
    ]);
    expect(res).toEqual({ created: [], skipped: 3 });
    // Skipped (duplicates) is not "nothing found".
    expect((await outbox(db)).filter((o) => o.kind === 'email_no_event')).toEqual([]);

    const third = await record(db, s.member_id, 'priya@example.com', 'received');
    await createFrom(db, third, []);
    expect((await outbox(db)).filter((o) => o.kind === 'email_no_event')).toEqual([
      { kind: 'email_no_event', reason: 'School trip', recipient: 'Priya', status: 'pending' },
    ]);
    // An email is read once.
    await expect(createFrom(db, third, [TRIP])).rejects.toMatchObject({ code: 'not_found' });
  });

  it('partner not joined yet: still assigned to their place, as in the app', async () => {
    const db = await newDatabase();
    await db.query(`select set_config('th.now', '2026-11-10T09:00:00Z', false)`);
    await db.query(`insert into auth.users (id, email) values ($1, 'priya@example.com')`, [USERS.priya]);
    await signIn(db, USERS.priya);
    const s = await rpc<{ member_id: string; partner_id: string }>(
      db,
      `select public.create_space('Home', 'Europe/London', 'Priya', 'Daniel') as j`,
      [],
    );
    const inbound = await record(db, s.member_id, 'priya@example.com', 'received');
    const res = await createFrom(db, inbound, [TRIP]);
    expect((await row(db, res.created[0])).owner_id).toBe(s.partner_id);
  });

  it('Got it waits for unsure fields; "Looks right" or a fix clears them', async () => {
    const { db, s } = await setup();
    const inbound = await record(db, s.member_id, 'priya@example.com', 'received');
    const [id] = (await createFrom(db, inbound, [TRIP])).created;
    await signIn(db, USERS.daniel);
    let r = await row(db, id);
    await expect(rpc(db, 'select public.got_it($1, $2) as j', [id, r.version])).rejects.toMatchObject({
      code: 'needs_check',
    });

    await rpc(db, `select public.check_ai_field($1, $2, 'start_time') as j`, [id, r.version]);
    r = await row(db, id);
    expect(r.ai_flags).toEqual({});
    expect(r.ai_created).toBe(true); // checking is not editing
    await rpc(db, 'select public.got_it($1, $2) as j', [id, r.version]);
    expect((await row(db, id)).got_it_at).not.toBeNull();
  });

  it('picking the other time edits it and clears the AI label', async () => {
    const { db, s } = await setup();
    const inbound = await record(db, s.member_id, 'priya@example.com', 'received');
    const [id] = (await createFrom(db, inbound, [TRIP])).created;
    await signIn(db, USERS.daniel);
    const r = await row(db, id);
    await rpc(db, `select public.check_ai_field($1, $2, 'start_time', '08:15') as j`, [id, r.version]);
    expect(await row(db, id)).toMatchObject({ start_time: '08:15:00', ai_created: false, ai_flags: {} });
    await expect(
      rpc(db, `select public.check_ai_field($1, $2, 'start_time') as j`, [id, r.version + 1]),
    ).rejects.toMatchObject({
      code: 'not_allowed',
    });
  });

  it('any edit by either partner clears the label; other unsure fields stay', async () => {
    const { db, s } = await setup();
    const inbound = await record(db, s.member_id, 'priya@example.com', 'received');
    const [id] = (await createFrom(db, inbound, [TRIP])).created;
    await signIn(db, USERS.priya);
    const r = await row(db, id);
    await rpc(
      db,
      `select public.update_commitment($1, $2, 'Museum trip', '2026-11-20', '08:30', null, 'Science Museum', 'Packed lunch') as j`,
      [id, r.version],
    );
    expect(await row(db, id)).toMatchObject({ ai_created: false, ai_flags: { start_time: expect.anything() } });
  });

  it('a failed read tells the forwarder and keeps nothing', async () => {
    const { db, s } = await setup();
    const inbound = await record(db, s.member_id, 'priya@example.com', 'received');
    await db.query(`select public.inbound_failed($1, 'ai_unavailable')`, [inbound]);
    const e = (
      await db.query<{ status: string; payload: unknown }>('select status, payload from public.inbound_emails')
    ).rows[0];
    expect(e).toEqual({ status: 'failed', payload: null });
    expect((await outbox(db)).map((o) => o.kind)).toContain('email_no_event');
  });
});

describe('privacy', () => {
  it('drops waiting mail and unsure-field sentences after 7 days', async () => {
    const { db, s } = await setup();
    await record(db, s.member_id, 'other@x.com', 'held_sender');
    const inbound = await record(db, s.member_id, 'priya@example.com', 'received');
    const [id] = (await createFrom(db, inbound, [{ ...TRIP, date: '2026-12-20' }])).created;
    await db.query(`select set_config('th.now', '2026-11-18T09:00:00Z', false)`);
    expect(await rpc(db, 'select public.purge_email_data() as j', [])).toBe(1);
    const flags = (await row(db, id)).ai_flags as Record<string, Record<string, unknown>>;
    expect(flags.start_time.sentence).toBeUndefined();
    expect(flags.start_time.alternatives).toEqual(['08:15']);
    const left = (
      await db.query<{ n: number }>('select count(*)::int as n from public.inbound_emails where payload is not null')
    ).rows[0];
    expect(left.n).toBe(0);
  });

  it('drops the sender and subject of forwarded email after 30 days', async () => {
    const { db, s } = await setup();
    await record(db, s.member_id, 'stranger@x.com', 'held_sender');
    const inbound = await record(db, s.member_id, 'priya@example.com', 'received');
    await createFrom(db, inbound, []); // nothing found: an email_no_event notice with the subject
    await db.query(
      `insert into public.delivery_log (recipient_id, channel, kind, title, sent_at)
       values ($1, 'push', 'email_no_event', 'No event found in: School trip', '2026-11-10T09:00:00Z'),
              ($1, 'push', 'email_sender_check', 'Is this your email address?', '2026-11-10T09:00:00Z')`,
      [s.member_id],
    );
    const reasons = async () =>
      (
        await db.query<{ kind: string; reason: string | null }>(
          `select kind, reason from public.notification_outbox where kind like 'email_%' order by kind`,
        )
      ).rows;
    expect(await reasons()).toEqual([
      { kind: 'email_no_event', reason: 'School trip' },
      { kind: 'email_sender_check', reason: 'stranger@x.com' },
    ]);

    // Day 29: still there, so the app can show what happened.
    await db.query(`select set_config('th.now', '2026-12-09T09:00:00Z', false)`);
    await rpc(db, 'select public.purge_email_data() as j', []);
    expect((await db.query('select * from public.inbound_emails')).rows).toHaveLength(2);

    // Day 31: gone.
    await db.query(`select set_config('th.now', '2026-12-11T09:00:00Z', false)`);
    await rpc(db, 'select public.purge_email_data() as j', []);
    expect((await db.query('select * from public.inbound_emails')).rows).toHaveLength(0);
    expect(await reasons()).toEqual([
      { kind: 'email_no_event', reason: null },
      { kind: 'email_sender_check', reason: null },
    ]);
    const titles = (await db.query<{ title: string }>('select title from public.delivery_log order by kind')).rows;
    expect(titles.map((t) => t.title)).toEqual(['No event found in your email', 'Is this your email address?']);
    // The app's "recent" list is empty now; confirmed senders (a setting) are untouched.
    await signIn(db, USERS.priya);
    const fwd = await rpc<{ recent: unknown[]; pending_senders: unknown[] }>(db, 'select public.my_forwarding() as j', []);
    expect(fwd.recent).toEqual([]);
    expect(fwd.pending_senders).toEqual([]);
  });
});
