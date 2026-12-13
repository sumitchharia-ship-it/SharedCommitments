/**
 * Notification delivery rules (PRD v0.10 FR11 and FR5), as a pure function.
 *
 * The delivery worker (supabase/functions/deliver-notifications) loads each
 * recipient's due notices and context, calls `planDelivery`, sends what it
 * returns and records the outcomes. Keeping the rules here, with no I/O, lets
 * the app's test suite cover them (tests/plan.test.ts) and the demo mode
 * preview them.
 *
 * Rules:
 * - Quiet hours (default 22:00-07:00, the recipient's time zone): notices are
 *   held until they end, unless the commitment starts before then, in which
 *   case they go out silently.
 * - Batching: assignments from the partner within 10 minutes of the last
 *   assignment push are held to the end of that window and combined.
 * - Daily cap: at most 5 non-urgent notices per person per local day. The 6th
 *   is one summary ("4 more things from Priya today") and the last of the
 *   day; after that, items only appear in Needs action. Urgent notices (the
 *   commitment is within 24 hours) always go out and don't count.
 * - Channel: push when the person has a device registered; email while they
 *   don't (or when they turned email on). Neither: the inbox is enough.
 * - Stale notices are dropped: an assignment that is no longer theirs, or a
 *   commitment deleted since, never buzzes.
 * - Titles can be hidden on the lock screen ("Priya assigned you a commitment").
 * - Got it never notifies (it is not an outbox kind at all).
 * - The partner deleting their account ('partner_left') goes by push and by
 *   email (unless email is Off), never counts toward the cap, and waits for
 *   quiet hours to end like anything else.
 */

export type NoticeKind =
  | 'assigned'
  | 'withdrawn'
  | 'declined'
  | 'handoff_requested'
  | 'handoff_cancelled'
  | 'handoff_accepted'
  | 'handoff_declined'
  | 'time_changed'
  | 'edited'
  | 'deleted'
  | 'partner_joined'
  /** The partner deleted their account (reason = how many of their items are now Not decided). */
  | 'partner_left'
  | 'reminder'
  | 'not_decided'
  // Email forwarding (FR12), to the forwarder about their own email.
  | 'email_added'
  | 'email_no_event'
  | 'email_sender_check'
  | 'email_rejected';

export interface NoticeCommitment {
  id: string;
  title: string;
  /** "YYYY-MM-DD", couple's time zone. */
  date: string;
  /** "HH:MM" or null for all-day. */
  startTime: string | null;
  ownerId: string | null;
  handoffPending: boolean;
  needsGotIt: boolean;
  gotIt: boolean;
  deleted: boolean;
  /** Added by AI from an email with a field still to check (FR12). */
  needsCheck?: boolean;
}

export interface PendingNotice {
  id: string;
  kind: NoticeKind;
  /** Display name of whoever caused it; null for system reminders. */
  actorName: string | null;
  reason: string | null;
  createdAt: string;
  commitment: NoticeCommitment | null;
}

export interface RecipientContext {
  memberId: string;
  partnerName: string;
  spaceName: string;
  /** Local "now" in the couple's time zone. */
  now: { date: string; time: string };
  /** Absolute now, ISO. */
  nowIso: string;
  quietStart: string; // "22:00"
  quietEnd: string; // "07:00"
  hideTitles: boolean;
  hasPushDevice: boolean;
  /** 'auto': email only while push is off. 'on': always also email. 'off': never. */
  emailUpdates: 'auto' | 'on' | 'off';
  email: string | null;
  joined: boolean;
  /** Non-urgent notices already sent today (local day), all channels. */
  sentTodayCount: number;
  capSummarySentToday: boolean;
  /** When the last assignment notice was sent to this person, ISO. */
  lastAssignmentSentAt: string | null;
}

export type Category =
  | 'assignment'
  | 'assignment_today'
  | 'assignment_check'
  | 'handoff'
  | 'time_changed'
  | 'not_decided'
  | 'email_added';

export interface OutgoingMessage {
  channel: 'push' | 'email';
  noticeIds: string[];
  title: string;
  body: string;
  /** Lock-screen action set (push only). */
  category: Category | null;
  data: { commitmentId: string | null; kind: NoticeKind | 'batch' | 'cap_summary' };
  silent: boolean;
  countsTowardCap: boolean;
  isCapSummary: boolean;
}

export type OutcomeStatus = 'sent' | 'held' | 'capped' | 'skipped' | 'failed';

export interface Outcome {
  id: string;
  status: OutcomeStatus;
  /** For held notices: when to look again (ISO). */
  retryAfter?: string;
  note?: string;
}

export interface DeliveryPlan {
  messages: OutgoingMessage[];
  outcomes: Outcome[];
}

export const DAILY_CAP = 5;
export const BATCH_WINDOW_MIN = 10;
export const URGENT_WITHIN_MIN = 24 * 60;

// ---------------------------------------------------------------------------
// Time helpers (local wall clock, minutes)

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function toMinutes(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

function dayIndex(date: string): number {
  return Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000);
}

/** Minutes from local now until the commitment starts (all-day = start of its day). */
export function minutesUntil(
  c: Pick<NoticeCommitment, 'date' | 'startTime'>,
  now: { date: string; time: string },
): number {
  const days = dayIndex(c.date) - dayIndex(now.date);
  return days * 1440 + (c.startTime ? toMinutes(c.startTime) : 0) - toMinutes(now.time);
}

export function inQuietHours(nowTime: string, start: string, end: string): boolean {
  const n = toMinutes(nowTime);
  const s = toMinutes(start);
  const e = toMinutes(end);
  if (s === e) return false;
  return s < e ? n >= s && n < e : n >= s || n < e;
}

/** Minutes from now until quiet hours end (only meaningful inside quiet hours). */
function minutesUntilQuietEnd(nowTime: string, end: string): number {
  const d = toMinutes(end) - toMinutes(nowTime);
  return d > 0 ? d : d + 1440;
}

function addMinutesIso(iso: string, min: number): string {
  return new Date(Date.parse(iso) + min * 60_000).toISOString();
}

/** "Sat 10:00", "Today 17:30", "Tomorrow", "Thu" — short enough for a lock screen. */
export function whenText(c: Pick<NoticeCommitment, 'date' | 'startTime'>, now: { date: string }): string {
  const diff = dayIndex(c.date) - dayIndex(now.date);
  const dow = DAYS[new Date(`${c.date}T12:00:00Z`).getUTCDay()];
  let day: string;
  if (diff === 0) day = 'Today';
  else if (diff === 1) day = 'Tomorrow';
  else if (diff > 1 && diff < 7) day = dow;
  else {
    const d = new Date(`${c.date}T12:00:00Z`);
    day = `${dow} ${d.getUTCDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]}`;
  }
  return c.startTime ? `${day} ${c.startTime}` : day;
}

// ---------------------------------------------------------------------------
// Copy

interface Copy {
  title: string;
  body: string;
  category: Category | null;
}

export function copyFor(n: PendingNotice, ctx: RecipientContext): Copy {
  const who = n.actorName ?? ctx.partnerName;
  const c = n.commitment;
  const hide = ctx.hideTitles;
  const what = c ? (hide ? 'a commitment' : `${c.title}, ${whenText(c, ctx.now)}`) : '';
  const thing = c ? (hide ? 'a commitment' : c.title) : '';
  const onDay = c ? dayIndex(c.date) <= dayIndex(ctx.now.date) : false;
  const reason = n.reason && !hide ? ` "${n.reason}"` : '';
  switch (n.kind) {
    case 'assigned':
      if (n.reason === 'from_email') {
        return c?.needsCheck
          ? {
              title: hide ? `${who} assigned you a commitment` : `${who} assigned you: ${what}`,
              body: "Added by AI from an email they forwarded. The email wasn't clear on one detail, so check it before Got it.",
              category: 'assignment_check',
            }
          : {
              title: hide ? `${who} assigned you a commitment` : `${who} assigned you: ${what}`,
              body: "Added by AI from an email they forwarded. It's yours. Tap Got it so they know you've seen it.",
              category: onDay ? 'assignment_today' : 'assignment',
            };
      }
      return {
        title: hide ? `${who} assigned you a commitment` : `${who} assigned you: ${what}`,
        body: "It's yours. No reply needed. Tap Got it so they know you've seen it.",
        category: onDay ? 'assignment_today' : 'assignment',
      };
    case 'withdrawn':
      return {
        title: `${who} changed who has ${thing}`,
        body: "It's no longer yours. Nothing needed from you.",
        category: null,
      };
    case 'declined':
      return {
        title: `${who} can't do ${what}`,
        body: `${reason ? `${reason.trim()} · ` : ''}It's Not decided again. Open to take it or decide together.`,
        category: 'not_decided',
      };
    case 'handoff_requested':
      return {
        title: `${who} asked you to take over: ${what}`,
        body: `${reason ? `${reason.trim()} · ` : ''}It stays theirs until you say yes.`,
        category: 'handoff',
      };
    case 'handoff_cancelled':
      return {
        title: `${who} is keeping ${thing}`,
        body: 'They cancelled the handoff request. Nothing needed from you.',
        category: null,
      };
    case 'handoff_accepted':
      return { title: `${who} took ${thing}`, body: "It's theirs now.", category: null };
    case 'handoff_declined':
      return {
        title: `${who} can't take ${thing}`,
        body: "It's still yours. You can hand it back if you can't do it.",
        category: null,
      };
    case 'time_changed':
      return {
        title: hide
          ? `${who} changed the time of a commitment`
          : `${who} moved ${c?.title} to ${c ? whenText(c, ctx.now) : ''}`,
        body: "It's still yours. Tap Got it so they know you've seen the new time.",
        category: 'time_changed',
      };
    case 'edited':
      return { title: `${who} edited ${thing}`, body: 'Open it to see what changed.', category: null };
    case 'deleted':
      return { title: `${who} deleted ${thing}`, body: 'You can restore it from the app for 7 days.', category: null };
    case 'partner_joined':
      return {
        title: `${who} joined ${ctx.spaceName}`,
        body: 'Anything you gave them is waiting in their Needs action.',
        category: null,
      };
    case 'partner_left': {
      const n2 = Number(n.reason) || 0;
      const items =
        n2 === 0
          ? 'Your shared list is still here.'
          : `${n2 === 1 ? '1 thing they had is' : `${n2} things they had are`} now Not decided, in your Needs action.`;
      return {
        title: `${who} deleted their TeamHome account`,
        body: `They've left ${ctx.spaceName}. ${items} You can invite them again from You.`,
        category: null,
      };
    }
    case 'reminder':
      if (c?.handoffPending) {
        return c.ownerId === ctx.memberId
          ? {
              title: `${thing} is coming up and still yours`,
              body: `${ctx.partnerName} hasn't answered your handoff request yet.`,
              category: null,
            }
          : {
              title: `Still waiting for you: take over ${thing}?`,
              body: `${ctx.partnerName} keeps it until you decide.`,
              category: 'handoff',
            };
      }
      return {
        title: `Coming up: ${what}`,
        body: `It's yours. Tap Got it so ${ctx.partnerName} knows you've seen it.`,
        category: 'assignment_today',
      };
    case 'not_decided':
      return {
        title: `Still not decided: ${what}`,
        body: 'Nobody has this yet. Take it, or give it to your partner.',
        category: 'not_decided',
      };
    case 'email_added': {
      // reason "2" or "2:start_time": how many, and the first field to check.
      const [countText, field] = (n.reason ?? '1').split(':');
      const count = Number(countText) || 1;
      const check = field ? (FIELD_CHECK[field] ?? 'Check it') : null;
      const title =
        count === 1
          ? hide
            ? 'Added from your email'
            : `Added from your email: ${what}`
          : `${count} events added from your emails`;
      if (check) return { title, body: `${check}: the email wasn't clear.`, category: null };
      return {
        title,
        body:
          count === 1
            ? 'Labeled "Added by AI". Edit or delete it if anything is off.'
            : 'Labeled "Added by AI". Open to check them.',
        category: count === 1 ? 'email_added' : null,
      };
    }
    case 'email_no_event':
      return {
        title: hide ? 'No event found in your email' : `No event found in: ${n.reason ?? 'your email'}`,
        body: 'Nothing was added. Open TeamHome to add it yourself.',
        category: null,
      };
    case 'email_sender_check':
      return {
        title: 'Is this your email address?',
        body: `TeamHome got an email from ${n.reason}. Open You to say if it's yours, then it will be read.`,
        category: null,
      };
    case 'email_rejected':
      return { title: 'An email was not read', body: 'Open You to see why.', category: null };
  }
}

const FIELD_CHECK: Record<string, string> = {
  title: 'Check the name',
  date: 'Check the day',
  start_time: 'Check time',
  end_time: 'Check end time',
  location: 'Check place',
};

// ---------------------------------------------------------------------------

/** Is this notice still worth sending, given the commitment as it is now? */
function stillRelevant(n: PendingNotice, ctx: RecipientContext): boolean {
  const c = n.commitment;
  if (n.kind === 'partner_joined' || n.kind === 'partner_left' || n.kind === 'email_no_event' || n.kind === 'email_sender_check') return true;
  // In the app only (FR12 matrix): TeamHome shows it under Forward emails.
  if (n.kind === 'email_rejected') return false;
  if (!c) return false;
  if (c.deleted) return n.kind === 'deleted';
  if (n.kind === 'deleted') return false; // restored since
  if (minutesUntil(c, ctx.now) < -24 * 60) return false; // long past
  switch (n.kind) {
    case 'assigned':
    case 'time_changed':
      return c.ownerId === ctx.memberId && !c.gotIt;
    case 'handoff_requested':
      return c.handoffPending && c.ownerId !== ctx.memberId;
    case 'reminder':
      return c.ownerId === ctx.memberId ? c.handoffPending || (c.needsGotIt && !c.gotIt) : c.handoffPending;
    case 'not_decided':
    case 'declined':
      return c.ownerId === null;
    default:
      return true;
  }
}

function isUrgent(n: PendingNotice, ctx: RecipientContext): boolean {
  if (n.kind === 'partner_left') return true; // once, and too important to be capped
  if (!n.commitment) return false;
  const m = minutesUntil(n.commitment, ctx.now);
  return m <= URGENT_WITHIN_MIN;
}

export function planDelivery(ctx: RecipientContext, notices: PendingNotice[]): DeliveryPlan {
  const outcomes: Outcome[] = [];
  const messages: OutgoingMessage[] = [];
  const sorted = [...notices].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));

  // Not joined yet: everything waits, and arrives batched on join (FR9).
  if (!ctx.joined) {
    return { messages, outcomes: sorted.map((n) => ({ id: n.id, status: 'held', note: 'not_joined' })) };
  }

  const live: PendingNotice[] = [];
  for (const n of sorted) {
    if (stillRelevant(n, ctx)) live.push(n);
    else outcomes.push({ id: n.id, status: 'skipped', note: 'no_longer_relevant' });
  }

  const channel: 'push' | 'email' | null = ctx.hasPushDevice
    ? 'push'
    : ctx.emailUpdates !== 'off' && ctx.email
      ? 'email'
      : null;
  if (!channel) {
    for (const n of live) outcomes.push({ id: n.id, status: 'skipped', note: 'no_channel' });
    return { messages, outcomes };
  }
  const alsoEmail = channel === 'push' && ctx.emailUpdates === 'on' && !!ctx.email;

  // Quiet hours.
  const quiet = inQuietHours(ctx.now.time, ctx.quietStart, ctx.quietEnd);
  const quietLeft = quiet ? minutesUntilQuietEnd(ctx.now.time, ctx.quietEnd) : 0;
  const ready: { n: PendingNotice; silent: boolean }[] = [];
  for (const n of live) {
    if (!quiet) {
      ready.push({ n, silent: false });
      continue;
    }
    const startsBeforeQuietEnds = n.commitment ? minutesUntil(n.commitment, ctx.now) < quietLeft : false;
    if (startsBeforeQuietEnds) ready.push({ n, silent: true });
    else
      outcomes.push({
        id: n.id,
        status: 'held',
        retryAfter: addMinutesIso(ctx.nowIso, quietLeft),
        note: 'quiet_hours',
      });
  }

  // Batching window for assignments.
  const assigned = ready.filter((r) => r.n.kind === 'assigned');
  const others = ready.filter((r) => r.n.kind !== 'assigned');
  const sinceLast = ctx.lastAssignmentSentAt
    ? (Date.parse(ctx.nowIso) - Date.parse(ctx.lastAssignmentSentAt)) / 60_000
    : Infinity;
  const units: { notices: PendingNotice[]; silent: boolean }[] = others.map((r) => ({
    notices: [r.n],
    silent: r.silent,
  }));
  if (assigned.length) {
    const urgentOnes = assigned.filter((r) => isUrgent(r.n, ctx));
    const rest = assigned.filter((r) => !isUrgent(r.n, ctx));
    // Urgent assignments never wait for the window.
    for (const r of urgentOnes) units.push({ notices: [r.n], silent: r.silent });
    if (rest.length) {
      if (sinceLast < BATCH_WINDOW_MIN && !quiet) {
        const retry = addMinutesIso(ctx.lastAssignmentSentAt!, BATCH_WINDOW_MIN);
        for (const r of rest) outcomes.push({ id: r.n.id, status: 'held', retryAfter: retry, note: 'batch_window' });
      } else {
        units.push({ notices: rest.map((r) => r.n), silent: rest.every((r) => r.silent) });
      }
    }
  }

  // Daily cap: urgent first (never capped), then the rest in order.
  let used = ctx.sentTodayCount;
  let summarySent = ctx.capSummarySentToday;
  const urgentUnits = units.filter((u) => u.notices.some((n) => isUrgent(n, ctx)));
  const normalUnits = units.filter((u) => !u.notices.some((n) => isUrgent(n, ctx)));
  const capped: PendingNotice[] = [];

  const emit = (u: { notices: PendingNotice[]; silent: boolean }, counts: boolean) => {
    const first = u.notices[0];
    let copy: Copy;
    let kind: OutgoingMessage['data']['kind'] = first.kind;
    if (u.notices.length > 1) {
      const who = first.actorName ?? ctx.partnerName;
      copy = {
        title: `${who} assigned you ${u.notices.length} commitments`,
        body: ctx.hideTitles
          ? 'Open Needs action to see them.'
          : u.notices.map((n) => `${n.commitment!.title}, ${whenText(n.commitment!, ctx.now)}`).join(' · '),
        category: null,
      };
      kind = 'batch';
    } else copy = copyFor(first, ctx);
    const base = {
      noticeIds: u.notices.map((n) => n.id),
      title: copy.title,
      body: copy.body,
      data: { commitmentId: u.notices.length > 1 ? null : (first.commitment?.id ?? null), kind },
      silent: u.silent,
      countsTowardCap: counts,
      isCapSummary: false,
    };
    messages.push({ ...base, channel, category: channel === 'push' ? copy.category : null });
    const emailToo = alsoEmail || (channel === 'push' && first.kind === 'partner_left' && ctx.emailUpdates !== 'off' && !!ctx.email);
    if (emailToo) messages.push({ ...base, channel: 'email', category: null, countsTowardCap: false });
    for (const n of u.notices) outcomes.push({ id: n.id, status: 'sent' });
  };

  for (const u of urgentUnits) emit(u, false);
  for (const u of normalUnits) {
    if (used < DAILY_CAP) {
      emit(u, true);
      used++;
    } else capped.push(...u.notices);
  }
  if (capped.length) {
    if (!summarySent) {
      const who = capped[0].actorName ?? ctx.partnerName;
      messages.push({
        channel,
        noticeIds: capped.map((n) => n.id),
        title: `${capped.length} more ${capped.length === 1 ? 'thing' : 'things'} from ${who} today`,
        body: "They're waiting in Needs action. That's the last buzz from TeamHome today.",
        category: null,
        data: { commitmentId: null, kind: 'cap_summary' },
        silent: quiet,
        countsTowardCap: true,
        isCapSummary: true,
      });
      summarySent = true;
    }
    for (const n of capped) outcomes.push({ id: n.id, status: 'capped' });
  }

  return { messages, outcomes };
}
