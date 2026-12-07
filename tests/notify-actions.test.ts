import { describe, expect, it } from 'vitest';
import { DEMO_DANIEL, DEMO_PRIYA, DemoBackend } from '../src/data/demoBackend';
import { handleNotificationAction, NOTIFICATION_ACTIONS } from '../src/notify/actions';

function setup(viewAs = DEMO_DANIEL) {
  const b = new DemoBackend();
  b.switchTo(viewAs);
  return b;
}
const find = async (b: DemoBackend, title: string) =>
  (await b.load())!.commitments.find((c) => c.title.startsWith(title))!;

describe('notification buttons (FR11)', () => {
  it('Got it from the lock screen marks it covered', async () => {
    const b = setup();
    const c = await find(b, 'Dentist');
    const r = await handleNotificationAction(b, 'got_it', { commitmentId: c.id });
    expect(r).toMatchObject({ kind: 'done', message: "Got it. Priya can see it's covered." });
    expect((await find(b, 'Dentist')).gotItAt).not.toBeNull();
  });

  it('a stale button does nothing and opens the latest state', async () => {
    const b = setup();
    const c = await find(b, 'Dentist');
    await b.gotIt(c.id, c.version);
    const r = await handleNotificationAction(b, 'got_it', { commitmentId: c.id });
    expect(r).toEqual({
      kind: 'changed',
      path: `/commitment/${c.id}`,
      message: "Priya just updated this. Here's the latest.",
    });
  });

  it('Accept and Decline answer a handoff', async () => {
    const b = setup(DEMO_PRIYA);
    const c = await find(b, 'Plan parent visit');
    const r = await handleNotificationAction(b, 'decline', { commitmentId: c.id });
    expect(r.kind).toBe('done');
    const after = await find(b, 'Plan parent visit');
    expect(after.ownerId).toBe(DEMO_DANIEL);
    expect(after.handoffRequestedAt).toBeNull();
  });

  it("I'll do it and Give answer a Not decided nudge", async () => {
    const b = setup();
    const form = await find(b, 'School trip');
    expect(await handleNotificationAction(b, 'take', { commitmentId: form.id })).toMatchObject({ kind: 'done' });
    expect((await find(b, 'School trip')).ownerId).toBe(DEMO_DANIEL);
    const vet = await find(b, 'Vet');
    expect(await handleNotificationAction(b, 'give', { commitmentId: vet.id })).toMatchObject({ kind: 'done' });
    expect((await find(b, 'Vet')).ownerId).toBe(DEMO_PRIYA);
  });

  it("Can't do it and Ask to hand off open the app to pick a reason", async () => {
    const b = setup();
    expect(await handleNotificationAction(b, 'cant_do_it', { commitmentId: 'x' })).toEqual({
      kind: 'open',
      path: '/cant-do/x',
    });
    expect(await handleNotificationAction(b, 'ask_handoff', { commitmentId: 'x' })).toEqual({
      kind: 'open',
      path: '/cant-do/x?mode=ask',
    });
  });

  it('tapping the notification itself opens the commitment, or the inbox for a summary', async () => {
    const b = setup();
    expect(
      await handleNotificationAction(b, 'expo.modules.notifications.actions.DEFAULT', { commitmentId: 'x' }),
    ).toEqual({
      kind: 'open',
      path: '/commitment/x',
    });
    expect(
      await handleNotificationAction(b, 'expo.modules.notifications.actions.DEFAULT', { commitmentId: null }),
    ).toEqual({
      kind: 'open',
      path: '/?tab=inbox',
    });
  });

  it('a deleted commitment opens the latest state instead of acting', async () => {
    const b = setup(DEMO_PRIYA);
    const c = await find(b, 'Dentist');
    await b.remove(c.id, c.version);
    b.switchTo(DEMO_DANIEL);
    expect((await handleNotificationAction(b, 'got_it', { commitmentId: c.id })).kind).toBe('changed');
  });
});

describe('push settings in the demo', () => {
  it('turning push on explains the email switch once', async () => {
    const b = setup();
    expect((await b.registerPushDevice('t', 'ios')).explainEmailSwitch).toBe(true);
    expect((await b.registerPushDevice('t', 'ios')).explainEmailSwitch).toBe(false);
  });

  it('the preview shows what the partner would get', async () => {
    const b = setup(DEMO_PRIYA);
    await b.create({ title: 'Swimming kit', date: '2099-01-02', startTime: '08:00', who: 'partner' });
    b.switchTo(DEMO_DANIEL);
    const [n] = b.previewNotifications();
    expect(n.title).toContain('Priya assigned you');
    expect(n.category).toBe('assignment');
  });
});

describe('forwarded email buttons (FR12)', () => {
  it('Got it on something the AI was unsure of opens the check instead', async () => {
    const b = setup();
    const trip = (await b.load()).commitments.find((c) => c.aiCreated)!;
    expect(await handleNotificationAction(b, NOTIFICATION_ACTIONS.gotIt, { commitmentId: trip.id })).toEqual({
      kind: 'open',
      path: `/commitment/${trip.id}?check=1`,
    });
    await b.checkAiField(trip.id, trip.version, 'start_time', null);
    const r = await handleNotificationAction(b, NOTIFICATION_ACTIONS.gotIt, { commitmentId: trip.id });
    expect(r.kind).toBe('done');
  });

  it('Delete from the "added from your email" push removes it', async () => {
    const b = setup(DEMO_PRIYA);
    const trip = (await b.load()).commitments.find((c) => c.aiCreated)!;
    expect((await handleNotificationAction(b, NOTIFICATION_ACTIONS.delete, { commitmentId: trip.id })).kind).toBe(
      'done',
    );
    expect((await b.load()).commitments.find((c) => c.id === trip.id)?.deletedAt).toBeTruthy();
    expect(await handleNotificationAction(b, 'default', { commitmentId: null, kind: 'email_no_event' })).toEqual({
      kind: 'open',
      path: '/add',
    });
  });
});
