import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState as PhoneAppState } from 'react-native';
import type { Backend, CalendarStatus, Snapshot } from '../data/backend';
import { localNow, type LocalNow } from '../domain/rules';
import { DomainError, type Member, type MemberId } from '../domain/types';

export interface ToastAction {
  label: string;
  onPress: () => void;
}
export interface Toast {
  id: number;
  message: string;
  actions?: ToastAction[];
}

interface AppState {
  backend: Backend;
  snapshot: Snapshot | null;
  loading: boolean;
  now: LocalNow;
  me: Member | null;
  partner: Member | null;
  refresh: () => Promise<void>;
  /** "You" for the viewer, otherwise the partner's name. */
  nameOf: (id: MemberId | null) => string;
  /**
   * Run a server transition. Returns the error code when it fails so a
   * screen can react (e.g. show the clash warning); common failures also
   * get a toast here.
   */
  run: <T>(f: () => Promise<T>) => Promise<{ ok: true; value: T } | { ok: false; error: DomainError }>;
  toast: Toast | null;
  showToast: (message: string, actions?: ToastAction[], ms?: number) => void;
  hideToast: () => void;
  /** Row to highlight briefly after adding (FR1 "After saving"). */
  highlightId: string | null;
  flash: (id: string) => void;
  /** Your own calendar (FR13); null until loaded or in no space. */
  calendar: CalendarStatus | null;
  refreshCalendar: () => Promise<void>;
  /** You > Usage data. On by default; off stops all usage tracking from this phone. */
  usageSharing: boolean | null;
  setUsageSharing: (on: boolean) => Promise<void>;
}

const Ctx = createContext<AppState | null>(null);

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp outside AppProvider');
  return v;
}

let toastSeq = 0;

/** Fallback reload while the app is open, in case live updates stop arriving. */
export const SAFETY_POLL_MS = 15_000;

export function AppProvider({ backend, children }: { backend: Backend; children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const [toast, setToast] = useState<Toast | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const flash = useCallback((id: string) => {
    setHighlightId(id);
    setTimeout(() => setHighlightId((cur) => (cur === id ? null : cur)), 3000);
  }, []);

  const [calendar, setCalendar] = useState<CalendarStatus | null>(null);
  const refreshCalendar = useCallback(async () => {
    try {
      setCalendar(await backend.calendarStatus());
    } catch {
      setCalendar(null);
    }
  }, [backend]);

  // Loads can overlap (live update, timer, pull-to-refresh). Only the newest
  // one may set the screen, so a slow older answer never hides a new item.
  const loadSeq = useRef(0);
  const refresh = useCallback(async () => {
    const seq = ++loadSeq.current;
    try {
      const next = await backend.load();
      if (seq === loadSeq.current) setSnapshot(next);
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [backend]);
  const quietRefresh = useCallback(() => {
    refresh().catch(() => {});
  }, [refresh]);

  useEffect(() => {
    quietRefresh();
    const unsub = backend.subscribe(quietRefresh);
    // Re-evaluate "now" so items move to Past and Can't do it closes on the day.
    const t = setInterval(() => setTick((x) => x + 1), 30_000);
    // Live updates can drop (phone asleep, network blip, socket refused), so
    // also reload when the app comes back to the front and every so often
    // while it is open. The partner's changes then show within SAFETY_POLL_MS
    // even if live updates never arrive.
    let active = PhoneAppState.currentState !== 'background';
    const appState = PhoneAppState.addEventListener('change', (s) => {
      const nowActive = s === 'active';
      if (nowActive && !active) quietRefresh();
      active = nowActive;
    });
    const poll = backend.mode === 'supabase' ? setInterval(() => active && quietRefresh(), SAFETY_POLL_MS) : null;
    return () => {
      unsub();
      clearInterval(t);
      if (poll) clearInterval(poll);
      appState.remove();
    };
  }, [backend, quietRefresh]);

  const timezone = snapshot?.space.timezone ?? 'UTC';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const now = useMemo(() => localNow(timezone), [timezone, tick, snapshot]);
  const me = snapshot?.members.find((m) => m.id === snapshot.me) ?? null;
  const meId = snapshot?.me ?? null;
  const partnerJoined = snapshot?.members.find((m) => m.id !== snapshot.me)?.joinedAt ?? null;
  useEffect(() => {
    if (meId) refreshCalendar();
    else setCalendar(null);
  }, [meId, partnerJoined, refreshCalendar]);

  // null until known.
  const [usageSharing, setUsageSharingState] = useState<boolean | null>(null);
  useEffect(() => {
    if (!meId) return;
    let live = true;
    backend
      .usageSharing()
      .then((on) => live && setUsageSharingState(on))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [backend, meId]);
  const setUsageSharing = useCallback(
    async (on: boolean) => {
      setUsageSharingState(on);
      try {
        setUsageSharingState(await backend.setUsageSharing(on));
      } catch {
        setUsageSharingState(!on);
        throw new DomainError('offline');
      }
    },
    [backend],
  );
  const partner = snapshot?.members.find((m) => m.id !== snapshot.me) ?? null;

  const hideToast = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    setToast(null);
  }, []);

  const showToast = useCallback((message: string, actions?: ToastAction[], ms = 5000) => {
    if (timer.current) clearTimeout(timer.current);
    setToast({ id: ++toastSeq, message, actions });
    timer.current = setTimeout(() => setToast(null), ms);
  }, []);

  const nameOf = useCallback(
    (id: MemberId | null) => {
      if (!id) return 'Nobody';
      if (id === snapshot?.me) return 'You';
      return snapshot?.members.find((m) => m.id === id)?.displayName ?? 'Your partner';
    },
    [snapshot],
  );

  const run = useCallback(
    async <T,>(f: () => Promise<T>) => {
      try {
        const value = await f();
        return { ok: true as const, value };
      } catch (e) {
        const error = e instanceof DomainError ? e : new DomainError('offline');
        const p = partner?.displayName ?? 'Your partner';
        const messages: Partial<Record<DomainError['code'], string>> = {
          stale: `${p} just updated this. Here's the latest.`,
          offline:
            "You're offline. Ownership changes need a connection so you both see the same thing. Nothing has changed.",
          on_the_day: "It's today, so it can't go back to Not decided. You can still ask to hand it off.",
          past: 'This has already happened.',
          not_allowed: 'That changed in the meantime. Here is the latest.',
          not_found: 'This was deleted or moved.',
          invalid: 'Something in that is not quite right. Check the title, date and time.',
          needs_check: "The email wasn't clear on one detail. Check it first, then tap Got it.",
        };
        if (error.code !== 'clash' && messages[error.code]) showToast(messages[error.code]!);
        if (['stale', 'not_allowed', 'not_found', 'needs_check'].includes(error.code)) await refresh();
        return { ok: false as const, error };
      }
    },
    [partner, refresh, showToast],
  );

  const value: AppState = {
    backend,
    snapshot,
    loading,
    now,
    me,
    partner,
    refresh,
    nameOf,
    run,
    toast,
    showToast,
    hideToast,
    highlightId,
    flash,
    calendar,
    refreshCalendar,
    usageSharing,
    setUsageSharing,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
