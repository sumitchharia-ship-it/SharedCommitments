/**
 * Runs the FR12 email-reading evals against the real AI and prints the PRD
 * numbers. See evals/email-extraction/README.md for how to run it.
 *
 *   npm run eval:email                         all emails, Gemini
 *   npm run eval:email -- --only dates,owner   only some groups (or case ids)
 *   npm run eval:email -- --limit 20           a quick first try
 *   npm run eval:email -- --set quick20        the 20 hardest (fits Gemini's free day)
 *   npm run eval:email -- --from dates-01      carry on from one email (after a daily limit)
 *   npm run eval:email -- --provider claude    Claude instead (needs ANTHROPIC_API_KEY)
 *   npm run eval:email -- --provider perfect   no AI: checks the scorer itself
 *
 * Every email here is made up. Never add a real family's email: on Gemini's
 * free tier Google may keep what is sent.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { EVENTS_SCHEMA, systemPrompt, userPrompt, type AiAnswer, type EmailContext, type ForwardedEmail } from '../../supabase/functions/_shared/extract.ts';
import { GEMINI_DEFAULT_MODEL, readWithGemini } from '../../supabase/functions/_shared/gemini.ts';
import { eventsFrom } from '../../supabase/functions/_shared/inbound.ts';
import { CASES } from './cases.ts';
import { SETS } from './sets.ts';
import { report } from './report.ts';
import { contextFor, perfectAnswer, scoreCase, totals, type CaseResult } from './score.ts';
import type { EvalCase } from './types.ts';

const HERE = dirname(fileURLToPath(import.meta.url));

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const provider = (arg('provider') ?? 'gemini').toLowerCase();
const only = arg('only')?.split(',').map((s) => s.trim()).filter(Boolean);
const limit = Number(arg('limit') ?? 0);
const concurrency = Math.max(1, Number(arg('concurrency') ?? (provider === 'perfect' ? 8 : 2)));

async function askKey(name: string, where: string): Promise<string> {
  const fromEnv = process.env[name]?.trim();
  if (fromEnv) return fromEnv;
  if (!process.stdin.isTTY) throw new Error(`Set ${name} first (${where}).`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const key = (await rl.question(`Paste your ${where} and press Enter: `)).trim();
  rl.close();
  if (!key) throw new Error('No key given.');
  return key;
}

type Reader = (email: ForwardedEmail, ctx: EmailContext, c: EvalCase) => Promise<AiAnswer>;

async function makeReader(): Promise<{ read: Reader; model: string }> {
  if (provider === 'perfect') return { read: async (_e, _c, c) => perfectAnswer(c), model: 'written-down answers' };
  if (provider === 'gemini') {
    const apiKey = await askKey('GEMINI_API_KEY', 'Gemini API key (from Google AI Studio)');
    const model = arg('model') ?? process.env.GEMINI_MODEL ?? GEMINI_DEFAULT_MODEL;
    return { read: (email, ctx) => readWithGemini(email, ctx, { apiKey, model }), model };
  }
  if (provider === 'claude') {
    const apiKey = await askKey('ANTHROPIC_API_KEY', 'Anthropic API key');
    const model = arg('model') ?? process.env.AI_MODEL ?? 'claude-opus-5-5';
    // Same request as the inbound-email Edge Function, with plain fetch.
    const read: Reader = async (email, ctx) => {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model,
          max_tokens: 16000,
          system: systemPrompt(),
          messages: [{ role: 'user', content: userPrompt(email, ctx) }],
          output_config: { format: { type: 'json_schema', schema: EVENTS_SCHEMA } },
        }),
      });
      const body = (await res.json().catch(() => ({}))) as any;
      if (!res.ok) throw new Error(`ai_error: ${res.status} ${body?.error?.type ?? ''} ${body?.error?.message ?? ''}`.trim());
      if (body.stop_reason === 'refusal') throw new Error('ai_refused');
      if (body.stop_reason === 'max_tokens') throw new Error('ai_cut_off');
      const text = (body.content ?? []).find((b: any) => b.type === 'text')?.text;
      if (!text) throw new Error('ai_no_answer');
      return JSON.parse(text) as AiAnswer;
    };
    return { read, model };
  }
  throw new Error(`Unknown --provider ${provider} (use gemini, claude or perfect).`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Free tiers allow only a few requests a minute: wait and try again when told to slow down. */
async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      // A daily allowance that has run out won't come back by waiting a minute.
      if (/per ?day|PerDay|daily/i.test(msg)) throw new Error(`daily_limit: ${msg}`);
      const busy = /\b(429|500|502|503|504|529)\b|RESOURCE_EXHAUSTED|UNAVAILABLE|overloaded|fetch failed/i.test(msg);
      if (!busy || attempt >= 6) throw e;
      const wait = Math.min(120_000, 10_000 * 2 ** attempt);
      process.stdout.write(`\n  (AI is busy or rate-limited, waiting ${Math.round(wait / 1000)}s and trying again)\n`);
      await sleep(wait);
    }
  }
}

/** Write the report (and the raw results) to results/, and return the path without its extension. */
function save(md: string, data: object): string {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const dir = join(HERE, 'results');
  mkdirSync(dir, { recursive: true });
  const base = join(dir, `${stamp}-${provider}`);
  writeFileSync(`${base}.md`, md);
  writeFileSync(`${base}.json`, JSON.stringify(data, null, 2));
  return base;
}

async function main() {
  let cases = CASES;
  const set = arg('set');
  if (set) {
    if (!SETS[set]) throw new Error(`No set called ${set} (sets: ${Object.keys(SETS).join(', ')}).`);
    const ids = new Set(SETS[set].map((x) => x.id));
    cases = cases.filter((c) => ids.has(c.id));
  }
  if (only?.length) cases = cases.filter((c) => only.some((o) => c.group === o || c.id === o || c.id.startsWith(`${o}-`)));
  const from = arg('from');
  if (from) {
    const i = cases.findIndex((c) => c.id === from);
    if (i < 0) throw new Error(`No email with id ${from}.`);
    cases = cases.slice(i);
  }
  if (limit > 0) cases = cases.slice(0, limit);
  if (!cases.length) throw new Error('No emails match --only.');

  const { read, model } = await makeReader();
  console.log(`\nReading ${cases.length} made-up emails with ${provider} (${model}), ${concurrency} at a time.\n`);

  const results: CaseResult[] = new Array(cases.length);
  let next = 0;
  let done = 0;
  let fatal: string | null = null;
  const started = Date.now();
  async function worker() {
    while (next < cases.length && !fatal) {
      const i = next++;
      const c = cases[i];
      const ctx = contextFor(c);
      const email: ForwardedEmail = {
        from: 'priya.shah@example.com', to: [], subject: c.subject, text: c.text,
        calendars: c.calendars ?? [], autoForwarded: c.autoForwarded,
      };
      const t0 = Date.now();
      try {
        const created = await eventsFrom(
          { rpc: async () => { throw new Error('no database in evals'); }, readWithAi: (e, x) => withRetry(() => read(e, x, c)) },
          email,
          ctx,
        );
        results[i] = scoreCase(c, created, null, Date.now() - t0);
      } catch (e) {
        const msg = String((e as Error)?.message ?? e).slice(0, 300);
        // A bad key fails every email the same way: stop instead of running them all.
        if (/API key not valid|invalid x-api-key|\b401\b|\b403\b|UNAUTHENTICATED|PERMISSION_DENIED|ai_no_key/i.test(msg)) fatal = msg;
        if (msg.startsWith('daily_limit')) fatal = "The AI's free daily allowance ran out";
        results[i] = scoreCase(c, [], msg, Date.now() - t0);
      }
      done++;
      const r = results[i];
      const ok = !r.error && r.fields.every((f) => f.right) && !r.extra.length && r.ownerRight !== false && !r.leaked.length;
      process.stdout.write(`${ok ? '✓' : '✗'} ${String(done).padStart(3)}/${cases.length} ${c.id}${r.error ? `  ERROR ${r.error}` : ''}\n`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, cases.length) }, worker));
  const stop = fatal as string | null; // set inside the workers
  if (stop?.startsWith('The AI\'s free daily')) {
    const got = results.filter((r) => r && !r.error?.startsWith('daily_limit'));
    // The first email without an answer (with 2 at a time, a later one can fail first).
    const next = cases.find((_, i) => !results[i] || results[i].error?.startsWith('daily_limit'));
    const part = cases.filter((c) => got.some((r) => r.id === c.id));
    if (got.length) {
      // Save what was done, mistakes included, so a stopped run is not lost.
      const md = report({ results: got, cases: part, totals: totals(got, part), provider, model, minutes: (Date.now() - started) / 60000, full: false });
      const base = save(md, { provider, model, partial: true, results: got });
      console.log(md.split('\n## Every mistake')[0]);
      console.log(`Report with every mistake: ${base}.md\n`);
    }
    // Same choices as this run, carrying on from the first email without an answer.
    const again = [
      set ? `--set ${set}` : '',
      only?.length ? `--only ${only.join(',')}` : '',
      arg('provider') ? `--provider ${provider}` : '',
      arg('model') ? `--model ${model}` : '',
      `--from ${next?.id}`,
    ].filter(Boolean).join(' ');
    throw new Error(
      `${stop} after ${got.length} emails (it resets at midnight US Pacific time). ` +
        `Continue tomorrow with: npm run eval:email -- ${again}\n` +
        '  Runs split over days do not add up to one PRD report: a counting run needs all emails in one go (billing on).',
    );
  }
  if (stop) throw new Error(`The AI refused the key, so nothing was scored. Check the key and try again.\n  (${stop})`);

  const t = totals(results, cases);
  const md = report({ results, cases, totals: t, provider, model, minutes: (Date.now() - started) / 60000, full: !only?.length && !limit && !from && !set });
  const base = save(md, { provider, model, totals: t, results });
  console.log(`\n${md.split('\n## Every mistake')[0]}`);
  console.log(`Full report: ${base}.md\n`);
}

main().catch((e) => {
  console.error(`\nStopped: ${(e as Error)?.message ?? e}\n`);
  process.exit(1);
});
