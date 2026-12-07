/**
 * Google Calendar for FR13: consent, the TeamHome calendar, free/busy, and
 * writing events. `fetch` is passed in so tests can stand in for Google.
 *
 * Scope allowlist (PRD section 10, item 19): exactly these two. A test fails
 * if anything else is asked for.
 *   calendar.app.created  make and change only calendars TeamHome created
 *   calendar.freebusy     when you're busy, never what the events are
 */
import {
  firstOverlap,
  googleEvent,
  openToken,
  syncPlan,
  type BusyBlock,
  type CalCommitment,
  type CalendarScope,
  type CalLink,
} from './calendar.ts';

export const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/calendar.app.created',
  'https://www.googleapis.com/auth/calendar.freebusy',
] as const;

const API = 'https://www.googleapis.com/calendar/v3';

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export class GoogleRevoked extends Error {
  constructor() {
    super('google_revoked');
  }
}

export interface GoogleClient {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetch: Fetch;
}

export function consentUrl(g: Pick<GoogleClient, 'clientId' | 'redirectUri'>, state: string): string {
  const q = new URLSearchParams({
    client_id: g.clientId,
    redirect_uri: g.redirectUri,
    response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'false',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

async function json<T>(res: Response, what: string): Promise<T> {
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    if (res.status === 400 && body.includes('invalid_grant')) throw new GoogleRevoked();
    if (res.status === 401) throw new GoogleRevoked();
    throw new Error(`${what} ${res.status}`);
  }
  return (await res.json()) as T;
}

export async function exchangeCode(g: GoogleClient, code: string) {
  const res = await g.fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: g.clientId,
      client_secret: g.clientSecret,
      redirect_uri: g.redirectUri,
      grant_type: 'authorization_code',
    }).toString(),
  });
  const t = await json<{ access_token: string; refresh_token?: string; scope?: string }>(res, 'token');
  if (!t.refresh_token) throw new Error('no_refresh_token');
  // Someone could untick a box on the consent screen: both are needed.
  const granted = (t.scope ?? '').split(' ');
  if (!GOOGLE_SCOPES.every((s) => granted.includes(s))) throw new Error('scopes_missing');
  return { accessToken: t.access_token, refreshToken: t.refresh_token };
}

export async function accessToken(g: GoogleClient, refreshToken: string): Promise<string> {
  const res = await g.fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: g.clientId,
      client_secret: g.clientSecret,
      grant_type: 'refresh_token',
    }).toString(),
  });
  return (await json<{ access_token: string }>(res, 'refresh')).access_token;
}

export async function revoke(g: GoogleClient, token: string) {
  await g
    .fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: 'POST' })
    .catch(() => {});
}

const auth = (token: string) => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json' });

export async function createTeamHomeCalendar(g: GoogleClient, token: string, timezone: string): Promise<string> {
  const res = await g.fetch(`${API}/calendars`, {
    method: 'POST',
    headers: auth(token),
    body: JSON.stringify({ summary: 'TeamHome', description: 'Shared commitments from TeamHome.', timeZone: timezone }),
  });
  return (await json<{ id: string }>(res, 'create_calendar')).id;
}

export async function deleteCalendar(g: GoogleClient, token: string, calendarId: string) {
  const res = await g.fetch(`${API}/calendars/${encodeURIComponent(calendarId)}`, {
    method: 'DELETE',
    headers: auth(token),
  });
  if (!res.ok && res.status !== 404 && res.status !== 410) throw new Error(`delete_calendar ${res.status}`);
}

/** Busy blocks in the person's main calendar. Times only: Google never sends titles for free/busy. */
export async function freeBusy(g: GoogleClient, token: string, from: Date, to: Date): Promise<BusyBlock[]> {
  const res = await g.fetch(`${API}/freeBusy`, {
    method: 'POST',
    headers: auth(token),
    body: JSON.stringify({ timeMin: from.toISOString(), timeMax: to.toISOString(), items: [{ id: 'primary' }] }),
  });
  const body = await json<{ calendars?: Record<string, { busy?: BusyBlock[]; errors?: unknown[] }> }>(res, 'freebusy');
  const cal = body.calendars?.primary;
  if (!cal || cal.errors?.length) throw new Error('freebusy_unavailable');
  return cal.busy ?? [];
}

// ---------------------------------------------------------------------------
// Writing the TeamHome calendar

export interface SyncJob {
  member_id: string;
  token: string;
  calendar_id: string;
  scope: CalendarScope;
  timezone: string;
  names: Record<string, string>;
  commitments: CalCommitment[];
  links: CalLink[];
}

export interface SyncDeps {
  rpc<T = unknown>(fn: string, args?: Record<string, unknown>): Promise<T>;
  google: GoogleClient;
  /** Key for tokens at rest. */
  tokenKey: string;
  now(): Date;
}

export async function syncOne(deps: SyncDeps, job: SyncJob, started = deps.now().toISOString()) {
  const written: CalLink[] = [];
  const removed: string[] = [];
  let error: string | null = null;
  try {
    const token = await accessToken(deps.google, await openToken(job.token, deps.tokenKey));
    const plan = syncPlan(job.commitments, job.links, job.scope, job.member_id);
    const url = `${API}/calendars/${encodeURIComponent(job.calendar_id)}/events`;
    for (const c of plan.create) {
      const res = await deps.google.fetch(url, {
        method: 'POST',
        headers: auth(token),
        body: JSON.stringify(googleEvent(c, job.member_id, job.names, job.timezone)),
      });
      const e = await json<{ id: string }>(res, 'insert_event');
      written.push({ commitmentId: c.id, externalId: e.id, version: c.version });
    }
    for (const { c, externalId } of plan.update) {
      const res = await deps.google.fetch(`${url}/${encodeURIComponent(externalId)}`, {
        method: 'PUT',
        headers: auth(token),
        body: JSON.stringify(googleEvent(c, job.member_id, job.names, job.timezone)),
      });
      if (res.status === 404 || res.status === 410) {
        // Deleted in Google by the person: write it again.
        const again = await deps.google.fetch(url, {
          method: 'POST',
          headers: auth(token),
          body: JSON.stringify(googleEvent(c, job.member_id, job.names, job.timezone)),
        });
        written.push({
          commitmentId: c.id,
          externalId: (await json<{ id: string }>(again, 'insert_event')).id,
          version: c.version,
        });
      } else {
        await json(res, 'update_event');
        written.push({ commitmentId: c.id, externalId, version: c.version });
      }
    }
    for (const r of plan.remove) {
      const res = await deps.google.fetch(`${url}/${encodeURIComponent(r.externalId)}`, {
        method: 'DELETE',
        headers: auth(token),
      });
      if (!res.ok && res.status !== 404 && res.status !== 410) throw new Error(`delete_event ${res.status}`);
      removed.push(r.commitmentId);
    }
  } catch (e) {
    if (e instanceof GoogleRevoked) {
      // Access was removed in Google: TeamHome stops writing and says so in You.
      await deps.rpc('google_calendar_remove', { p_member: job.member_id });
      return { written: 0, removed: 0, error: 'revoked' };
    }
    error = String((e as Error)?.message ?? e).slice(0, 200);
  }
  await deps.rpc('google_sync_record', {
    p_member: job.member_id,
    p_started: started,
    p_written: written,
    p_removed: removed,
    p_error: error,
  });
  return { written: written.length, removed: removed.length, error };
}

export async function runGoogleSync(deps: SyncDeps) {
  // Taken before reading, so a change made while writing is picked up next time.
  const started = deps.now().toISOString();
  const jobs = (await deps.rpc<SyncJob[]>('google_sync_batch', { p_limit: 20 })) ?? [];
  const out = [];
  for (const j of jobs) out.push(await syncOne(deps, j, started));
  return { calendars: jobs.length, results: out };
}

// ---------------------------------------------------------------------------
// Is this person busy then?

export type BusyAnswer =
  | { status: 'not_connected' }
  | { status: 'free'; provider: 'google' | 'apple'; asOf?: string | null }
  | { status: 'busy'; provider: 'google' | 'apple'; from: string; to: string; asOf?: string | null }
  | { status: 'failed'; provider: 'google' | 'apple' | null };

export interface BusyDeps {
  /** calendar_busy_lookup, run as the signed-in person (checks they share a space). */
  lookup(
    member: string,
    from: Date,
    to: Date,
  ): Promise<{
    provider: 'google' | 'apple' | null;
    busy?: boolean;
    busy_from?: string;
    busy_to?: string;
    /** apple: when the phone last sent busy times. */
    as_of?: string | null;
  }>;
  /** google_calendar_token, run with the service role. */
  token(member: string): Promise<{ token: string } | null>;
  google: GoogleClient;
  tokenKey: string;
}

export async function busyAt(deps: BusyDeps, member: string, from: Date, to: Date): Promise<BusyAnswer> {
  const l = await deps.lookup(member, from, to);
  if (!l.provider) return { status: 'not_connected' };
  if (l.provider === 'apple') {
    const asOf = l.as_of ? new Date(l.as_of).toISOString() : null;
    return l.busy && l.busy_from && l.busy_to
      ? {
          status: 'busy',
          provider: 'apple',
          from: new Date(l.busy_from).toISOString(),
          to: new Date(l.busy_to).toISOString(),
          asOf,
        }
      : { status: 'free', provider: 'apple', asOf };
  }
  try {
    const t = await deps.token(member);
    if (!t?.token) return { status: 'not_connected' };
    const access = await accessToken(deps.google, await openToken(t.token, deps.tokenKey));
    const hit = firstOverlap(await freeBusy(deps.google, access, from, to), { start: from, end: to });
    return hit
      ? { status: 'busy', provider: 'google', from: hit.start, to: hit.end }
      : { status: 'free', provider: 'google' };
  } catch {
    return { status: 'failed', provider: 'google' };
  }
}
