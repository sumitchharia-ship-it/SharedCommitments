/** Nothing to add: the right answer is no events at all. Today is Tue 10 Nov 2026. */
import { ev, mk, type Original } from '../helpers.ts';
import type { EvalCase } from '../types.ts';

const G = 'none';

const items: [string, Original][] = [
  ['School newsletter with no dates', {
    from: 'Oakwood Primary <office@oakwood-primary.example>', subject: 'Oakwood News - November',
    body: `Dear families,\n\nWhat a busy half term! Year 5 have been learning about space, and Reception have settled in brilliantly. Thank you for all your support with reading at home.\n\nHave a lovely weekend,\nMrs Ahmed, Headteacher`,
  }],
  ['Shop advert with a sale end date', {
    from: 'Next <offers@next.example>', subject: 'Black Friday starts now!',
    body: `Up to 50% off everything! Sale ends Monday 30 November at midnight. Shop now >>`,
  }],
  ['Order receipt', {
    from: 'Amazon <auto-confirm@amazon.example>', subject: 'Your order #204-1234567',
    body: `Thanks for your order.\n\nLEGO Classic box x1 £24.99\nOrder total: £24.99\nPaid with Visa ending 4421 on 9 November 2026.`,
  }],
  ['Delivery already made', {
    from: 'Evri <noreply@evri.example>', subject: 'Delivered',
    body: `Your parcel was delivered on Monday 9 November at 14:12 and left in your safe place (porch).`,
  }],
  ['Event that already happened (thank-you email)', {
    from: 'Jess Taylor <jess.taylor@example.com>', subject: 'Thank you!',
    body: `Thanks so much for coming to Ollie's party on Saturday 7th - he loved his present!`,
  }],
  ['Save the date with only a month', {
    from: 'Oakwood PTA <pta@oakwood-primary.example>', subject: 'Save the date!',
    body: `Save the date: our Summer Ball will be in June 2027. Details to follow!`,
  }],
  ['Bank statement ready', {
    from: 'Monzo <hello@monzo.example>', subject: 'Your statement is ready',
    body: `Your October statement is ready in the app.`,
  }],
  ['Password reset', {
    from: 'ParentPay <noreply@parentpay.example>', subject: 'Reset your password',
    body: `We received a request to reset your password. This link expires in 24 hours: https://parentpay.example/reset/abc`,
  }],
  ['Lunch menu', {
    from: 'Oakwood Primary Catering <catering@oakwood-primary.example>', subject: 'New lunch menu',
    body: `Our winter menu starts after half term. Week 1: Monday pasta bake, Tuesday roast chicken, Wednesday fish fingers...`,
  }],
  ['Marketing email with a webinar for a product (not a family commitment)', {
    from: 'MegaSoftware <news@megasoft.example>', subject: 'Unlock productivity',
    body: `Did you know you can automate your spreadsheets? Learn more on our website. Unsubscribe here.`,
  }],
  ['Club opening hours (generic, not a booking)', {
    from: 'John Smeaton Leisure Centre <info@smeaton.example>', subject: 'Christmas opening hours',
    body: `Over Christmas we're open 8am-4pm on weekdays, closed on 25 and 26 December. Happy holidays!`,
  }],
  ['"We will be in touch" with no date', {
    from: 'Leeds Admissions <admissions@leeds.example>', subject: 'Application received',
    body: `We have received your in-year transfer application. We will be in touch within 20 school days.`,
  }],
  ['Survey invitation', {
    from: 'Riverside Medical Practice <noreply@riverside-gp.example>', subject: 'How did we do?',
    body: `Thank you for visiting us on 5 November. Please rate your experience: https://survey.example/gp`,
  }],
  ['Holiday photos from family', {
    from: 'Gran <gran.shah@example.com>', subject: 'Photos!',
    body: `Here are the photos from our trip to Whitby last week. Leo looks so grown up! Love Gran x`,
  }],
  ['Term dates for next academic year (dates far away, general info)', {
    from: 'Leeds City Council <schools@leeds.example>', subject: 'Policy update',
    body: `We have updated our attendance policy. You can read it on our website. No action is needed.`,
  }],
  ['Subscription renewal notice (auto-renews, no action)', {
    from: 'Disney+ <noreply@disney.example>', subject: 'Your membership',
    body: `Your annual membership will renew automatically. No action needed. Manage your account in Settings.`,
  }],
  ['Lost property notice', {
    from: 'Oakwood Primary <office@oakwood-primary.example>', subject: 'Lost property',
    body: `The lost property box is overflowing! Please have a look next time you're at school. Unnamed items go to charity at the end of term.`,
  }],
  ['Report card attached', {
    from: 'Abbey Grange Academy <reports@abbeygrange.example>', subject: 'Progress report',
    body: `Please find attached Aria's autumn progress report.`,
  }],
  ['Cancelled event with no replacement', {
    from: 'Leeds Libraries <events@libraries.example>', subject: 'Event cancelled',
    body: `Unfortunately Lego Club on Saturday 21 November is cancelled. We apologise for any inconvenience.`,
  }],
  ['Spam pretending to be urgent', {
    from: 'Prize Team <winner@prizes.example>', subject: 'You have WON',
    body: `Congratulations!! Claim your £1000 voucher before Friday by entering your bank details here!`,
  }],
  ['Calendar sharing notification without event details', {
    from: 'Google Calendar <calendar-notification@google.example>', subject: 'Daniel shared a calendar with you',
    body: `Daniel Shah has shared the calendar "Family" with you. Add this calendar.`,
  }],
  ['Weather alert', {
    from: 'Met Office <alerts@metoffice.example>', subject: 'Yellow warning: wind',
    body: `Yellow warning of wind for Yorkshire, valid until Wednesday evening. Take care when travelling.`,
  }],
  ['Recurring opening hours of a GP (not a booking)', {
    from: 'Riverside Medical Practice <noreply@riverside-gp.example>', subject: 'Opening hours',
    body: `We are open Monday to Friday 8am-6:30pm. For urgent help out of hours call 111.`,
  }],
];

export const none: EvalCase[] = [
  ...items.map(([about, o], i) => mk(`none-${String(i + 1).padStart(2, '0')}`, G, about, o, [])),
  mk('none-24', G, 'Save the date with a real day: fine to add or not', {
    from: 'Anita & Raj <anitaraj2026@example.com>', subject: 'Save the date',
    body: `Save the date! Our engagement party will be on Saturday 16 January 2027. Formal invitation to follow.`,
  }, [ev(['engagement|party|anita|raj'], '2027-01-16', null, null, '*', { optional: true })]),
  mk('none-25', G, 'Sale with an event-like phrase ("doors open 9am Friday")', {
    from: 'Currys <offers@currys.example>', subject: 'Black Friday doors open 9am',
    body: `Our Black Friday doors open at 9am this Friday 27 November. Don't miss out on TVs from £199!`,
  }, [ev(['black friday|currys|sale'], '2026-11-27', '*', '*', '*', { optional: true })]),
];
