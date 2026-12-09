/** Telemetry: events from the app, the state log, and the numbers built on them. */
import { describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { newDatabase, rpc, signIn, USERS } from './drivers';

const at = (db: PGlite, iso: string) => db.query(`select set_config('th.now', $1, false)`, [iso]);

async function couple(opts: { partnerJoins?: boolean } = {}) {
  const db = await newDatabase();
  await at(db, '2026-11-02T09:00:00Z'); // a Monday
  for (const id of Object.values(USERS)) await db.query('insert into auth.users (id) values ($1)', [id]);
  await signIn(db, USERS.priya);
  const s = await rpc<{ space_id: string; member_id: string; partner_id: string; invite_code: string }>(
    db,
    `select public.create_space('Our Home', 'Europe/London', 'Priya', 'Daniel') as j`,
    [],
  );
  if (opts.partnerJoins !== false) {
    await signIn(db, USERS.daniel);
    await rpc(db, 'select public.join_space($1) as j', [s.invite_code]);
  }
  const add = async (who: 'me' | 'partner' | 'later', date: string, start: string | null) => {
    await signIn(db, USERS.priya);
    return rpc<{ id: string; version: number }>(
      db,
      `select row_to_json(x) as j from public.create_commitment($1,'Thing',$2,$3,null,null,null,$4) x`,
      [s.space_id, date, start, who],
    );
  };
  const track = (user: string, events: unknown[]) =>
    signIn(db, user).then(() => rpc<number>(db, 'select public.track_events($1) as j', [JSON.stringify(events)]));
  return { db, s, add, track };
}

describe('events from the app', () => {
  it('keeps only catalogued events and safe properties: no titles, names or addresses', async () => {
    const { db, track } = await couple();
    const kept = await track(USERS.priya, [
      { name: 'app_open', props: { push: 'granted', cold: true }, at: '2026-11-02T08:59:00Z', session: 'abc123', platform: 'ios' },
      { name: 'commitment_added', props: { entry_point: 'share_sheet', who: 'partner', title: 'dentist' } },
      { name: 'screen_viewed', props: { screen: 'Dentist at 3pm', view: 'week' } },
      { name: 'invite_shared', props: { channel: 'priya@example.com' } },
      { name: 'made_up_event', props: {} },
      'not an object',
    ]);
    expect(kept).toBe(4);
    const rows = await db.query<{ name: string; props: Record<string, unknown> }>(
      'select name, props from analytics.app_events order by id',
    );
    expect(rows.rows).toEqual([
      { name: 'app_open', props: { push: 'granted', cold: true } },
      { name: 'commitment_added', props: { entry_point: 'share_sheet', who: 'partner' } },
      { name: 'screen_viewed', props: { view: 'week' } },
      { name: 'invite_shared', props: {} },
    ]);
  });

  it('a person can turn usage data off, and the server then drops their events', async () => {
    const { db, track } = await couple();
    await signIn(db, USERS.priya);
    expect(await rpc(db, 'select public.usage_sharing() as j', [])).toBe(true);
    await rpc(db, 'select public.set_usage_sharing(false) as j', []);
    expect(await rpc(db, 'select public.usage_sharing() as j', [])).toBe(false);
    expect(await track(USERS.priya, [{ name: 'app_open', props: {} }])).toBe(0);
    expect(await track(USERS.daniel, [{ name: 'app_open', props: {} }])).toBe(1);
  });

  it('the app can send events but never read them back', async () => {
    const { db, track } = await couple();
    await track(USERS.priya, [{ name: 'app_open', props: {} }]);
    await db.exec('set role authenticated');
    try {
      await signIn(db, USERS.priya);
      await expect(db.query('select * from analytics.app_events')).rejects.toThrow(/permission denied/);
      await expect(db.query('select * from analytics.scorecard')).rejects.toThrow(/permission denied/);
      expect(await rpc(db, `select public.track_events('[{"name":"app_open"}]') as j`, [])).toBe(1);
    } finally {
      await db.exec('reset role');
    }
  });
});

describe('the state log', () => {
  it('records the owner, whether both know who has it, and which fields an edit changed', async () => {
    const { db, s, add } = await couple();
    const c = await add('partner', '2026-11-04', '10:00');
    await signIn(db, USERS.daniel);
    await rpc(db, 'select row_to_json(x) as j from public.got_it($1, $2) x', [c.id, c.version]);
    await signIn(db, USERS.priya);
    await rpc(db, `select row_to_json(x) as j from public.update_commitment($1, 2, 'Other', '2026-11-04', '10:00', null, 'Clinic', null) x`, [
      c.id,
    ]);
    const log = await db.query<{ kind: string; owner_id: string | null; covered: boolean; fields: string[] | null }>(
      'select kind, owner_id, covered, fields from public.commitment_events where commitment_id = $1 order by id',
      [c.id],
    );
    expect(log.rows).toEqual([
      { kind: 'created', owner_id: s.partner_id, covered: false, fields: null },
      { kind: 'assigned', owner_id: s.partner_id, covered: false, fields: null },
      { kind: 'got_it', owner_id: s.partner_id, covered: true, fields: null },
      { kind: 'edited', owner_id: s.partner_id, covered: true, fields: ['title', 'location'] },
    ]);
  });
});

describe('the numbers', () => {
  it('scorecard: ownership coverage, Got it guardrail, time to Got it', async () => {
    const { db, add } = await couple();
    const a = await add('partner', '2026-11-04', '10:00'); // Got it after 2h: covered
    await add('partner', '2026-11-04', '18:00'); // never Got it: not covered, guardrail
    await add('me', '2026-11-05', '12:00'); // volunteered: covered
    await add('later', '2026-11-05', null); // nobody: not covered
    await at(db, '2026-11-02T11:00:00Z');
    await signIn(db, USERS.daniel);
    await rpc(db, 'select row_to_json(x) as j from public.got_it($1, $2) x', [a.id, a.version]);

    await at(db, '2026-11-10T09:00:00Z');
    const card = await db.query<{ code: string; value: string | null; n: string }>('select code, value, n from analytics.scorecard');
    const get = (code: string) => card.rows.find((r) => r.code === code)!;
    expect(Number(get('ownership_coverage').value)).toBe(0.5);
    expect(Number(get('ownership_coverage').n)).toBe(4);
    expect(Number(get('no_got_it_at_due').value)).toBe(0.5);
    expect(Number(get('median_hours_to_got_it').value)).toBe(2);
    expect(card.rows.every((r) => r.code)).toBe(true);
  });

  it('households and summary: setup, who uses it, share of the load', async () => {
    const { db, s, add, track } = await couple();
    await add('partner', '2026-11-04', '10:00');
    await add('partner', '2026-11-05', '10:00');
    await add('me', '2026-11-06', '10:00');
    await track(USERS.priya, [{ name: 'app_open', props: {} }]);
    await track(USERS.daniel, [{ name: 'app_open', props: {} }]);

    const h = await db.query<Record<string, unknown>>('select * from analytics.households');
    expect(h.rows).toHaveLength(1);
    const row = h.rows[0];
    expect(row.space_id).toBe(s.space_id);
    expect(row.setup_stage).toBe('3. both joined');
    expect(row.who_uses_it).toBe('both partners');
    expect(row.assignments_made).toBe(2);
    // Priya did all the adding, assigning and volunteering; Daniel owns 2 of 3.
    expect(Number(row.partner_a_share_of_planning)).toBe(1);
    expect(Number(row.partner_b_share_of_owned)).toBe(0.67);

    const summary = await db.query<{ question: string; answer: string }>('select question, answer from analytics.summary');
    const ans = (q: string) => summary.rows.find((r) => r.question.startsWith(q))!.answer;
    expect(ans('1. Setup: both partners joined')).toBe('1');
    expect(ans('1. Setup: signed in but never made or joined a space')).toBe('1'); // the outsider
    expect(ans('5. Both partners using it')).toBe('1');
    expect(ans('6. Load: average share of planning')).toBe('100%');
  });

  it('a household where only one person uses it and still assigns', async () => {
    const { db, add, track } = await couple({ partnerJoins: false });
    await add('partner', '2026-11-04', '10:00');
    await track(USERS.priya, [{ name: 'invite_shared', props: { channel: 'link' } }]);
    const h = await db.query<{ setup_stage: string; who_uses_it: string }>('select setup_stage, who_uses_it from analytics.households');
    expect(h.rows).toEqual([{ setup_stage: '2. invite sent, partner not joined', who_uses_it: 'one person (partner not joined)' }]);
    const s = await db.query<{ question: string; answer: string; detail: string }>(
      `select * from analytics.summary where question like '5. One person using it (partner not joined)%'`,
    );
    expect(s.rows[0].answer).toBe('1');
    expect(s.rows[0].detail).toMatch(/^1 of them assigned/);
  });

  it('test spaces can be left out of every number', async () => {
    const { db, s } = await couple();
    await db.query('insert into analytics.excluded_spaces (space_id, note) values ($1, $2)', [s.space_id, 'my phone']);
    expect((await db.query('select * from analytics.households')).rows).toHaveLength(0);
  });
});
