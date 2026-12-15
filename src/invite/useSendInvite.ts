import { useCallback, useState } from 'react';
import { Share } from 'react-native';
import { SupabaseBackend } from '../data/supabaseBackend';
import { requestPushPrimer } from '../notify/NotifyHost';
import { useApp } from '../state/AppState';
import { track } from '../telemetry/track';
import { shareMessage } from './link';

/**
 * Share an invite link for the partner (FR9): reuses the open invite, or makes one.
 * Used by You > Invite and by the "hasn't joined yet" banner on Upcoming, so the
 * person who made the space is asked to invite from the first screen they land on.
 */
export function useSendInvite(): { send: (code?: string | null) => Promise<string | null>; busy: boolean } {
  const { backend, me, showToast } = useApp();
  const [busy, setBusy] = useState(false);
  const send = useCallback(
    async (known?: string | null) => {
      if (!(backend instanceof SupabaseBackend) || !me) return null;
      setBusy(true);
      try {
        const code = known ?? (await backend.currentInvite())?.code ?? (await backend.newInvite());
        const r = await Share.share({ message: shareMessage(code, me.displayName) });
        if (r.action !== Share.dismissedAction) track('invite_shared', { channel: 'link' });
        requestPushPrimer();
        return code;
      } catch {
        showToast("Couldn't make an invite link. Check your connection and try again.");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [backend, me, showToast],
  );
  return { send, busy };
}
