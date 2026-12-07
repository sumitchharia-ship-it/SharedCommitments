/** Usage tracking on the phone: what may leave it, batching, offline, and turning it off. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { _peek, cleanProps, flush, setSink, track, type QueuedEvent } from '../src/telemetry/track';
import { newDatabase } from './drivers';

describe('what may leave the phone', () => {
  it('only booleans, numbers and short lowercase tokens', () => {
    expect(
      cleanProps({
        ok: true,
        n: 3.14159,
        kind: 'assigned',
        title: 'Dentist at 3pm',
        email: 'priya@example.com',
        long: 'a'.repeat(40),
        obj: { a: 1 },
        inf: Infinity,
      }),
    ).toEqual({ ok: true, n: 3.142, kind: 'assigned' });
  });

  it('every event the app sends is in the server catalog, and the other way round', async () => {
    const src = readFileSync(join(__dirname, '..', 'src', 'telemetry', 'track.ts'), 'utf8');
    const block = src.slice(src.indexOf('export interface EventProps {'), src.indexOf('export type EventName'));
    const app = [...block.matchAll(/^ {2}([a-z_]+):/gm)].map((m) => m[1]).sort();
    const db = await newDatabase();
    const server = (await db.query<{ name: string }>('select name from analytics.event_catalog order by name')).rows.map(
      (r) => r.name,
    );
    expect(app).toEqual(server);
  });
});

describe('the queue', () => {
  it('waits until it knows, sends in batches, keeps events while offline, and forgets them when turned off', async () => {
    track('add_undo_used'); // before the app knows whether usage data is on
    expect(_peek()).toHaveLength(1);

    const sent: QueuedEvent[][] = [];
    let online = false;
    setSink(async (batch) => {
      if (!online) throw new Error('offline');
      sent.push(batch);
    });
    await flush();
    expect(sent).toHaveLength(0);
    expect(_peek()).toHaveLength(1);

    online = true;
    for (let i = 0; i < 60; i++) track('screen_viewed', { screen: 'upcoming', view: 'week' });
    await flush();
    expect(sent.map((b) => b.length)).toEqual([50, 11]);
    expect(sent[0][0]).toMatchObject({ name: 'add_undo_used', props: {} });
    expect(sent[0][1]).toMatchObject({ name: 'screen_viewed', props: { screen: 'upcoming', view: 'week' } });
    expect(_peek()).toHaveLength(0);

    setSink(null);
    track('add_view_opened');
    expect(_peek()).toHaveLength(0);
  });
});
