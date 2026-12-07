/**
 * In-memory implementation of the ownership state machine.
 *
 * Powers demo mode (no backend needed) and is the reference the Postgres
 * functions are tested against (tests/scenarios.ts). Keep the two in step:
 * any rule change here needs the same change in supabase/migrations.
 */
import { findClash, isOnTheDay, isPast, isValidDate, isValidTime, localNow, type LocalNow } from './rules';
import {
  DomainError,
  type AiField,
  type AiFlags,
  type Commitment,
  type CommitmentEvent,
  type CommitmentId,
  type CommitmentPatch,
  type EventKind,
  type Member,
  type MemberId,
  type NewCommitment,
  type NotificationKind,
  type OutboxNotification,
  type Space,
} from './types';

/** How long the "Added · Daniel has it" Undo stays open; the assignment notice waits this long (FR1). */
export const UNDO_WINDOW_MS = 6_000;
/** Deleted commitments can be restored for this long (FR1). */
export const RESTORE_WINDOW_MS = 7 * 24 * 3600_000;

export type OwnerChange = 'me' | 'partner' | 'nobody';

export interface Ops {
  readonly me: MemberId;
  create(input: NewCommitment): Commitment;
  undoCreate(id: CommitmentId): void;
  setOwner(id: CommitmentId, version: number, who: OwnerChange, overrideClash?: boolean): Commitment;
  gotIt(id: CommitmentId, version: number): Commitment;
  cantDoIt(id: CommitmentId, version: number, reason?: string | null): Commitment;
  requestHandoff(id: CommitmentId, version: number, reason?: string | null, overrideClash?: boolean): Commitment;
  cancelHandoff(id: CommitmentId, version: number): Commitment;
  acceptHandoff(id: CommitmentId, version: number): Commitment;
  declineHandoff(id: CommitmentId, version: number): Commitment;
  update(id: CommitmentId, version: number, patch: CommitmentPatch): Commitment;
  remove(id: CommitmentId, version: number): Commitment;
  restore(id: CommitmentId): Commitment;
  setDone(id: CommitmentId, version: number, done: boolean): Commitment;
  /** FR12: "Looks right" (value null) or another value for a field the AI was unsure of. */
  checkAiField(id: CommitmentId, version: number, field: AiField, value?: string | null): Commitment;
}

export interface StoreState {
  space: Space;
  members: Member[];
  commitments: Commitment[];
  events: CommitmentEvent[];
  outbox: OutboxNotification[];
}

let seq = 0;
const uid = (prefix: string) =>
  `${prefix}_${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function cleanText(s: string | null | undefined, max: number): string | null {
  if (s === undefined || s === null) return null;
  const t = s.trim();
  if (!t) return null;
  if (t.length > max) throw new DomainError('invalid');
  return t;
}

export class CoupleStore {
  state: StoreState;
  /** Injectable clock for tests. */
  clock: () => Date;

  constructor(state: StoreState, clock: () => Date = () => new Date()) {
    this.state = state;
    this.clock = clock;
  }

  private now(): LocalNow {
    return localNow(this.state.space.timezone, this.clock());
  }
  private iso(offsetMs = 0): string {
    return new Date(this.clock().getTime() + offsetMs).toISOString();
  }

  partnerOf(me: MemberId): MemberId | null {
    return this.state.members.find((m) => m.id !== me)?.id ?? null;
  }

  get(id: CommitmentId): Commitment | undefined {
    return this.state.commitments.find((c) => c.id === id);
  }

  as(me: MemberId): Ops {
    if (!this.state.members.some((m) => m.id === me)) throw new DomainError('not_found');
    const store = this;
    const partner = () => store.partnerOf(me);

    const log = (c: Commitment, kind: EventKind, reason: string | null = null) => {
      store.state.events.push({ id: uid('ev'), commitmentId: c.id, actorId: me, kind, reason, createdAt: store.iso() });
    };
    const notify = (
      recipient: MemberId | null,
      c: Commitment | null,
      kind: NotificationKind,
      reason: string | null = null,
      delayMs = 0,
    ) => {
      if (!recipient || recipient === me) return;
      store.state.outbox.push({
        id: uid('nt'),
        recipientId: recipient,
        commitmentId: c?.id ?? null,
        actorId: me,
        kind,
        reason,
        deliverAfter: store.iso(delayMs),
        createdAt: store.iso(),
      });
    };

    /** Lock-equivalent: load, check existence, membership and version. */
    const load = (id: CommitmentId, version: number | null): Commitment => {
      const c = store.get(id);
      if (!c || c.deletedAt || c.spaceId !== store.state.space.id) throw new DomainError('not_found');
      if (version !== null && c.version !== version) throw new DomainError('stale');
      return c;
    };
    const save = (c: Commitment, changes: Partial<Commitment>): Commitment => {
      Object.assign(c, changes, { version: c.version + 1, updatedAt: store.iso() });
      return { ...c };
    };
    const notPast = (c: Commitment) => {
      if (isPast(c, store.now()) || c.doneAt) throw new DomainError('past');
    };
    const clashCheck = (ownerId: MemberId, c: Pick<Commitment, 'date' | 'startTime' | 'endTime'> & { id?: string }) => {
      const hit = findClash(store.state.commitments, ownerId, c, store.now());
      if (hit) throw new DomainError('clash', hit);
    };
    const validateWhen = (date: string, start: string | null, end: string | null) => {
      if (!isValidDate(date)) throw new DomainError('invalid');
      if (start !== null && !isValidTime(start)) throw new DomainError('invalid');
      if (end !== null && (!isValidTime(end) || start === null || end <= start)) throw new DomainError('invalid');
    };

    return {
      me,

      create(input) {
        const title = cleanText(input.title, 200);
        if (!title) throw new DomainError('invalid');
        const startTime = input.startTime ?? null;
        const endTime = input.endTime ?? null;
        validateWhen(input.date, startTime, endTime);
        if (!['me', 'partner', 'later'].includes(input.who)) throw new DomainError('invalid');
        const p = partner();
        if (input.who === 'partner' && !p) throw new DomainError('not_allowed');
        if (isPast({ date: input.date, startTime, endTime }, store.now())) throw new DomainError('past');
        if (input.who === 'partner' && !input.overrideClash) clashCheck(p!, { date: input.date, startTime, endTime });
        const ts = store.iso();
        const c: Commitment = {
          id: uid('cm'),
          spaceId: store.state.space.id,
          title,
          date: input.date,
          startTime,
          endTime,
          location: cleanText(input.location, 300),
          note: cleanText(input.note, 2000),
          ownerId: input.who === 'me' ? me : input.who === 'partner' ? p : null,
          assignedBy: input.who === 'partner' ? me : null,
          assignedAt: input.who === 'later' ? null : ts,
          needsGotIt: input.who === 'partner',
          gotItAt: null,
          handoffRequestedAt: null,
          handoffReason: null,
          doneAt: null,
          deletedAt: null,
          deletedBy: null,
          createdBy: me,
          createdAt: ts,
          updatedAt: ts,
          version: 1,
          source: 'app',
          aiCreated: false,
          aiFlags: {},
        };
        store.state.commitments.push(c);
        log(c, 'created');
        if (input.who === 'me') log(c, 'volunteered');
        if (input.who === 'partner') {
          log(c, 'assigned');
          notify(p, c, 'assigned', null, UNDO_WINDOW_MS);
        }
        return { ...c };
      },

      undoCreate(id) {
        const c = load(id, null);
        if (c.createdBy !== me || Date.parse(c.createdAt) < store.clock().getTime() - UNDO_WINDOW_MS - 4_000)
          throw new DomainError('not_allowed');
        const now = store.clock().getTime();
        store.state.outbox = store.state.outbox.filter(
          (n) => !(n.commitmentId === id && Date.parse(n.deliverAfter) > now),
        );
        store.state.events = store.state.events.filter((e) => e.commitmentId !== id);
        store.state.commitments = store.state.commitments.filter((x) => x.id !== id);
      },

      setOwner(id, version, who, overrideClash = false) {
        const c = load(id, version);
        notPast(c);
        if (c.handoffRequestedAt) throw new DomainError('not_allowed');
        const p = partner();
        if (who === 'me') {
          // Volunteer (Not decided) or take back what I assigned (rule a).
          const takingBack = c.ownerId === p && p !== null && c.assignedBy === me;
          if (c.ownerId !== null && !takingBack) throw new DomainError('not_allowed');
          const saved = save(c, {
            ownerId: me,
            assignedBy: null,
            assignedAt: store.iso(),
            needsGotIt: false,
            gotItAt: null,
          });
          log(c, takingBack ? 'taken_back' : 'volunteered');
          if (takingBack) notify(p, c, 'withdrawn');
          return saved;
        }
        if (who === 'partner') {
          if (c.ownerId !== null || !p) throw new DomainError('not_allowed');
          if (!overrideClash) clashCheck(p, c);
          const saved = save(c, {
            ownerId: p,
            assignedBy: me,
            assignedAt: store.iso(),
            needsGotIt: true,
            gotItAt: null,
          });
          log(c, 'assigned');
          notify(p, c, 'assigned');
          return saved;
        }
        if (who === 'nobody') {
          // Withdraw an assignment I made (rule a); never on the day (FR3).
          if (c.ownerId === null || c.ownerId === me || c.assignedBy !== me) throw new DomainError('not_allowed');
          if (isOnTheDay(c, store.now())) throw new DomainError('on_the_day');
          const prev = c.ownerId;
          const saved = save(c, {
            ownerId: null,
            assignedBy: null,
            assignedAt: null,
            needsGotIt: false,
            gotItAt: null,
          });
          log(c, 'withdrawn');
          notify(prev, c, 'withdrawn');
          return saved;
        }
        throw new DomainError('invalid');
      },

      gotIt(id, version) {
        const c = load(id, version);
        notPast(c);
        if (c.ownerId !== me || !c.needsGotIt || c.gotItAt || c.handoffRequestedAt)
          throw new DomainError('not_allowed');
        // FR12: nobody acknowledges a value the AI was unsure of.
        if (Object.keys(c.aiFlags).length) throw new DomainError('needs_check');
        const ts = store.iso();
        const saved = save(c, { gotItAt: ts });
        if (!store.state.space.firstGotItAt) store.state.space.firstGotItAt = ts;
        log(c, 'got_it');
        return saved;
      },

      cantDoIt(id, version, reason = null) {
        const c = load(id, version);
        notPast(c);
        if (c.ownerId !== me) throw new DomainError('not_allowed');
        if (isOnTheDay(c, store.now())) throw new DomainError('on_the_day');
        const r = cleanText(reason, 280);
        const saved = save(c, {
          ownerId: null,
          assignedBy: null,
          assignedAt: null,
          needsGotIt: false,
          gotItAt: null,
          handoffRequestedAt: null,
          handoffReason: null,
        });
        log(c, 'cant_do_it', r);
        notify(partner(), c, 'declined', r);
        return saved;
      },

      requestHandoff(id, version, reason = null, overrideClash = false) {
        const c = load(id, version);
        notPast(c);
        const p = partner();
        if (c.ownerId !== me || c.handoffRequestedAt || !p) throw new DomainError('not_allowed');
        if (!overrideClash) clashCheck(p, c);
        const r = cleanText(reason, 280);
        const saved = save(c, { handoffRequestedAt: store.iso(), handoffReason: r });
        log(c, 'handoff_requested', r);
        notify(p, c, 'handoff_requested', r);
        return saved;
      },

      cancelHandoff(id, version) {
        const c = load(id, version);
        if (c.ownerId !== me || !c.handoffRequestedAt) throw new DomainError('not_allowed');
        const saved = save(c, { handoffRequestedAt: null, handoffReason: null });
        log(c, 'handoff_cancelled');
        notify(partner(), c, 'handoff_cancelled');
        return saved;
      },

      acceptHandoff(id, version) {
        const c = load(id, version);
        notPast(c);
        if (c.ownerId === null || c.ownerId === me || !c.handoffRequestedAt) throw new DomainError('not_allowed');
        const prev = c.ownerId;
        const saved = save(c, {
          ownerId: me,
          assignedBy: null,
          assignedAt: store.iso(),
          needsGotIt: false,
          gotItAt: null,
          handoffRequestedAt: null,
          handoffReason: null,
        });
        log(c, 'handoff_accepted');
        notify(prev, c, 'handoff_accepted');
        return saved;
      },

      declineHandoff(id, version) {
        const c = load(id, version);
        if (c.ownerId === null || c.ownerId === me || !c.handoffRequestedAt) throw new DomainError('not_allowed');
        const saved = save(c, { handoffRequestedAt: null, handoffReason: null });
        log(c, 'handoff_declined');
        notify(c.ownerId, c, 'handoff_declined');
        return saved;
      },

      update(id, version, patch) {
        const c = load(id, version);
        const next = {
          title: patch.title !== undefined ? cleanText(patch.title, 200) : c.title,
          date: patch.date ?? c.date,
          startTime: patch.startTime !== undefined ? patch.startTime : c.startTime,
          endTime: patch.endTime !== undefined ? patch.endTime : c.endTime,
          location: patch.location !== undefined ? cleanText(patch.location, 300) : c.location,
          note: patch.note !== undefined ? cleanText(patch.note, 2000) : c.note,
        };
        if (!next.title) throw new DomainError('invalid');
        // Clearing the start time clears the end time too.
        if (next.startTime === null) next.endTime = null;
        validateWhen(next.date, next.startTime, next.endTime);
        const timeChanged = next.date !== c.date || next.startTime !== c.startTime || next.endTime !== c.endTime;
        const ownedByPartner = c.ownerId !== null && c.ownerId !== me;
        if (timeChanged && isPast({ date: next.date, startTime: next.startTime, endTime: next.endTime }, store.now()))
          throw new DomainError('past');
        // FR3: a time change on the partner's commitment is blocked by a clash, not just warned.
        if (timeChanged && ownedByPartner) clashCheck(c.ownerId!, { ...next, id: c.id });
        const changes: Partial<Commitment> = { ...next, title: next.title };
        // FR12: any edit clears the AI label, and an edited field's flag.
        const edited: [AiField | 'note', boolean][] = [
          ['title', next.title !== c.title],
          ['date', next.date !== c.date],
          ['start_time', next.startTime !== c.startTime],
          ['end_time', next.endTime !== c.endTime],
          ['location', next.location !== c.location],
          ['note', next.note !== c.note],
        ];
        if (edited.some(([, changed]) => changed)) {
          changes.aiCreated = false;
          const flags: AiFlags = { ...c.aiFlags };
          for (const [f, changed] of edited) if (changed && f !== 'note') delete flags[f];
          changes.aiFlags = flags;
        }
        if (timeChanged && ownedByPartner) {
          changes.needsGotIt = true;
          changes.gotItAt = null;
        }
        const saved = save(c, changes);
        log(c, timeChanged ? 'time_changed' : 'edited');
        if (ownedByPartner) notify(c.ownerId, c, timeChanged ? 'time_changed' : 'edited');
        return saved;
      },

      remove(id, version) {
        const c = load(id, version);
        const saved = save(c, { deletedAt: store.iso(), deletedBy: me });
        log(c, 'deleted');
        if (c.ownerId && c.ownerId !== me) notify(c.ownerId, c, 'deleted');
        return saved;
      },

      restore(id) {
        const c = store.get(id);
        if (!c || !c.deletedAt || c.spaceId !== store.state.space.id) throw new DomainError('not_found');
        if (Date.parse(c.deletedAt) < store.clock().getTime() - RESTORE_WINDOW_MS) throw new DomainError('not_allowed');
        const saved = save(c, { deletedAt: null, deletedBy: null });
        log(c, 'restored');
        return saved;
      },

      setDone(id, version, done) {
        const c = load(id, version);
        if (done === (c.doneAt !== null)) throw new DomainError('not_allowed');
        const saved = save(c, { doneAt: done ? store.iso() : null, handoffRequestedAt: null, handoffReason: null });
        log(c, done ? 'done' : 'undone');
        return saved;
      },

      checkAiField(id, version, field, value = null) {
        const c = load(id, version);
        if (!c.aiFlags[field]) throw new DomainError('not_allowed');
        if (value === null) {
          const flags: AiFlags = { ...c.aiFlags };
          delete flags[field];
          const saved = save(c, { aiFlags: flags });
          log(c, 'ai_checked');
          return saved;
        }
        const patch: CommitmentPatch =
          field === 'title'
            ? { title: value }
            : field === 'date'
              ? { date: value }
              : field === 'start_time'
                ? { startTime: value }
                : field === 'end_time'
                  ? { endTime: value || null }
                  : { location: value };
        return store.as(me).update(id, version, patch);
      },
    };
  }
}
