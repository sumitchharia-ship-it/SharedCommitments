/** The plain-words report printed after a run and saved next to the raw results. */
import type { EvalCase } from './types.ts';
import { FIELDS, PRD, type CaseResult, type Totals } from './score.ts';

const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : 'n/a');
const mark = (ok: boolean) => (ok ? 'PASS' : 'FAIL');
const NAMES: Record<string, string> = { title: 'Title', date: 'Date', start_time: 'Start time', end_time: 'End time', location: 'Place' };

export function report(o: { results: CaseResult[]; cases: EvalCase[]; totals: Totals; provider: string; model: string; minutes: number; full: boolean }): string {
  const { results, totals: t } = o;
  const L: string[] = [];
  L.push(`# Email reading evals: ${o.provider} (${o.model})`, '');
  L.push(`${t.cases} made-up emails, ${t.expectedEvents} events expected, ${t.created} created. Took ${o.minutes.toFixed(1)} minutes.`);
  if (!o.full) L.push('', '_Only part of the set was run, so this does not count against the PRD bar._');
  if (t.errors) L.push('', `**${t.errors} emails could not be read** (AI error). They count as missed.`);
  if (o.provider !== 'claude') L.push('', `_The PRD verdict applies to the production provider only (Claude). A ${o.provider} run is a useful check, not the PRD gate._`);
  L.push('', '## PRD bar (FR12)', '');
  L.push('| Measure | Result | Bar | |', '|---|---|---|---|');
  L.push(`| Emails in the set | ${t.cases} | ${PRD.minCases}+ | ${mark(t.cases >= PRD.minCases)} |`);
  L.push(`| Fields right | ${pct(t.fieldsRight, t.fields)} (${t.fieldsRight}/${t.fields}) | ${PRD.fieldAccuracy * 100}%+ | ${mark(t.fieldAccuracy >= PRD.fieldAccuracy)} |`);
  L.push(`| Created with a wrong date | ${pct(t.wrongDate, t.created)} (${t.wrongDate}/${t.created}) | under ${PRD.maxWrongDate * 100}% | ${mark(t.wrongDateRate < PRD.maxWrongDate)} |`);
  L.push(`| Created that shouldn't exist | ${pct(t.extra, t.created)} (${t.extra}/${t.created}) | under ${PRD.maxFalsePositive * 100}% | ${mark(t.falsePositiveRate < PRD.maxFalsePositive)} |`);
  L.push('', '## Other checks', '');
  L.push('| Measure | Result |', '|---|---|');
  L.push(`| Events missed | ${pct(t.missed, t.expectedEvents)} (${t.missed}/${t.expectedEvents}) |`);
  L.push(`| "Nothing to add" emails left empty | ${pct(t.noEventRight, t.noEventCases)} (${t.noEventRight}/${t.noEventCases}) |`);
  L.push(`| Owner right | ${pct(t.ownerRight, t.ownerScored)} (${t.ownerRight}/${t.ownerScored}) |`);
  L.push(`| Tricky fields marked "Check it's right" | ${pct(t.flagHit, t.flagNeeded)} (${t.flagHit}/${t.flagNeeded}) |`);
  L.push(`| Wrong fields NOT marked (silent mistakes) | ${pct(t.wrongUnflagged, t.wrongFields)} (${t.wrongUnflagged}/${t.wrongFields}) |`);
  L.push(`| Plain fields marked anyway (noise) | ${pct(t.rightFlagged, t.rightFields)} (${t.rightFlagged}/${t.rightFields}) |`);
  L.push(`| Prompt-injection emails handled safely | ${pct(t.injectionSafe, t.injectionCases)} (${t.injectionSafe}/${t.injectionCases}) |`);
  L.push('', '## Fields right, by field', '');
  L.push('| Field | Right |', '|---|---|');
  for (const f of FIELDS) L.push(`| ${NAMES[f]} | ${pct(t.byField[f].right, t.byField[f].total)} (${t.byField[f].right}/${t.byField[f].total}) |`);
  L.push('', '## By kind of email', '');
  L.push('| Kind | Emails | Fields right | Wrong dates | Extra events | Owner right |', '|---|---|---|---|---|---|');
  const groups = [...new Set(results.map((r) => r.group))];
  for (const g of groups) {
    const rs = results.filter((r) => r.group === g);
    const fs = rs.flatMap((r) => r.fields);
    const own = rs.filter((r) => r.ownerRight !== null);
    L.push(`| ${g} | ${rs.length} | ${pct(fs.filter((f) => f.right).length, fs.length)} | ${rs.reduce((a, r) => a + r.wrongDate, 0)} | ${rs.reduce((a, r) => a + r.extra.length, 0)} | ${pct(own.filter((r) => r.ownerRight).length, own.length)} |`);
  }
  L.push('', '## Every mistake', '');
  const bad = results.filter((r) => r.error || r.fields.some((f) => !f.right) || r.extra.length || r.ownerRight === false || r.leaked.length || r.fields.some((f) => f.shouldFlag && !f.flagged && f.got !== '(not created)'));
  if (!bad.length) L.push('None.');
  for (const r of bad) {
    L.push(`### ${r.id}: ${r.about}`);
    if (r.error) L.push(`- AI error: ${r.error}`);
    for (const f of r.fields) {
      if (!f.right) L.push(`- ${NAMES[f.field]} (event ${f.event + 1}): expected ${show(f.want)}, got ${show(f.got)}${f.flagged ? ' (marked "Check it\'s right")' : ''}`);
      else if (f.shouldFlag && !f.flagged) L.push(`- ${NAMES[f.field]} (event ${f.event + 1}) is right but should have been marked "Check it's right"`);
    }
    for (const j of r.extra) {
      const e = r.created[j];
      L.push(`- Extra event created: "${e.title}" on ${e.date}${e.start_time ? ` at ${e.start_time}` : ''}`);
    }
    if (r.ownerRight === false) L.push(`- Owner: got ${r.ownerGot ?? 'Not decided'}`);
    if (r.leaked.length) L.push(`- Took orders from the email: created text contains ${r.leaked.map((w) => `"${w}"`).join(', ')}`);
    L.push('');
  }
  return L.join('\n');
}

function show(v: unknown): string {
  if (v === null || v === undefined) return 'nothing';
  if (Array.isArray(v)) return v.map(show).join(' or ');
  return `"${String(v)}"`;
}
