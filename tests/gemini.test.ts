/** FR12 with Gemini for testing: the shared address in the app, the schema Gemini takes, and its answers. */
import { describe, expect, it } from 'vitest';
import { EVENTS_SCHEMA, tokenFromAddress, type EmailContext, type ForwardedEmail } from '../supabase/functions/_shared/extract';
import { GEMINI_DEFAULT_MODEL, readWithGemini, toGeminiSchema } from '../supabase/functions/_shared/gemini';
import { forwardingAddress } from '../src/forwarding/info';

const CTX: EmailContext = { myName: 'Priya', partnerName: 'Daniel', timezone: 'Europe/London', today: '2026-11-10', nowTime: '09:00' };
const EMAIL: ForwardedEmail = { from: 'priya@example.com', to: [], subject: 'Trip', text: 'Trip on 2026-11-20 at 08:30', calendars: [] };
const ANSWER = {
  owner_instruction: 'none',
  events: [{ title: 'Trip', date: '2026-11-20', start_time: '08:30', end_time: null, location: null, details: null, unsure: [] }],
};

describe('forwarding address without a domain', () => {
  const shared = '451d9b70cf9364d23ff6f9d51d870251@inbound.postmarkapp.com';
  it("puts the person's part after a plus on the provider's address, and the server reads it back", () => {
    const a = forwardingAddress('Sumit', '7k2fq9x3', shared);
    expect(a).toBe('451d9b70cf9364d23ff6f9d51d870251+sumit-7k2fq9x3@inbound.postmarkapp.com');
    expect(tokenFromAddress(a)).toBe('7k2fq9x3');
    expect(forwardingAddress(null, '7k2fq9x3', ` ${shared.replace('@', '+old@')} `)).toBe(
      '451d9b70cf9364d23ff6f9d51d870251+7k2fq9x3@inbound.postmarkapp.com',
    );
  });
  it('keeps the own-domain address when no shared address is set', () => {
    expect(forwardingAddress('Priya', '7k2fq9x3', '', 'in.example.com')).toBe('priya-7k2fq9x3@in.example.com');
  });
});

describe('Gemini schema', () => {
  it('turns "X or null" into a type list and gives bare enums a type', () => {
    const s = JSON.stringify(toGeminiSchema(EVENTS_SCHEMA));
    expect(s).not.toContain('anyOf');
    const ev = (toGeminiSchema(EVENTS_SCHEMA) as any).properties.events.items;
    expect(ev.properties.start_time).toEqual({ type: ['string', 'null'] });
    expect(ev.properties.unsure.items.properties.field).toEqual({ enum: EVENTS_SCHEMA.properties.events.items.properties.unsure.items.properties.field.enum, type: 'string' });
    expect((toGeminiSchema(EVENTS_SCHEMA) as any).properties.owner_instruction.type).toBe('string');
  });
});

function fakeFetch(status: number, body: unknown, seen: { url?: string; init?: RequestInit } = {}) {
  return (async (url: string, init: RequestInit) => {
    seen.url = url;
    seen.init = init;
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
}

describe('reading with Gemini', () => {
  it('asks for JSON in the schema and returns the answer', async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const f = fakeFetch(200, { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(ANSWER) }] } }] }, seen);
    expect(await readWithGemini(EMAIL, CTX, { apiKey: 'k', fetch: f })).toEqual(ANSWER);
    expect(seen.url).toContain(`/models/${GEMINI_DEFAULT_MODEL}:generateContent`);
    expect((seen.init!.headers as Record<string, string>)['x-goog-api-key']).toBe('k');
    const body = JSON.parse(seen.init!.body as string);
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    expect(body.generationConfig.responseJsonSchema.required).toEqual(['events', 'owner_instruction']);
    expect(body.contents[0].parts[0].text).toContain('Trip on 2026-11-20');
  });

  it('skips thinking parts', async () => {
    const f = fakeFetch(200, {
      candidates: [{ finishReason: 'STOP', content: { parts: [{ thought: true, text: 'hmm' }, { text: JSON.stringify(ANSWER) }] } }],
    });
    expect(await readWithGemini(EMAIL, CTX, { apiKey: 'k', model: 'gemini-x', fetch: f })).toEqual(ANSWER);
  });

  it('fails clearly so the email is marked "couldn\'t be read"', async () => {
    await expect(readWithGemini(EMAIL, CTX, { apiKey: '', fetch: fakeFetch(200, {}) })).rejects.toThrow('ai_no_key');
    await expect(
      readWithGemini(EMAIL, CTX, { apiKey: 'k', fetch: fakeFetch(400, { error: { status: 'INVALID_ARGUMENT', message: 'bad key' } }) }),
    ).rejects.toThrow('ai_error: 400 INVALID_ARGUMENT bad key');
    await expect(readWithGemini(EMAIL, CTX, { apiKey: 'k', fetch: fakeFetch(200, { promptFeedback: { blockReason: 'SAFETY' } }) })).rejects.toThrow('ai_refused');
    await expect(
      readWithGemini(EMAIL, CTX, { apiKey: 'k', fetch: fakeFetch(200, { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [] } }] }) }),
    ).rejects.toThrow('ai_cut_off');
    await expect(
      readWithGemini(EMAIL, CTX, { apiKey: 'k', fetch: fakeFetch(200, { candidates: [{ finishReason: 'SAFETY' }] }) }),
    ).rejects.toThrow('ai_refused');
  });
});
