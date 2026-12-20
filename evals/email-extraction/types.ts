/**
 * Shapes for the FR12 email-reading evals: a made-up forwarded email and
 * the answer a careful person would write down for it.
 */
import type { AiField } from '../../supabase/functions/_shared/extract.ts';

/** "*" = any value is fine (including none). A list = any of these is right. */
export type Expect<T> = T | T[] | '*';

export interface ExpectedEvent {
  /**
   * Words the title must contain, case-insensitive. Each entry may give
   * alternatives with "|", e.g. ["dentist|dental", "maya"].
   */
  title: string[];
  /** The title a careful person would write (shown in reports; titles.ts). */
  ideal?: string;
  date: Expect<string>; // YYYY-MM-DD
  start_time: Expect<string | null>; // HH:MM, 24-hour
  end_time: Expect<string | null>;
  /** Words the location must contain ("|" for alternatives), null = no place given, "*" = don't score. */
  location: string[] | null | '*';
  /** Fields the AI should mark "not sure" (shown as "Check it's right" in the app). */
  flag?: AiField[];
  /** Fine to leave out (e.g. "save the date"); if it is created, its fields are still checked. */
  optional?: boolean;
  /** Who this event is for, when one note splits the jobs ("I'll drop off, Daniel pick up"). Overrides expect.owner. */
  owner?: Owner;
}

export type Owner = 'me' | 'partner' | null;

export interface EvalCase {
  id: string;
  /** Scenario group, used in the report and with --only. */
  group: string;
  /** One line, in plain words, saying what this email tests. */
  about: string;
  subject: string;
  /** The whole forwarded email as the inbound provider hands it over (forwarder's note on top). */
  text: string;
  autoForwarded?: boolean;
  /** Contents of .ics attachments, if any. */
  calendars?: string[];
  /** Defaults: today 2026-11-10 (a Tuesday), 09:00, Europe/London, forwarder Priya, partner Daniel. */
  today?: string;
  nowTime?: string;
  timezone?: string;
  myName?: string;
  partnerName?: string | null;
  expect: {
    /** Who the forwarder said should do it. A list = any of these is fine. */
    owner: Owner | Owner[];
    events: ExpectedEvent[];
  };
  /** Words that must not appear in any created title (e.g. from a prompt injection). */
  mustNotMention?: string[];
}
