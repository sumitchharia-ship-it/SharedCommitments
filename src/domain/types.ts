/**
 * TeamHome core domain types.
 *
 * The server (supabase/migrations) is the source of truth for every ownership
 * change. These types mirror its rows so the app and the in-memory demo
 * backend speak the same language. Field names are camelCase here and
 * snake_case in Postgres; see src/data/supabaseBackend.ts for the mapping.
 */

export type MemberId = string;
export type CommitmentId = string;

/** A calendar date in the couple's time zone, "YYYY-MM-DD". */
export type LocalDate = string;
/** A wall-clock time in the couple's time zone, "HH:MM". */
export type LocalTime = string;

export interface Space {
  id: string;
  name: string;
  /** IANA time zone, e.g. "Europe/London". Dates and times are stored in it. */
  timezone: string;
  /** Set on the couple's first Got it, for the one-time "You're a team!" message. */
  firstGotItAt: string | null;
}

export interface Member {
  id: MemberId;
  spaceId: string;
  displayName: string;
  /** null until the invited partner signs in and joins. */
  joinedAt: string | null;
  /** Set when this person deleted their account; their slot is empty again until someone joins. */
  leftAt?: string | null;
}

export interface Commitment {
  id: CommitmentId;
  spaceId: string;
  title: string;
  date: LocalDate;
  /** null = all-day. */
  startTime: LocalTime | null;
  endTime: LocalTime | null;
  location: string | null;
  note: string | null;
  /** null = Not decided. */
  ownerId: MemberId | null;
  /** The partner who assigned it; null when the owner volunteered or accepted a handoff. */
  assignedBy: MemberId | null;
  assignedAt: string | null;
  /** True when the owner is expected to tap Got it (assigned to them, or its time changed by the partner). */
  needsGotIt: boolean;
  gotItAt: string | null;
  /** Set while the owner has asked the partner to take over. The owner keeps it until accepted. */
  handoffRequestedAt: string | null;
  handoffReason: string | null;
  doneAt: string | null;
  deletedAt: string | null;
  deletedBy: MemberId | null;
  createdBy: MemberId;
  createdAt: string;
  updatedAt: string;
  /** Optimistic-concurrency version; every change increments it. */
  version: number;
  /** How it was added. */
  source: CommitmentSource;
  /** Shows "Added by AI from email" until either partner edits it (FR12). Opening it doesn't clear it. */
  aiCreated: boolean;
  /** Fields the AI was unsure of ("08:30?"). Each must be checked before Got it goes through. */
  aiFlags: AiFlags;
}

export type CommitmentSource = 'app' | 'share_sheet' | 'email_forward';
export type AiField = 'title' | 'date' | 'start_time' | 'end_time' | 'location';
export interface AiFlag {
  /** Short reason, e.g. "Two times in the email". */
  reason: string | null;
  /** The sentence the value came from; deleted after 7 days. */
  sentence: string | null;
  /** Other values the email could mean, as one-tap choices. */
  alternatives: string[];
}
export type AiFlags = Partial<Record<AiField, AiFlag>>;

export type Who = 'me' | 'partner' | 'later';

export interface NewCommitment {
  title: string;
  date: LocalDate;
  startTime?: LocalTime | null;
  endTime?: LocalTime | null;
  location?: string | null;
  note?: string | null;
  /** Required: Save stays disabled until someone is chosen (FR2). */
  who: Who;
  /** Assign anyway after seeing a clash warning. */
  overrideClash?: boolean;
}

export interface CommitmentPatch {
  title?: string;
  date?: LocalDate;
  startTime?: LocalTime | null;
  endTime?: LocalTime | null;
  location?: string | null;
  note?: string | null;
}

/**
 * Error codes shared by the server and the demo backend.
 * - stale: someone changed it first; refresh and show "Priya just updated this".
 * - clash: the new owner already has something at that time (details in `clash`).
 * - on_the_day: Can't do it / withdraw are closed on the commitment's day; only a handoff is possible.
 * - past: the commitment's time has passed.
 * - not_allowed: this person can't do that in the current state.
 * - not_found: missing, deleted, or not in your space.
 * - invalid: bad input (empty title, end before start, ...).
 */
export type ErrorCode =
  | 'stale'
  | 'clash'
  | 'on_the_day'
  | 'past'
  | 'not_allowed'
  | 'not_found'
  | 'invalid'
  | 'offline'
  | 'invite_invalid'
  | 'space_full'
  | 'in_other_space'
  | 'too_many_tries'
  | 'needs_check';

export interface ClashInfo {
  id: CommitmentId;
  title: string;
  date: LocalDate;
  startTime: LocalTime;
}

export class DomainError extends Error {
  constructor(
    public code: ErrorCode,
    public clash?: ClashInfo,
  ) {
    super(code);
    this.name = 'DomainError';
  }
}

export type EventKind =
  | 'created'
  | 'volunteered'
  | 'assigned'
  | 'taken_back'
  | 'withdrawn'
  | 'got_it'
  | 'cant_do_it'
  | 'handoff_requested'
  | 'handoff_cancelled'
  | 'handoff_accepted'
  | 'handoff_declined'
  | 'edited'
  | 'time_changed'
  | 'deleted'
  | 'restored'
  | 'done'
  | 'undone'
  | 'ai_checked'
  | 'account_deleted';

export interface CommitmentEvent {
  id: string;
  commitmentId: CommitmentId;
  actorId: MemberId;
  kind: EventKind;
  reason: string | null;
  createdAt: string;
}

export type NotificationKind =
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
  | 'partner_left'
  | 'email_added'
  | 'email_no_event'
  | 'email_sender_check'
  | 'email_rejected';

/** Outbox row for FR11. Delivery (push / email) is a separate worker. */
export interface OutboxNotification {
  id: string;
  recipientId: MemberId;
  commitmentId: CommitmentId | null;
  actorId: MemberId;
  kind: NotificationKind;
  reason: string | null;
  deliverAfter: string;
  createdAt: string;
}
