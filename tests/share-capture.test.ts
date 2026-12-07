import { describe, expect, it } from 'vitest';
import { draftFromShare, setPendingCapture, takePendingCapture } from '../src/share/capture';
import { parseDetails } from '../src/share/parse';

// Monday 7 December 2026
const ctx = { today: '2026-12-07' };
const parse = (text: string, c: { today: string; monthFirst?: boolean } = ctx) => {
  const [title, ...rest] = text.split('\n');
  return parseDetails(rest.join('\n'), title, c);
};

describe('share-sheet capture (FR1)', () => {
  it('uses the first line as the title and keeps the rest as the note', () => {
    expect(draftFromShare({ text: 'Parent evening\nThursday 6pm, main hall\nBring the reading log' }, ctx)).toEqual({
      title: 'Parent evening',
      note: 'Thursday 6pm, main hall\nBring the reading log',
      date: '2026-12-10',
      startTime: '18:00',
      endTime: null,
      location: null,
    });
  });

  it('a shared web page uses its title, and the link goes in the note', () => {
    expect(
      draftFromShare({ webUrl: 'https://school.example/trip', meta: { title: 'Year 3 trip to the museum' } }, ctx),
    ).toMatchObject({ title: 'Year 3 trip to the museum', note: 'https://school.example/trip', date: null });
  });

  it('links inside shared text move to the note', () => {
    expect(draftFromShare({ text: 'Swim gala sign-up https://club.example/gala.' }, ctx)).toMatchObject({
      title: 'Swim gala sign-up',
      note: 'https://club.example/gala',
    });
  });

  it('takes the day and time out of the title', () => {
    expect(draftFromShare({ text: 'Dentist Sat 12 Dec 10:00' }, ctx)).toMatchObject({
      title: 'Dentist',
      date: '2026-12-12',
      startTime: '10:00',
    });
  });

  it('cuts a long title at a word and keeps the full text in the note', () => {
    const long = 'Reminder that the school photographer will be in soon so please send everyone in their full uniform';
    const d = draftFromShare({ text: long }, ctx)!;
    expect(d.title.length).toBeLessThanOrEqual(80);
    expect(d.title.endsWith('…')).toBe(true);
    expect(d.note).toBe(long);
  });

  it('a link with no text opens with an empty title to type', () => {
    expect(draftFromShare({ webUrl: 'https://maps.example/x' }, ctx)).toMatchObject({
      title: '',
      note: 'https://maps.example/x',
    });
  });

  it('nothing usable gives nothing', () => {
    expect(draftFromShare({ text: '   \n ' }, ctx)).toBeNull();
    expect(draftFromShare(null, ctx)).toBeNull();
  });

  it('a pending share is used once', () => {
    const d = draftFromShare({ text: 'A' }, ctx)!;
    setPendingCapture(d);
    expect(takePendingCapture()).toEqual(d);
    expect(takePendingCapture()).toBeNull();
  });
});

describe('reading details from shared text', () => {
  it.each([
    ['Dentist check-up\nSaturday 12 December at 10:00', '2026-12-12', '10:00', null],
    ['Swim gala\nDec 19th, 9am-12pm', '2026-12-19', '09:00', '12:00'],
    ['Nativity play\n17/12 2.15pm', '2026-12-17', '14:15', null],
    ['Haircut\ntomorrow 3:30 pm', '2026-12-08', '15:30', null],
    ['Book club\ntonight 7-9pm', '2026-12-07', '19:00', '21:00'],
    ['School run\nnext Monday 08:15', '2026-12-14', '08:15', null],
    ['Football\nWednesday from 4 to 5.30pm', '2026-12-09', '16:00', '17:30'],
    ['Booking\n2027-01-05 18:30 – 20:00', '2027-01-05', '18:30', '20:00'],
    ['Flu jab\n14.01.27 at 11.20', '2027-01-14', '11:20', null],
    ['Lunch with Mum\nThu noon', '2026-12-10', '12:00', null],
    ['Brunch\n11-1pm Sunday', '2026-12-13', '11:00', '13:00'],
  ])('%s', (text, date, start, end) => {
    expect(parse(text)).toMatchObject({ date, startTime: start, endTime: end });
  });

  it('a day without a year that has passed means next year', () => {
    expect(parse('Ski trip\n3 Jan').date).toBe('2027-01-03');
  });

  it('reads 03/04 month-first for US spaces', () => {
    expect(parse('Visit\n03/04/2027', { today: ctx.today, monthFirst: true }).date).toBe('2027-03-04');
    expect(parse('Visit\n03/04/2027').date).toBe('2027-04-03');
  });

  it('ignores dates already in the past', () => {
    expect(parse('Sent\n1 Dec 2026').date).toBeNull();
  });

  it('finds the place', () => {
    expect(parse('Dentist\nSat 10:00 at Bright Smile Dental, 14 High St').location).toBe(
      'Bright Smile Dental, 14 High St',
    );
    expect(parse('Party\nWhere: Leisure centre, Pool Road').location).toBe('Leisure centre, Pool Road');
    expect(parse('Call\nat 10am').location).toBeNull();
  });

  it('leaves things it cannot find empty', () => {
    expect(parse('Remember the recycling')).toMatchObject({
      date: null,
      startTime: null,
      endTime: null,
      location: null,
    });
  });

  it('does not mistake numbers for times', () => {
    expect(parse('Order 1234\nTotal 15 items').startTime).toBeNull();
  });
});
