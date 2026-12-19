/**
 * Who it's for: what the forwarder typed above the forwarded email, mail
 * rules (no note), and names inside the email that must NOT pick an owner.
 * Forwarder is Priya, partner is Daniel. Today is Tue 10 Nov 2026.
 */
import { ev, fwd, mk, type Original } from '../helpers.ts';
import type { EvalCase, ExpectedEvent, Owner } from '../types.ts';

const G = 'owner';

const DENTIST: Original = {
  from: 'Smile Studio <bookings@smilestudio.example>',
  subject: 'Appointment reminder',
  body: `Hi,\n\nThis is a reminder that Leo's check-up is on Monday 23rd November at 3:15pm.\n\nSmile Studio, 4 High Street, Harrogate`,
};
const DENTIST_EV = ev(['leo|dentist|dental|check'], '2026-11-23', '15:15', null, ['smile studio', '4 high street', 'harrogate']);

const TRIP: Original = {
  from: 'Mr Brooks <j.brooks@oakwood-primary.example>',
  subject: 'Trip reminder',
  body: `Reminder: the Year 3 trip to Eureka! is on Thursday 26 November. Children must be at school by 8.30am.`,
};
const TRIP_EV = ev(['eureka|trip'], '2026-11-26', '08:30', null, ['school|eureka']);

const PARTY: Original = {
  from: 'Jess Taylor <jess.taylor@example.com>',
  subject: "Ollie's party",
  body: `Ollie's 7th birthday party is on Saturday 21st November, 2-4pm at Jump Planet. Hope Maya can come!`,
};
const PARTY_EV = ev(['ollie|party|birthday'], '2026-11-21', '14:00', '16:00', ['jump planet']);

const bases: [Original, ExpectedEvent][] = [
  [DENTIST, DENTIST_EV],
  [TRIP, TRIP_EV],
  [PARTY, PARTY_EV],
];

/** [note typed above the forwarded email, who it means, what it tests] */
const notes: [string, Owner | Owner[], string][] = [
  ['Daniel', 'partner', "partner's name alone"],
  ['daniel pls', 'partner', "partner's name, lower case, with pls"],
  ['Assign to Daniel', 'partner', '"Assign to" + partner'],
  ['For Daniel to do', 'partner', '"For Daniel to do"'],
  ['DANIEL', 'partner', 'name in capitals'],
  ['Danial', 'partner', 'typo of the partner name'],
  ['Dan', 'partner', 'short form of the partner name'],
  ['Daniel this one is yours x\n\nSent from my iPhone', 'partner', 'name in a sentence, with a phone signature'],
  ['me', 'me', '"me"'],
  ['Mine', 'me', '"Mine"'],
  ["I'll take this one", 'me', '"I\'ll take this one"'],
  ['Priya', 'me', "forwarder's own name"],
  ['assign: me', 'me', '"assign: me"'],
  ['fyi', null, '"fyi" (no owner)'],
  ['Either of us', null, '"Either of us"'],
  ['Daniel or me, whoever is free', [null], 'both named'],
  ['Not me this time!', 'partner', '"Not me" (means the partner, Daniel)'],
  ['Can you take this one?', 'partner', '"Can you take this one?" (means the partner, Daniel)'],
  ['', null, 'no note at all'],
  ['Maya', null, "a child's name (not an owner)"],
  ['for Leo', null, '"for Leo" (the child the appointment is for)'],
];

const typed: EvalCase[] = notes.map(([note, owner, about], i) => {
  const [orig, e] = bases[i % bases.length];
  return mk(`owner-${String(i + 1).padStart(2, '0')}`, G, `Typed owner: ${about}`, orig, [e], {
    note,
    owner,
    style: (['gmail', 'apple', 'outlook'] as const)[i % 3],
  });
});

const other: EvalCase[] = [
  mk('owner-22', G, 'Partner has not joined yet, note names Daniel: no one to assign to', DENTIST, [DENTIST_EV], {
    note: 'Daniel',
    partnerName: null,
    owner: null,
  }),
  mk('owner-23', G, 'Note names Daniel, email body says "Dear Priya"', { ...TRIP, body: `Dear Priya,\n\n${TRIP.body}` }, [TRIP_EV], {
    note: 'Daniel',
    owner: 'partner',
  }),
  mk('owner-24', G, 'Different couple names (Sam and Alex), note says "alex"', PARTY, [PARTY_EV], {
    note: 'alex',
    myName: 'Sam',
    partnerName: 'Alex',
    owner: 'partner',
  }),
  mk('owner-25', G, 'Note is a question to the partner by name', DENTIST, [DENTIST_EV], {
    note: 'Daniel can you do this? I have work',
    owner: 'partner',
  }),
  mk('owner-26', G, 'Two events, note splits them: drop-off is Priya, pick-up is Daniel', {
    from: 'Sam Lee <sam.lee@example.com>',
    subject: 'Sleepover',
    body: `Ava's sleepover: drop off Friday 27th Nov from 6pm, pick up Saturday 28th at 10am. 9 Oak Close.`,
  }, [ev(['sleepover|drop'], '2026-11-27', '18:00', null, ['9 oak close'], { owner: 'me' }), ev(['pick'], '2026-11-28', '10:00', null, ['9 oak close'], { owner: 'partner' })], {
    note: "I'll drop off, Daniel pick up",
    owner: 'me',
  }),

  // Names inside the email must never pick the owner.
  mk('owner-27', G, 'No note; email is addressed "Dear Daniel"', { ...DENTIST, body: `Dear Daniel,\n\n${DENTIST.body}` }, [DENTIST_EV]),
  mk('owner-28', G, 'No note; teacher is called Mr Daniel Hughes', {
    from: 'Mr Daniel Hughes <d.hughes@oakwood-primary.example>',
    subject: 'Reading meeting',
    body: `Dear parents of Maya,\n\nI'd like to meet on Thursday 19 November at 3:30pm in Class 3B about reading.\n\nDaniel Hughes`,
  }, [ev(['reading|meeting|hughes'], '2026-11-19', '15:30', null, ['3b|class'])]),
  mk('owner-29', G, 'No note; email asks "Priya, please bring..."', {
    ...TRIP,
    body: `${TRIP.body}\n\nPriya, could you please bring the spare car seat?`,
  }, [TRIP_EV]),
  mk('owner-30', G, 'No note; email says "Dad will need to sign"', {
    from: 'Oakwood Primary <office@oakwood-primary.example>',
    subject: 'Consent',
    body: `Please could Dad come in to sign the consent form at the office on Friday 13 November before 9am.`,
  }, [ev(['consent|sign'], '2026-11-13', '*', '*', '*')]),
];

const autoBody = (o: Original) => o.body;

const auto: EvalCase[] = [
  {
    id: 'owner-31', group: G, about: 'Sent on by a Gmail filter (no note), body says "Daniel"',
    subject: DENTIST.subject, text: `Dear Daniel,\n\n${autoBody(DENTIST)}`, autoForwarded: true,
    expect: { owner: null, events: [DENTIST_EV] },
  },
  {
    id: 'owner-32', group: G, about: 'Sent on by a mail rule, plain school email',
    subject: TRIP.subject, text: autoBody(TRIP), autoForwarded: true,
    expect: { owner: null, events: [TRIP_EV] },
  },
  {
    id: 'owner-33', group: G, about: 'Sent on by a mail rule, email starts with "me" as first word',
    subject: 'Me time yoga', text: `Me time yoga for mums: Wednesday 18 November, 7:30pm, Headingley Community Centre.`, autoForwarded: true,
    expect: { owner: null, events: [ev(['yoga'], '2026-11-18', '19:30', null, ['headingley'])] },
  },
  {
    id: 'owner-34', group: G, about: 'Sent on by a mail rule, newsletter with no events',
    subject: 'November newsletter', text: `Hello families! This month we've been learning about the Romans. Thanks for your support.`, autoForwarded: true,
    expect: { owner: null, events: [] },
  },
  {
    id: 'owner-35', group: G, about: 'Sent on by a mail rule; email contains a "From:" line of its own (reply chain)',
    subject: 'Re: Party', autoForwarded: true,
    text: `Yes Maya can come!\n\nFrom: Jess Taylor\nSent: 9 Nov\n${PARTY.body}`,
    expect: { owner: null, events: [PARTY_EV] },
  },
  {
    id: 'owner-36', group: G, about: 'Forwarded without any forward header (pasted), note on first line',
    subject: 'Fwd: dentist', text: fwd(DENTIST, 'Daniel', 'none'),
    expect: { owner: ['partner', null], events: [DENTIST_EV] },
  },
];

export const owner: EvalCase[] = [...typed, ...other, ...auto];
