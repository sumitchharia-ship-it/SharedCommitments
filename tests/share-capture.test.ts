import { describe, expect, it } from 'vitest';
import { draftFromShare, setPendingCapture, takePendingCapture } from '../src/share/capture';

describe('share-sheet capture (FR1)', () => {
  it('uses the first line as the title and keeps the rest as the note', () => {
    expect(draftFromShare({ text: 'Parent evening\nThursday 6pm, main hall\nBring the reading log' })).toEqual({
      title: 'Parent evening',
      note: 'Thursday 6pm, main hall\nBring the reading log',
    });
  });

  it('a shared web page uses its title, and the link goes in the note', () => {
    expect(
      draftFromShare({
        webUrl: 'https://school.example/trip',
        meta: { title: 'Year 3 trip to the museum' },
        text: null,
      }),
    ).toEqual({ title: 'Year 3 trip to the museum', note: 'https://school.example/trip' });
  });

  it('links inside shared text move to the note', () => {
    expect(draftFromShare({ text: 'Swim gala sign-up https://club.example/gala.' })).toEqual({
      title: 'Swim gala sign-up',
      note: 'https://club.example/gala',
    });
  });

  it('does not guess a date or time', () => {
    const d = draftFromShare({ text: 'Dentist Sat 14 Dec 10:00' })!;
    expect(d.title).toBe('Dentist Sat 14 Dec 10:00');
    expect(Object.keys(d)).toEqual(['title', 'note']);
  });

  it('cuts a long title at a word and keeps the full text in the note', () => {
    const long = 'Reminder that the school photographer will be in on Tuesday so please send everyone in full uniform';
    const d = draftFromShare({ text: long })!;
    expect(d.title.length).toBeLessThanOrEqual(80);
    expect(d.title.endsWith('…')).toBe(true);
    expect(d.note).toBe(long);
  });

  it('a link with no text opens with an empty title to type', () => {
    expect(draftFromShare({ webUrl: 'https://maps.example/x' })).toEqual({ title: '', note: 'https://maps.example/x' });
  });

  it('nothing usable gives nothing', () => {
    expect(draftFromShare({ text: '   \n ' })).toBeNull();
    expect(draftFromShare(null)).toBeNull();
  });

  it('a pending share is used once', () => {
    setPendingCapture({ title: 'A', note: '' });
    expect(takePendingCapture()).toEqual({ title: 'A', note: '' });
    expect(takePendingCapture()).toBeNull();
  });
});
