/** Screen-level usage: which screen is showing, time on it, and the tables built on it. */
import { describe, expect, it } from 'vitest';
import {
  _resetScreens,
  MAX_SECONDS,
  pauseScreen,
  resumeScreen,
  screenForPath,
  setHomeTab,
  setRoute,
} from '../src/telemetry/screens';
import { flush, setSink, type QueuedEvent } from '../src/telemetry/track';
import { newDatabase, rpc, signIn, USERS } from './drivers';

describe('following the screens', () => {
  it('names routes, and leaves sign-in and links out', () => {
    expect(screenForPath('/')).toBe('home');
    expect(screenForPath('/commitment/abc')).toBe('detail');
    expect(screenForPath('/cant-do/abc')).toBe('cant_do');
    expect(screenForPath('/add')).toBe('add');
    expect(screenForPath('/add', { id: 'abc' })).toBe('edit');
    expect(screenForPath('/join/ABC123')).toBeNull();
  });

  it('records each screen shown and the seconds spent, capped, with background stays marked resumed', async () => {
    let now = 0;
    _resetScreens(() => now);
    const sent: QueuedEvent[] = [];
    setSink(async (b) => {
      sent.push(...b);
    });

    setRoute('/'); // Upcoming
    now = 12_000;
    setHomeTab('inbox', 3); // 12 s on Upcoming
    now = 15_000;
    setRoute('/commitment/x'); // 3 s on Needs action
    now = 15_000 + 2 * MAX_SECONDS * 1000;
    setRoute('/'); // detail left open: capped
    now += 4_000;
    pauseScreen(); // 4 s on Needs action, then the app goes away
    now += 60_000;
    resumeScreen();
    now += 5_000;
    setHomeTab('you'); // 5 s more on Needs action, resumed
    now += 1_000;
    setRoute('/add', { id: 'x' }); // You 1 s, then the edit sheet

    await flush();
    const got = sent.map((e) => [e.name, e.props]);
    expect(got).toEqual([
      ['screen_viewed', { screen: 'upcoming' }],
      ['screen_time', { screen: 'upcoming', seconds: 12 }],
      ['screen_viewed', { screen: 'needs_action', item_count: 3 }],
      ['screen_time', { screen: 'needs_action', seconds: 3 }],
      ['screen_viewed', { screen: 'detail' }],
      ['screen_time', { screen: 'detail', seconds: MAX_SECONDS, capped: true }],
      ['screen_viewed', { screen: 'needs_action', item_count: 3 }],
      ['screen_time', { screen: 'needs_action', seconds: 4 }],
      ['screen_time', { screen: 'needs_action', seconds: 5, resumed: true }],
      ['screen_viewed', { screen: 'you' }],
      ['screen_time', { screen: 'you', seconds: 1 }],
      ['screen_viewed', { screen: 'edit' }],
    ]);
    setSink(null);
  });
});

describe('the tables', () => {
  it('visits, total and typical time per person and screen, and per screen overall', async () => {
    const db = await newDatabase();
    await db.query(`select set_config('th.now', '2026-11-02T09:00:00Z', false)`);
    for (const id of Object.values(USERS)) await db.query('insert into auth.users (id) values ($1)', [id]);
    await signIn(db, USERS.priya);
    const s = await rpc<{ invite_code: string }>(db, `select public.create_space('Home', 'Europe/London', 'Priya', 'Daniel') as j`, []);
    await signIn(db, USERS.daniel);
    await rpc(db, 'select public.join_space($1) as j', [s.invite_code]);

    const stays = (rows: [string, number, boolean?][]) =>
      JSON.stringify(rows.map(([screen, seconds, resumed]) => ({ name: 'screen_time', props: { screen, seconds, ...(resumed ? { resumed } : {}) } })));
    await signIn(db, USERS.priya);
    await rpc(db, 'select public.track_events($1) as j', [stays([['upcoming', 30], ['upcoming', 90], ['upcoming', 60, true], ['detail', 20]])]);
    await signIn(db, USERS.daniel);
    await rpc(db, 'select public.track_events($1) as j', [stays([['needs_action', 10], ['upcoming', 6]])]);

    const usage = await db.query<Record<string, unknown>>(
      'select partner, screen, visits, total_minutes, typical_seconds from analytics.screen_usage',
    );
    expect(usage.rows.map((r) => [r.partner, r.screen, Number(r.visits), Number(r.total_minutes), Number(r.typical_seconds)])).toEqual([
      ['A (made the space)', 'Upcoming', 2, 3, 60],
      ['A (made the space)', 'Item details', 1, 0.3, 20],
      ['B (invited)', 'Upcoming', 1, 0.1, 6],
      ['B (invited)', 'Needs action', 1, 0.2, 10],
    ]);

    const summary = await db.query<Record<string, unknown>>('select screen, people, visits from analytics.screen_summary');
    expect(summary.rows.map((r) => [r.screen, Number(r.people), Number(r.visits)])).toEqual([
      ['Upcoming', 2, 3],
      ['Needs action', 1, 1],
      ['Item details', 1, 1],
    ]);
  });
});
