/** Small builders that keep the case files readable. */
import type { EvalCase, ExpectedEvent, Owner } from './types.ts';

export const TODAY = '2026-11-10'; // Tuesday

type Style = 'gmail' | 'apple' | 'outlook' | 'none';

export interface Original {
  from: string;
  /** As shown in the forwarded header, e.g. "Mon, 9 Nov 2026 at 16:02". */
  date?: string;
  subject: string;
  body: string;
  to?: string;
}

/** The forwarded-message block each mail app adds, with the forwarder's note (if any) above it. */
export function fwd(o: Original, note = '', style: Style = 'gmail'): string {
  const sent = o.date ?? 'Mon, 9 Nov 2026 at 16:02';
  const to = o.to ?? 'Priya Shah <priya.shah@example.com>';
  const head =
    style === 'gmail'
      ? `---------- Forwarded message ---------\nFrom: ${o.from}\nDate: ${sent}\nSubject: ${o.subject}\nTo: ${to}\n`
      : style === 'apple'
        ? `Begin forwarded message:\n\nFrom: ${o.from}\nSubject: ${o.subject}\nDate: ${sent}\nTo: ${to}\n`
        : style === 'outlook'
          ? `________________________________\nFrom: ${o.from}\nSent: ${sent}\nTo: ${to}\nSubject: ${o.subject}\n`
          : '';
  const top = note ? `${note}\n\n` : '';
  const sig = style === 'apple' ? '\n\nSent from my iPhone' : '';
  return style === 'none' ? `${top}${o.body}` : `${top}${head}\n${o.body}${sig}`;
}

export function ev(
  title: string[],
  date: ExpectedEvent['date'],
  start: ExpectedEvent['start_time'] = null,
  end: ExpectedEvent['end_time'] = null,
  location: ExpectedEvent['location'] = null,
  more: Partial<ExpectedEvent> = {},
): ExpectedEvent {
  return { title, date, start_time: start, end_time: end, location, ...more };
}

/** A case whose text is a forwarded email. */
export function mk(
  id: string,
  group: string,
  about: string,
  original: Original,
  events: ExpectedEvent[],
  more: Partial<Omit<EvalCase, 'id' | 'group' | 'about' | 'subject' | 'text' | 'expect'>> & {
    note?: string;
    style?: Style;
    owner?: Owner | Owner[];
  } = {},
): EvalCase {
  const { note, style, owner, ...rest } = more;
  return {
    id,
    group,
    about,
    subject: `Fwd: ${original.subject}`,
    text: fwd(original, note ?? '', style ?? 'gmail'),
    ...rest,
    expect: { owner: owner ?? null, events },
  };
}
