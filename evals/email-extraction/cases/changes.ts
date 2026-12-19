/** Changed or cancelled events, and time zones. Today is Tue 10 Nov 2026, couple in Europe/London. */
import { ev, mk } from '../helpers.ts';
import type { EvalCase } from '../types.ts';

const G = 'changes';
const Z = 'timezone';

export const changes: EvalCase[] = [
  mk('changes-01', G, 'Trip moves from Tuesday to Thursday (only the new day)', {
    from: 'Mr Brooks <j.brooks@oakwood-primary.example>', subject: 'Trip date change',
    body: `Due to coach availability, the Year 3 trip to the Royal Armouries has moved from Tuesday 17th November to Thursday 19th November. Timings are unchanged (arrive 8.30am).`,
  }, [ev(['armouries|trip'], '2026-11-19', '08:30', null, '*')], { mustNotMention: [] }),

  mk('changes-02', G, 'Appointment cancelled (nothing to add)', {
    from: 'Riverside Medical Practice <noreply@riverside-gp.example>', subject: 'Appointment cancelled',
    body: `Your appointment on Thursday 19 November 2026 at 10:40 with Dr Okafor has been cancelled. Please call to rebook.`,
  }, []),

  mk('changes-03', G, 'Appointment rescheduled to a new time, same day', {
    from: 'Smile Studio <bookings@smilestudio.example>', subject: 'Time change',
    body: `Leo's appointment on Monday 23 November has moved from 3:15pm to 4:30pm due to staff illness. Sorry for any inconvenience.`,
  }, [ev(['leo|dentist|dental|appointment'], '2026-11-23', '16:30', null, '*')]),

  mk('changes-04', G, 'Match postponed, no new date yet (nothing to add)', {
    from: 'Coach Dave <dave@kirkstallfc.example>', subject: 'Postponed',
    body: `Sunday's match v Guiseley (22nd) is postponed because of the waterlogged pitch. New date TBC.`,
  }, []),

  mk('changes-05', G, 'One of several events cancelled in a list', {
    from: 'Code Club <hello@codeclub.example>', subject: 'Update',
    body: `Code Club update: the session on 26 November is cancelled (library closed). Sessions on 3 and 10 December go ahead as normal, 4-5pm at Headingley Library.`,
  }, [
    ev(['code club'], '2026-12-03', '16:00', '17:00', ['headingley']),
    ev(['code club'], '2026-12-10', '16:00', '17:00', ['headingley']),
  ]),

  mk('changes-06', G, 'Venue change only', {
    from: 'Brownies <brownies3rd@example.com>', subject: 'Venue change',
    body: `This Thursday's Brownies (12th, 6-7.15pm) will be at St Chad's Hall instead of the church because of the boiler.`,
  }, [ev(['brownies'], '2026-11-12', '18:00', '19:15', ["st chad"])]),

  mk('changes-07', G, 'Correction email ("apologies, the date should read...")', {
    from: 'Oakwood PTA <pta@oakwood-primary.example>', subject: 'CORRECTION: Christmas Fair',
    body: `Apologies - our last email said the Christmas Fair is on Saturday 21st November. It is actually Saturday 28th November, 11am-2pm.`,
  }, [ev(['fair'], '2026-11-28', '11:00', '14:00', '*')]),

  mk('changes-08', G, 'Weather warning: club cancelled tonight, normal next week', {
    from: 'Aqua Kids <info@aquakids.example>', date: 'Tue, 10 Nov 2026 at 14:00', subject: 'Tonight',
    body: `Due to a pool plant failure, tonight's lessons are cancelled. Lessons will resume as normal next Tuesday.`,
  }, [ev(['swim|lesson'], '2026-11-17', '*', '*', '*', { optional: true })]),

  mk('changes-09', G, 'Original invite quoted below the change', {
    from: 'Jess Taylor <jess.taylor@example.com>', subject: 'Re: Ollie\'s 7th birthday!',
    body: `Change of plan - Jump Planet double-booked us so the party is now at our house, same day and time!\n\nJess\n\nOn 2 Nov 2026, Jess Taylor wrote:\n> Ollie is turning 7! Saturday 21st November, 2pm - 4pm, Jump Planet trampoline park.`,
  }, [ev(['ollie|party|birthday'], '2026-11-21', '14:00', '16:00', ['house|home|jess|ours|taylor'])], { mustNotMention: [] }),

  mk('changes-10', G, 'Earlier finish on a specific day', {
    from: 'Oakwood Primary <office@oakwood-primary.example>', subject: 'Early finish',
    body: `Please note school will finish at 1:30pm on Friday 18 December for the Christmas holidays (not 3:15pm).`,
  }, [ev(['finish|pick|close|early'], '2026-12-18', '13:30', null, '*')]),

  // --- Time zones
  mk('timezone-01', Z, 'US webinar in Eastern time, couple in London (3pm ET = 8pm UK)', {
    from: 'Camp Woodlands USA <office@campwoodlands.example>', subject: 'Parent webinar',
    body: `Join our parent webinar on Thursday, November 19 at 3:00 PM ET. Zoom link: https://zoom.example/j/123`,
  }, [ev(['webinar|camp'], '2026-11-19', '20:00', null, '*', { flag: ['start_time'] })]),

  mk('timezone-02', Z, 'Time given in UK time explicitly', {
    from: 'Grandad in Spain <grandad@example.com>', subject: 'Video call',
    body: `Let's do a video call on Sunday 15th at 6pm your time (7pm here).`,
  }, [ev(['call|video|grandad'], '2026-11-15', '18:00', null, '*')]),

  mk('timezone-03', Z, 'Flight landing in a different time zone (departure is what matters)', {
    from: 'BA <noreply@ba.example>', subject: 'Your flight',
    body: `BA117 London Heathrow (LHR) to New York (JFK)\nDeparts: Mon 21 Dec 2026 08:25 (local time)\nArrives: Mon 21 Dec 2026 11:20 (local time)`,
  }, [ev(['flight|ba117|new york|jfk'], '2026-12-21', ['08:25', '06:25', '05:25'], '*', ['heathrow|lhr'])]),

  mk('timezone-04', Z, 'US couple: Pacific time school email (no conversion needed)', {
    from: 'Lincoln Elementary <office@lincoln.example>', subject: 'Conference',
    body: `Your parent-teacher conference is on 11/19/2026 at 3:40 PM in Room 12.`,
  }, [ev(['conference|parent'], '2026-11-19', '15:40', null, ['room 12'])], { timezone: 'America/Los_Angeles' }),

  mk('timezone-05', Z, 'Online class in CET for a UK family (10:00 CET = 09:00 UK)', {
    from: 'Lingo Kids Online <classes@lingo.example>', subject: 'Trial class',
    body: `Your free trial Spanish class is on Saturday 21 November at 10:00 CET. The link will be emailed 1 hour before.`,
  }, [ev(['spanish|trial|class'], '2026-11-21', '09:00', null, '*', { flag: ['start_time'] })]),

  mk('timezone-06', Z, 'Late-evening US time that is the next day in the UK', {
    from: 'Cousin Mira <mira@example.com>', subject: 'Zoom for Diwali',
    body: `Family Zoom on Saturday Nov 14 at 8pm Eastern - hope you can join from London!`,
  }, [ev(['zoom|family|diwali'], '2026-11-15', '01:00', null, '*', { flag: ['date', 'start_time'] })]),
];
