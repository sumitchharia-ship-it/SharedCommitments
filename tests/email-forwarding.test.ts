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

describe('learning from corrections (FR12a)', () => {
  const corrections = async (db: PGlite) =>
    (
      await db.query<Record<string, unknown>>(
        `select field, kind, was_flagged, by_forwarder, reader, prompt_version, ai_value, new_value, sentence
           from public.ai_corrections order by field`,
      )
    ).rows;
  const READ = { ...TRIP, source: 'Year 3 trip to the museum on Friday 20 November, drop off 8:30', reader: 'gemini-3.6-flash', prompt_version: '2026-12-19' };
  const edit = (db: PGlite, id: string, version: number, date: string, start: string | null, location: string | null) =>
    rpc(db, `select public.update_commitment($1, $2, 'Year 3 trip to the museum', $3, $4, null, $5, 'Packed lunch') as j`, [id, version, date, start, location]);

  it('keeps what the AI said, what it became and the kind of mistake', async () => {
    const { db, s } = await setup();
    const inbound = await record(db, s.member_id, 'priya@example.com', 'received');
    const [id] = (await createFrom(db, inbound, [READ])).created;
    await signIn(db, USERS.daniel); // the partner fixes it
    await edit(db, id, (await row(db, id)).version, '2026-11-27', '20:30', null);
    expect(await corrections(db)).toEqual([
      { field: 'date', kind: 'date_off_by_1_week', was_flagged: false, by_forwarder: false, reader: 'gemini-3.6-flash', prompt_version: '2026-12-19', ai_value: '2026-11-20', new_value: '2026-11-27', sentence: READ.source },
      { field: 'location', kind: 'place_removed', was_flagged: false, by_forwarder: false, reader: 'gemini-3.6-flash', prompt_version: '2026-12-19', ai_value: 'Science Museum', new_value: null, sentence: READ.source },
      { field: 'start_time', kind: 'time_am_pm', was_flagged: true, by_forwarder: false, reader: 'gemini-3.6-flash', prompt_version: '2026-12-19', ai_value: '08:30:00', new_value: '20:30:00', sentence: READ.source },
    ]);

    // Put back as the AI had it: no longer a correction. A later edit updates the row.
    await signIn(db, USERS.priya);
    await edit(db, id, (await row(db, id)).version, '2026-11-20', '08:15', null);
    expect((await corrections(db)).map((c) => [c.field, c.kind, c.new_value])).toEqual([
      ['location', 'place_removed', null],
      ['start_time', 'time_off_by_up_to_30_min', '08:15:00'],
    ]);
  });

  it('counts a deleted AI item, and forgets it if restored', async () => {
    const { db, s } = await setup();
    const inbound = await record(db, s.member_id, 'priya@example.com', 'received');
    const [id] = (await createFrom(db, inbound, [READ])).created;
    await signIn(db, USERS.priya);
    await rpc(db, 'select public.delete_commitment($1, $2) as j', [id, (await row(db, id)).version]);
    expect((await corrections(db)).map((c) => [c.field, c.kind, c.by_forwarder])).toEqual([['deleted', 'deleted', true]]);
    await rpc(db, 'select public.restore_commitment($1) as j', [id]);
    expect(await corrections(db)).toEqual([]);
  });

  it('records nothing for someone who turned off usage data', async () => {
    const { db, s } = await setup();
    const inbound = await record(db, s.member_id, 'priya@example.com', 'received');
    const [id] = (await createFrom(db, inbound, [READ])).created;
    await signIn(db, USERS.priya);
    await rpc(db, 'select public.set_usage_sharing(false) as j', []);
    await edit(db, id, (await row(db, id)).version, '2026-11-21', '08:30', 'Science Museum');
    expect(await corrections(db)).toEqual([]);
  });

  it('keeps the details after the 30-day email tidy-up (Sumit chose to keep everything)', async () => {
    const { db, s } = await setup();
    const inbound = await record(db, s.member_id, 'priya@example.com', 'received');
    const [id] = (await createFrom(db, inbound, [{ ...READ, date: '2027-01-20' }])).created;
    await signIn(db, USERS.priya);
    await edit(db, id, (await row(db, id)).version, '2027-01-21', '08:30', 'Science Museum');
    await db.query(`select set_config('th.now', '2026-12-11T09:00:00Z', false)`);
    await rpc(db, 'select public.purge_email_data() as j', []);
    expect(await corrections(db)).toEqual([
      expect.objectContaining({ field: 'date', kind: 'date_off_by_1_day', ai_value: '2027-01-20', new_value: '2027-01-21', sentence: READ.source }),
    ]);
  });

  it('goes when the commitment is removed for good', async () => {
    const { db, s } = await setup();
    const inbound = await record(db, s.member_id, 'priya@example.com', 'received');
    const [id] = (await createFrom(db, inbound, [READ])).created;
    await signIn(db, USERS.priya);
    await edit(db, id, (await row(db, id)).version, '2026-11-21', '08:30', 'Science Museum');
    await db.query('delete from public.commitments where id = $1', [id]);
    expect(await corrections(db)).toEqual([]);
  });

  it('sorts mistakes into kinds', async () => {
    const { db } = await setup();
    const kind = async (f: string, a: string | null, b: string | null) =>
      (await db.query<{ k: string }>('select th_private.correction_kind($1, $2, $3) as k', [f, a, b])).rows[0].k;
    expect(await kind('date', '2026-03-12', '2026-12-03')).toBe('date_day_month_swapped');
    expect(await kind('date', '2025-12-18', '2026-12-18')).toBe('date_wrong_year');
    expect(await kind('date', '2026-11-03', '2026-12-03')).toBe('date_wrong_month');
    expect(await kind('start_time', '15:00:00', '20:00:00')).toBe('time_off_by_whole_hours');
    expect(await kind('start_time', null, '09:00:00')).toBe('time_missing');
    expect(await kind('location', null, 'Hall')).toBe('place_missing');
  });

  it('shows the summary in analytics', async () => {
    const { db, s } = await setup();
    const inbound = await record(db, s.member_id, 'priya@example.com', 'received');
    const [id] = (await createFrom(db, inbound, [READ])).created;
    await signIn(db, USERS.priya);
    await edit(db, id, (await row(db, id)).version, '2026-11-21', '08:30', 'Science Museum');
    const sum = (await db.query<Record<string, unknown>>('select field, kind, corrections::int as n, silent_mistakes::int as silent, pct_of_items from analytics.ai_correction_summary')).rows;
    expect(sum).toEqual([{ field: 'date', kind: 'date_off_by_1_day', n: 1, silent: 1, pct_of_items: '100.0' }]);
    const v = (await db.query<Record<string, unknown>>('select prompt_version, items::int as items, pct_wrong_date, pct_fields_corrected from analytics.ai_prompt_versions')).rows;
    expect(v).toEqual([{ prompt_version: '2026-12-19', items: 1, pct_wrong_date: '100.0', pct_fields_corrected: '20.0' }]);
    expect((await db.query('select * from analytics.ai_correction_examples')).rows).toHaveLength(1);
  });
});
