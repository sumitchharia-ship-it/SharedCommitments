/** Email forwarding (FR12): the address and its senders, as the app shows them. */
import type { ForwardingInfo } from '../data/backend';
import type { AiField } from '../domain/types';

/** Where forwarded mail arrives (the inbound provider's domain). */
export const INBOUND_DOMAIN = process.env.EXPO_PUBLIC_INBOUND_DOMAIN || 'in.teamhome.app';

/**
 * Without a domain: the mail provider's own inbound address, e.g. Postmark's
 * "<hash>@inbound.postmarkapp.com". Each person's part goes after a plus.
 */
export const INBOUND_ADDRESS = process.env.EXPO_PUBLIC_INBOUND_ADDRESS || '';

export function forwardingAddress(
  name: string | null | undefined,
  token: string,
  shared: string = INBOUND_ADDRESS,
  domain: string = INBOUND_DOMAIN,
): string {
  const clean = (name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 20);
  const mine = `${clean ? `${clean}-` : ''}${token}`;
  const at = shared.trim().lastIndexOf('@');
  if (at > 0) {
    const s = shared.trim();
    return `${s.slice(0, at).split('+')[0]}+${mine}${s.slice(at)}`;
  }
  return `${mine}@${domain}`;
}

export function toForwarding(j: Record<string, unknown>): ForwardingInfo {
  const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  return {
    address: forwardingAddress(j.name as string, j.token as string),
    accountEmail: (j.account_email as string) ?? null,
    senders: arr<string>(j.senders),
    pendingSenders: arr<{ id: string; from: string; subject: string | null; received_at: string }>(
      j.pending_senders,
    ).map((p) => ({
      id: p.id,
      from: p.from,
      subject: p.subject,
      receivedAt: p.received_at,
    })),
    gmailCode: (j.gmail_code as string) ?? null,
    recent: arr<{
      subject: string | null;
      status: ForwardingInfo['recent'][number]['status'];
      reason: string | null;
      events: number;
      received_at: string;
    }>(j.recent).map((r) => ({
      subject: r.subject,
      status: r.status,
      reason: r.reason,
      events: r.events,
      receivedAt: r.received_at,
    })),
  };
}

/** One line on what happened to a recent email (in the app only; TeamHome never replies by email). */
export function recentLine(r: ForwardingInfo['recent'][number]): string {
  const what = r.subject ? `"${r.subject}"` : 'An email';
  switch (r.status) {
    case 'done':
      return `${what}: ${r.events === 1 ? '1 thing added' : `${r.events} things added`}`;
    case 'no_event':
      return `${what}: no event found`;
    case 'failed':
      return `${what}: couldn't be read. Forward it again, or add it yourself`;
    case 'rejected':
      return `${what}: not read. ${REJECTED[r.reason ?? ''] ?? ''}`.trim();
  }
}

const REJECTED: Record<string, string> = {
  too_large: 'It was over 10 MB.',
  rate_limited: 'Over 50 emails today. Try again tomorrow.',
  spf_dkim_fail: "We couldn't confirm it really came from that address.",
  not_my_address: 'You said that address isn’t yours.',
  expired: 'Nobody confirmed the sender within 7 days.',
};

export const FIELD_LABEL: Record<AiField, string> = {
  title: 'name',
  date: 'day',
  start_time: 'time',
  end_time: 'end time',
  location: 'place',
};
