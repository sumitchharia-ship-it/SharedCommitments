import type { OwnerChange } from '../domain/engine';
import type { QueuedEvent } from '../telemetry/track';
import type {
  AiField,
  Commitment,
  CommitmentEvent,
  CommitmentPatch,
  Member,
  MemberId,
  NewCommitment,
  Space,
} from '../domain/types';

export interface NotificationSettings {
  hideTitles: boolean;
  /** auto: email only while push is off. */
  emailUpdates: 'auto' | 'on' | 'off';
  quietStart: string;
  quietEnd: string;
  pushPromptCount: number;
  pushStatus: 'granted' | 'denied' | null;
  hasDevice: boolean;
  emailSwitchExplained: boolean;
}

/** Email forwarding (FR12): this person's address and senders. */
export interface ForwardingInfo {
  /** e.g. priya-7k2fq9x3@in.teamhome.app */
  address: string;
  /** Always accepted. */
  accountEmail: string | null;
  /** Other addresses they said are theirs. */
  senders: string[];
  /** Mail from addresses we don't know yet: "Is this yours?" */
  pendingSenders: { id: string; from: string; subject: string | null; receivedAt: string }[];
  /** Gmail's forwarding confirmation code, while setting up a rule. */
  gmailCode: string | null;
  recent: {
    subject: string | null;
    status: 'done' | 'no_event' | 'rejected' | 'failed';
    reason: string | null;
    events: number;
    receivedAt: string;
  }[];
}

/** Your own calendar (FR13). */
export interface CalendarStatus {
  provider: 'google' | 'apple' | null;
  scope: 'all' | 'got_it';
  accountLabel: string | null;
  lastError: string | null;
  /** Asked once already (connect or Not now). */
  prompted: boolean;
  partnerProvider: 'google' | 'apple' | null;
}

export type BusyAnswer =
  | { status: 'not_connected' }
  /** asOf: iPhone calendars only, when the phone last sent busy times (null: never). */
  | { status: 'free'; asOf?: string | null }
  | { status: 'busy'; from: string; to: string; asOf?: string | null }
  | { status: 'failed' };

/** Everything one signed-in person can see. */
export interface Snapshot {
  space: Space;
  members: Member[];
  me: MemberId;
  commitments: Commitment[];
}

/**
 * What the app needs from a backend. Two implementations:
 * - SupabaseBackend: the real thing; every change is a server transition.
 * - DemoBackend: in-memory, seeded with Priya and Daniel, for trying the app
 *   without a backend (and switching between both partners' views).
 */
export interface Backend {
  readonly mode: 'demo' | 'supabase';
  load(): Promise<Snapshot | null>;
  /** Called whenever anything in the space changes (either partner). */
  subscribe(onChange: () => void): () => void;
  history(id: string): Promise<CommitmentEvent[]>;

  create(input: NewCommitment): Promise<Commitment>;
  undoCreate(id: string): Promise<void>;
  setOwner(id: string, version: number, who: OwnerChange, overrideClash?: boolean): Promise<Commitment>;
  gotIt(id: string, version: number): Promise<Commitment>;
  cantDoIt(id: string, version: number, reason?: string | null): Promise<Commitment>;
  requestHandoff(id: string, version: number, reason?: string | null, overrideClash?: boolean): Promise<Commitment>;
  cancelHandoff(id: string, version: number): Promise<Commitment>;
  acceptHandoff(id: string, version: number): Promise<Commitment>;
  declineHandoff(id: string, version: number): Promise<Commitment>;
  update(id: string, version: number, patch: CommitmentPatch): Promise<Commitment>;
  remove(id: string, version: number): Promise<Commitment>;
  restore(id: string): Promise<Commitment>;
  setDone(id: string, version: number, done: boolean): Promise<Commitment>;

  // Notifications (FR11)
  notificationSettings(): Promise<NotificationSettings>;
  setNotificationSettings(
    patch: Partial<Pick<NotificationSettings, 'hideTitles' | 'emailUpdates'>>,
  ): Promise<NotificationSettings>;
  recordPushPrompt(result: 'granted' | 'denied'): Promise<NotificationSettings>;
  /** Returns true the first time push takes over from email, so the app can say so once. */
  registerPushDevice(token: string, platform: 'ios' | 'android'): Promise<{ explainEmailSwitch: boolean }>;
  unregisterPushDevice(token: string): Promise<void>;

  // Email forwarding (FR12)
  forwarding(): Promise<ForwardingInfo>;
  regenerateForwardingAddress(): Promise<ForwardingInfo>;
  removeSender(email: string): Promise<ForwardingInfo>;
  answerSenderCheck(inboundId: string, mine: boolean): Promise<ForwardingInfo>;
  /** "Looks right" (value null) or another value for a field the AI was unsure of. */
  checkAiField(id: string, version: number, field: AiField, value?: string | null): Promise<Commitment>;

  // Your own calendar (FR13)
  calendarStatus(): Promise<CalendarStatus>;
  /** Opens Google's consent screen; resolves when the person is back in the app. */
  connectGoogleCalendar(): Promise<'connected' | 'cancelled' | 'failed'>;
  /** Records that this phone's calendar is used (the phone does the writing and reading). */
  connectAppleCalendar(): Promise<void>;
  disconnectCalendar(): Promise<void>;
  setCalendarScope(scope: 'all' | 'got_it'): Promise<void>;
  markCalendarPrompted(): Promise<void>;
  /** iPhone calendar: when this person is busy, times only, for the partner's checks. */
  uploadBusy(from: string, to: string, blocks: { start: string; end: string }[]): Promise<void>;
  /** Is this member busy then? Google is asked live; an iPhone calendar answers from its last upload. */
  busyAt(memberId: string, from: string, to: string): Promise<BusyAnswer>;

  // Usage tracking (PRD section 8). IDs and metadata only; see src/telemetry/track.ts.
  trackEvents(events: QueuedEvent[]): Promise<void>;
  usageSharing(): Promise<boolean>;
  setUsageSharing(on: boolean): Promise<boolean>;
}
