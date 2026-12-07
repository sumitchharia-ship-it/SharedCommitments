// FR13, iPhone calendars: the partner's busy times come from their phone, so
// checks say how old they are when it matters.
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/calendar/apple', () => ({ phoneCalendarSupported: false, phoneBusy: async () => [] }));

import { ago, calendarNote, checkBusy } from '../src/calendar/check';
import type { Backend, BusyAnswer } from '../src/data/backend';
import { busyAt } from '../supabase/functions/_shared/google';

const NOW = new Date('2026-12-08T12:00:00Z');
const item = { date: '2026-12-08', startTime: '15:00', endTime: '16:00' };

function backendAnswering(a: BusyAnswer): Backend {
  return { busyAt: async () => a } as unknown as Backend;
}
const check = (a: BusyAnswer) =>
  checkBusy({
    backend: backendAnswering(a),
    memberId: 'daniel',
    me: 'priya',
    myCalendar: null,
    item,
    timezone: 'UTC',
    now: NOW,
  });

describe('how old busy times are', () => {
  it('says ago in plain words', () => {
    expect(ago('2026-12-08T11:59:30Z', NOW)).toBe('1 minute ago');
    expect(ago('2026-12-08T11:20:00Z', NOW)).toBe('40 minutes ago');
    expect(ago('2026-12-08T09:00:00Z', NOW)).toBe('3 hours ago');
    expect(ago('2026-12-07T11:00:00Z', NOW)).toBe('1 day ago');
    expect(ago('2026-12-05T12:00:00Z', NOW)).toBe('3 days ago');
  });

  it('adds "as of" to busy times only when they are old', async () => {
    const busy = { status: 'busy' as const, from: '2026-12-08T15:00:00Z', to: '2026-12-08T16:00:00Z' };
    expect((await check({ ...busy, asOf: '2026-12-08T11:50:00Z' })).when).toBe('15:00–16:00');
    expect((await check({ ...busy, asOf: '2026-12-08T09:00:00Z' })).when).toBe('15:00–16:00, as of 3 hours ago');
    expect((await check(busy)).when).toBe('15:00–16:00'); // Google: always live
  });

  it('notes a free answer from a phone not heard from in a while', async () => {
    expect(calendarNote(await check({ status: 'free', asOf: '2026-12-08T09:00:00Z' }), 'Daniel', NOW)).toBe('');
    expect(calendarNote(await check({ status: 'free', asOf: '2026-12-06T12:00:00Z' }), 'Daniel', NOW)).toBe(
      " Daniel's calendar was last updated 2 days ago.",
    );
    expect(calendarNote(await check({ status: 'free', asOf: null }), 'Daniel', NOW)).toBe(
      " Daniel's calendar hasn't been shared from their phone yet.",
    );
    expect(calendarNote(await check({ status: 'free' }), 'Daniel', NOW)).toBe('');
    expect(calendarNote(await check({ status: 'failed' }), 'Daniel', NOW)).toBe(" Couldn't check Daniel's calendar.");
    expect(calendarNote({ status: 'failed' }, 'me', NOW)).toBe(" Couldn't check your calendar.");
  });

  it('passes on when the phone last sent busy times', async () => {
    const deps = (l: object) => ({
      lookup: async () => l as never,
      token: async () => null,
      google: {} as never,
      tokenKey: '',
    });
    const f = new Date('2026-12-08T15:00:00Z');
    const t = new Date('2026-12-08T16:00:00Z');
    expect(
      await busyAt(deps({ provider: 'apple', busy: false, as_of: '2026-12-08T09:00:00+00:00' }), 'd', f, t),
    ).toEqual({
      status: 'free',
      provider: 'apple',
      asOf: '2026-12-08T09:00:00.000Z',
    });
    expect(await busyAt(deps({ provider: 'apple', busy: false, as_of: null }), 'd', f, t)).toEqual({
      status: 'free',
      provider: 'apple',
      asOf: null,
    });
  });
});
