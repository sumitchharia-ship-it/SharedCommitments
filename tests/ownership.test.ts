/**
 * Ownership scenarios from PRD v0.10 (section 5, FR1-FR5), run against both
 * the in-memory engine and the Postgres migration.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { engineDriver, sqlDriver, type Driver } from './drivers';
import { availableActions, gotItState, inbox, localNow, ownershipState } from '../src/domain/rules';
import { DomainError } from '../src/domain/types';

const TUE_0900 = '2026-11-10T09:00:00Z'; // Europe/London = GMT in November
const THU = '2026-11-12';
const SAT = '2026-11-14';
const TODAY = '2026-11-10';

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof DomainError) return e.code;
    throw e;
  }
  return 'ok';
}

describe.each([
  ['engine', engineDriver],
  ['postgres', sqlDriver],
] as const)('%s', (_name, make) => {
  let d: Driver;
  beforeEach(async () => {
    d = await make(TUE_0900);
  });
  afterEach(async () => {
    await d.close();
  });
  const now = () => localNow(d.timezone, new Date(TUE_0900));

  describe('assign, Got it (FR2, FR3)', () => {
    it('assigning tells the partner after the undo window, and they own it at once', async () => {
      const c = await d.as('priya').create({ title: 'Dentist (Maya)', date: SAT, startTime: '10:00', who: 'partner' });
      expect(c.ownerId).toBe(d.ids.daniel);
      expect(c.assignedBy).toBe(d.ids.priya);
      expect(ownershipState(c, now())).toBe('assigned');
      expect(gotItState(c)).toBe('waiting');
      const n = await d.notices();
      expect(n).toHaveLength(1);
      expect(n[0]).toMatchObject({ to: 'daniel', kind: 'assigned' });
      expect(Date.parse(n[0].deliverAfter) - Date.parse(TUE_0900)).toBe(6000);
      expect(inbox(await d.all(), d.ids.daniel, now()).map((x) => x.reason)).toEqual(['new_for_you']);
      expect(inbox(await d.all(), d.ids.priya, now())).toEqual([]);
    });

    it('volunteering does not notify and needs no Got it', async () => {
      const c = await d.as('priya').create({ title: 'Swim pickup', date: TODAY, startTime: '17:30', who: 'me' });
      expect(c.ownerId).toBe(d.ids.priya);
      expect(gotItState(c)).toBe('not_needed');
      expect(await d.notices()).toEqual([]);
    });

    it('Got it is the owner’s alone, once, and marks the couple’s first Got it', async () => {
      const c = await d.as('priya').create({ title: 'Dentist', date: SAT, who: 'partner' });
      expect(await code(d.as('priya').gotIt(c.id, c.version))).toBe('not_allowed');
      const g = await d.as('daniel').gotIt(c.id, c.version);
      expect(gotItState(g)).toBe('got_it');
      expect(await d.firstGotItAt()).toBe(new Date(TUE_0900).toISOString());
      expect(await code(d.as('daniel').gotIt(g.id, g.version))).toBe('not_allowed');
      expect(inbox(await d.all(), d.ids.daniel, now())).toEqual([]);
      // Got it is in-app only: no notification to Priya.
      expect((await d.notices()).filter((n) => n.to === 'priya')).toEqual([]);
    });

    it('rejects a stale version so both partners always see the same state', async () => {
      const c = await d.as('priya').create({ title: 'Dentist', date: SAT, who: 'later' });
      await d.as('daniel').setOwner(c.id, c.version, 'me');
      expect(await code(d.as('priya').setOwner(c.id, c.version, 'me'))).toBe('stale');
      expect((await d.get(c.id))!.ownerId).toBe(d.ids.daniel);
    });

    it('requires a choice of who is handling it and a title', async () => {
      expect(await code(d.as('priya').create({ title: '  ', date: SAT, who: 'me' }))).toBe('invalid');
      expect(await code(d.as('priya').create({ title: 'X', date: SAT, who: 'nobody' as never }))).toBe('invalid');
      expect(
        await code(d.as('priya').create({ title: 'X', date: SAT, startTime: '10:00', endTime: '09:00', who: 'me' })),
      ).toBe('invalid');
    });

    it('cannot add something that has already happened', async () => {
      expect(await code(d.as('priya').create({ title: 'X', date: '2026-11-09', who: 'me' }))).toBe('past');
      expect(await code(d.as('priya').create({ title: 'X', date: TODAY, startTime: '08:00', who: 'me' }))).toBe('past');
    });

    it('Not decided shows in both inboxes; either can take or give it', async () => {
      const c = await d.as('priya').create({ title: 'School trip form', date: THU, who: 'later' });
      expect(inbox(await d.all(), d.ids.priya, now()).map((x) => x.reason)).toEqual(['not_decided']);
      expect(inbox(await d.all(), d.ids.daniel, now()).map((x) => x.reason)).toEqual(['not_decided']);
      expect(availableActions(c, d.ids.daniel, now())).toEqual(expect.arrayContaining(['take', 'give']));
      const g = await d.as('daniel').setOwner(c.id, c.version, 'partner');
      expect(g.ownerId).toBe(d.ids.priya);
      expect(g.assignedBy).toBe(d.ids.daniel);
      expect((await d.notices()).at(-1)).toMatchObject({ to: 'priya', kind: 'assigned' });
    });
  });

  describe('assigner can change or withdraw (rule a)', () => {
    it('takes it back or makes it Not decided, telling the partner', async () => {
      const c = await d.as('priya').create({ title: 'Dentist', date: SAT, who: 'partner' });
      const back = await d.as('priya').setOwner(c.id, c.version, 'me');
      expect(back.ownerId).toBe(d.ids.priya);
      expect(back.needsGotIt).toBe(false);
      expect((await d.notices()).at(-1)).toMatchObject({ to: 'daniel', kind: 'withdrawn' });

      const c2 = await d.as('priya').create({ title: 'Vet', date: SAT, who: 'partner' });
      const w = await d.as('priya').setOwner(c2.id, c2.version, 'nobody');
      expect(w.ownerId).toBeNull();
      expect((await d.notices()).at(-1)).toMatchObject({ to: 'daniel', kind: 'withdrawn' });
    });

    it('the partner cannot grab something the other volunteered for', async () => {
      const c = await d.as('priya').create({ title: 'Dentist', date: SAT, who: 'me' });
      expect(await code(d.as('daniel').setOwner(c.id, c.version, 'me'))).toBe('not_allowed');
      expect(await code(d.as('daniel').setOwner(c.id, c.version, 'nobody'))).toBe('not_allowed');
    });

    it('cannot withdraw on the day', async () => {
      const c = await d.as('priya').create({ title: 'Swim', date: TODAY, startTime: '17:30', who: 'partner' });
      expect(await code(d.as('priya').setOwner(c.id, c.version, 'nobody'))).toBe('on_the_day');
    });
  });

  describe("Can't do it (FR3)", () => {
    it('returns it to Not decided and tells the assigner, with the optional reason', async () => {
      const c = await d.as('priya').create({ title: 'Dentist', date: SAT, who: 'partner' });
      const g = await d.as('daniel').gotIt(c.id, c.version);
      const x = await d.as('daniel').cantDoIt(g.id, g.version, 'Work clash');
      expect(x.ownerId).toBeNull();
      expect(x.gotItAt).toBeNull();
      expect(ownershipState(x, now())).toBe('not_decided');
      expect((await d.notices()).at(-1)).toMatchObject({ to: 'priya', kind: 'declined', reason: 'Work clash' });
      expect((await d.events(c.id)).map((e) => e.kind)).toEqual(['created', 'assigned', 'got_it', 'cant_do_it']);
    });

    it('is only for the owner', async () => {
      const c = await d.as('priya').create({ title: 'Dentist', date: SAT, who: 'partner' });
      expect(await code(d.as('priya').cantDoIt(c.id, c.version))).toBe('not_allowed');
    });

    it('is closed on the day; only a handoff is possible', async () => {
      const c = await d.as('priya').create({ title: 'Swim', date: TODAY, startTime: '17:30', who: 'partner' });
      expect(await code(d.as('daniel').cantDoIt(c.id, c.version))).toBe('on_the_day');
      expect(availableActions(c, d.ids.daniel, now())).not.toContain('cant_do_it');
      const h = await d.as('daniel').requestHandoff(c.id, c.version, 'Late meeting');
      expect(ownershipState(h, now())).toBe('handoff_pending');
    });
  });

  describe('handoff (FR4)', () => {
    it('keeps the owner until the partner accepts, then moves ownership', async () => {
      const c = await d.as('daniel').create({ title: 'Plan parent visit', date: SAT, startTime: '14:00', who: 'me' });
      const h = await d.as('daniel').requestHandoff(c.id, c.version, 'Client trip moved');
      expect(h.ownerId).toBe(d.ids.daniel);
      expect(h.handoffReason).toBe('Client trip moved');
      expect((await d.notices()).at(-1)).toMatchObject({ to: 'priya', kind: 'handoff_requested', reason: 'Client trip moved' });
      expect(inbox(await d.all(), d.ids.priya, now()).map((x) => x.reason)).toEqual(['handoff_request']);
      expect(availableActions(h, d.ids.priya, now())).toEqual(
        expect.arrayContaining(['accept_handoff', 'decline_handoff']),
      );

      const a = await d.as('priya').acceptHandoff(h.id, h.version);
      expect(a.ownerId).toBe(d.ids.priya);
      expect(a.handoffRequestedAt).toBeNull();
      expect(gotItState(a)).toBe('not_needed');
      expect((await d.notices()).at(-1)).toMatchObject({ to: 'daniel', kind: 'handoff_accepted' });
    });

    it('decline keeps the original owner and tells them', async () => {
      const c = await d.as('daniel').create({ title: 'Plan parent visit', date: SAT, who: 'me' });
      const h = await d.as('daniel').requestHandoff(c.id, c.version);
      const x = await d.as('priya').declineHandoff(h.id, h.version);
      expect(x.ownerId).toBe(d.ids.daniel);
      expect(x.handoffRequestedAt).toBeNull();
      expect((await d.notices()).at(-1)).toMatchObject({ to: 'daniel', kind: 'handoff_declined' });
    });

    it('only the owner can request or cancel; the owner cannot accept their own', async () => {
      const c = await d.as('daniel').create({ title: 'X', date: SAT, who: 'me' });
      expect(await code(d.as('priya').requestHandoff(c.id, c.version))).toBe('not_allowed');
      const h = await d.as('daniel').requestHandoff(c.id, c.version);
      expect(await code(d.as('daniel').acceptHandoff(h.id, h.version))).toBe('not_allowed');
      expect(await code(d.as('daniel').requestHandoff(h.id, h.version))).toBe('not_allowed');
      expect(await code(d.as('priya').cancelHandoff(h.id, h.version))).toBe('not_allowed');
      const x = await d.as('daniel').cancelHandoff(h.id, h.version);
      expect(x.handoffRequestedAt).toBeNull();
    });

    it('a pending handoff blocks Got it and owner changes until it is answered', async () => {
      const c = await d.as('priya').create({ title: 'X', date: SAT, who: 'partner' });
      const h = await d.as('daniel').requestHandoff(c.id, c.version);
      expect(await code(d.as('daniel').gotIt(h.id, h.version))).toBe('not_allowed');
      expect(await code(d.as('priya').setOwner(h.id, h.version, 'me'))).toBe('not_allowed');
      expect(inbox(await d.all(), d.ids.daniel, now())).toEqual([]);
    });

    it('checks the partner for a clash before asking them', async () => {
      await d.as('priya').create({ title: 'Parent evening', date: THU, startTime: '18:00', who: 'me' });
      const c = await d.as('daniel').create({ title: 'Swim', date: THU, startTime: '18:30', who: 'me' });
      expect(await code(d.as('daniel').requestHandoff(c.id, c.version))).toBe('clash');
      const h = await d.as('daniel').requestHandoff(c.id, c.version, null, true);
      expect(h.handoffRequestedAt).not.toBeNull();
    });
  });

  describe('time clashes (FR2) and time changes (FR3)', () => {
    it('warns before assigning over the partner’s timed commitment; Assign anyway works', async () => {
      const pe = await d.as('priya').create({ title: 'Parent evening', date: THU, startTime: '18:00', who: 'partner' });
      let err: unknown;
      try {
        await d.as('priya').create({ title: 'Swim', date: THU, startTime: '18:30', endTime: '19:00', who: 'partner' });
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(DomainError);
      expect((err as DomainError).code).toBe('clash');
      expect((err as DomainError).clash).toEqual({ id: pe.id, title: 'Parent evening', date: THU, startTime: '18:00' });
      const ok = await d
        .as('priya')
        .create({ title: 'Swim', date: THU, startTime: '18:30', who: 'partner', overrideClash: true });
      expect(ok.ownerId).toBe(d.ids.daniel);
    });

    it('all-day, back-to-back and Not decided items never clash', async () => {
      await d.as('priya').create({ title: 'Parent evening', date: THU, startTime: '18:00', who: 'partner' });
      await d.as('priya').create({ title: 'Later thing', date: THU, startTime: '20:00', who: 'later' });
      expect(await code(d.as('priya').create({ title: 'Form', date: THU, who: 'partner' }))).toBe('ok');
      expect(await code(d.as('priya').create({ title: 'Next', date: THU, startTime: '19:00', who: 'partner' }))).toBe('ok');
      expect(await code(d.as('priya').create({ title: 'Earlier', date: THU, startTime: '17:00', who: 'partner' }))).toBe('ok');
      expect(await code(d.as('priya').create({ title: 'Mine', date: THU, startTime: '18:00', who: 'me' }))).toBe('ok');
      expect(await code(d.as('priya').create({ title: 'L2', date: THU, startTime: '20:00', who: 'partner' }))).toBe('ok');
    });

    it('assigning a Not decided item checks for a clash too', async () => {
      await d.as('priya').create({ title: 'Parent evening', date: THU, startTime: '18:00', who: 'partner' });
      const c = await d.as('priya').create({ title: 'Swim', date: THU, startTime: '18:15', who: 'later' });
      expect(await code(d.as('priya').setOwner(c.id, c.version, 'partner'))).toBe('clash');
      expect((await d.as('priya').setOwner(c.id, c.version, 'partner', true)).ownerId).toBe(d.ids.daniel);
    });

    it('a clash blocks moving the partner’s commitment; a clean move needs a new Got it', async () => {
      await d.as('priya').create({ title: 'Parent evening', date: THU, startTime: '18:00', who: 'partner' });
      const c = await d.as('priya').create({ title: 'Dentist', date: SAT, startTime: '10:00', who: 'partner' });
      const g = await d.as('daniel').gotIt(c.id, c.version);
      expect(await code(d.as('priya').update(g.id, g.version, { date: THU, startTime: '18:30' }))).toBe('clash');
      const moved = await d.as('priya').update(g.id, g.version, { startTime: '11:00' });
      expect(moved.ownerId).toBe(d.ids.daniel);
      expect(gotItState(moved)).toBe('waiting');
      expect((await d.notices()).at(-1)).toMatchObject({ to: 'daniel', kind: 'time_changed' });
      const titled = await d.as('priya').update(moved.id, moved.version, { title: 'Dentist check-up' });
      expect(titled.needsGotIt).toBe(true);
      expect((await d.notices()).at(-1)).toMatchObject({ to: 'daniel', kind: 'edited' });
    });

    it('the owner moving their own item needs no new Got it', async () => {
      const c = await d.as('priya').create({ title: 'Dentist', date: SAT, startTime: '10:00', who: 'partner' });
      const g = await d.as('daniel').gotIt(c.id, c.version);
      const m = await d.as('daniel').update(g.id, g.version, { startTime: '11:00' });
      expect(gotItState(m)).toBe('got_it');
    });
  });

  describe('past, delete, restore, done, undo', () => {
    it('past commitments leave the inbox and refuse ownership changes', async () => {
      const c = await d.as('priya').create({ title: 'Swim', date: TODAY, startTime: '17:30', who: 'later' });
      await d.setNow('2026-11-10T18:00:00Z');
      const later = localNow(d.timezone, new Date('2026-11-10T18:00:00Z'));
      expect(inbox(await d.all(), d.ids.priya, later)).toEqual([]);
      expect(await code(d.as('priya').setOwner(c.id, c.version, 'me'))).toBe('past');
    });

    it('deleting the partner’s commitment tells them; restore works for 7 days', async () => {
      const c = await d.as('priya').create({ title: 'Dentist', date: SAT, who: 'partner' });
      const del = await d.as('priya').remove(c.id, c.version);
      expect(del.deletedAt).not.toBeNull();
      expect((await d.notices()).at(-1)).toMatchObject({ to: 'daniel', kind: 'deleted' });
      expect(await code(d.as('daniel').gotIt(c.id, del.version))).toBe('not_found');
      const r = await d.as('daniel').restore(c.id);
      expect(r.deletedAt).toBeNull();
      const del2 = await d.as('daniel').remove(r.id, r.version);
      await d.setNow('2026-11-18T09:00:00Z');
      expect(await code(d.as('priya').restore(del2.id))).toBe('not_allowed');
    });

    it('either partner can mark it done, which leaves the lists', async () => {
      const c = await d.as('priya').create({ title: 'Form', date: THU, who: 'later' });
      const done = await d.as('daniel').setDone(c.id, c.version, true);
      expect(ownershipState(done, now())).toBe('done');
      expect(inbox(await d.all(), d.ids.priya, now())).toEqual([]);
      expect(await code(d.as('daniel').setDone(done.id, done.version, true))).toBe('not_allowed');
    });

    it('Undo right after adding removes it and the partner is never told', async () => {
      const c = await d.as('priya').create({ title: 'Dentist', date: SAT, who: 'partner' });
      await d.setNow('2026-11-10T09:00:03Z');
      expect(await code(d.as('daniel').undoCreate(c.id))).toBe('not_allowed');
      await d.as('priya').undoCreate(c.id);
      expect(await d.get(c.id)).toBeUndefined();
      expect(await d.notices()).toEqual([]);
    });

    it('Undo is closed once the window has passed', async () => {
      const c = await d.as('priya').create({ title: 'Dentist', date: SAT, who: 'partner' });
      await d.setNow('2026-11-10T09:00:30Z');
      expect(await code(d.as('priya').undoCreate(c.id))).toBe('not_allowed');
    });
  });
});
