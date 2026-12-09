/**
 * Which screen is showing, and for how long (screen-level usage).
 *
 * One place decides the current screen from the route and, on the home route,
 * the selected tab. Each change records screen_viewed for the new screen and
 * screen_time for the one being left: its name and the seconds spent, nothing
 * that was on it. A stretch is capped at 10 minutes, so a phone left open on
 * a screen doesn't count as hours. Going to the background ends the stretch;
 * coming back starts a new one marked resumed, so it isn't counted as a
 * second visit.
 */
import { track } from './track';

export type ScreenName = 'upcoming' | 'needs_action' | 'you' | 'detail' | 'add' | 'edit' | 'cant_do';
export type HomeTab = 'upcoming' | 'inbox' | 'you';

export const MAX_SECONDS = 600;

let clock: () => number = () => Date.now();
let route: ScreenName | 'home' | null = null;
let homeTab: HomeTab = 'upcoming';
let needsActionCount: number | undefined;
let current: { screen: ScreenName; since: number; resumed: boolean } | null = null;
let paused = false;

/** The screen for an Expo Router path; "home" means: ask the selected tab. */
export function screenForPath(pathname: string, params: { id?: string } = {}): ScreenName | 'home' | null {
  if (pathname === '/' || pathname === '') return 'home';
  if (pathname.startsWith('/commitment/')) return 'detail';
  if (pathname.startsWith('/cant-do/')) return 'cant_do';
  if (pathname.startsWith('/add')) return params.id ? 'edit' : 'add';
  return null; // sign-in, join links and callbacks: not screens people use
}

function resolved(): ScreenName | null {
  if (route === 'home') return homeTab === 'inbox' ? 'needs_action' : homeTab;
  return route;
}

function leave(now: number) {
  if (!current) return;
  const seconds = Math.max(0, (now - current.since) / 1000);
  track('screen_time', {
    screen: current.screen,
    seconds: Math.min(seconds, MAX_SECONDS),
    ...(seconds > MAX_SECONDS ? { capped: true } : {}),
    ...(current.resumed ? { resumed: true } : {}),
  });
  current = null;
}

function update() {
  if (paused) return;
  const next = resolved();
  if (current?.screen === next) return;
  const now = clock();
  leave(now);
  if (!next) return;
  current = { screen: next, since: now, resumed: false };
  track('screen_viewed', next === 'needs_action' && needsActionCount !== undefined
    ? { screen: next, item_count: needsActionCount }
    : { screen: next });
}

/** The route changed (root layout). */
export function setRoute(pathname: string, params: { id?: string } = {}) {
  route = screenForPath(pathname, params);
  update();
}

/** The home screen's tab changed; itemCount is the Needs action badge. */
export function setHomeTab(tab: HomeTab, itemCount?: number) {
  homeTab = tab;
  needsActionCount = itemCount;
  update();
}

/** App went to the background: end the current stretch. */
export function pauseScreen() {
  if (paused) return;
  leave(clock());
  paused = true;
}

/** App is back: the same screen continues, as a resumed stretch. */
export function resumeScreen() {
  if (!paused) return;
  paused = false;
  const s = resolved();
  if (s) current = { screen: s, since: clock(), resumed: true };
}

/** For tests. */
export function _resetScreens(now: () => number) {
  clock = now;
  route = null;
  homeTab = 'upcoming';
  needsActionCount = undefined;
  current = null;
  paused = false;
}
