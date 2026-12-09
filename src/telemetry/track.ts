/**
 * Usage tracking from the phone (PRD v0.10 section 8). IDs and metadata only:
 * every property is a boolean, a number or a short lowercase token, so a
 * title, note, place, name or address can't be sent. The server checks the
 * same rule again and keeps only events listed in analytics.event_catalog
 * (supabase/migrations/20261210000000_telemetry.sql); keep the two in step.
 *
 * Events wait in a small queue (kept on the phone while offline) and go to
 * the server in batches. With no sink (demo mode, signed out, or Usage data
 * turned off) nothing is kept.
 *
 * No React Native imports here, so tests and plain modules can call track();
 * TelemetryHost plugs in the phone's storage, platform and app version.
 */

export type Token = string;
export interface EventProps {
  app_open: { push?: 'granted' | 'denied' | 'undetermined' | 'unsupported'; cold?: boolean };
  screen_viewed: {
    screen: 'upcoming' | 'needs_action' | 'you' | 'detail' | 'add' | 'edit' | 'cant_do';
    view?: 'list' | 'week';
    item_count?: number;
  };
  screen_time: {
    screen: EventProps['screen_viewed']['screen'];
    seconds: number;
    capped?: boolean;
    resumed?: boolean;
  };
  upcoming_view_switched: { view: 'list' | 'week' };
  commitment_added: {
    entry_point: 'add_tab' | 'share_sheet';
    who: 'me' | 'partner' | 'later';
    has_time: boolean;
    has_location: boolean;
    has_note: boolean;
    found_date?: boolean;
    found_time?: boolean;
    found_place?: boolean;
  };
  add_undo_used: Record<string, never>;
  add_view_opened: Record<string, never>;
  conflict_shown: {
    source: 'assign' | 'timechange' | 'handoff' | 'got_it' | 'accept' | 'take' | 'add_keep';
    against: 'synced' | 'calendar_busy' | 'own_calendar';
  };
  conflict_resolved: {
    source: EventProps['conflict_shown']['source'];
    against: EventProps['conflict_shown']['against'];
    choice: 'othertime' | 'self' | 'assign_anyway' | 'keep' | 'closed';
  };
  got_it_tapped: { surface: 'inbox' | 'detail' | 'lock_screen' };
  notification_opened: { kind: Token; action: Token; latency_min?: number };
  notification_action_failed: { reason: Token };
  invite_shared: { channel: 'link' | 'code' };
  forwarding_address_copied: { surface: Token };
  freebusy_check: { moment?: Token; result: 'free' | 'busy' | 'failed' | 'not_connected'; latency_ms?: number };
  calendar_connect_result: {
    provider: 'google' | 'apple' | 'none';
    result: 'connected' | 'cancelled' | 'failed' | 'not_now';
    surface?: Token;
  };
}
export type EventName = keyof EventProps;

export interface QueuedEvent {
  name: EventName;
  props: Record<string, boolean | number | string>;
  at: string;
  session: string;
  platform: string;
  app_version: string;
}

export type Sink = (events: QueuedEvent[]) => Promise<void>;

const TOKEN = /^[a-z0-9_]{1,32}$/;
const MAX_QUEUE = 500;
const BATCH = 50;
const STORE_KEY = 'teamhome.telemetry.queue';
const NEW_SESSION_AFTER_MS = 30 * 60 * 1000;

/** Drops anything that isn't a boolean, a finite number or a short token. */
export function cleanProps(props: object | undefined): Record<string, boolean | number | string> {
  const out: Record<string, boolean | number | string> = {};
  for (const [k, v] of Object.entries(props ?? {})) {
    if (typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e9) out[k] = Math.round(v * 1000) / 1000;
    else if (typeof v === 'string' && TOKEN.test(v)) out[k] = v;
  }
  return out;
}

const randomId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

let queue: QueuedEvent[] = [];
let sink: Sink | null = null;
// Until the app knows whether this person shares usage data, events wait in memory.
let off = false;
let session = randomId();
let lastActivity = Date.now();
let flushing: Promise<void> | null = null;
let loaded = false;
export interface Storage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}
let storage: Storage | null = null;
let platform = 'unknown';
let appVersion = '0';

/** Called once by TelemetryHost. */
export function configureTelemetry(opts: { storage: Storage; platform: string; appVersion: string }) {
  storage = opts.storage;
  platform = opts.platform;
  appVersion = opts.appVersion;
}

async function persist() {
  if (!storage) return;
  try {
    await storage.setItem(STORE_KEY, JSON.stringify(queue.slice(-MAX_QUEUE)));
  } catch {
    // Storage full or unavailable: the queue still lives in memory.
  }
}

async function loadSaved() {
  if (loaded || !storage) return;
  loaded = true;
  try {
    const saved = JSON.parse((await storage.getItem(STORE_KEY)) ?? '[]') as QueuedEvent[];
    if (Array.isArray(saved)) queue = [...saved, ...queue].slice(-MAX_QUEUE);
  } catch {
    // ignore a damaged queue
  }
}

/** Record one event. Never throws, never blocks the screen. */
export function track<N extends EventName>(name: N, props?: EventProps[N]): void {
  if (off) return;
  const now = Date.now();
  if (now - lastActivity > NEW_SESSION_AFTER_MS) session = randomId();
  lastActivity = now;
  queue.push({
    name,
    props: cleanProps(props),
    at: new Date(now).toISOString(),
    session,
    platform,
    app_version: appVersion,
  });
  if (queue.length > MAX_QUEUE) queue = queue.slice(-MAX_QUEUE);
  if (!sink) return;
  if (queue.length >= 20) void flush();
  else void persist();
}

/** Send what's waiting. Events stay queued if the phone is offline. */
export function flush(): Promise<void> {
  if (flushing) return flushing;
  flushing = (async () => {
    await loadSaved();
    while (sink && queue.length) {
      const batch = queue.slice(0, BATCH);
      try {
        await sink(batch);
      } catch {
        break; // offline: try again later
      }
      queue = queue.slice(batch.length);
    }
    await persist();
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

/**
 * Where events go. Null stops tracking and forgets anything not yet sent
 * (signed out, demo mode, or Usage data turned off).
 */
export function setSink(next: Sink | null): void {
  sink = next;
  off = !next;
  if (!next) {
    queue = [];
    void storage?.removeItem(STORE_KEY).catch(() => {});
  } else void flush();
}

/** For tests. */
export function _peek(): QueuedEvent[] {
  return queue;
}
