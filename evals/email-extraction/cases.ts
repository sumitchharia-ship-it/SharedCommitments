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
import type { EvalCase } from './types.ts';

export const CASES: EvalCase[] = [...single, ...multi, ...todo, ...dates, ...times, ...changes, ...owner, ...none, ...messy, ...safety];
