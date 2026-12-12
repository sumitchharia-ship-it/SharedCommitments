/** Database-only checks: joining a space (FR9) and row level security. */
import { describe, expect, it } from 'vitest';
import { newDatabase, rpc, signIn, USERS } from './drivers';
import { DomainError } from '../src/domain/types';

async function setup() {
  const db = await newDatabase();
  await db.query(`select set_config('th.now', '2026-11-10T09:00:00Z', false)`);
  for (const id of Object.values(USERS)) await db.query('insert into auth.users (id) values ($1)', [id]);
  await signIn(db, USERS.priya);
  const s = await rpc<{ space_id: string; member_id: string; partner_id: string; invite_code: string }>(
    db,
    `select public.create_space('Our Home', 'Europe/London', 'Priya', 'Daniel') as j`,
    [],
  );
  return { db, s };
}

async function code(p: Promise<unknown>) {
  try {
    await p;
    return 'ok';
  } catch (e) {
    if (e instanceof DomainError) return e.code;
    throw e;
  }
}

describe('joining a space (FR9)', () => {
  it('assignments made before the partner joins are waiting for them', async () => {
    const { db, s } = await setup();
    expect(s.invite_code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    await rpc(db, `select row_to_json(x) as j from public.create_commitment($1,'Dentist','2026-11-14',null,null,null,null,'partner') x`, [
      s.space_id,
    ]);
    await signIn(db, USERS.daniel);
    const joined = await rpc<{ member_id: string }>(db, 'select public.join_space($1, $2) as j', [
      s.invite_code.toLowerCase(),
      'Dan',
    ]);
    expect(joined.member_id).toBe(s.partner_id);
    const mine = await db.query<{ owner_id: string }>('select owner_id from public.commitments');
    expect(mine.rows[0].owner_id).toBe(s.partner_id);
    const name = await db.query<{ display_name: string }>('select display_name from public.space_members where id = $1', [
      s.partner_id,
    ]);
    expect(name.rows[0].display_name).toBe('Dan');
    const n = await db.query<{ kind: string; recipient_id: string }>(
      `select kind, recipient_id from public.notification_outbox where kind = 'partner_joined'`,
    );
    expect(n.rows).toEqual([{ kind: 'partner_joined', recipient_id: s.member_id }]);
  });

  it('codes are single use, expire after 7 days and can be replaced', async () => {
    const { db, s } = await setup();
    // A code that doesn't work is answered (not raised), so the miss can be counted.
    const join = (c: string) => rpc<{ error?: string }>(db, 'select public.join_space($1) as j', [c]);
    await signIn(db, USERS.outsider);
    expect(await join('ZZZZZZZZ')).toEqual({ error: 'invite_invalid' });

    await signIn(db, USERS.priya);
    const fresh = await rpc<string>(db, 'select public.create_invite($1) as j', [s.space_id]);
    await signIn(db, USERS.daniel);
    expect(await join(s.invite_code)).toEqual({ error: 'invite_invalid' });

    await db.query(`select set_config('th.now', '2026-11-18T09:00:00Z', false)`);
    expect(await join(fresh)).toEqual({ error: 'invite_invalid' });
  });

  it('codes are 8 characters, unpredictable, and can be typed with spaces or dashes', async () => {
    const { db, s } = await setup();
    await signIn(db, USERS.priya);
    const codes = new Set<string>();
    for (let i = 0; i < 40; i++) codes.add(await rpc<string>(db, 'select public.create_invite($1) as j', [s.space_id]));
    expect(codes.size).toBe(40);
    for (const c of codes) expect(c).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    const last = [...codes].pop()!;
    await signIn(db, USERS.daniel);
    const typed = `${last.slice(0, 4).toLowerCase()}-${last.slice(4)} `;
    expect((await rpc<{ member_id: string }>(db, 'select public.join_space($1) as j', [typed])).member_id).toBe(
      s.partner_id,
    );
  });

  it('codes made before the change still work until they expire', async () => {
    const { db, s } = await setup();
    await db.query(`update public.invites set code = 'K7Q2MF' where code = $1`, [s.invite_code]);
    await signIn(db, USERS.daniel);
    expect((await rpc<{ member_id: string }>(db, 'select public.join_space($1) as j', ['K7Q2MF'])).member_id).toBe(
      s.partner_id,
    );
  });

  it('stops someone guessing: 10 wrong codes an hour per account, 20 per 10 minutes per address', async () => {
    const { db, s } = await setup();
    const join = (c: string) => rpc<{ error?: string }>(db, 'select public.join_space($1) as j', [c]);
    await signIn(db, USERS.outsider);
    for (let i = 0; i < 10; i++) expect(await join(`ZZZZZZ${String.fromCharCode(65 + i)}A`)).toEqual({ error: 'invite_invalid' });
    // Even the right code is refused now.
    expect(await code(join(s.invite_code))).toBe('too_many_tries');
    // An hour later it works again.
    await db.query(`select set_config('th.now', '2026-11-10T10:01:00Z', false)`);
    await signIn(db, USERS.daniel);
    expect((await join(s.invite_code)) as unknown).toMatchObject({ member_id: s.partner_id });

    // Many accounts from one address.
    const { db: db2, s: s2 } = await setup();
    await db2.query(`select set_config('request.headers', '{"x-forwarded-for": "203.0.113.9, 10.0.0.1"}', false)`);
    const join2 = (c: string) => rpc<{ error?: string }>(db2, 'select public.join_space($1) as j', [c]);
    for (let i = 0; i < 20; i++) {
      await db2.query('insert into th_private.invite_misses (key, at) values ($1, $2)', [
        `ip:203.0.113.9`,
        '2026-11-10T08:59:00Z',
      ]);
    }
    await signIn(db2, USERS.daniel);
    expect(await code(join2(s2.invite_code))).toBe('too_many_tries');
  });

  it('a space holds two people and a person is in one space', async () => {
    const { db, s } = await setup();
    await signIn(db, USERS.daniel);
    await rpc(db, 'select public.join_space($1) as j', [s.invite_code]);
    await signIn(db, USERS.priya);
    expect(await code(rpc(db, 'select public.create_invite($1) as j', [s.space_id]))).toBe('space_full');
    expect(
      await code(rpc(db, `select public.create_space('Again', 'Europe/London', 'P', 'Q') as j`, [])),
    ).toBe('in_other_space');
  });
});

describe('row level security', () => {
  it('members read their own space; outsiders read nothing; nobody writes tables directly', async () => {
    const { db, s } = await setup();
    await rpc(db, `select row_to_json(x) as j from public.create_commitment($1,'Dentist','2026-11-14',null,null,null,null,'me') x`, [
      s.space_id,
    ]);
    await db.exec('set role authenticated');
    try {
      await signIn(db, USERS.priya);
      expect((await db.query('select id from public.commitments')).rows).toHaveLength(1);
      expect((await db.query('select id from public.commitment_events')).rows).toHaveLength(2);

      await signIn(db, USERS.outsider);
      expect((await db.query('select id from public.commitments')).rows).toHaveLength(0);
      expect((await db.query('select id from public.space_members')).rows).toHaveLength(0);
      expect(await code(rpc(db, `select public.got_it(id, version) as j from public.commitments`, []))).toBe('ok');

      await signIn(db, USERS.priya);
      await expect(db.query(`update public.commitments set owner_id = null`)).rejects.toThrow(/permission denied/);
      await expect(db.query(`delete from public.commitments`)).rejects.toThrow(/permission denied/);
      // Outsider calling a transition on someone else's commitment gets not_found.
      const id = (await db.query<{ id: string }>('select id from public.commitments')).rows[0].id;
      await signIn(db, USERS.outsider);
      expect(await code(rpc(db, 'select public.set_done($1, 1, true) as j', [id]))).toBe('not_found');
    } finally {
      await db.exec('reset role');
    }
  });
});
