/**
 * What happens when someone taps a notification or one of its buttons
 * (FR11). Buttons call the same server transitions as the app. If the
 * commitment changed since the notification was sent, nothing is done and the
 * app opens on the latest state ("Priya just updated this").
 */
import type { Backend } from '../data/backend';
import { availableActions, localNow, type Action } from '../domain/rules';
import { DomainError } from '../domain/types';
import { track } from '../telemetry/track';

export const NOTIFICATION_ACTIONS = {
  gotIt: 'got_it',
  cantDoIt: 'cant_do_it',
  askHandoff: 'ask_handoff',
  accept: 'accept',
  decline: 'decline',
  take: 'take',
  give: 'give',
  // FR12
  check: 'check',
  edit: 'edit',
  delete: 'delete',
} as const;

export type NotificationActionId = (typeof NOTIFICATION_ACTIONS)[keyof typeof NOTIFICATION_ACTIONS];

export type ActionResult =
  | { kind: 'done'; message: string; commitmentId: string }
  | { kind: 'open'; path: string }
  | { kind: 'changed'; path: string; message: string };

const NEEDS: Record<string, Action> = {
  got_it: 'got_it',
  accept: 'accept_handoff',
  decline: 'decline_handoff',
  take: 'take',
  give: 'give',
};

export async function handleNotificationAction(
  backend: Backend,
  actionId: string,
  data: { commitmentId?: string | null; kind?: string } | undefined,
): Promise<ActionResult> {
  const id = data?.commitmentId ?? null;
  if (!id) {
    // FR12: "No event found" offers adding it by hand; sender questions live under You.
    if (data?.kind === 'email_no_event') return { kind: 'open', path: '/add' };
    if (data?.kind === 'email_sender_check' || data?.kind === 'email_rejected')
      return { kind: 'open', path: '/?tab=you' };
    return { kind: 'open', path: '/?tab=inbox' };
  }
  if (actionId === NOTIFICATION_ACTIONS.cantDoIt) return { kind: 'open', path: `/cant-do/${id}` };
  if (actionId === NOTIFICATION_ACTIONS.askHandoff) return { kind: 'open', path: `/cant-do/${id}?mode=ask` };
  if (actionId === NOTIFICATION_ACTIONS.check) return { kind: 'open', path: `/commitment/${id}?check=1` };
  if (actionId === NOTIFICATION_ACTIONS.edit) return { kind: 'open', path: `/add?id=${id}` };
  const needed = NEEDS[actionId];
  if (!needed && actionId !== NOTIFICATION_ACTIONS.delete) return { kind: 'open', path: `/commitment/${id}` };

  const snap = await backend.load();
  const c = snap?.commitments.find((x) => x.id === id);
  const partner = snap?.members.find((m) => m.id !== snap.me)?.displayName ?? 'Your partner';
  const changed = (): ActionResult => ({
    kind: 'changed',
    path: `/commitment/${id}`,
    message: `${partner} just updated this. Here's the latest.`,
  });
  if (!snap || !c || c.deletedAt) return changed();
  // FR12: Got it on something the AI was unsure of opens the check instead of completing silently.
  if (actionId === NOTIFICATION_ACTIONS.gotIt && Object.keys(c.aiFlags ?? {}).length) {
    return { kind: 'open', path: `/commitment/${id}?check=1` };
  }
  if (actionId === NOTIFICATION_ACTIONS.delete) {
    try {
      await backend.remove(c.id, c.version);
      return { kind: 'done', message: 'Deleted. You can restore it from the app for 7 days.', commitmentId: c.id };
    } catch {
      return changed();
    }
  }
  const now = localNow(snap.space.timezone);
  if (!availableActions(c, snap.me, now).includes(needed)) return changed();

  try {
    switch (actionId) {
      case 'got_it':
        await backend.gotIt(c.id, c.version);
        track('got_it_tapped', { surface: 'lock_screen' });
        return { kind: 'done', message: `Got it. ${partner} can see it's covered.`, commitmentId: c.id };
      case 'accept':
        await backend.acceptHandoff(c.id, c.version);
        return { kind: 'done', message: `It's yours now. ${partner} has been told.`, commitmentId: c.id };
      case 'decline':
        await backend.declineHandoff(c.id, c.version);
        return { kind: 'done', message: `It stays with ${partner}. They've been told.`, commitmentId: c.id };
      case 'take':
        await backend.setOwner(c.id, c.version, 'me');
        return { kind: 'done', message: `It's yours. ${partner} can see you have it.`, commitmentId: c.id };
      case 'give':
        await backend.setOwner(c.id, c.version, 'partner');
        return { kind: 'done', message: `${partner} has it and has been told.`, commitmentId: c.id };
    }
  } catch (e) {
    // A clash on Give (partner busy then) needs the warning, which only the app can show.
    track('notification_action_failed', {
      reason: e instanceof DomainError ? (e.code === 'clash' ? 'clash' : e.code) : 'offline',
    });
    if (e instanceof DomainError && e.code === 'clash') return { kind: 'open', path: `/commitment/${id}` };
    return changed();
  }
  return { kind: 'open', path: `/commitment/${id}` };
}
