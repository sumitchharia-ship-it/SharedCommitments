/**
 * Share-sheet capture (FR1, P0): text or a link shared from another app opens
 * a new commitment with the title filled in and the day left to confirm.
 * No parsing of dates and no AI in the MVP: the person picks the day.
 */

export interface SharedContent {
  text?: string | null;
  webUrl?: string | null;
  meta?: { title?: string | null } | null;
}

export interface CaptureDraft {
  title: string;
  note: string;
}

const TITLE_MAX = 80;
const NOTE_MAX = 1000;
const URL_RE = /https?:\/\/\S+/gi;

function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Turns whatever was shared into a title (first meaningful line) and a note (the rest, plus any link). */
export function draftFromShare(shared: SharedContent | null | undefined): CaptureDraft | null {
  if (!shared) return null;
  const text = (shared.text ?? '').replace(/\r\n?/g, '\n').trim();
  const urls = new Set<string>();
  if (shared.webUrl) urls.add(shared.webUrl.trim());
  for (const u of text.match(URL_RE) ?? []) urls.add(u.replace(/[).,;]+$/, ''));

  const lines = text
    .replace(URL_RE, ' ')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const pageTitle = shared.meta?.title?.replace(/\s+/g, ' ').trim() || '';
  let title = pageTitle;
  let rest = lines;
  if (!title && lines.length) {
    title = lines[0];
    rest = lines.slice(1);
  }
  if (!title && !urls.size) return null;

  const noteParts = [...rest];
  if (title.length > TITLE_MAX) noteParts.unshift(title); // keep the full text when the title is cut
  noteParts.push(...urls);
  return { title: clip(title, TITLE_MAX), note: clip(noteParts.join('\n'), NOTE_MAX) };
}

/** Holds the latest share until the Add sheet picks it up. */
let pending: CaptureDraft | null = null;
export function setPendingCapture(d: CaptureDraft | null) {
  pending = d;
}
export function takePendingCapture(): CaptureDraft | null {
  const d = pending;
  pending = null;
  return d;
}
