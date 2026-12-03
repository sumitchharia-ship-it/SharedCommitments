/**
 * End to end: the delivery worker against the real migrations (PGlite), with
 * fake Expo push and email senders.
 */
import type { PGlite } from '@electric-sql/pglite';
import { beforeEach, describe, expect, it } from 'vitest';
import { runDelivery, type EmailMessage, type ExpoMessage, type ExpoTicket } from '../supabase/functions/_shared/worker';
import { newDatabase, rpc, signIn, USERS } from './drivers';

const TOKEN_D = 'ExponentPushToken[daniel-phone-1]';
const TOKEN_P = 'ExponentPushToken[priya-phone-1]';

interface World {
  db: PGlite;
  space: string;
  code: string;
  pushes: ExpoMessage[];
  emails: EmailMessage[];
  pushResult: (m: ExpoMessage) => ExpoTicket;
  setNow(iso: string): Promise<void>;
  as(u: keyof typeof USERS): Promise<void>;
  run(): Promise<Awaited<ReturnType<typeof runDelivery>>>;
  create(who: 'me' | 'partner' | 'later', date: string, start?: string | null, title?: string): Promise<{ id: string; version: number }>;
  outbox(): Promise<{ kind: string; status: string; recipient: string }[]>;
}

async function world(opts: { danielJoins?: boolean } = {}): Promise<World> {
  const db = await newDatabase();
  const w: World = {
    db,
    space: '',
    code: '',
    pushes: [],
    emails: [],
    pushResult: () => ({ status: 'ok', id: 'x' }),
    async setNow(iso) {
      await db.query(`select set_config('th.now', $1, false)`, [iso]);
    },
    async as(u) {
      await signIn(db, USERS[u]);
    },
    async run() {
      return runDelivery({
        async rpc(fn, args = {}) {
          const keys = Object.keys(args);
          const sql = `select public.${fn}(${keys
            .map((k, i) => `${k} => $${i + 1}${typeof args[k] === 'object' ? '::json' : ''}`)
            .join(', ')}) as j`;
          const res = await db.query<{ j: unknown }>(
            sql,
            keys.map((k) => (typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k])),
          );
          return res.rows[0]?.j as never;
        },
        async sendPush(ms) {
          w.pushes.push(...ms);
          return ms.map((m) => w.pushResult(m));
        },
        async sendEmail(m) {
          w.emails.push(m);
        },
        appLink: (id) => `teamhome://commitment/${id}`,
      });
    },
    async create(who, date, start = null, title = 'Dentist') {
      const r = await rpc<{ id: string; version: number }>(
        db,
        `select row_to_json(x) as j from public.create_commitment($1,$2,$3,$4,null,null,null,$5) x`,
        [w.space, title, date, start, who],
      );
      return r;
    },
    async outbox() {
      const r = await db.query<{ kind: string; status: string; recipient: string }>(
        `select o.kind, o.status, m.display_name as recipient from public.notification_outbox o
           join public.space_members m on m.id = o.recipient_id order by o.id`,
      );
      return r.rows;
    },
  };
  await w.setNow('2026-11-10T12:00:00Z'); // Tue 12:00 in London
  await db.query(`insert into auth.users (id, email) values ($1, 'priya@example.com'), ($2, 'daniel@example.com'), ($3, null)`, [
    USERS.priya,
    USERS.daniel,
    USERS.outsider,
  ]);
  await w.as('priya');
  const s = await rpc<{ space_id: string; invite_code: string }>(
    db,
    `select public.create_space('Our Home', 'Europe/London', 'Priya', 'Daniel') as j`,
    [],
  );
  w.space = s.space_id;
  w.code = s.invite_code;
  if (opts.danielJoins !== false) {
    await w.as('daniel');
    await rpc(db, 'select public.join_space($1) as j', [s.invite_code]);
    await rpc(db, 'select public.register_push_device($1, $2) as j', [TOKEN_D, 'ios']);
    await w.as('priya');
  }
  return w;
}

describe('delivery worker', () => {
  let w: World;
  beforeEach(async () => {
    w = await world();
  });

  it('sends an assignment once the Undo window has passed, as one push with actions', async () => {
    await w.create('partner', '2026-11-14', '10:00');
    await w.run();
    expect(w.pushes).toEqual([]); // still inside the 6-second Undo window

    await w.setNow('2026-11-10T12:00:10Z');
    const summary = await w.run();
    expect(summary.pushes).toBe(1);
    expect(w.pushes).toHaveLength(1);
    expect(w.pushes[0]).toMatchObject({
      to: TOKEN_D,
      title: 'Priya assigned you: Dentist, Sat 10:00',
      categoryId: 'assignment',
      sound: 'default',
    });
    // partner_joined went to Priya earlier, but she has no phone registered: email.
    expect(w.emails.map((e) => [e.to, e.subject])).toEqual([['priya@example.com', 'Daniel joined Our Home']]);
    const ob = await w.outbox();
    expect(ob.filter((o) => o.kind === 'assigned')).toEqual([{ kind: 'assigned', status: 'sent', recipient: 'Daniel' }]);

    await w.setNow('2026-11-10T12:05:00Z');
    await w.run();
    expect(w.pushes).toHaveLength(1); // never twice
  });

  it('Undo means the partner is never told', async () => {
    const c = await w.create('partner', '2026-11-14', '10:00');
    await rpc(w.db, 'select public.undo_create_commitment($1) as j', [c.id]);
    await w.setNow('2026-11-10T12:01:00Z');
    await w.run();
    expect(w.pushes).toEqual([]);
  });

  it('emails while push is off, and tells the person once when push takes over', async () => {
    await w.create('later', '2026-11-20');
    await w.as('daniel');
    const c = await w.create('partner', '2026-11-21', '09:00', 'Vet');
    await w.setNow('2026-11-10T12:01:00Z');
    await w.run();
    expect(w.emails.map((e) => e.subject)).toContain('Daniel assigned you: Vet, Sat 21 Nov 09:00');
    const mail = w.emails.find((e) => e.subject.includes('Vet'))!;
    expect(mail.to).toBe('priya@example.com');
    expect(mail.text).toContain(`teamhome://commitment/${c.id}`);

    await w.as('priya');
    const first = await rpc<{ explain_email_switch: boolean }>(w.db, 'select public.register_push_device($1,$2) as j', [TOKEN_P, 'android']);
    const again = await rpc<{ explain_email_switch: boolean }>(w.db, 'select public.register_push_device($1,$2) as j', [TOKEN_P, 'android']);
    expect([first.explain_email_switch, again.explain_email_switch]).toEqual([true, false]);
  });

  it('holds notices in quiet hours and sends them when they end', async () => {
    await w.setNow('2026-11-10T23:00:00Z');
    await w.create('partner', '2026-11-14', '10:00');
    await w.setNow('2026-11-10T23:01:00Z');
    await w.run();
    expect(w.pushes).toEqual([]);
    await w.setNow('2026-11-11T06:59:00Z');
    await w.run();
    expect(w.pushes).toEqual([]);
    await w.setNow('2026-11-11T07:00:30Z');
    await w.run();
    expect(w.pushes.map((p) => p.title)).toEqual(['Priya assigned you: Dentist, Sat 10:00']);
  });

  it('forgets a phone Expo no longer knows, and retries the notice later', async () => {
    w.pushResult = () => ({ status: 'error', message: 'not registered', details: { error: 'DeviceNotRegistered' } });
    await w.create('partner', '2026-11-14', '10:00');
    await w.setNow('2026-11-10T12:00:10Z');
    const s = await w.run();
    expect(s.failed).toBe(1);
    const devices = await w.db.query('select * from public.push_devices');
    expect(devices.rows).toHaveLength(0);
    const ob = await w.db.query<{ status: string; attempts: number }>(
      `select status, attempts from public.notification_outbox where kind = 'assigned'`,
    );
    expect(ob.rows[0]).toMatchObject({ status: 'pending', attempts: 1 });
    // Next run: no phone left, so it falls back to email.
    await w.setNow('2026-11-10T12:02:00Z');
    await w.run();
    expect(w.emails.map((e) => e.subject)).toContain('Priya assigned you: Dentist, Sat 10:00');
  });

  it('reminds once 24 hours before when Got it is still missing', async () => {
    await w.create('partner', '2026-11-12', '10:00');
    await w.setNow('2026-11-10T12:00:10Z');
    await w.run();
    expect(w.pushes).toHaveLength(1);

    await w.setNow('2026-11-11T10:30:00Z'); // 23.5h before
    const s = await w.run();
    expect(s.reminders).toBe(1);
    expect(w.pushes.at(-1)).toMatchObject({ title: 'Coming up: Dentist, Tomorrow 10:00', categoryId: 'assignment_today' });

    await w.setNow('2026-11-11T11:30:00Z');
    expect((await w.run()).reminders).toBe(0);
    expect(w.pushes).toHaveLength(2);
  });

  it('no reminder once Got it is tapped', async () => {
    const c = await w.create('partner', '2026-11-12', '10:00');
    await w.as('daniel');
    await rpc(w.db, 'select row_to_json(x) as j from public.got_it($1, $2) x', [c.id, c.version]);
    await w.setNow('2026-11-11T10:30:00Z');
    expect((await w.run()).reminders).toBe(0);
  });

  it('nudges both once about 48 hours before when nobody has it, but not whoever just added it', async () => {
    await w.create('later', '2026-11-12', '09:00', 'School trip form');
    await w.setNow('2026-11-10T12:30:00Z');
    const s = await w.run();
    expect(s.reminders).toBe(1); // only Daniel: Priya added it 30 minutes ago
    expect(w.pushes.map((p) => [p.to, p.title, p.categoryId])).toEqual([
      [TOKEN_D, 'Still not decided: School trip form, Thu 09:00', 'not_decided'],
    ]);
    await w.setNow('2026-11-10T14:00:00Z');
    expect((await w.run()).reminders).toBe(0);
  });

  it('caps the day at 5 notices plus one summary; the rest wait in Needs action', async () => {
    for (let i = 0; i < 8; i++) {
      await w.create('partner', '2026-11-20', `${10 + i}:00`, `Thing ${i}`);
      await w.setNow(`2026-11-10T${12 + i}:00:10Z`); // an hour apart: no batching
      await w.run();
    }
    const titles = w.pushes.map((p) => p.title);
    expect(titles).toHaveLength(6);
    expect(titles.at(-1)).toBe('1 more thing from Priya today');
    // The 6th, 7th and 8th only appear in Needs action; the 6th triggered the summary.
    expect((await w.outbox()).filter((o) => o.status === 'capped')).toHaveLength(3);
  });

  it('batches assignments made close together', async () => {
    await w.create('partner', '2026-11-14', '10:00', 'Dentist');
    await w.setNow('2026-11-10T12:00:10Z');
    await w.run();
    await w.create('partner', '2026-11-15', '10:00', 'Vet');
    await w.create('partner', '2026-11-16', null, 'Form');
    await w.setNow('2026-11-10T12:01:00Z');
    await w.run();
    expect(w.pushes).toHaveLength(1); // held for the window
    await w.setNow('2026-11-10T12:10:30Z');
    await w.run();
    expect(w.pushes.map((p) => p.title)).toEqual(['Priya assigned you: Dentist, Sat 10:00', 'Priya assigned you 2 commitments']);
  });
});

describe('before the partner joins', () => {
  it('holds assignments and delivers them batched after joining', async () => {
    const w = await world({ danielJoins: false });
    await w.create('partner', '2026-11-14', '10:00', 'Dentist');
    await w.create('partner', '2026-11-15', '11:00', 'Vet');
    await w.setNow('2026-11-10T12:01:00Z');
    await w.run();
    expect(w.pushes).toEqual([]);

    await w.as('daniel');
    await rpc(w.db, 'select public.join_space($1) as j', [w.code]);
    await rpc(w.db, 'select public.register_push_device($1, $2) as j', [TOKEN_D, 'ios']);
    await w.setNow('2026-11-10T12:07:00Z');
    await w.run();
    expect(w.pushes.map((p) => p.title)).toEqual(['Priya assigned you 2 commitments']);
  });
});

describe('notification settings', () => {
  it('reads and changes your own settings only', async () => {
    const w = await world();
    await w.as('daniel');
    const s = await rpc<Record<string, unknown>>(w.db, 'select public.my_notification_settings() as j', []);
    expect(s).toMatchObject({ hide_titles: false, email_updates: 'auto', quiet_start: '22:00', quiet_end: '07:00', has_device: true });
    const t = await rpc<Record<string, unknown>>(
      w.db,
      `select public.set_notification_settings(p_hide_titles => true, p_email_updates => 'on') as j`,
      [],
    );
    expect(t).toMatchObject({ hide_titles: true, email_updates: 'on' });
    const p = await rpc<Record<string, unknown>>(w.db, `select public.record_push_prompt('denied') as j`, []);
    expect(p).toMatchObject({ push_prompt_count: 1, push_status: 'denied' });
    await w.as('priya');
    const mine = await rpc<Record<string, unknown>>(w.db, 'select public.my_notification_settings() as j', []);
    expect(mine).toMatchObject({ hide_titles: false });
  });

  it('hidden titles reach the lock screen hidden', async () => {
    const w = await world();
    await w.as('daniel');
    await rpc(w.db, `select public.set_notification_settings(p_hide_titles => true) as j`, []);
    await w.as('priya');
    await w.create('partner', '2026-11-14', '10:00');
    await w.setNow('2026-11-10T12:00:10Z');
    await w.run();
    expect(w.pushes.map((p) => p.title)).toEqual(['Priya assigned you a commitment']);
  });
});
