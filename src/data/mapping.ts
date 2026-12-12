import {
  DomainError,
  type AiField,
  type AiFlags,
  type ClashInfo,
  type Commitment,
  type CommitmentEvent,
  type ErrorCode,
} from '../domain/types';

/** Row shape returned by Postgres / PostgREST for public.commitments. */
export interface CommitmentRow {
  id: string;
  space_id: string;
  title: string;
  date: string;
  start_time: string | null;
  end_time: string | null;
  location: string | null;
  note: string | null;
  owner_id: string | null;
  assigned_by: string | null;
  assigned_at: string | null;
  needs_got_it: boolean;
  got_it_at: string | null;
  handoff_requested_at: string | null;
  handoff_reason: string | null;
  done_at: string | null;
  deleted_at: string | null;
  deleted_by: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  version: number;
  source?: string;
  ai_created?: boolean;
  ai_flags?: Record<string, { reason?: string | null; sentence?: string | null; alternatives?: unknown }> | null;
}

const hhmm = (t: string | null) => (t ? t.slice(0, 5) : null);
const iso = (t: string | null) => (t ? new Date(t).toISOString() : null);

export function rowToCommitment(r: CommitmentRow): Commitment {
  return {
    id: r.id,
    spaceId: r.space_id,
    title: r.title,
    date: r.date.slice(0, 10),
    startTime: hhmm(r.start_time),
    endTime: hhmm(r.end_time),
    location: r.location,
    note: r.note,
    ownerId: r.owner_id,
    assignedBy: r.assigned_by,
    assignedAt: iso(r.assigned_at),
    needsGotIt: r.needs_got_it,
    gotItAt: iso(r.got_it_at),
    handoffRequestedAt: iso(r.handoff_requested_at),
    handoffReason: r.handoff_reason,
    doneAt: iso(r.done_at),
    deletedAt: iso(r.deleted_at),
    deletedBy: r.deleted_by,
    createdBy: r.created_by,
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
    version: r.version,
    source: (r.source as Commitment['source']) ?? 'app',
    aiCreated: r.ai_created ?? false,
    aiFlags: toAiFlags(r.ai_flags),
  };
}

const AI_FIELDS: AiField[] = ['title', 'date', 'start_time', 'end_time', 'location'];

function toAiFlags(raw: CommitmentRow['ai_flags']): AiFlags {
  const out: AiFlags = {};
  for (const f of AI_FIELDS) {
    const v = raw?.[f];
    if (!v) continue;
    out[f] = {
      reason: v.reason ?? null,
      sentence: v.sentence ?? null,
      alternatives: Array.isArray(v.alternatives)
        ? v.alternatives.filter((a): a is string => typeof a === 'string')
        : [],
    };
  }
  return out;
}

export interface EventRow {
  id: number | string;
  commitment_id: string;
  actor_id: string;
  kind: string;
  reason: string | null;
  created_at: string;
}

export function rowToEvent(r: EventRow): CommitmentEvent {
  return {
    id: String(r.id),
    commitmentId: r.commitment_id,
    actorId: r.actor_id,
    kind: r.kind as CommitmentEvent['kind'],
    reason: r.reason,
    createdAt: iso(r.created_at)!,
  };
}

const CODES: ErrorCode[] = [
  'stale',
  'clash',
  'on_the_day',
  'past',
  'not_allowed',
  'not_found',
  'invalid',
  'invite_invalid',
  'space_full',
  'in_other_space',
  'too_many_tries',
  'needs_check',
];

/** Turn a Postgres error (message = our code, detail = JSON for clashes) into a DomainError. */
export function toDomainError(
  e: { message?: string; details?: string; detail?: string } | null | undefined,
): DomainError {
  const code = (e?.message ?? '') as ErrorCode;
  if (!CODES.includes(code)) {
    const msg = (e?.message ?? '').toLowerCase();
    if (msg.includes('fetch') || msg.includes('network')) return new DomainError('offline');
    return new DomainError('invalid');
  }
  let clash: ClashInfo | undefined;
  const detail = e?.details ?? e?.detail;
  if (code === 'clash' && detail) {
    const d = JSON.parse(detail);
    clash = { id: d.id, title: d.title, date: String(d.date).slice(0, 10), startTime: d.start_time };
  }
  return new DomainError(code, clash);
}
