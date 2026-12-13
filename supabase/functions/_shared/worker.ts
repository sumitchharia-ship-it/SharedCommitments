/**
 * One delivery run: queue due reminders, claim due notices, apply the rules
 * in plan.ts, send push (Expo) and email, record what happened.
 *
 * All I/O comes in through `deps`, so the same code runs in the Edge Function
 * (index.ts, with Supabase + Expo + Resend) and in tests (PGlite + fakes).
 */
import {
  planDelivery,
  type Category,
  type OutgoingMessage,
  type Outcome,
  type PendingNotice,
  type RecipientContext,
} from './plan.ts';

export interface ExpoMessage {
  to: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  sound: 'default' | null;
  categoryId?: Category;
  priority: 'default' | 'high';
  channelId: string;
  interruptionLevel?: 'active' | 'passive';
}

/** Expo push ticket: https://docs.expo.dev/push-notifications/sending-notifications/ */
export interface ExpoTicket {
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: { error?: string };
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface WorkerDeps {
  rpc<T = unknown>(fn: string, args?: Record<string, unknown>): Promise<T>;
  sendPush(messages: ExpoMessage[]): Promise<ExpoTicket[]>;
  sendEmail(message: EmailMessage): Promise<void>;
  /** Link that opens the app on a commitment (or the inbox when null). */
  appLink(commitmentId: string | null): string;
}

interface Claimed {
  context: RecipientContext & { pushTokens: string[] };
  notices: PendingNotice[];
}

interface SentRow {
  recipientId: string;
  channel: 'push' | 'email';
  kind: string;
  title: string;
  silent: boolean;
  countsTowardCap: boolean;
  isCapSummary: boolean;
  noticeIds: string[];
  error?: string;
}

export interface RunSummary {
  reminders: number;
  recipients: number;
  pushes: number;
  emails: number;
  failed: number;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}

export function emailFor(m: OutgoingMessage, to: string, link: string): EmailMessage {
  const footer =
    m.data.kind === 'partner_left'
      ? 'We email this as well because it changes your shared space. You can turn emails off in You.'
      : 'You get these emails while TeamHome notifications are off. Turn on notifications in the app, or change this in You.';
  const text = `${m.body}\n\nOpen TeamHome: ${link}\n\n${footer}`;
  const html = `<div style="font-family:-apple-system,Segoe UI,sans-serif;color:#25302B;max-width:520px">
<h2 style="font-weight:600;font-size:20px;margin:0 0 8px">${escapeHtml(m.title)}</h2>
<p style="font-size:15px;line-height:1.5;margin:0 0 16px">${escapeHtml(m.body)}</p>
<p><a href="${escapeHtml(link)}" style="display:inline-block;background:#3E5C52;color:#fff;padding:10px 16px;border-radius:10px;text-decoration:none;font-weight:600">Open TeamHome</a></p>
<p style="font-size:12px;color:#5D6B64">${escapeHtml(footer)}</p>
</div>`;
  return { to, subject: m.title, text, html };
}

export async function runDelivery(deps: WorkerDeps): Promise<RunSummary> {
  const reminders = await deps.rpc<number>('enqueue_due_reminders');
  // FR12 privacy: forwarded email waiting over 7 days, and old source sentences, are deleted.
  await deps.rpc('purge_email_data').catch(() => {});
  const claimed = (await deps.rpc<Claimed[]>('claim_deliveries', { p_limit: 500 })) ?? [];
  const outcomes: (Outcome & { error?: string })[] = [];
  const sent: SentRow[] = [];
  const summary: RunSummary = {
    reminders: reminders ?? 0,
    recipients: claimed.length,
    pushes: 0,
    emails: 0,
    failed: 0,
  };

  for (const { context, notices } of claimed) {
    const plan = planDelivery(context, notices ?? []);
    const failedIds = new Set<string>();

    for (const m of plan.messages) {
      const row: SentRow = {
        recipientId: context.memberId,
        channel: m.channel,
        kind: m.data.kind,
        title: m.title,
        silent: m.silent,
        countsTowardCap: m.countsTowardCap,
        isCapSummary: m.isCapSummary,
        noticeIds: m.noticeIds,
      };
      try {
        if (m.channel === 'push') {
          const tokens = context.pushTokens ?? [];
          const tickets = await deps.sendPush(
            tokens.map((to) => ({
              to,
              title: m.title,
              body: m.body,
              data: { ...m.data },
              sound: m.silent ? null : 'default',
              ...(m.category ? { categoryId: m.category } : {}),
              priority: m.silent ? 'default' : 'high',
              channelId: 'default',
              interruptionLevel: m.silent ? 'passive' : 'active',
            })),
          );
          let ok = 0;
          tickets.forEach((t, i) => {
            if (t.status === 'ok') ok++;
            else if (t.details?.error === 'DeviceNotRegistered') {
              deps.rpc('forget_push_token', { p_token: tokens[i] }).catch(() => {});
            }
          });
          if (ok === 0) throw new Error(tickets[0]?.message ?? 'no push device accepted the message');
          summary.pushes++;
        } else {
          if (!context.email) throw new Error('no email address');
          await deps.sendEmail(emailFor(m, context.email, deps.appLink(m.data.commitmentId)));
          summary.emails++;
        }
      } catch (e) {
        row.error = (e as Error).message.slice(0, 300);
        // The summary message covers capped notices; failing it doesn't un-cap them.
        if (!m.isCapSummary) for (const id of m.noticeIds) failedIds.add(id);
        summary.failed++;
      }
      sent.push(row);
    }

    for (const o of plan.outcomes) {
      if (failedIds.has(o.id) && o.status === 'sent')
        outcomes.push({ id: o.id, status: 'failed', error: 'send failed' });
      else outcomes.push(o);
    }
  }

  if (outcomes.length || sent.length) await deps.rpc('record_deliveries', { p_outcomes: outcomes, p_sent: sent });
  return summary;
}
