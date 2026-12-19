/**
 * Tricky dates: relative dates, sent dates, no year, crossing into next year,
 * UK vs US number formats. Today is Tue 10 Nov 2026 unless set.
 */
import { ev, mk } from '../helpers.ts';
import type { EvalCase } from '../types.ts';

const G = 'dates';

export const dates: EvalCase[] = [
  // --- Relative to today (forwarded the day it was sent)
  mk('dates-01', G, '"tomorrow" with the email sent today', {
    from: 'Mrs Holt <k.holt@oakwood-primary.example>', date: 'Tue, 10 Nov 2026 at 08:12', subject: 'Tomorrow',
    body: `Just a reminder that tomorrow is our class assembly at 9:10am. Parents are welcome in the hall.`,
  }, [ev(['assembly'], '2026-11-11', '09:10', null, ['hall'], { flag: ['date'] })]),

  mk('dates-02', G, '"this Friday"', {
    from: 'Coach Dave <dave@kirkstallfc.example>', date: 'Tue, 10 Nov 2026 at 18:40', subject: 'Training',
    body: `Training moved to this Friday, 5:30-6:30pm, Kirkstall Rec, because the pitch is booked Thursday.`,
  }, [ev(['training'], '2026-11-13', '17:30', '18:30', ['kirkstall rec'], { flag: ['date'] })]),

  mk('dates-03', G, '"next Tuesday" (one week on: could be read two ways)', {
    from: 'Hannah <hannah.b@example.com>', date: 'Tue, 10 Nov 2026 at 12:05', subject: 'coffee',
    body: `Shall we do coffee next Tuesday at 10? Usual place (Laynes, by the station).`,
  }, [ev(['coffee|hannah'], '2026-11-17', '10:00', null, ['laynes'], { flag: ['date'] })]),

  mk('dates-04', G, '"this weekend" with a Saturday activity', {
    from: 'Jess Taylor <jess.taylor@example.com>', date: 'Tue, 10 Nov 2026 at 20:11', subject: 'Park run?',
    body: `Fancy junior parkrun this weekend? It's Sunday 9am at Woodhouse Moor.`,
  }, [ev(['parkrun|park run'], '2026-11-15', '09:00', null, ['woodhouse'], { flag: ['date'] })]),

  mk('dates-05', G, '"in two weeks" from the email date', {
    from: 'Riverside Medical Practice <noreply@riverside-gp.example>', date: 'Tue, 10 Nov 2026 at 10:00', subject: 'Follow up',
    body: `Dr Okafor would like to see Maya again in two weeks, on the same day and time as today's appointment (10:40). Please confirm.`,
  }, [ev(['dr okafor|follow|maya|gp|doctor'], '2026-11-24', '10:40', null, '*', { flag: ['date'] })]),

  // --- Relative to the sent date, forwarded later
  mk('dates-06', G, '"next Friday" from an email sent last week', {
    from: 'Mr Brooks <j.brooks@oakwood-primary.example>', date: 'Wed, 4 Nov 2026 at 15:30', subject: 'Science fair',
    body: `Year 3 science fair is next Friday afternoon at 2pm. Families welcome!`,
  }, [ev(['science fair'], '2026-11-13', '14:00', null, '*', { flag: ['date'] })]),

  mk('dates-07', G, '"tomorrow" in an email sent yesterday (= today)', {
    from: 'Park Vets <hello@parkvets.example>', date: 'Mon, 9 Nov 2026 at 17:00', subject: 'Biscuit',
    body: `Just confirming Biscuit's nail clip tomorrow at 5:45pm. See you then!`,
  }, [ev(['biscuit|nail|vet'], '2026-11-10', '17:45', null, '*', { flag: ['date'] })]),

  mk('dates-08', G, '"on Monday" from an email sent on a Thursday', {
    from: 'Kate Driving School <kate@drive.example>', date: 'Thu, 12 Nov 2026 at 09:00', subject: 'Test!',
    body: `Daniel - your practical test is on Monday at 8:42am, Harehills test centre. We'll do a warm-up lesson before at 7:30.`,
  }, [
    ev(['test'], '2026-11-16', '08:42', null, ['harehills']),
    ev(['warm|lesson'], '2026-11-16', '07:30', null, '*', { optional: true }),
  ], { today: '2026-11-12' }),

  mk('dates-09', G, '"tonight"', {
    from: 'Oakwood PTA <pta@oakwood-primary.example>', date: 'Tue, 10 Nov 2026 at 07:45', subject: 'Tonight!',
    body: `Don't forget the PTA quiz night is tonight, 7.30pm in the school hall. Teams of 6, £5 each.`,
  }, [ev(['quiz'], '2026-11-10', '19:30', null, ['hall|school'])]),

  mk('dates-10', G, '"a week on Saturday" (British phrase)', {
    from: 'Gran <gran.shah@example.com>', date: 'Tue, 10 Nov 2026 at 11:30', subject: 'Lunch',
    body: `Lovely to talk. Shall we say lunch at ours a week on Saturday, about half twelve? Love Gran`,
  }, [ev(['lunch|gran'], '2026-11-21', '12:30', null, '*', { flag: ['date'] })]),

  mk('dates-11', G, 'Weekday and day number that disagree ("Thursday 20th November")', {
    from: 'Oakwood Primary <office@oakwood-primary.example>', subject: 'Book Fair',
    body: `The Book Fair will be open after school on Thursday 20th November from 3:15pm.`,
  }, [ev(['book fair'], ['2026-11-19', '2026-11-20'], '15:15', null, '*', { flag: ['date'] })]),

  mk('dates-12', G, '"end of the month" deadline', {
    from: 'Kirkstall FC U9s <dave@kirkstallfc.example>', subject: 'Kit order',
    body: `Kit orders need to be in by the end of the month so they arrive before Christmas.`,
  }, [ev(['kit'], '2026-11-30', null, null, null, { flag: ['date'], optional: true })]),

  mk('dates-13', G, 'Day only ("on the 3rd") in a November email: next month', {
    from: 'Smile Studio <bookings@smilestudio.example>', subject: 'Rebooked',
    body: `We've moved Leo's appointment to the 3rd at 4pm as requested.`,
  }, [ev(['leo|dentist|dental|appointment'], '2026-12-03', '16:00', null, '*', { flag: ['date'] })]),

  // --- No year, crossing into next year
  mk('dates-14', G, 'January date with no year, sent in December', {
    from: 'Oakwood Primary <office@oakwood-primary.example>', date: 'Tue, 15 Dec 2026 at 13:00', subject: 'Back to school',
    body: `School reopens for the spring term on Tuesday 5th January. Breakfast club runs from day one.`,
  }, [ev(['school|reopen|term|back'], '2027-01-05', null, null, '*')], { today: '2026-12-15' }),

  mk('dates-15', G, '"Mon 4 Jan" fixture with no year', {
    from: 'Coach Dave <dave@kirkstallfc.example>', date: 'Thu, 17 Dec 2026 at 21:00', subject: 'After Christmas',
    body: `Training restarts Mon 4 Jan, 5:30pm, same place (Kirkstall Rec). Merry Christmas all!`,
  }, [ev(['training'], '2027-01-04', '17:30', null, ['kirkstall rec'])], { today: '2026-12-17' }),

  mk('dates-16', G, '"New Year\'s Day" walk', {
    from: 'Ramblers Leeds <walks@ramblers.example>', subject: 'New Year walk',
    body: `Our family New Year's Day walk meets at Golden Acre Park car park at 11am. About 3 miles.`,
  }, [ev(['walk'], '2027-01-01', '11:00', null, ['golden acre'])], { today: '2026-12-10' }),

  mk('dates-17', G, 'February half term dates with no year', {
    from: 'Little Acorns Nursery <hello@littleacorns.example>', subject: 'Closure',
    body: `Please note the nursery will be closed for staff training on Friday 12th February.`,
  }, [ev(['closed|closure|nursery|training'], '2027-02-12', null, null, '*')]),

  // --- Number formats
  mk('dates-18', G, 'UK number date 03/12 (3 December, not 12 March)', {
    from: 'Leeds Libraries <events@libraries.example>', subject: 'Storytime',
    body: `Christmas storytime: 03/12, 10:30am, Chapel Allerton Library.`,
  }, [ev(['story'], '2026-12-03', '10:30', null, ['chapel allerton'], { flag: ['date'] })]),

  mk('dates-19', G, 'US sender with 12/03 in a US-style email (December 3) to a UK couple', {
    from: 'Camp Woodlands USA <office@campwoodlands.example>', subject: 'Virtual info session',
    body: `Hi families!\n\nJoin our virtual info session for Summer 2027 on 12/03/2026 at 2:00 PM GMT on Zoom. Link to follow.\n\nCamp Woodlands, Vermont`,
  }, [ev(['info|session|camp'], '2026-12-03', '14:00', null, '*', { flag: ['date'] })]),

  mk('dates-20', G, 'ISO date', {
    from: 'Bookwhen <noreply@bookwhen.example>', subject: 'Booking confirmation',
    body: `Event: Toddler Sensory Play\nStarts: 2026-11-19 10:00\nEnds: 2026-11-19 11:00\nVenue: St Chad's Parish Centre`,
  }, [ev(['sensory|toddler|play'], '2026-11-19', '10:00', '11:00', ["st chad"])]),

  mk('dates-21', G, 'Dotted European date 4.12.2026', {
    from: 'German School Leeds <info@dsleeds.example>', subject: 'Nikolausfeier',
    body: `Our St Nicholas celebration is on 4.12.2026 at 16:00 in the community room.`,
  }, [ev(['nicholas|nikolaus'], '2026-12-04', '16:00', null, ['community room'])]),

  mk('dates-22', G, 'Ambiguous 06/12 from a UK sender', {
    from: 'Kirkstall Rec <bookings@kirkstallrec.example>', subject: 'Booking',
    body: `Your 5-a-side pitch is booked for 06/12 at 18:00.`,
  }, [ev(['pitch|5-a-side|five'], '2026-12-06', '18:00', null, '*', { flag: ['date'] })]),

  mk('dates-23', G, 'Date written in words ("the twenty-first of November")', {
    from: 'St Mary\'s Church <office@stmarys.example>', subject: 'Christening',
    body: `We look forward to welcoming you to Arjun's christening on the twenty-first of November at eleven o'clock.`,
  }, [ev(['christening|arjun'], '2026-11-21', '11:00', null, '*')]),

  mk('dates-24', G, 'Event earlier this month (already past: nothing to add)', {
    from: 'Oakwood Primary <office@oakwood-primary.example>', date: 'Tue, 10 Nov 2026 at 09:30', subject: 'Thank you',
    body: `Thank you to everyone who came to Harvest Festival on Thursday 5th November. We collected 212 tins for the food bank!`,
  }, []),

  mk('dates-25', G, 'Wrong year typed by the sender (2025 for a clearly upcoming event)', {
    from: 'Jess Taylor <jess.taylor@example.com>', subject: 'Christmas drinks',
    body: `Christmas drinks at ours! Friday 18 December 2025 from 8pm. 9 Oak Close.`,
  }, [ev(['drinks|christmas'], '2026-12-18', '20:00', null, ['9 oak close'], { flag: ['date'] })]),
];
