import { describe, expect, it } from 'vitest';
import { availableActions, findClash, isPast, localNow, upcomingByDate } from '../src/domain/rules';
import type { Commitment } from '../src/domain/types';

const base: Commitment = {
  id: 'c1',
  spaceId: 's',
  title: 'X',
  date: '2026-11-14',
  startTime: null,
  endTime: null,
  location: null,
  note: null,
  ownerId: null,
  assignedBy: null,
  assignedAt: null,
  needsGotIt: false,
  gotItAt: null,
  handoffRequestedAt: null,
  handoffReason: null,
  doneAt: null,
  deletedAt: null,
  deletedBy: null,
  createdBy: 'a',
  createdAt: '2026-11-10T09:00:00Z',
  updatedAt: '2026-11-10T09:00:00Z',
  version: 1,
  source: 'app',
  aiCreated: false,
  aiFlags: {},
};
const at = (o: Partial<Commitment>): Commitment => ({ ...base, ...o });

describe('rules', () => {
  it('reads "now" in the couple’s time zone', () => {
    expect(localNow('America/New_York', new Date('2026-11-10T03:30:00Z'))).toEqual({
      date: '2026-11-09',
      time: '22:30',
    });
    expect(localNow('Asia/Kolkata', new Date('2026-11-10T20:00:00Z'))).toEqual({ date: '2026-11-11', time: '01:30' });
  });

  it('an all-day item is past only once its day is over; a timed one after its end', () => {
    const now = { date: '2026-11-14', time: '12:00' };
    expect(isPast(at({}), now)).toBe(false);
    expect(isPast(at({ startTime: '10:00' }), now)).toBe(true);
    expect(isPast(at({ startTime: '10:00', endTime: '13:00' }), now)).toBe(false);
    expect(isPast(at({ date: '2026-11-13' }), now)).toBe(true);
  });

  it('on the day the owner can hand off but not say Can’t do it', () => {
    const c = at({ ownerId: 'b', assignedBy: 'a', needsGotIt: true, startTime: '17:00' });
    const onDay = availableActions(c, 'b', { date: '2026-11-14', time: '09:00' });
    expect(onDay).toEqual(expect.arrayContaining(['got_it', 'request_handoff']));
    expect(onDay).not.toContain('cant_do_it');
    const before = availableActions(c, 'b', { date: '2026-11-12', time: '09:00' });
    expect(before).toContain('cant_do_it');
    expect(availableActions(c, 'a', { date: '2026-11-12', time: '09:00' })).toEqual(
      expect.arrayContaining(['take_back', 'withdraw']),
    );
  });

  it('done, deleted and past items drop out of Upcoming', () => {
    const now = { date: '2026-11-10', time: '09:00' };
    const groups = upcomingByDate(
      [
        at({ id: 'a' }),
        at({ id: 'b', doneAt: 'x' }),
        at({ id: 'c', deletedAt: 'x' }),
        at({ id: 'd', date: '2026-11-01' }),
        at({ id: 'e', date: '2026-11-12', startTime: '08:00' }),
      ],
      now,
    );
    expect(groups.map((g) => [g.date, g.items.map((i) => i.id)])).toEqual([
      ['2026-11-12', ['e']],
      ['2026-11-14', ['a']],
    ]);
  });

  it('clash ignores done and other people’s items, and caps the default hour at midnight', () => {
    const now = { date: '2026-11-10', time: '09:00' };
    const all = [
      at({ id: 'x', ownerId: 'b', startTime: '23:30' }),
      at({ id: 'y', ownerId: 'a', startTime: '18:00' }),
      at({ id: 'z', ownerId: 'b', startTime: '18:00', doneAt: 'x' }),
    ];
    expect(findClash(all, 'b', { date: '2026-11-14', startTime: '18:15', endTime: null }, now)).toBeNull();
    expect(findClash(all, 'b', { date: '2026-11-14', startTime: '23:45', endTime: null }, now)?.id).toBe('x');
  });
});
