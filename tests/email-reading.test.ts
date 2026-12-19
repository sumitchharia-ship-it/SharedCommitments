/** Reading forwarded emails (FR12): calendar invitations, the AI's answer, owner lines, and the whole intake. */
import type { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import {
  gmailAutoForwarder,
  gmailConfirmationCode,
  normalizeAiEvents,
  ownerHint,
  parseIcs,
  tokenFromAddress,
  userPrompt,
  type AiAnswer,
  type EmailContext,
} from '../supabase/functions/_shared/extract';
import { eventsFrom, readWaiting, receiveEmail, type InboundDeps, type ReceivedEmail } from '../supabase/functions/_shared/inbound';
import { newDatabase, rpc, signIn, USERS } from './drivers';

const CTX: EmailContext = {
  myName: 'Priya',
  partnerName: 'Daniel',
  timezone: 'Europe/London',
  today: '2026-11-10',
  nowTime: '09:00',
};

describe('addresses', () => {
  it('finds the token in a forwarding address', () => {
    expect(tokenFromAddress('priya-7k2fq9x3@in.teamhome.app')).toBe('7k2fq9x3');
    expect(tokenFromAddress('Priya <PRIYA-7K2FQ9X3@in.teamhome.app>')).toBe('7k2fq9x3');
    expect(tokenFromAddress('mary-jane-7k2fq9x3+school@in.teamhome.app')).toBe('7k2fq9x3');
    expect(tokenFromAddress('hello@in.teamhome.app')).toBeNull();
  });

  it("finds the token after the plus on the mail provider's shared address (no domain of our own)", () => {
    const hash = '451d9b70cf9364d23ff6f9d51d870251';
    expect(tokenFromAddress(`${hash}+sumit-7k2fq9x3@inbound.postmarkapp.com`)).toBe('7k2fq9x3');
    expect(tokenFromAddress(`${hash}+7K2FQ9X3@inbound.postmarkapp.com`)).toBe('7k2fq9x3');
    expect(tokenFromAddress(`${hash}@inbound.postmarkapp.com`)).toBeNull();
    expect(tokenFromAddress(`${hash}+hello@inbound.postmarkapp.com`)).toBeNull();
  });

  it("shows Gmail's forwarding confirmation code", () => {
    expect(
      gmailConfirmationCode({
        from: 'Gmail Team <forwarding-noreply@google.com>',
        subject: '(#123456789) Gmail Forwarding Confirmation',
        text: 'Confirmation code: 123456789\nTo allow ...',
      }),
    ).toBe('123456789');
    expect(gmailConfirmationCode({ from: 'school@x.org', subject: '', text: 'Confirmation code: 123456' })).toBeNull();
  });
});

describe('automatic forwarding (Gmail filters)', () => {
  const spf = (envelope: string, result = 'Pass') => ({
    Name: 'Received-SPF',
    Value: `${result} (sender SPF authorized) identity=mailfrom; client-ip=209.85.1.1; envelope-from="${envelope}"; receiver=in.teamhome.app`,
  });
  const xff = { Name: 'X-Forwarded-For', Value: 'priya@gmail.com priya-abcdefgh@in.teamhome.app' };
  const caf = 'priya+caf_=priya-abcdefgh=in.teamhome.app@gmail.com';

  it('finds the Gmail account that forwarded it', () => {
    expect(gmailAutoForwarder([spf(caf), xff])).toBe('priya@gmail.com');
    // Dots don't matter in a gmail.com address.
    expect(
      gmailAutoForwarder([spf('pri.ya+caf_=x=in.teamhome.app@gmail.com'), { ...xff, Value: 'Pri.ya@gmail.com x@y.z' }]),
    ).toBe('pri.ya@gmail.com');
    // Google Workspace accounts too.
    expect(
      gmailAutoForwarder([spf('dan+caf_=x=in.teamhome.app@acme.org'), { ...xff, Value: 'dan@acme.org x@y.z' }]),
    ).toBe('dan@acme.org');
  });

  it('ignores a forwarding line the sender wrote themselves', () => {
    // Not sent from that account's forwarding address.
    expect(gmailAutoForwarder([spf('bounce@evil.example'), xff])).toBeNull();
    // Sent from another account's forwarding address.
    expect(gmailAutoForwarder([spf('mallory+caf_=x=in.teamhome.app@gmail.com'), xff])).toBeNull();
    // Our provider's SPF check (the top line) didn't pass; a passing line further down was written by the sender.
    expect(gmailAutoForwarder([spf(caf, 'Fail'), xff, spf(caf)])).toBeNull();
    // No forwarding line, or no SPF line.
    expect(gmailAutoForwarder([spf(caf)])).toBeNull();
    expect(gmailAutoForwarder([xff])).toBeNull();
  });

  it('tells the AI there is no note from the forwarder', () => {
    const email = { from: 'office@school.org', to: [], subject: 'Trip', text: 'Trip on 20 Nov', calendars: [] };
    expect(userPrompt({ ...email, autoForwarded: true }, CTX)).toContain('forwarded automatically');
    expect(userPrompt(email, CTX)).not.toContain('forwarded automatically');
  });
});

describe('owner typed above the forwarded email', () => {
  const fwd = (note: string) =>
    `${note}\n\n---------- Forwarded message ---------\nFrom: School <office@school.org>\nTrip on Friday`;
  it('reads me, the partner, or nothing', () => {
    expect(ownerHint(fwd('Daniel'), CTX)).toBe('partner');
    expect(ownerHint(fwd('assign to daniel please'), CTX)).toBe('partner');
    expect(ownerHint(fwd('me'), CTX)).toBe('me');
    expect(ownerHint(fwd("I'll do this one - me"), CTX)).toBe('me');
    expect(ownerHint(fwd('Grandma'), CTX)).toBeNull();
    expect(ownerHint(fwd('me or Daniel?'), CTX)).toBeNull();
    // A word check would flip these, so the AI reads them instead.
    expect(ownerHint(fwd('Not me this time!'), CTX)).toBeNull();
    expect(ownerHint(fwd("Can't do this one, Daniel?"), CTX)).toBeNull();
    expect(ownerHint(fwd('not Daniel'), CTX)).toBeNull();
    expect(ownerHint('From: School\nDaniel should go', CTX)).toBeNull(); // no note of the forwarder's own
    expect(ownerHint('Begin forwarded message:\n\nFrom: x', CTX)).toBeNull();
  });

  const two = (owners: [string, string], owner_instruction = 'unclear'): AiAnswer => ({
    owner_instruction,
    events: owners.map((owner, i) => ({
      title: i ? 'Pick up from sleepover' : 'Drop off at sleepover', date: `2026-11-2${7 + i}`, start_time: '10:00',
      end_time: null, location: null, details: null, owner, unsure: [],
    })),
  });
  const read = (answer: AiAnswer, text: string) =>
    eventsFrom(
      { rpc: async () => { throw new Error('no database'); }, readWithAi: async () => answer } as unknown as InboundDeps,
      { from: 'p@example.com', to: [], subject: 'Sleepover', text, calendars: [] },
      CTX,
    );

  it('lets the AI read a note the word check cannot ("Not me")', async () => {
    const got = await read({ ...two(['same', 'same'], 'partner'), events: two(['same', 'same']).events!.slice(0, 1) }, fwd('Not me this time!'));
    expect(got.map((e) => e.owner)).toEqual(['partner']);
  });

  it('gives each event its own owner when the note splits the jobs', async () => {
    const got = await read(two(['me', 'partner']), fwd("I'll drop off, Daniel pick up"));
    expect(got.map((e) => e.owner)).toEqual(['me', 'partner']);
  });

  it('ignores per-event owners that do not split the jobs, and keeps the typed name', async () => {
    const got = await read(two(['me', 'same'], 'me'), fwd('Daniel'));
    expect(got.map((e) => e.owner)).toEqual(['partner', 'partner']);
  });

  it('never takes an owner from the forwarded part when the forwarder typed no note', async () => {
    const got = await read(two(['me', 'partner'], 'partner'), 'From: School\nDaniel will collect. Priya drops off.');
    expect(got.map((e) => e.owner)).toEqual([null, null]);
  });

  it('keeps the owner of an email the person wrote themselves (no forwarding header)', async () => {
    const one = { ...two(['same', 'same'], 'partner'), events: two(['same', 'same']).events!.slice(0, 1) };
    expect((await read(one, 'Daniel: Leo dentist Tue 3pm')).map((e) => e.owner)).toEqual(['partner']);
  });

  it("keeps the AI's owner when the mail app's forwarding header is one we don't know", async () => {
    const one = { ...two(['same', 'same'], 'partner'), events: two(['same', 'same']).events!.slice(0, 1) };
    const got = await read(one, 'Can you take this one?\n\n=== Weitergeleitete Nachricht ===\nVon: School\nTrip on Friday');
    expect(got.map((e) => e.owner)).toEqual(['partner']);
  });
});

describe('calendar invitations', () => {
  it('reads title, day, time and place, in the couple’s time zone', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'UID:abc-123@clinic',
      'DTSTART:20261120T093000Z',
      'DTEND:20261120T101500Z',
      'SUMMARY:Dentist check-up\\, Maya',
      'LOCATION:Smile Clinic\\, 4 High St',
      'DESCRIPTION:Bring the red book.\\nArrive 10 min early.',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'DTSTART;TZID=America/New_York:20261121T090000',
      'SUMMARY:Call with US school',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'DTSTART;VALUE=DATE:20261205',
      'SUMMARY:Christmas fair',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'DTSTART:20261122T100000Z',
      'SUMMARY:Cancelled thing',
      'STATUS:CANCELLED',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    expect(parseIcs(ics, CTX)).toEqual([
      {
        title: 'Dentist check-up, Maya',
        date: '2026-11-20',
        start_time: '09:30',
        end_time: '10:15',
        location: 'Smile Clinic, 4 High St',
        note: 'Bring the red book.\nArrive 10 min early.',
        owner: null,
        flags: {},
        uid: 'abc-123@clinic',
      },
      expect.objectContaining({ title: 'Call with US school', date: '2026-11-21', start_time: '14:00' }),
      expect.objectContaining({ title: 'Christmas fair', date: '2026-12-05', start_time: null }),
    ]);
  });

  it('handles folded lines and summer time', () => {
    const ics = 'BEGIN:VEVENT\nDTSTART:20260701T080000Z\nSUMMARY:Sports day for Year 3 and\n  Year 4\nEND:VEVENT';
    expect(parseIcs(ics, CTX)[0]).toMatchObject({ title: 'Sports day for Year 3 and Year 4', start_time: '09:00' });
  });
});

describe("the AI's answer", () => {
  it('keeps good events and checks every field again', () => {
    const answer: AiAnswer = {
      owner_instruction: 'partner',
      events: [
        {
          title: '  Year 3 trip to the Science Museum ',
          date: '2026-11-20',
          start_time: '8:30',
          end_time: '15:30',
          location: 'Science Museum',
          details: 'Packed lunch, no fizzy drinks',
          unsure: [
            {
              field: 'start_time',
              reason: 'several_candidates',
              sentence: 'Drop off 8:30 (coach 8:15)',
              alternatives: ['08:15', 'soon', '08:15'],
            },
            { field: 'location', reason: 'inferred', sentence: 'x', alternatives: [] },
          ],
        },
        {
          title: 'Old',
          date: '2026-11-01',
          start_time: null,
          end_time: null,
          location: null,
          details: null,
          unsure: [],
        },
        {
          title: 'Bad date',
          date: '2026-02-30',
          start_time: null,
          end_time: null,
          location: null,
          details: null,
          unsure: [],
        },
        {
          title: 'Backwards',
          date: '2026-11-21',
          start_time: '25:00',
          end_time: '10:00',
          location: null,
          details: null,
          unsure: [{ field: 'start_time', reason: 'inferred', sentence: 's', alternatives: [] }],
        },
      ],
    };
    expect(normalizeAiEvents(answer, CTX)).toEqual([
      {
        title: 'Year 3 trip to the Science Museum',
        date: '2026-11-20',
        start_time: '08:30',
        end_time: '15:30',
        location: 'Science Museum',
        note: 'Packed lunch, no fizzy drinks',
        owner: 'partner',
        flags: {
          start_time: {
            reason: 'More than one in the email',
            sentence: 'Drop off 8:30 (coach 8:15)',
            alternatives: ['08:15'],
          },
          location: { reason: 'Not stated in the email', sentence: 'x', alternatives: [] },
        },
        uid: null,
      },
      expect.objectContaining({ title: 'Backwards', start_time: null, end_time: null, flags: {} }),
    ]);
  });

  it('copes with nothing', () => {
    expect(normalizeAiEvents({}, CTX)).toEqual([]);
    expect(normalizeAiEvents({ owner_instruction: 'none', events: [] }, CTX)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The whole intake, against the real database

async function world(ai: (email: { text: string }) => AiAnswer | Promise<AiAnswer>) {
  const db = await newDatabase();
  await db.query(`select set_config('th.now', '2026-11-10T09:00:00Z', false)`);
  await db.query(`insert into auth.users (id, email) values ($1, 'priya@example.com'), ($2, 'daniel@example.com')`, [
    USERS.priya,
    USERS.daniel,
  ]);
  await signIn(db, USERS.priya);
  const s = await rpc<{ space_id: string; member_id: string; partner_id: string; invite_code: string }>(
    db,
    `select public.create_space('Home', 'Europe/London', 'Priya', 'Daniel') as j`,
    [],
  );
  await signIn(db, USERS.daniel);
  await rpc(db, 'select public.join_space($1) as j', [s.invite_code]);
  await signIn(db, USERS.priya);
  const { token } = await rpc<{ token: string }>(db, 'select public.my_forwarding() as j', []);
  await signIn(db, null);
  const aiCalls: string[] = [];
  const deps: InboundDeps = {
    async rpc(fn, args = {}) {
      const keys = Object.keys(args);
      const sql = `select public.${fn}(${keys
        .map((k, i) => `${k} => $${i + 1}${args[k] !== null && typeof args[k] === 'object' ? '::jsonb' : ''}`)
        .join(', ')}) as j`;
      const res = await db.query<{ j: unknown }>(
        sql.replace('p_events => $2::jsonb', 'p_events => $2::json'),
        keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k])),
      );
      return res.rows[0]?.j as never;
    },
    async readWithAi(email) {
      aiCalls.push(email.text);
      return ai(email);
    },
  };
  const mail = (o: Partial<ReceivedEmail> = {}): ReceivedEmail => ({
    from: 'priya@example.com',
    to: [`priya-${token}@in.teamhome.app`],
    subject: 'Year 3 trip',
    text: 'Daniel\n\n---------- Forwarded message ---------\nFrom: School\nTrip on 20 Nov, drop off 8:30.',
    calendars: [],
    sizeBytes: 5000,
    authenticated: true,
    ...o,
  });
  const titles = async () =>
    (
      await db.query<{ title: string; owner: string | null; ai_created: boolean }>(
        `select c.title, m.display_name as owner, c.ai_created from public.commitments c
         left join public.space_members m on m.id = c.owner_id order by c.created_at, c.title`,
      )
    ).rows;
  return { db, s, token, deps, mail, aiCalls, titles };
}

const TRIP_ANSWER: AiAnswer = {
  owner_instruction: 'none',
  events: [
    {
      title: 'Year 3 trip',
      date: '2026-11-20',
      start_time: '08:30',
      end_time: null,
      location: null,
      details: 'Packed lunch',
      unsure: [],
    },
  ],
};

const statuses = async (db: PGlite) =>
  (
    await db.query<{ status: string; reason: string | null }>(
      'select status, reason from public.inbound_emails order by received_at, id',
    )
  ).rows;

describe('intake', () => {
  it('reads an email and assigns it to the partner the forwarder typed', async () => {
    const w = await world(() => TRIP_ANSWER);
    expect(await receiveEmail(w.deps, w.mail())).toBe('read');
    expect(await w.titles()).toEqual([{ title: 'Year 3 trip', owner: 'Daniel', ai_created: true }]);
    expect(await statuses(w.db)).toEqual([{ status: 'done', reason: null }]);
  });

  it('uses the calendar invitation without asking the AI', async () => {
    const w = await world(() => {
      throw new Error('should not be called');
    });
    const ics = 'BEGIN:VEVENT\nUID:u1\nDTSTART:20261120T093000Z\nSUMMARY:Dentist\nEND:VEVENT';
    await receiveEmail(w.deps, w.mail({ calendars: [ics], text: 'me\n\nFrom: clinic' }));
    expect(w.aiCalls).toEqual([]);
    expect(await w.titles()).toEqual([{ title: 'Dentist', owner: 'Priya', ai_created: true }]);
  });

  it('ignores mail to unknown addresses, and turns away spoofed, huge or too many', async () => {
    const w = await world(() => TRIP_ANSWER);
    expect(await receiveEmail(w.deps, w.mail({ to: ['someone-abcdefgh@in.teamhome.app'] }))).toBe('unknown_address');
    expect(await receiveEmail(w.deps, w.mail({ authenticated: false }))).toBe('rejected');
    expect(await receiveEmail(w.deps, w.mail({ sizeBytes: 11 * 1024 * 1024 }))).toBe('rejected');
    expect((await statuses(w.db)).map((s) => s.reason).sort()).toEqual(['spf_dkim_fail', 'too_large']);
    expect(w.aiCalls).toEqual([]);
  });

  it('holds mail from another address until "Yes, that\'s mine", then reads it', async () => {
    const w = await world(() => TRIP_ANSWER);
    expect(await receiveEmail(w.deps, w.mail({ from: 'priya@work.com' }))).toBe('held_sender');
    expect(w.aiCalls).toEqual([]);
    const held = (await w.db.query<{ id: string }>('select id from public.inbound_emails')).rows[0].id;
    await signIn(w.db, USERS.priya);
    await rpc(w.db, 'select public.answer_sender_check($1, true) as j', [held]);
    await signIn(w.db, null);
    expect(await readWaiting(w.deps)).toBe(1);
    expect(await w.titles()).toEqual([{ title: 'Year 3 trip', owner: 'Daniel', ai_created: true }]);
    // Next time from that address: read straight away.
    expect(await receiveEmail(w.deps, w.mail({ from: 'priya@work.com', subject: 'Other' }))).toBe('read');
  });

  it('when the AI is down, nothing is made and the forwarder is told', async () => {
    const w = await world(() => {
      throw new Error('ai_unavailable');
    });
    await receiveEmail(w.deps, w.mail());
    expect(await statuses(w.db)).toEqual([{ status: 'failed', reason: 'ai_unavailable' }]);
    const kinds = (await w.db.query<{ kind: string }>('select kind from public.notification_outbox')).rows.map(
      (r) => r.kind,
    );
    expect(kinds).toContain('email_no_event');
  });

  it('reads mail a Gmail filter forwarded as from the forwarder, and leaves it Not decided', async () => {
    const w = await world(() => ({ ...TRIP_ANSWER, owner_instruction: 'partner' }));
    const school = w.mail({
      from: 'office@school.org',
      // The school's own email; a "Daniel" line in it must not pick an owner.
      text: 'Daniel\n\nFrom: Head teacher\nTrip on 20 Nov, drop off 8:30.',
    });
    // Without the forwarding stamp the school is an unknown sender.
    expect(await receiveEmail(w.deps, school)).toBe('held_sender');
    // With it, it is Priya's own mail and is read straight away.
    expect(await receiveEmail(w.deps, { ...school, subject: 'Trip', autoForwardedBy: 'priya@example.com' })).toBe(
      'read',
    );
    expect(await w.titles()).toEqual([{ title: 'Year 3 trip', owner: null, ai_created: true }]);
    const rows = (
      await w.db.query<{ from_email: string; status: string }>(
        'select from_email, status from public.inbound_emails order by status desc',
      )
    ).rows;
    expect(rows).toEqual([
      { from_email: 'office@school.org', status: 'held_sender' },
      { from_email: 'priya@example.com', status: 'done' },
    ]);
    expect(w.aiCalls).toHaveLength(1);
  });

  it("asks about the forwarding Gmail account, not the school, when it isn't the sign-in address", async () => {
    const w = await world(() => TRIP_ANSWER);
    const res = await receiveEmail(w.deps, w.mail({ from: 'office@school.org', autoForwardedBy: 'priya@gmail.com' }));
    expect(res).toBe('held_sender');
    const held = (await w.db.query<{ from_email: string }>('select from_email from public.inbound_emails')).rows;
    expect(held).toEqual([{ from_email: 'priya@gmail.com' }]);
  });

  it('stores the Gmail code for the setup screen', async () => {
    const w = await world(() => TRIP_ANSWER);
    expect(
      await receiveEmail(
        w.deps,
        w.mail({
          from: 'forwarding-noreply@google.com',
          subject: '(#55512345) Gmail Forwarding Confirmation',
          text: 'Confirmation code: 55512345',
        }),
      ),
    ).toBe('gmail_code');
    await signIn(w.db, USERS.priya);
    expect((await rpc<{ gmail_code: string }>(w.db, 'select public.my_forwarding() as j', [])).gmail_code).toBe(
      '55512345',
    );
  });
});
