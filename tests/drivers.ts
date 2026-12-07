/**
 * Two drivers for the same scenarios: the in-memory engine (demo mode) and
 * the real Postgres migration running in PGlite. Both must behave the same.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { CoupleStore, type OwnerChange } from '../src/domain/engine';
import type {
  Commitment,
  CommitmentEvent,
  CommitmentPatch,
  NewCommitment,
  NotificationKind,
} from '../src/domain/types';
import { rowToCommitment, rowToEvent, toDomainError, type CommitmentRow } from '../src/data/mapping';

export type Person = 'priya' | 'daniel';

export interface AsyncOps {
  create(input: NewCommitment): Promise<Commitment>;
  undoCreate(id: string): Promise<void>;
  setOwner(id: string, version: number, who: OwnerChange, overrideClash?: boolean): Promise<Commitment>;
  gotIt(id: string, version: number): Promise<Commitment>;
  cantDoIt(id: string, version: number, reason?: string | null): Promise<Commitment>;
  requestHandoff(id: string, version: number, reason?: string | null, overrideClash?: boolean): Promise<Commitment>;
  cancelHandoff(id: string, version: number): Promise<Commitment>;
  acceptHandoff(id: string, version: number): Promise<Commitment>;
  declineHandoff(id: string, version: number): Promise<Commitment>;
  update(id: string, version: number, patch: CommitmentPatch): Promise<Commitment>;
  remove(id: string, version: number): Promise<Commitment>;
  restore(id: string): Promise<Commitment>;
  setDone(id: string, version: number, done: boolean): Promise<Commitment>;
}

export interface SimpleNotice {
  to: Person;
  kind: NotificationKind;
  reason: string | null;
  commitmentId: string | null;
  deliverAfter: string;
}

export interface Driver {
  name: string;
  ids: Record<Person, string>;
  timezone: string;
  setNow(iso: string): Promise<void>;
  as(p: Person): AsyncOps;
  all(): Promise<Commitment[]>;
  get(id: string): Promise<Commitment | undefined>;
  notices(): Promise<SimpleNotice[]>;
  events(id: string): Promise<CommitmentEvent[]>;
  firstGotItAt(): Promise<string | null>;
  close(): Promise<void>;
}

export const TZ = 'Europe/London';

// ---------------------------------------------------------------------------

export async function engineDriver(startIso: string): Promise<Driver> {
  let now = new Date(startIso);
  const store = new CoupleStore(
    {
      space: { id: 'space1', name: "Priya & Daniel's Home", timezone: TZ, firstGotItAt: null },
      members: [
        { id: 'm_priya', spaceId: 'space1', displayName: 'Priya', joinedAt: startIso },
        { id: 'm_daniel', spaceId: 'space1', displayName: 'Daniel', joinedAt: startIso },
      ],
      commitments: [],
      events: [],
      outbox: [],
    },
    () => now,
  );
  const ids = { priya: 'm_priya', daniel: 'm_daniel' };
  const who = (id: string): Person => (id === ids.priya ? 'priya' : 'daniel');
  const wrap = (p: Person): AsyncOps => {
    const o = store.as(ids[p]);
    const a =
      <A extends unknown[], R>(f: (...args: A) => R) =>
      async (...args: A) =>
        f(...args);
    return {
      create: a(o.create),
      undoCreate: a(o.undoCreate),
      setOwner: a(o.setOwner),
      gotIt: a(o.gotIt),
      cantDoIt: a(o.cantDoIt),
      requestHandoff: a(o.requestHandoff),
      cancelHandoff: a(o.cancelHandoff),
      acceptHandoff: a(o.acceptHandoff),
      declineHandoff: a(o.declineHandoff),
      update: a(o.update),
      remove: a(o.remove),
      restore: a(o.restore),
      setDone: a(o.setDone),
    };
  };
  return {
    name: 'engine',
    ids,
    timezone: TZ,
    async setNow(iso) {
      now = new Date(iso);
    },
    as: wrap,
    async all() {
      return store.state.commitments.map((c) => ({ ...c }));
    },
    async get(id) {
      const c = store.get(id);
      return c ? { ...c } : undefined;
    },
    async notices() {
      return store.state.outbox.map((n) => ({
        to: who(n.recipientId),
        kind: n.kind,
        reason: n.reason,
        commitmentId: n.commitmentId,
        deliverAfter: n.deliverAfter,
      }));
    },
    async events(id) {
      return store.state.events.filter((e) => e.commitmentId === id);
    },
    async firstGotItAt() {
      return store.state.space.firstGotItAt;
    },
    async close() {},
  };
}

// ---------------------------------------------------------------------------

const MIGRATIONS = join(__dirname, '..', 'supabase', 'migrations');

/** Minimal stand-in for Supabase's auth schema and roles. */
const AUTH_STUB = `
create schema auth;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
`;

export async function newDatabase(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(AUTH_STUB);
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(join(MIGRATIONS, f), 'utf8'));
  }
  return db;
}

export const USERS = {
  priya: '00000000-0000-4000-8000-00000000000a',
  daniel: '00000000-0000-4000-8000-00000000000b',
  outsider: '00000000-0000-4000-8000-00000000000c',
};

export async function signIn(db: PGlite, userId: string | null) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [userId ?? '']);
}

export async function rpc<T = unknown>(db: PGlite, sql: string, params: unknown[]): Promise<T> {
  try {
    const res = await db.query<{ j: T }>(sql, params);
    return res.rows[0]?.j as T;
  } catch (e) {
    const err = e as { message?: string; detail?: string };
    const mapped = toDomainError(err);
    // Surface unexpected database errors as-is so tests show the real cause.
    if (mapped.code === 'invalid' && err.message !== 'invalid') throw e;
    throw mapped;
  }
}

export async function sqlDriver(startIso: string, opts: { danielJoins?: boolean } = {}): Promise<Driver> {
  const db = await newDatabase();
  await db.query(`select set_config('th.now', $1, false)`, [startIso]);
  for (const id of Object.values(USERS)) await db.query('insert into auth.users (id) values ($1)', [id]);
  await signIn(db, USERS.priya);
  const created = await rpc<{ space_id: string; member_id: string; partner_id: string; invite_code: string }>(
    db,
    `select public.create_space($1, $2, 'Priya', 'Daniel') as j`,
    ["Priya & Daniel's Home", TZ],
  );
  if (opts.danielJoins !== false) {
    await signIn(db, USERS.daniel);
    await rpc(db, 'select public.join_space($1) as j', [created.invite_code]);
  }
  const space = created.space_id;
  const ids = { priya: created.member_id, daniel: created.partner_id };
  const who = (id: string): Person => (id === ids.priya ? 'priya' : 'daniel');

  const one = async (p: Person, sql: string, params: unknown[]) => {
    await signIn(db, USERS[p]);
    const row = await rpc<CommitmentRow>(db, `select row_to_json(x) as j from ${sql} x`, params);
    return rowToCommitment(row);
  };

  const ops = (p: Person): AsyncOps => ({
    create: (i) =>
      one(p, 'public.create_commitment($1,$2,$3,$4,$5,$6,$7,$8,$9)', [
        space,
        i.title,
        i.date,
        i.startTime ?? null,
        i.endTime ?? null,
        i.location ?? null,
        i.note ?? null,
        i.who,
        i.overrideClash ?? false,
      ]),
    undoCreate: async (id) => {
      await signIn(db, USERS[p]);
      await rpc(db, 'select public.undo_create_commitment($1) as j', [id]);
    },
    setOwner: (id, v, w, o = false) => one(p, 'public.set_owner($1,$2,$3,$4)', [id, v, w, o]),
    gotIt: (id, v) => one(p, 'public.got_it($1,$2)', [id, v]),
    cantDoIt: (id, v, r = null) => one(p, 'public.cant_do_it($1,$2,$3)', [id, v, r]),
    requestHandoff: (id, v, r = null, o = false) => one(p, 'public.request_handoff($1,$2,$3,$4)', [id, v, r, o]),
    cancelHandoff: (id, v) => one(p, 'public.cancel_handoff($1,$2)', [id, v]),
    acceptHandoff: (id, v) => one(p, 'public.accept_handoff($1,$2)', [id, v]),
    declineHandoff: (id, v) => one(p, 'public.decline_handoff($1,$2)', [id, v]),
    update: async (id, v, patch) => {
      const cur = rowToCommitment(
        (await db.query<{ j: CommitmentRow }>('select row_to_json(c) as j from public.commitments c where id = $1', [id]))
          .rows[0].j,
      );
      const pick = <K extends keyof CommitmentPatch>(k: K) => (patch[k] !== undefined ? patch[k] : cur[k]);
      return one(p, 'public.update_commitment($1,$2,$3,$4,$5,$6,$7,$8)', [
        id,
        v,
        pick('title'),
        pick('date'),
        pick('startTime'),
        pick('endTime'),
        pick('location'),
        pick('note'),
      ]);
    },
    remove: (id, v) => one(p, 'public.delete_commitment($1,$2)', [id, v]),
    restore: (id) => one(p, 'public.restore_commitment($1)', [id]),
    setDone: (id, v, d) => one(p, 'public.set_done($1,$2,$3)', [id, v, d]),
  });

  return {
    name: 'postgres',
    ids,
    timezone: TZ,
    async setNow(iso) {
      await db.query(`select set_config('th.now', $1, false)`, [iso]);
    },
    as: ops,
    async all() {
      const r = await db.query<{ j: CommitmentRow }>('select row_to_json(c) as j from public.commitments c');
      return r.rows.map((x) => rowToCommitment(x.j));
    },
    async get(id) {
      const r = await db.query<{ j: CommitmentRow }>('select row_to_json(c) as j from public.commitments c where id = $1', [
        id,
      ]);
      return r.rows[0] ? rowToCommitment(r.rows[0].j) : undefined;
    },
    async notices() {
      const r = await db.query<{
        recipient_id: string;
        kind: NotificationKind;
        reason: string | null;
        commitment_id: string | null;
        deliver_after: Date;
      }>('select * from public.notification_outbox where commitment_id is not null order by id');
      return r.rows.map((n) => ({
        to: who(n.recipient_id),
        kind: n.kind,
        reason: n.reason,
        commitmentId: n.commitment_id,
        deliverAfter: new Date(n.deliver_after).toISOString(),
      }));
    },
    async events(id) {
      const r = await db.query<{ j: Parameters<typeof rowToEvent>[0] }>(
        'select row_to_json(e) as j from public.commitment_events e where commitment_id = $1 order by id',
        [id],
      );
      return r.rows.map((x) => rowToEvent(x.j));
    },
    async firstGotItAt() {
      const r = await db.query<{ t: Date | null }>('select first_got_it_at as t from public.spaces');
      return r.rows[0].t ? new Date(r.rows[0].t).toISOString() : null;
    },
    async close() {
      await db.close();
    },
  };
}
