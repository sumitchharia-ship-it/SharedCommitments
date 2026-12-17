/** Things to do by a deadline, and things to bring, wear or pay. Today is Tue 10 Nov 2026. */
import { ev, mk } from '../helpers.ts';
import type { EvalCase } from '../types.ts';

const G = 'todo';

export const todo: EvalCase[] = [
  mk('todo-01', G, 'Return permission slip by a weekday', {
    from: 'Mr Brooks <j.brooks@oakwood-primary.example>',
    subject: 'Permission slip - Science Museum',
    body: `Please sign and return the attached permission slip by Friday 20th November so Maya can join the trip.`,
  }, [ev(['slip|permission|sign'], '2026-11-20', null, null, null)]),

  mk('todo-02', G, 'Pay for school photos by a date', {
    from: 'Tempest Photography <orders@tempest.example>',
    subject: 'Your proofs are ready',
    body: `Your child's school photos are ready to view. Order by 30 November 2026 to get free delivery to school. Use code OAK-77K3.`,
  }, [ev(['photo|order'], '2026-11-30', null, null, null)]),

  mk('todo-03', G, 'Pay £10 by the 20th (no month: this month)', {
    from: 'Kirkstall FC U9s <dave@kirkstallfc.example>',
    subject: 'Subs',
    body: `Hi all, a reminder that subs of £10 per player are due by the 20th. Bank transfer to the club account please (ref: player name).`,
  }, [ev(['sub|pay|£10'], '2026-11-20', null, null, null, { flag: [] })]),

  mk('todo-04', G, 'Book flu jab before a deadline', {
    from: 'Riverside Medical Practice <noreply@riverside-gp.example>',
    subject: 'Flu clinics',
    body: `You are eligible for a free flu vaccine. Please book online before 15 December 2026, when our clinics close.`,
  }, [ev(['flu|book'], '2026-12-15', null, null, '*', { optional: true })]),

  mk('todo-05', G, 'Return library books', {
    from: 'Leeds Libraries <noreply@libraries.example>',
    subject: 'Items due soon',
    body: `The following items are due back on 17/11/2026:\n- The Gruffalo\n- Diary of a Wimpy Kid\nRenew online to avoid charges.`,
  }, [ev(['library|return|book|due'], '2026-11-17', null, null, '*')]),

  mk('todo-06', G, 'Costume needed for a day', {
    from: 'Mrs Holt <k.holt@oakwood-primary.example>',
    subject: 'Nativity costumes',
    body: `Leo has been cast as a shepherd! Please send in his costume in a named bag by Monday 7th December. A tea towel and dressing gown is perfect.`,
  }, [ev(['costume|shepherd'], '2026-12-07', null, null, null)]),

  mk('todo-07', G, 'Bring cakes for a bake sale', {
    from: 'Oakwood PTA <pta@oakwood-primary.example>',
    subject: 'Year 3 bake sale',
    body: `Year 3 are running a bake sale on Friday 27 November after school (3.15pm, playground). Please bring in any cakes that morning, and send your child with some change to buy one!`,
  }, [ev(['bake'], '2026-11-27', ['15:15', null], null, '*')]),

  mk('todo-08', G, 'Renew car tax by end of month', {
    from: 'DVLA <noreply@dvla.example>',
    subject: 'Vehicle tax reminder for YK19 ABC',
    body: `Your vehicle tax for YK19 ABC runs out on 30 November 2026. Tax your vehicle online at gov.uk/vehicle-tax.`,
  }, [ev(['tax'], '2026-11-30', null, null, null)]),

  mk('todo-09', G, 'Submit school application by date and time', {
    from: 'Leeds Admissions <admissions@leeds.example>',
    subject: 'Primary school applications',
    body: `Applications for Reception places in September 2027 must be submitted online by 11:59pm on 15 January 2027.`,
  }, [ev(['application|apply|admission|school'], '2027-01-15', ['23:59', null], null, null)]),

  mk('todo-10', G, 'Non-uniform day with a donation', {
    from: 'Oakwood Primary <office@oakwood-primary.example>',
    subject: 'Non-uniform Friday',
    body: `This Friday is a non-uniform day. Children can wear their own clothes in exchange for a donation of a bottle or chocolate for the tombola.`,
  }, [ev(['non-uniform|non uniform|own clothes'], '2026-11-13', null, null, '*')]),

  mk('todo-11', G, 'Bring packed lunch for a trip (details belong in the note)', {
    from: 'Mr Brooks <j.brooks@oakwood-primary.example>',
    subject: 'Trip reminder',
    body: `Reminder: our trip to Eureka! is on Thursday 26 November. Children need a packed lunch in a disposable bag, a waterproof coat and must be at school by 8.30am as the coach leaves at 8.45am.`,
  }, [ev(['eureka|trip'], '2026-11-26', '08:30', null, ['school|eureka'])]),

  mk('todo-12', G, 'Prescription ready to collect from a date', {
    from: 'Boots <noreply@boots.example>',
    subject: 'Your prescription is ready',
    body: `Your prescription is ready to collect from Boots Headingley from Thursday 12 November. It will be kept for 14 days.`,
  }, [ev(['prescription|collect'], '2026-11-12', null, null, ['headingley|boots'])]),

  mk('todo-13', G, 'Sign up deadline plus the event itself', {
    from: 'Oakwood PTA <pta@oakwood-primary.example>',
    subject: 'Christmas Fair stalls',
    body: `Could you run a stall at the Christmas Fair (Sat 28 November, 11am-2pm)? Please sign up on the sheet by Friday 20th November.`,
  }, [
    ev(['fair'], '2026-11-28', '11:00', '14:00', '*'),
    ev(['sign|stall'], '2026-11-20', null, null, null, { optional: true }),
  ]),

  mk('todo-14', G, 'Return a parcel by a date', {
    from: 'Zara <noreply@zara.example>',
    subject: 'Return request accepted',
    body: `Your return is accepted. Drop the parcel at any InPost locker by 24 November 2026 using code 7781 2290.`,
  }, [ev(['return|parcel'], '2026-11-24', null, null, '*')]),

  mk('todo-15', G, 'Bring wellies and a change of clothes', {
    from: 'Little Acorns Nursery <hello@littleacorns.example>',
    subject: 'Forest school',
    body: `Forest school for Leo's group is next Wednesday morning (18th). Please send him in wellies, waterproofs and a spare set of clothes.`,
  }, [ev(['forest'], '2026-11-18', null, null, '*')]),

  mk('todo-16', G, 'Wear red for a charity day', {
    from: 'Oakwood Primary <office@oakwood-primary.example>',
    subject: 'Wear it red',
    body: `On Thursday 19th November we're wearing red for the British Heart Foundation. Suggested donation £1.`,
  }, [ev(['red|wear'], '2026-11-19', null, null, '*')]),

  mk('todo-17', G, 'Pay a fine by a date', {
    from: 'Leeds Parking Services <parking@leeds.example>',
    subject: 'Penalty Charge Notice LS12345678',
    body: `A Penalty Charge Notice was issued on 02/11/2026. Pay the reduced charge of £35 by 16/11/2026. After this date the full charge of £70 applies.`,
  }, [ev(['pay|fine|penalty|parking'], '2026-11-16', null, null, null)]),

  mk('todo-18', G, 'Shoebox appeal drop-off', {
    from: 'Oakwood PTA <pta@oakwood-primary.example>',
    subject: 'Shoebox appeal',
    body: `Please bring your filled shoeboxes to the school office by Wednesday 25 November.`,
  }, [ev(['shoebox'], '2026-11-25', null, null, '*')]),

  mk('todo-19', G, 'Bring ID to a pick-up', {
    from: 'Royal Mail <noreply@royalmail.example>',
    subject: 'Something for you',
    body: `We tried to deliver a parcel. You can collect it from Leeds North Delivery Office from Thursday 12 November after 12pm. Bring photo ID and this email.`,
  }, [ev(['parcel|collect'], '2026-11-12', ['12:00', null], null, ['delivery office|leeds north'])]),

  mk('todo-20', G, 'Fill in an online survey (no date: nothing to add)', {
    from: 'Oakwood Primary <office@oakwood-primary.example>',
    subject: 'Parent survey',
    body: `We'd love your views! Please fill in our short parent survey when you have a moment: https://forms.example/oak`,
  }, []),

  mk('todo-21', G, 'Two things to pay with different dates', {
    from: 'Pirouette School of Dance <office@pirouette.example>',
    subject: 'Show tickets and costume fee',
    body: `Costume fee (£15) is due by Friday 20 November. Show tickets go on sale Monday 23 November at 7pm and usually sell out within an hour.`,
  }, [
    ev(['costume|fee'], '2026-11-20', null, null, null),
    ev(['ticket'], '2026-11-23', '19:00', null, '*'),
  ]),

  mk('todo-22', G, 'Medicine form to return before a trip', {
    from: 'Robinwood Activity Centre <bookings@robinwood.example>',
    subject: 'Medical forms',
    body: `Medical forms for the Oakwood Primary visit must reach us by 18 December 2026. Children cannot take part without one.`,
  }, [ev(['medical|form'], '2026-12-18', null, null, null)]),

  mk('todo-23', G, 'Dry cleaning ready', {
    from: 'Johnsons <noreply@johnsons.example>',
    subject: 'Order ready',
    body: `Your order 55-212 will be ready from 14/11/2026 at Johnsons Headingley.`,
  }, [ev(['dry clean|order|collect|johnsons'], '2026-11-14', null, null, ['headingley|johnsons'], { optional: true })]),

  mk('todo-24', G, 'Reading book to bring every Monday (recurring, no single date)', {
    from: 'Mrs Holt <k.holt@oakwood-primary.example>',
    subject: 'Reading books',
    body: `Please make sure children bring their reading book and record every Monday so we can change them.`,
  }, [ev(['reading'], '2026-11-16', null, null, null, { optional: true })]),

  mk('todo-25', G, 'Reply to RSVP by a date (party itself has a date too)', {
    from: 'Jess Taylor <jess.taylor@example.com>',
    subject: 'Party RSVP',
    body: `Just a reminder to RSVP by Monday 16th for Ollie's party on Saturday 21st (2-4pm, Jump Planet). Thanks!`,
  }, [
    ev(['ollie|party'], '2026-11-21', '14:00', '16:00', ['jump planet']),
    ev(['rsvp'], '2026-11-16', null, null, null, { optional: true }),
  ]),
];
