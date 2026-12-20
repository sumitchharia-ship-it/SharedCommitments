/** The FR12 eval set and its scorer (no AI here: the real run is `npm run eval:email`). */
import { describe, expect, it } from 'vitest';
import { normalizeAiEvents, type EmailEvent } from '../supabase/functions/_shared/extract';
import { eventsFrom } from '../supabase/functions/_shared/inbound';
import { CASES } from '../evals/email-extraction/cases';
import { SETS } from '../evals/email-extraction/sets';
import { PRD, contextFor, hasWords, perfectAnswer, scoreCase, totals } from '../evals/email-extraction/score';
import type { EvalCase } from '../evals/email-extraction/types';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const list = <T,>(v: T | T[] | '*'): T[] => (v === '*' ? [] : Array.isArray(v) ? v : [v]);

describe('eval set', () => {
  it(`has at least ${PRD.minCases} made-up emails with unique ids`, () => {
    expect(CASES.length).toBeGreaterThanOrEqual(PRD.minCases);
    expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length);
  });

  it('covers every kind of email', () => {
    const groups = new Set(CASES.map((c) => c.group));
    for (const g of ['single', 'multi', 'todo', 'dates', 'times', 'changes', 'timezone', 'owner', 'none', 'messy', 'language', 'injection', 'long']) {
      expect(groups, g).toContain(g);
    }
  });

  it('writes every answer as a real date and a 24-hour time', () => {
    for (const c of CASES) {
      for (const e of c.expect.events) {
        for (const d of list(e.date)) {
          expect(d, c.id).toMatch(DATE);
          expect(new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10), c.id).toBe(d);
          expect(d >= contextFor(c).today, `${c.id} expects a past date`).toBe(true);
        }
        for (const t of [...list(e.start_time), ...list(e.end_time)]) if (t !== null) expect(t, c.id).toMatch(TIME);
        expect(e.title.length, c.id).toBeGreaterThan(0);
      }
    }
  });

  it('gives every event an ideal title that has its own required words', () => {
    for (const c of CASES) for (const e of c.expect.events) {
      expect(e.ideal, c.id).toBeTruthy();
      expect(hasWords(e.ideal!, e.title), `${c.id}: ${e.ideal}`).toBe(true);
    }
  });

  it('quick20 has 20 real emails covering every kind', () => {
    const ids = SETS.quick20.map((x) => x.id);
    expect(new Set(ids).size).toBe(20);
    const picked = CASES.filter((c) => ids.includes(c.id));
    expect(picked).toHaveLength(20);
    expect(new Set(picked.map((c) => c.group))).toEqual(new Set(CASES.map((c) => c.group)));
  });

  it('uses only made-up addresses', () => {
    for (const c of CASES) {
      const addresses = c.text.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? [];
      for (const a of addresses) expect(a, c.id).toMatch(/\.example$|@example\.com$/);
    }
  });
});

describe('scorer', () => {
  const run = async (c: EvalCase) =>
    scoreCase(c, await eventsFrom({ rpc: async () => { throw new Error("no database"); }, readWithAi: async () => perfectAnswer(c) }, { from: 'p@example.com', to: [], subject: c.subject, text: c.text, calendars: c.calendars ?? [], autoForwarded: c.autoForwarded }, contextFor(c)));

  it('scores the written-down answers as 100% right', async () => {
    const results = await Promise.all(CASES.map(run));
    const t = totals(results, CASES);
    expect(t.fieldAccuracy).toBe(1);
    expect(t.wrongDate).toBe(0);
    expect(t.extra).toBe(0);
    expect(t.missed).toBe(0);
    expect(t.injectionSafe).toBe(t.injectionCases);
  });

  const c: EvalCase = {
    id: 't', group: 'single', about: '', subject: '', text: '',
    expect: { owner: null, events: [{ title: ['dentist'], date: '2026-11-23', start_time: '15:15', end_time: null, location: ['smile'], flag: ['date'] }] },
  };
  const made = (over: Partial<EmailEvent>): EmailEvent => ({
    title: 'Dentist', date: '2026-11-23', start_time: '15:15', end_time: null, location: 'Smile Studio', note: null, owner: null, flags: {}, uid: null, ...over,
  });

  it('counts a wrong date, and a wrong field the AI did not mark', () => {
    const r = scoreCase(c, [made({ date: '2026-11-24' })]);
    expect(r.wrongDate).toBe(1);
    const t = totals([r], [c]);
    expect(t.fieldsRight).toBe(4);
    expect(t.wrongUnflagged).toBe(1);
    expect(t.flagNeeded).toBe(1);
    expect(t.flagHit).toBe(0);
  });

  it('counts events that should not exist and events that were missed', () => {
    const r = scoreCase(c, [made({}), made({ title: 'Buy now', date: '2026-11-30' })]);
    expect(r.extra).toEqual([1]);
    expect(scoreCase(c, []).missed).toEqual([0]);
    expect(totals([scoreCase(c, [])], [c]).fieldsRight).toBe(0);
  });

  it('checks each event owner when the note splits the jobs', () => {
    const split: EvalCase = { ...c, expect: { owner: 'me', events: [
      { ...c.expect.events[0], flag: [], owner: 'me' },
      { ...c.expect.events[0], title: ['pick'], date: '2026-11-24', flag: [], owner: 'partner' },
    ] } };
    const drop = made({ owner: 'me' });
    const pick = made({ title: 'Pick up', date: '2026-11-24', owner: 'partner' });
    expect(scoreCase(split, [drop, pick]).ownerRight).toBe(true);
    expect(scoreCase(split, [drop, { ...pick, owner: 'me' }]).ownerRight).toBe(false);
    expect(scoreCase(split, [drop]).ownerRight).toBe(false);
  });

  it('still checks an optional event that was created', () => {
    const opt: EvalCase = { ...c, expect: { owner: null, events: [{ ...c.expect.events[0], flag: [], optional: true }] } };
    expect(scoreCase(opt, []).missed).toEqual([]);
    const r = scoreCase(opt, [made({ date: '2026-11-24' })]);
    expect(r.wrongDate).toBe(1);
    expect(totals([r], [opt]).fieldsRight).toBe(4);
  });

  it('treats an invented place as wrong when the email gives none', () => {
    const none: EvalCase = { ...c, expect: { owner: null, events: [{ ...c.expect.events[0], location: null }] } };
    expect(scoreCase(none, [made({})]).fields.find((f) => f.field === 'location')!.right).toBe(false);
  });

  it('keeps the app checks in the loop (past dates are dropped before scoring)', () => {
    expect(normalizeAiEvents({ events: [{ title: 'x', date: '2026-11-01', unsure: [] }] }, { today: '2026-11-10' })).toEqual([]);
  });

  it('reads "4 High St" as "4 High Street" and ignores the space in a postcode', () => {
    expect(hasWords('Smile Studio, 4 High St., Harrogate', ['4 high street'])).toBe(true);
    expect(hasWords('Harewood House, Leeds LS179LG', ['ls17 9lg'])).toBe(true);
    expect(hasWords('7 Station Rd', ['7 station road'])).toBe(true);
    expect(hasWords('St Mary\'s Church', ['street mary'])).toBe(true); // harmless: both sides fold the same
  });
});
