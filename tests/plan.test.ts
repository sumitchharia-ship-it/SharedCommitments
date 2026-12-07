import { describe, expect, it } from 'vitest';
import {
  inQuietHours,
  planDelivery,
  type NoticeCommitment,
  type PendingNotice,
  type RecipientContext,
} from '../supabase/functions/_shared/plan';

// Tue 10 Nov 2026, 12:00 local, Daniel's phone.
const ctx = (o: Partial<RecipientContext> = {}): RecipientContext => ({
  memberId: 'daniel',
  partnerName: 'Priya',
  spaceName: "Priya & Daniel's Home",
  now: { date: '2026-11-10', time: '12:00' },
  nowIso: '2026-11-10T12:00:00Z',
  quietStart: '22:00',
  quietEnd: '07:00',
  hideTitles: false,
  hasPushDevice: true,
  emailUpdates: 'auto',
  email: 'daniel@example.com',
  joined: true,
  sentTodayCount: 0,
  capSummarySentToday: false,
  lastAssignmentSentAt: null,
  ...o,
});

const cm = (o: Partial<NoticeCommitment> = {}): NoticeCommitment => ({
  id: 'c1',
  title: 'Dentist',
  date: '2026-11-14',
  startTime: '10:00',
  ownerId: 'daniel',
  handoffPending: false,
  needsGotIt: true,
  gotIt: false,
  deleted: false,
  ...o,
});

let seq = 0;
const notice = (
  kind: PendingNotice['kind'],
  c: NoticeCommitment | null = cm(),
  o: Partial<PendingNotice> = {},
): PendingNotice => ({
  id: `n${++seq}`,
  kind,
  actorName: 'Priya',
  reason: null,
  createdAt: `2026-11-10T11:${String(seq % 60).padStart(2, '0')}:00Z`,
  commitment: c,
  ...o,
});

describe('planDelivery', () => {
  it('sends an assignment as a push with Got it / Can’t do it, in neutral who-what-when copy', () => {
    const p = planDelivery(ctx(), [notice('assigned')]);
    expect(p.messages).toHaveLength(1);
    expect(p.messages[0]).toMatchObject({
      channel: 'push',
      title: 'Priya assigned you: Dentist, Sat 10:00',
      category: 'assignment',
      silent: false,
      countsTowardCap: true,
    });
    expect(p.outcomes.map((o) => o.status)).toEqual(['sent']);
  });

  it('on the commitment’s day the actions are Got it / Ask to hand off', () => {
    const p = planDelivery(ctx(), [notice('assigned', cm({ date: '2026-11-10', startTime: '17:30' }))]);
    expect(p.messages[0].category).toBe('assignment_today');
    expect(p.messages[0].title).toBe('Priya assigned you: Dentist, Today 17:30');
  });

  it('hides titles on the lock screen when asked', () => {
    const p = planDelivery(ctx({ hideTitles: true }), [
      notice('assigned'),
      notice('declined', cm({ ownerId: null }), { reason: 'Work clash' }),
    ]);
    expect(p.messages.map((m) => m.title).sort()).toEqual([
      'Priya assigned you a commitment',
      "Priya can't do a commitment",
    ]);
    expect(p.messages.map((m) => m.body).join(' ')).not.toContain('Work clash');
  });

  it('emails instead while push is off, and stops emailing once push is on', () => {
    const off = planDelivery(ctx({ hasPushDevice: false }), [notice('assigned')]);
    expect(off.messages.map((m) => m.channel)).toEqual(['email']);
    const on = planDelivery(ctx(), [notice('assigned')]);
    expect(on.messages.map((m) => m.channel)).toEqual(['push']);
    const both = planDelivery(ctx({ emailUpdates: 'on' }), [notice('assigned')]);
    expect(both.messages.map((m) => m.channel)).toEqual(['push', 'email']);
    const none = planDelivery(ctx({ hasPushDevice: false, emailUpdates: 'off' }), [notice('assigned')]);
    expect(none.messages).toEqual([]);
    expect(none.outcomes[0]).toMatchObject({ status: 'skipped', note: 'no_channel' });
  });

  it('holds everything during quiet hours unless it starts before they end, which goes silently', () => {
    const night = ctx({ now: { date: '2026-11-10', time: '23:00' }, nowIso: '2026-11-10T23:00:00Z' });
    const p = planDelivery(night, [
      notice('assigned'),
      notice('declined', cm({ ownerId: null, date: '2026-11-11', startTime: '06:30' })),
    ]);
    expect(p.messages).toHaveLength(1);
    expect(p.messages[0]).toMatchObject({ silent: true });
    const held = p.outcomes.find((o) => o.status === 'held')!;
    expect(held).toMatchObject({ note: 'quiet_hours', retryAfter: '2026-11-11T07:00:00.000Z' });
  });

  it('works out quiet hours that cross midnight, or not', () => {
    expect(inQuietHours('23:30', '22:00', '07:00')).toBe(true);
    expect(inQuietHours('06:59', '22:00', '07:00')).toBe(true);
    expect(inQuietHours('07:00', '22:00', '07:00')).toBe(false);
    expect(inQuietHours('13:00', '12:00', '14:00')).toBe(true);
    expect(inQuietHours('13:00', '00:00', '00:00')).toBe(false);
  });

  it('combines several assignments into one push, and holds new ones inside the 10-minute window', () => {
    const p = planDelivery(ctx(), [
      notice('assigned', cm({ id: 'a', title: 'Dentist' })),
      notice('assigned', cm({ id: 'b', title: 'Vet', date: '2026-11-16', startTime: '09:15' })),
      notice('assigned', cm({ id: 'c', title: 'Form', date: '2026-11-12', startTime: null })),
    ]);
    expect(p.messages).toHaveLength(1);
    expect(p.messages[0].title).toBe('Priya assigned you 3 commitments');
    expect(p.messages[0].body).toBe('Dentist, Sat 10:00 · Vet, Mon 09:15 · Form, Thu');
    expect(p.messages[0].data).toEqual({ commitmentId: null, kind: 'batch' });

    const again = planDelivery(ctx({ lastAssignmentSentAt: '2026-11-10T11:55:00Z' }), [notice('assigned')]);
    expect(again.messages).toEqual([]);
    expect(again.outcomes[0]).toMatchObject({
      status: 'held',
      note: 'batch_window',
      retryAfter: '2026-11-10T12:05:00.000Z',
    });
  });

  it('never makes an urgent assignment wait for the batch window', () => {
    const p = planDelivery(ctx({ lastAssignmentSentAt: '2026-11-10T11:55:00Z' }), [
      notice('assigned', cm({ date: '2026-11-10', startTime: '17:30' })),
    ]);
    expect(p.messages).toHaveLength(1);
  });

  it('caps non-urgent notices at 5 a day, then sends one summary, then only the inbox', () => {
    const many = Array.from({ length: 4 }, (_, i) => notice('edited', cm({ id: `e${i}` })));
    const p = planDelivery(ctx({ sentTodayCount: 3 }), many);
    expect(p.messages.map((m) => m.title)).toEqual([
      'Priya edited Dentist',
      'Priya edited Dentist',
      '2 more things from Priya today',
    ]);
    expect(p.messages[2]).toMatchObject({ isCapSummary: true, data: { kind: 'cap_summary' } });
    expect(p.outcomes.filter((o) => o.status === 'capped')).toHaveLength(2);

    const after = planDelivery(ctx({ sentTodayCount: 6, capSummarySentToday: true }), [notice('edited')]);
    expect(after.messages).toEqual([]);
    expect(after.outcomes[0].status).toBe('capped');
  });

  it('urgent notices (within 24 hours) always go out and do not count toward the cap', () => {
    const p = planDelivery(ctx({ sentTodayCount: 9, capSummarySentToday: true }), [
      notice('declined', cm({ ownerId: null, date: '2026-11-10', startTime: '17:30' }), { reason: 'Work clash' }),
    ]);
    expect(p.messages).toHaveLength(1);
    expect(p.messages[0]).toMatchObject({
      title: "Priya can't do Dentist, Today 17:30",
      body: '"Work clash" · It\'s Not decided again. Open to take it or decide together.',
      countsTowardCap: false,
      category: 'not_decided',
    });
  });

  it('drops notices that no longer apply', () => {
    const p = planDelivery(ctx(), [
      notice('assigned', cm({ ownerId: 'priya' })), // taken back since
      notice('assigned', cm({ gotIt: true })), // already Got it in the app
      notice('handoff_requested', cm({ ownerId: 'priya', handoffPending: false })), // cancelled since
      notice('edited', cm({ deleted: true })),
      notice('deleted', cm({ deleted: true })),
    ]);
    expect(p.messages.map((m) => m.data.kind)).toEqual(['deleted']);
    expect(p.outcomes.filter((o) => o.status === 'skipped')).toHaveLength(4);
  });

  it('waits for a partner who has not joined yet', () => {
    const p = planDelivery(ctx({ joined: false }), [notice('assigned')]);
    expect(p.messages).toEqual([]);
    expect(p.outcomes[0]).toMatchObject({ status: 'held', note: 'not_joined' });
  });

  it('handoff requests carry Accept / Decline and the reason', () => {
    const p = planDelivery(ctx(), [
      notice('handoff_requested', cm({ ownerId: 'priya', handoffPending: true }), { reason: 'Late meeting' }),
    ]);
    expect(p.messages[0]).toMatchObject({
      title: 'Priya asked you to take over: Dentist, Sat 10:00',
      body: '"Late meeting" · It stays theirs until you say yes.',
      category: 'handoff',
    });
  });

  it('reminders and still-not-decided nudges have their own copy', () => {
    const p = planDelivery(ctx(), [
      notice('reminder', cm({ date: '2026-11-11' }), { actorName: null }),
      notice('not_decided', cm({ ownerId: null, date: '2026-11-12', startTime: null }), { actorName: null }),
    ]);
    expect(p.messages.map((m) => [m.title, m.category])).toEqual([
      ['Coming up: Dentist, Tomorrow 10:00', 'assignment_today'],
      ['Still not decided: Dentist, Thu', 'not_decided'],
    ]);
  });
});

describe('forwarded email notices (FR12)', () => {
  const mine = ctx({ memberId: 'priya', partnerName: 'Daniel' });

  it('an emailed assignment says it came from email, and opens the check when a field is unsure', () => {
    const plain = planDelivery(ctx(), [notice('assigned', cm(), { reason: 'from_email' })]).messages[0];
    expect(plain).toMatchObject({ title: 'Priya assigned you: Dentist, Sat 10:00', category: 'assignment' });
    expect(plain.body).toContain('Added by AI from an email they forwarded');
    const unsure = planDelivery(ctx(), [notice('assigned', cm({ needsCheck: true }), { reason: 'from_email' })])
      .messages[0];
    expect(unsure.category).toBe('assignment_check');
    expect(unsure.body).toContain('check it before Got it');
  });

  it('tells the forwarder what was added, and what to check', () => {
    const one = planDelivery(mine, [notice('email_added', cm({ ownerId: null }), { actorName: null, reason: '1' })])
      .messages[0];
    expect(one).toMatchObject({ title: 'Added from your email: Dentist, Sat 10:00', category: 'email_added' });
    const two = planDelivery(mine, [notice('email_added', cm(), { actorName: null, reason: '2:start_time' })])
      .messages[0];
    expect(two).toMatchObject({
      title: '2 events added from your emails',
      body: "Check time: the email wasn't clear.",
      category: null,
    });
  });

  it('no event found and sender checks push; rejected mail stays in the app', () => {
    const p = planDelivery(mine, [
      notice('email_no_event', null, { actorName: null, reason: 'Newsletter' }),
      notice('email_sender_check', null, { actorName: null, reason: 'priya@work.com' }),
      notice('email_rejected', null, { actorName: null, reason: 'too_large' }),
    ]);
    expect(p.messages.map((m) => m.title)).toEqual(['No event found in: Newsletter', 'Is this your email address?']);
    expect(p.outcomes.find((o) => o.status === 'skipped')).toBeTruthy();
  });
});
