/** Invite links (FR9): what someone sees after tapping a link, before signing in. */
import { describe, expect, it } from 'vitest';
import { newDatabase, rpc, signIn, USERS } from './drivers';

async function setup() {
  const db = await newDatabase();
  await db.query(`select set_config('th.now', '2026-11-10T09:00:00Z', false)`);
  for (const id of Object.values(USERS)) await db.query('insert into auth.users (id) values ($1)', [id]);
  await signIn(db, USERS.priya);
  const s = await rpc<{ space_id: string; invite_code: string }>(
    db,
    `select public.create_space('Priya & Daniel''s Home', 'Europe/London', 'Priya', 'Daniel') as j`,
    [],
  );
  return { db, s };
}

const preview = (db: Awaited<ReturnType<typeof setup>>['db'], code: string) =>
  rpc<Record<string, unknown>>(db, 'select public.invite_preview($1) as j', [code]);

describe('invite preview', () => {
  it('shows who invited whom, before sign-in', async () => {
    const { db, s } = await setup();
    await signIn(db, null);
    await db.query('set role anon');
    expect(await preview(db, s.invite_code.toLowerCase())).toEqual({
      valid: true,
      inviter_name: 'Priya',
      invitee_name: 'Daniel',
      space_name: "Priya & Daniel's Home",
    });
    await db.query('reset role');
  });

  it('says nothing about codes that no longer work', async () => {
    const { db, s } = await setup();
    expect(await preview(db, 'ZZZZZZZZ')).toEqual({ valid: false });
    expect(await preview(db, '')).toEqual({ valid: false });

    // Used
    await signIn(db, USERS.daniel);
    await rpc(db, 'select public.join_space($1) as j', [s.invite_code]);
    expect(await preview(db, s.invite_code)).toEqual({ valid: false });
  });

  it('expired or replaced codes are not shown', async () => {
    const { db, s } = await setup();
    const fresh = await rpc<string>(db, 'select public.create_invite($1) as j', [s.space_id]);
    expect(await preview(db, s.invite_code)).toEqual({ valid: false });
    expect((await preview(db, fresh)).valid).toBe(true);
    await db.query(`select set_config('th.now', '2026-11-18T09:00:00Z', false)`);
    expect(await preview(db, fresh)).toEqual({ valid: false });
  });

  it('stops guessing: after 20 wrong codes from one address it answers nothing', async () => {
    const { db, s } = await setup();
    await signIn(db, null);
    await db.query(`select set_config('request.headers', '{"x-forwarded-for": "203.0.113.9"}', false)`);
    await db.query('set role anon');
    for (let i = 0; i < 20; i++) expect(await preview(db, `ZZZZZZ${String.fromCharCode(65 + i)}A`)).toEqual({ valid: false });
    // Even a working code gets no answer now; joining with it still works.
    expect(await preview(db, s.invite_code)).toEqual({ valid: false, limited: true });
    // Someone else is not affected.
    await db.query(`select set_config('request.headers', '{"x-forwarded-for": "198.51.100.7"}', false)`);
    expect((await preview(db, s.invite_code)).valid).toBe(true);
    await db.query('reset role');
    // The misses table can't be read or written by the app.
    await db.query('set role authenticated');
    await expect(db.query('select * from th_private.invite_misses')).rejects.toThrow();
    await db.query('reset role');
  });

  it('a working code never counts as a miss', async () => {
    const { db, s } = await setup();
    for (let i = 0; i < 30; i++) expect((await preview(db, s.invite_code)).valid).toBe(true);
    const n = await db.query<{ n: number }>('select count(*)::int as n from th_private.invite_misses');
    expect(n.rows[0].n).toBe(0);
  });
});
