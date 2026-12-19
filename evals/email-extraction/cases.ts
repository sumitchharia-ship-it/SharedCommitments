/** Every eval case, in one list. */
import { changes } from './cases/changes.ts';
import { dates } from './cases/dates.ts';
import { messy } from './cases/messy.ts';
import { multi } from './cases/multi.ts';
import { none } from './cases/none.ts';
import { owner } from './cases/owner.ts';
import { safety } from './cases/safety.ts';
import { single } from './cases/single.ts';
import { times } from './cases/times.ts';
import { todo } from './cases/todo.ts';
import { BASE, TITLES } from './titles.ts';
import type { EvalCase } from './types.ts';

const ALL: EvalCase[] = [...single, ...multi, ...todo, ...dates, ...times, ...changes, ...owner, ...none, ...messy, ...safety];

const same = (a: string[], b: string[]) => a.join(',') === b.join(',');
const LOOSE: [string[], [string, string[]]][] = [
  [['leo|dentist|dental|check'], BASE.DENTIST],
  [['eureka|trip'], BASE.TRIP],
  [['ollie|party|birthday'], BASE.PARTY],
];

/** Each event with its ideal title and the stricter title words from titles.ts. */
export const CASES: EvalCase[] = ALL.map((c) => ({
  ...c,
  expect: {
    ...c.expect,
    events: c.expect.events.map((e, i) => {
      const t = TITLES[`${c.id}#${i}`] ?? LOOSE.find(([w]) => same(w, e.title))?.[1];
      return t ? { ...e, ideal: t[0], title: t[1] } : e;
    }),
  },
}));
