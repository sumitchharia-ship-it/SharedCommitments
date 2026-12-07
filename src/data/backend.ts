import type { OwnerChange } from '../domain/engine';
import type {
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
  setNotificationSettings(patch: Partial<Pick<NotificationSettings, 'hideTitles' | 'emailUpdates'>>): Promise<NotificationSettings>;
  recordPushPrompt(result: 'granted' | 'denied'): Promise<NotificationSettings>;
  /** Returns true the first time push takes over from email, so the app can say so once. */
  registerPushDevice(token: string, platform: 'ios' | 'android'): Promise<{ explainEmailSwitch: boolean }>;
  unregisterPushDevice(token: string): Promise<void>;
}
