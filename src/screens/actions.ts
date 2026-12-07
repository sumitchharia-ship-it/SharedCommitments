import { checkBusy, type BusyCheck } from '../calendar/check';
import { useApp } from '../state/AppState';
import type { AiField, Commitment } from '../domain/types';
import { FIELD_LABEL } from '../forwarding/info';
import { shortDate } from '../ui/format';

/** Shared handlers for the inbox, the detail screen and rows. */
export function useActions() {
  const app = useApp();
  const { backend, run, showToast, partner, snapshot, calendar } = app;
  const p = partner?.displayName ?? 'your partner';

  /**
   * FR13: before taking something on or giving it, look at that person's own
   * calendar (times only). Busy: a warning with "… anyway". Couldn't check
   * within 2 seconds: go ahead and say so.
   */
  const busyCheck = (memberId: string, c: Pick<Commitment, 'date' | 'startTime' | 'endTime'>): Promise<BusyCheck> =>
    snapshot
      ? checkBusy({ backend, memberId, me: snapshot.me, myCalendar: calendar, item: c, timezone: snapshot.space.timezone })
      : Promise.resolve({ status: 'not_connected' });
  const gate = async (
    who: 'me' | 'partner',
    c: Pick<Commitment, 'date' | 'startTime' | 'endTime'>,
    anyway: string,
    go: (note: string) => Promise<boolean>,
  ): Promise<boolean> => {
    const id = who === 'me' ? snapshot?.me : partner?.id;
    if (!id) return go('');
    const b = await busyCheck(id, c);
    if (b.status === 'busy') {
      showToast(
        who === 'me' ? `You're busy then in your calendar (${b.when}).` : `${p}'s calendar shows busy then (${b.when}).`,
        [{ label: anyway, onPress: () => go('') }],
        8000,
      );
      return false;
    }
    return go(b.status === 'failed' ? (who === 'me' ? " Couldn't check your calendar." : ` Couldn't check ${p}'s calendar.`) : '');
  };

  const clashMessage = (title: string, date: string, time: string, who: string) =>
    `${who} already has ${title} at ${time} on ${shortDate(date).split(' ')[0]}. Both can't happen at once.`;

  const give = (c: Commitment, override = false): Promise<boolean> =>
    override ? giveNow(c, true, '') : gate('partner', c, 'Give anyway', (note) => giveNow(c, false, note));
  const giveNow = async (c: Commitment, override: boolean, note: string): Promise<boolean> => {
    const r = await run(() => backend.setOwner(c.id, c.version, 'partner', override));
    if (r.ok) {
      showToast(`${p} has it and has been told.${note}`);
      return true;
    }
    if (r.error.code === 'clash' && r.error.clash) {
      const k = r.error.clash;
      showToast(
        clashMessage(k.title, k.date, k.startTime, p),
        [{ label: 'Give anyway', onPress: () => giveNow(c, true, note) }],
        8000,
      );
    }
    return false;
  };

  return {
    gotIt: (c: Commitment) =>
      gate('me', c, 'Got it anyway', async (note) => {
        const first = !snapshot?.space.firstGotItAt;
        const r = await run(() => backend.gotIt(c.id, c.version));
        if (r.ok)
          showToast(
            first
              ? `You're a team! ${p} can see you've got it. If plans change, ask ${p} to take over.${note}`
              : `Got it. ${p} can see it's covered.${note}`,
            undefined,
            first ? 7000 : 4000,
          );
        return r.ok;
      }),
    /** FR12: "Looks right" (value null), or one of the other values from the email. */
    async checkAiField(c: Commitment, field: AiField, value: string | null = null) {
      const r = await run(() => backend.checkAiField(c.id, c.version, field, value));
      if (r.ok) showToast(value === null ? `Thanks. The ${FIELD_LABEL[field]} is confirmed.` : `Changed to ${value}.`);
      return r.ok;
    },
    take: (c: Commitment) =>
      gate('me', c, 'Take it anyway', async (note) => {
        const r = await run(() => backend.setOwner(c.id, c.version, 'me'));
        if (r.ok) showToast(`It's yours. ${p} can see you have it.${note}`);
        return r.ok;
      }),
    give,
    async withdraw(c: Commitment) {
      const r = await run(() => backend.setOwner(c.id, c.version, 'nobody'));
      if (r.ok) showToast(`It's Not decided again. ${p} has been told.`);
      return r.ok;
    },
    takeBack: (c: Commitment) =>
      gate('me', c, 'Take it anyway', async (note) => {
        const r = await run(() => backend.setOwner(c.id, c.version, 'me'));
        if (r.ok) showToast(`You have it now. ${p} has been told.${note}`);
        return r.ok;
      }),
    accept: (c: Commitment) =>
      gate('me', c, 'Accept anyway', async (note) => {
        const r = await run(() => backend.acceptHandoff(c.id, c.version));
        if (r.ok) showToast(`It's yours now. ${p} has been told.${note}`);
        return r.ok;
      }),
    async decline(c: Commitment) {
      const r = await run(() => backend.declineHandoff(c.id, c.version));
      if (r.ok) showToast(`It stays with ${p}. They've been told.`);
      return r.ok;
    },
    async cancelHandoff(c: Commitment) {
      const r = await run(() => backend.cancelHandoff(c.id, c.version));
      if (r.ok) showToast(`Request cancelled. It's still yours.`);
      return r.ok;
    },
    async markDone(c: Commitment, done: boolean) {
      const r = await run(() => backend.setDone(c.id, c.version, done));
      if (r.ok) showToast(done ? 'Marked done.' : 'Marked not done.');
      return r.ok;
    },
    async remove(c: Commitment) {
      const r = await run(() => backend.remove(c.id, c.version));
      if (r.ok) showToast('Deleted.', [{ label: 'Restore', onPress: () => run(() => backend.restore(c.id)) }], 8000);
      return r.ok;
    },
    clashMessage,
    busyCheck,
  };
}
