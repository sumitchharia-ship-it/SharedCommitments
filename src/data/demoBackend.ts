import { CoupleStore, type OwnerChange } from '../domain/engine';
import { localNow } from '../domain/rules';
import type { CommitmentPatch, MemberId, NewCommitment } from '../domain/types';
import { copyFor, type Category, type PendingNotice } from '../../supabase/functions/_shared/plan';
import type { Backend, NotificationSettings, Snapshot } from './backend';

const defaultSettings = (): NotificationSettings => ({
  hideTitles: false,
  emailUpdates: 'auto',
  quietStart: '22:00',
  quietEnd: '07:00',
  pushPromptCount: 0,
  pushStatus: null,
  hasDevice: false,
  emailSwitchExplained: false,
});

const SPACE = 'demo-space';
export const DEMO_PRIYA = 'demo-priya';
export const DEMO_DANIEL = 'demo-daniel';

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function deviceTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** Builds Priya & Daniel's space with the examples from the design. */
export function seededStore(at: Date = new Date(), timezone = deviceTimezone()): CoupleStore {
  const store = new CoupleStore(
    {
      space: { id: SPACE, name: "Priya & Daniel's Home", timezone, firstGotItAt: null },
      members: [
        { id: DEMO_PRIYA, spaceId: SPACE, displayName: 'Priya', joinedAt: at.toISOString() },
        { id: DEMO_DANIEL, spaceId: SPACE, displayName: 'Daniel', joinedAt: at.toISOString() },
      ],
      commitments: [],
      events: [],
      outbox: [],
    },
    () => at,
  );
  const now = localNow(timezone, at);
  const hour = Number(now.time.slice(0, 2));
  const today = hour < 20 ? now.date : addDays(now.date, 1);
  const soon = hour < 20 ? `${String(Math.max(hour + 2, 9)).padStart(2, '0')}:30` : '17:30';
  const p = store.as(DEMO_PRIYA);
  const d = store.as(DEMO_DANIEL);

  p.create({ title: 'Swim class pickup', date: today, startTime: soon, location: 'Leisure centre', who: 'me' });
  p.create({ title: 'School trip form due', date: addDays(today, 2), note: 'Needs a signature', who: 'later' });
  const pe = p.create({ title: 'Parent evening', date: addDays(today, 2), startTime: '18:00', who: 'partner' });
  d.gotIt(pe.id, pe.version);
  p.create({
    title: 'Dentist check-up (Maya)',
    date: addDays(today, 4),
    startTime: '10:00',
    location: 'Bright Smile Dental, 14 High St',
    note: "Bring Maya's insurance card. Ask about the fissure sealant.",
    who: 'partner',
  });
  const visit = d.create({ title: 'Plan parent visit', date: addDays(today, 4), startTime: '14:00', who: 'me' });
  d.requestHandoff(visit.id, visit.version, 'Client trip moved to Friday.');
  p.create({ title: "Vet: Biscuit's booster", date: addDays(today, 6), startTime: '09:15', who: 'later' });
  // Seeded notices are not real; start the outbox empty.
  store.state.outbox = [];
  store.clock = () => new Date();
  return store;
}

/** In-memory backend. `viewAs` switches between Priya's and Daniel's phones. */
export class DemoBackend implements Backend {
  readonly mode = 'demo' as const;
  private listeners = new Set<() => void>();
  viewAs: MemberId = DEMO_PRIYA;
  private settings = new Map<MemberId, NotificationSettings>();

  constructor(private store: CoupleStore = seededStore()) {}

  switchTo(member: MemberId) {
    this.viewAs = member;
    this.emit();
  }

  private emit() {
    for (const l of this.listeners) l();
  }

  private run<T>(f: () => T): Promise<T> {
    try {
      const out = f();
      this.emit();
      return Promise.resolve(out);
    } catch (e) {
      return Promise.reject(e);
    }
  }

  private get ops() {
    return this.store.as(this.viewAs);
  }

  async load(): Promise<Snapshot> {
    const s = this.store.state;
    return {
      space: { ...s.space },
      members: s.members.map((m) => ({ ...m })),
      me: this.viewAs,
      commitments: s.commitments.map((c) => ({ ...c })),
    };
  }

  subscribe(onChange: () => void) {
    this.listeners.add(onChange);
    return () => {
      this.listeners.delete(onChange);
    };
  }

  async history(id: string) {
    return this.store.state.events.filter((e) => e.commitmentId === id);
  }

  create = (input: NewCommitment) => this.run(() => this.ops.create(input));
  undoCreate = (id: string) => this.run(() => this.ops.undoCreate(id));
  setOwner = (id: string, v: number, who: OwnerChange, o?: boolean) => this.run(() => this.ops.setOwner(id, v, who, o));
  gotIt = (id: string, v: number) => this.run(() => this.ops.gotIt(id, v));
  cantDoIt = (id: string, v: number, r?: string | null) => this.run(() => this.ops.cantDoIt(id, v, r));
  requestHandoff = (id: string, v: number, r?: string | null, o?: boolean) =>
    this.run(() => this.ops.requestHandoff(id, v, r, o));
  cancelHandoff = (id: string, v: number) => this.run(() => this.ops.cancelHandoff(id, v));
  acceptHandoff = (id: string, v: number) => this.run(() => this.ops.acceptHandoff(id, v));
  declineHandoff = (id: string, v: number) => this.run(() => this.ops.declineHandoff(id, v));
  update = (id: string, v: number, p: CommitmentPatch) => this.run(() => this.ops.update(id, v, p));
  remove = (id: string, v: number) => this.run(() => this.ops.remove(id, v));
  restore = (id: string) => this.run(() => this.ops.restore(id));
  setDone = (id: string, v: number, d: boolean) => this.run(() => this.ops.setDone(id, v, d));

  private mySettings(): NotificationSettings {
    if (!this.settings.has(this.viewAs)) this.settings.set(this.viewAs, defaultSettings());
    return this.settings.get(this.viewAs)!;
  }
  async notificationSettings() {
    return { ...this.mySettings() };
  }
  async setNotificationSettings(p: Partial<Pick<NotificationSettings, 'hideTitles' | 'emailUpdates'>>) {
    Object.assign(this.mySettings(), p);
    this.emit();
    return { ...this.mySettings() };
  }
  async recordPushPrompt(result: 'granted' | 'denied') {
    const s = this.mySettings();
    s.pushPromptCount++;
    s.pushStatus = result;
    if (result === 'granted') s.hasDevice = true;
    this.emit();
    return { ...s };
  }
  async registerPushDevice(_token?: string, _platform?: 'ios' | 'android') {
    const s = this.mySettings();
    const explain = s.emailUpdates === 'auto' && !s.emailSwitchExplained;
    s.hasDevice = true;
    s.pushStatus = 'granted';
    s.emailSwitchExplained = true;
    return { explainEmailSwitch: explain };
  }
  async unregisterPushDevice() {
    this.mySettings().hasDevice = false;
  }

  /**
   * Demo only: what the viewer's phone would show for notices sent to them,
   * using the same rules as the delivery worker. Newest first.
   */
  previewNotifications(limit = 8): { id: string; title: string; body: string; category: Category | null }[] {
    const st = this.store.state;
    const me = this.viewAs;
    const partner = st.members.find((m) => m.id !== me);
    const settings = this.mySettings();
    const now = localNow(st.space.timezone);
    const out: { id: string; title: string; body: string; category: Category | null }[] = [];
    const mine = st.outbox.filter((n) => n.recipientId === me).slice(-limit).reverse();
    for (const n of mine) {
      const c = n.commitmentId ? st.commitments.find((x) => x.id === n.commitmentId) : undefined;
      const notice: PendingNotice = {
        id: n.id,
        kind: n.kind as PendingNotice['kind'],
        actorName: st.members.find((m) => m.id === n.actorId)?.displayName ?? null,
        reason: n.reason,
        createdAt: n.createdAt,
        commitment: c
          ? {
              id: c.id,
              title: c.title,
              date: c.date,
              startTime: c.startTime,
              ownerId: c.ownerId,
              handoffPending: !!c.handoffRequestedAt,
              needsGotIt: c.needsGotIt,
              gotIt: !!c.gotItAt,
              deleted: !!c.deletedAt,
            }
          : null,
      };
      const copy = copyFor(notice, {
        memberId: me,
        partnerName: partner?.displayName ?? 'Your partner',
        spaceName: st.space.name,
        now,
        nowIso: new Date().toISOString(),
        quietStart: settings.quietStart,
        quietEnd: settings.quietEnd,
        hideTitles: settings.hideTitles,
        hasPushDevice: true,
        emailUpdates: settings.emailUpdates,
        email: null,
        joined: true,
        sentTodayCount: 0,
        capSummarySentToday: false,
        lastAssignmentSentAt: null,
      });
      out.push({ id: n.id, ...copy });
    }
    return out;
  }
}
