import { describe, expect, it } from 'vitest';
import type { Commitment } from '../src/domain/types';
import { buildWeek, shiftDays, visibleMarkers, weekDates, weekStart } from '../src/domain/week';
import { weekRange } from '../src/ui/format';

const base: Commitment = {
  id: 'c1', spaceId: 's', title: 'X', date: '2026-11-17', startTime: null, endTime: null, location: null, note: null,
  ownerId: null, assignedBy: null, assignedAt: null, needsGotIt: false, gotItAt: null, handoffRequestedAt: null,
  handoffReason: null, doneAt: null, deletedAt: null, deletedBy: null, createdBy: 'a', createdAt: '2026-11-10T09:00:00Z',
  updatedAt: '2026-11-10T09:00:00Z', version: 1, source: 'app', aiCreated: false, aiFlags: {},
};
let seq = 0;
const at = (o: Partial<Commitment>): Commitment => ({ ...base, id: `c${++seq}`, ...o });

describe('week', () => {
  it('starts on Sunday by default and follows the phone’s first day otherwise', () => {
    // Wed 18 Nov 2026
    expect(weekStart('2026-11-18')).toBe('2026-11-15');
    expect(weekStart('2026-11-15')).toBe('2026-11-15');
    expect(weekStart('2026-11-21')).toBe('2026-11-15');
    expect(weekStart('2026-11-18', 1)).toBe('2026-11-16'); // Monday-first phone
    expect(weekStart('2026-11-15', 1)).toBe('2026-11-09'); // Sunday is the last day of a Monday week
    expect(weekStart('2026-11-18', 6)).toBe('2026-11-14'); // Saturday-first phone
  });

  it('crosses months and years', () => {
    expect(weekDates('2026-12-27')).toEqual([
      '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02',
    ]);
    expect(shiftDays('2026-11-29', 7)).toBe('2026-12-06');
    expect(weekRange('2026-11-15', '2026-11-21')).toBe('Sun 15 – Sat 21 Nov');
    expect(weekRange('2026-11-29', '2026-12-05')).toBe('Sun 29 Nov – Sat 5 Dec');
  });

  it('groups the whole week by day, all-day first, and leaves out deleted items and other weeks', () => {
    const now = { date: '2026-11-18', time: '12:00' };
    const all = [
      at({ title: 'Swim', date: '2026-11-17', startTime: '17:30', ownerId: 'b' }),
      at({ title: 'Form', date: '2026-11-17', ownerId: null }),
      at({ title: 'Gone', date: '2026-11-17', deletedAt: '2026-11-11T00:00:00Z' }),
      at({ title: 'Next week', date: '2026-11-22' }),
      at({ title: 'Last week', date: '2026-11-14' }),
      at({ title: 'Earlier this week', date: '2026-11-15', startTime: '09:00', ownerId: 'a', doneAt: '2026-11-15T10:00:00Z' }),
    ];
    const w = buildWeek(all, '2026-11-15', now);
    expect(w.start).toBe('2026-11-15');
    expect(w.end).toBe('2026-11-21');
    expect(w.days).toHaveLength(7);
    expect(w.days[0].items.map((c) => c.title)).toEqual(['Earlier this week']);
    expect(w.days[2].items.map((c) => c.title)).toEqual(['Form', 'Swim']);
    expect(w.days[2].markers).toEqual([{ kind: 'not_decided' }, { kind: 'owner', ownerId: 'b' }]);
    expect(w.days[2].notDecided).toBe(1);
    expect(w.total).toBe(3);
  });

  it('counts only Not decided items still ahead as open', () => {
    const now = { date: '2026-11-18', time: '12:00' };
    const all = [
      at({ date: '2026-11-16' }), // past, nobody had it
      at({ date: '2026-11-18', startTime: '09:00' }), // earlier today, past
      at({ date: '2026-11-18', startTime: '18:00' }), // later today
      at({ date: '2026-11-20' }),
      at({ date: '2026-11-20', doneAt: '2026-11-17T00:00:00Z' }), // done
      at({ date: '2026-11-21', ownerId: 'a' }),
    ];
    expect(buildWeek(all, '2026-11-15', now).openNotDecided).toBe(2);
  });

  it('shows at most three markers per day, then +n', () => {
    const m = { kind: 'not_decided' } as const;
    expect(visibleMarkers([m, m, m])).toEqual({ shown: [m, m, m], more: 0 });
    expect(visibleMarkers([m, m, m, m, m])).toEqual({ shown: [m, m], more: 3 });
  });
});
