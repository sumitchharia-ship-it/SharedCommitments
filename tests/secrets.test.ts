/** Secrets out of plain view: the scheduler's and Postmark's passwords live only in Vault. */
import type { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { basicPassword, bearerToken, passwordOk } from '../supabase/functions/_shared/secrets';
import { newDatabase } from './drivers';

// Stand-ins for Supabase Vault and pg_cron, which PGlite doesn't have.
const SUPABASE_STUBS = `
create schema vault;
create table vault.secrets (name text unique, secret text, description text);
create view vault.decrypted_secrets as select name, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(p_secret text, p_name text, p_description text) returns uuid
language sql as $$ insert into vault.secrets values (p_name, p_secret, p_description); select gen_random_uuid() $$;
create schema cron;
create table cron.job (jobname text primary key, schedule text, command text);
create function cron.schedule(p_name text, p_schedule text, p_command text) returns bigint
language sql as $$
  insert into cron.job values (p_name, p_schedule, p_command)
  on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command;
  select 1::bigint
$$;
`;

const URL_ = 'https://abcdefgh.supabase.co';

async function world() {
  const db = await newDatabase();
  await db.exec(SUPABASE_STUBS);
  return db;
}

const one = async <T>(db: PGlite, sql: string, params: unknown[] = []) =>
  (await db.query<{ j: T }>(sql, params)).rows[0].j;
const secrets = async (db: PGlite) =>
  Object.fromEntries(
    (await db.query<{ name: string; secret: string }>('select name, secret from vault.secrets')).rows.map((r) => [
      r.name,
      r.secret,
    ]),
  );

describe('scheduler and Postmark passwords', () => {
  it('setup makes random passwords in Vault and jobs that never contain them', async () => {
    const db = await world();
    expect(await one(db, 'select public.setup_teamhome_schedules($1) as j', [URL_])).toEqual({
      scheduled: ['deliver-notifications', 'inbound-email-sweep', 'calendar-sync'],
    });
    const s = await secrets(db);
    expect(Object.keys(s).sort()).toEqual(['teamhome_cron_secret', 'teamhome_inbound_secret']);
    expect(s.teamhome_cron_secret).toMatch(/^[0-9a-f]{64}$/);
    expect(s.teamhome_inbound_secret).not.toBe(s.teamhome_cron_secret);

    const jobs = (await db.query<{ jobname: string; schedule: string; command: string }>('select * from cron.job')).rows;
    expect(jobs).toHaveLength(3);
    for (const j of jobs) {
      expect(j.schedule).toBe('* * * * *');
      expect(j.command).not.toContain(s.teamhome_cron_secret);
      expect(j.command).not.toContain(s.teamhome_inbound_secret);
      expect(j.command).toContain("from vault.decrypted_secrets where name = 'teamhome_cron_secret'");
    }
    expect(jobs.map((j) => j.command.match(/'(https:[^']+)'/)?.[1]).sort()).toEqual([
      `${URL_}/functions/v1/calendar-sync`,
      `${URL_}/functions/v1/deliver-notifications`,
      `${URL_}/functions/v1/inbound-email?sweep=1`,
    ]);
  });

  it('running setup again keeps the same passwords', async () => {
    const db = await world();
    await one(db, 'select public.setup_teamhome_schedules($1) as j', [URL_]);
    const before = await secrets(db);
    await one(db, 'select public.setup_teamhome_schedules($1) as j', [`${URL_}/`]);
    expect(await secrets(db)).toEqual(before);
    expect((await db.query('select * from cron.job')).rows).toHaveLength(3);
  });

  it('turns away anything that is not a project URL', async () => {
    const db = await world();
    await expect(db.query("select public.setup_teamhome_schedules('http://evil.example') as j")).rejects.toThrow();
  });

  it('checks a password without ever handing it out', async () => {
    const db = await world();
    await one(db, 'select public.setup_teamhome_schedules($1) as j', [URL_]);
    const s = await secrets(db);
    const ok = (fn: string, v: unknown) => one<boolean>(db, `select public.${fn}($1) as j`, [v]);
    expect(await ok('cron_secret_ok', s.teamhome_cron_secret)).toBe(true);
    expect(await ok('cron_secret_ok', s.teamhome_inbound_secret)).toBe(false);
    expect(await ok('cron_secret_ok', 'guess')).toBe(false);
    expect(await ok('cron_secret_ok', null)).toBe(false);
    expect(await ok('inbound_secret_ok', s.teamhome_inbound_secret)).toBe(true);
  });

  it('with no password made yet, nothing gets in', async () => {
    const db = await world();
    expect(await one(db, "select public.cron_secret_ok('') as j")).toBe(false);
    expect(await one(db, "select public.inbound_secret_ok('anything') as j")).toBe(false);
  });

  it('the Postmark address carries its password, for pasting into Postmark once', async () => {
    const db = await world();
    const url = await one<string>(db, 'select public.postmark_webhook_url($1) as j', [URL_]);
    const s = await secrets(db);
    expect(url).toBe(`https://teamhome:${s.teamhome_inbound_secret}@abcdefgh.supabase.co/functions/v1/inbound-email`);
  });

  it('the app and signed-out callers can do none of this', async () => {
    const db = await world();
    await one(db, 'select public.setup_teamhome_schedules($1) as j', [URL_]);
    for (const role of ['anon', 'authenticated']) {
      await db.query(`set role ${role}`);
      for (const sql of [
        "select public.cron_secret_ok('x')",
        "select public.inbound_secret_ok('x')",
        `select public.setup_teamhome_schedules('${URL_}')`,
        `select public.postmark_webhook_url('${URL_}')`,
      ]) {
        await expect(db.query(sql)).rejects.toThrow(/permission denied/);
      }
      await db.query('reset role');
    }
    // The Edge Functions' role can check a password, but not read one or reschedule.
    await db.query('set role service_role');
    await expect(db.query("select public.cron_secret_ok('x')")).resolves.toBeTruthy();
    await expect(db.query(`select public.postmark_webhook_url('${URL_}')`)).rejects.toThrow(/permission denied/);
    await db.query('reset role');
  });
});

describe('Edge Function side', () => {
  const req = (auth?: string) => new Request('https://x.supabase.co/functions/v1/f', { headers: auth ? { authorization: auth } : {} });

  it('reads the password the scheduler or Postmark sent', () => {
    expect(bearerToken(req('Bearer abc123'))).toBe('abc123');
    expect(bearerToken(req('Bearer '))).toBeNull();
    expect(bearerToken(req('Basic abc'))).toBeNull();
    expect(bearerToken(req())).toBeNull();
    expect(basicPassword(req(`Basic ${btoa('teamhome:p4ss:word')}`))).toBe('p4ss:word');
    expect(basicPassword(req('Basic !!!'))).toBeNull();
    expect(basicPassword(req('Bearer abc'))).toBeNull();
  });

  it('only a yes from the database lets it in', async () => {
    const calls: unknown[] = [];
    const rpc = async (fn: string, args: Record<string, unknown>) => {
      calls.push([fn, args]);
      return args.p_secret === 'right';
    };
    expect(await passwordOk(rpc, 'cron_secret_ok', 'right')).toBe(true);
    expect(await passwordOk(rpc, 'cron_secret_ok', 'wrong')).toBe(false);
    expect(await passwordOk(rpc, 'cron_secret_ok', null)).toBe(false);
    expect(calls).toHaveLength(2); // no call without a password
    expect(await passwordOk(async () => { throw new Error('down'); }, 'inbound_secret_ok', 'right')).toBe(false);
    expect(await passwordOk(async () => 'true', 'inbound_secret_ok', 'right')).toBe(false);
  });
});
