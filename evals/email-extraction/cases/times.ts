/** Time ranges, all-day, no time, and several times in one email. Today is Tue 10 Nov 2026. */
import { ev, mk } from '../helpers.ts';
import type { EvalCase } from '../types.ts';

const G = 'times';

export const times: EvalCase[] = [
  mk('times-01', G, 'Range with en dash and am/pm on the end only', {
    from: 'Aqua Kids <info@aquakids.example>', subject: 'Holiday crash course',
    body: `Crash course session: Saturday 21 November, 10–11.30am, John Smeaton pool.`,
  }, [ev(['crash|swim|course'], '2026-11-21', '10:00', '11:30', ['smeaton'])]),

  mk('times-02', G, 'All-day event (INSET day, no school)', {
    from: 'Oakwood Primary <office@oakwood-primary.example>', subject: 'INSET day',
    body: `A reminder that Monday 30 November is an INSET day and school will be closed to pupils.`,
  }, [ev(['inset|closed|no school'], '2026-11-30', null, null, '*')]),

  mk('times-03', G, 'Date only, no time given', {
    from: 'Oakwood Primary <office@oakwood-primary.example>', subject: 'Dental visit',
    body: `The community dental team will visit Reception on Wednesday 2nd December to talk about brushing.`,
  }, [ev(['dental|brush'], '2026-12-02', null, null, '*', { optional: true })]),

  mk('times-04', G, '"noon" and "midday"', {
    from: 'Gran <gran.shah@example.com>', subject: 'Sunday',
    body: `Come for Sunday lunch on the 22nd - arrive around midday, we'll eat at 1.`,
  }, [ev(['lunch|gran'], '2026-11-22', '12:00', '*', '*')]),

  mk('times-05', G, '24-hour time with a dot (18.45)', {
    from: 'Leeds Rhinos <tickets@rhinos.example>', subject: 'Tickets',
    body: `Rhinos v Wigan, Friday 27 November, kick-off 19.45. Turnstiles open 18.45. Headingley Stadium, South Stand.`,
  }, [ev(['rhinos|wigan'], '2026-11-27', ['18:45', '19:45'], null, ['headingley'])]),

  mk('times-06', G, 'Doors, show and pick-up times (the family time is the drop-off)', {
    from: 'Pirouette School of Dance <office@pirouette.example>', subject: 'Winter show',
    body: `Winter show day: Sunday 13 December at the Carriageworks.\nDancers drop-off at stage door: 1pm\nDoors open: 2pm\nShow starts: 2.30pm\nDancers collected from stage door: 5pm`,
  }, [ev(['show|dance'], '2026-12-13', '13:00', ['17:00', null], ['carriageworks'], { flag: ['start_time'] })]),

  mk('times-07', G, 'Concert: arrival time for performers vs audience time', {
    from: 'Oakwood Primary <music@oakwood-primary.example>', subject: 'Choir concert',
    body: `Our winter choir concert is on Wednesday 9 December. Choir members should arrive at 5.45pm in their uniform. The concert starts at 6.30pm in St Michael's Church and finishes around 7.30pm.`,
  }, [ev(['choir|concert'], '2026-12-09', ['17:45', '18:30'], ['19:30', null], ['st michael'], { flag: ['start_time'] })]),

  mk('times-08', G, 'Several times: registration, start, pick-up', {
    from: 'Kirkstall FC <tournaments@kirkstallfc.example>', subject: 'Christmas tournament',
    body: `Christmas 5-a-side tournament, Saturday 19 December.\nRegistration 8:45\nFirst games 9:30\nFinals approx 12:30\nPlease collect players by 1:15pm.\nVenue: Goals Leeds South`,
  }, [ev(['tournament|5-a-side'], '2026-12-19', '08:45', ['13:15', null], ['goals'], { flag: ['start_time'] })]),

  mk('times-09', G, 'Arrive 15 minutes before a stated time', {
    from: 'Riverside Medical Practice <noreply@riverside-gp.example>', subject: 'Smear test',
    body: `Your appointment with the practice nurse is on Friday 13 November at 09:15. Please arrive 15 minutes early to check in.`,
  }, [ev(['nurse|smear|appointment'], '2026-11-13', ['09:15', '09:00'], null, '*')]),

  mk('times-10', G, 'Morning or afternoon only', {
    from: 'DPD <noreply@dpd.example>', subject: 'Your parcel is coming',
    body: `Your DPD parcel will be delivered on Thursday 12 November in the morning. Someone needs to sign for it.`,
  }, [ev(['parcel|deliver|dpd'], '2026-11-12', '*', '*', null, { optional: true })]),

  mk('times-11', G, 'Overnight event (end time is next day)', {
    from: 'Eureka! <bookings@eureka.example>', subject: 'Sleepover at the museum',
    body: `Museum sleepover: Friday 4 December, 7pm until Saturday 5 December, 9am. Eureka!, Halifax.`,
  }, [ev(['sleepover|museum|eureka'], '2026-12-04', '19:00', null, ['eureka|halifax'])]),

  mk('times-12', G, '"half past four"', {
    from: 'Hannah <hannah.b@example.com>', subject: 'Playground',
    body: `Meet at the playground on Saturday the 14th at half past four?`,
  }, [ev(['playground|meet|hannah'], '2026-11-14', '16:30', null, ['playground'])]),

  mk('times-13', G, 'Time that could be am or pm ("at 7")', {
    from: 'Jess Taylor <jess.taylor@example.com>', subject: 'Book club',
    body: `Book club is at mine on Thursday 26th at 7. Bring wine!`,
  }, [ev(['book club'], '2026-11-26', '19:00', null, '*', { flag: ['start_time'] })]),

  mk('times-14', G, 'Range in 24-hour with "hrs"', {
    from: 'Leeds Hospital Volunteers <volunteers@ltht.example>', subject: 'Induction',
    body: `Volunteer induction: 01 December 2026, 0930-1230 hrs, Seminar Room 2, Thackray Building.`,
  }, [ev(['induction|volunteer'], '2026-12-01', '09:30', '12:30', ['thackray|seminar'])]),

  mk('times-15', G, 'Start time only with a duration', {
    from: 'Little Cooks <hello@littlecooks.example>', subject: 'Pizza party',
    body: `Pizza-making party for Maya: Saturday 5 December at 3pm, 90 minutes, Little Cooks Kitchen.`,
  }, [ev(['pizza|party'], '2026-12-05', '15:00', ['16:30', null], ['little cooks'])]),

  mk('times-16', G, 'Two possible slots offered (not yet chosen)', {
    from: 'Smile Studio <bookings@smilestudio.example>', subject: 'Pick a slot',
    body: `We have two slots for Leo: Monday 16 November at 8:40am, or Thursday 19 November at 4:10pm. Reply to let us know which suits.`,
  }, [ev(['leo|dentist|dental|appointment|slot'], ['2026-11-16', '2026-11-19'], ['08:40', '16:10'], null, '*', { optional: true, flag: ['date'] })]),

  mk('times-17', G, 'Evening "from 8"', {
    from: 'Raj <raj@example.com>', subject: 'Leaving do',
    body: `My leaving drinks are next Friday (20th) from 8 at The Brewery Tap.`,
  }, [ev(['leaving|drinks|raj'], '2026-11-20', '20:00', null, ['brewery tap'])]),

  mk('times-18', G, 'Time given as "after school"', {
    from: 'Mr Brooks <j.brooks@oakwood-primary.example>', subject: 'Quick chat',
    body: `Could you pop in after school on Thursday (12th) for a quick chat about Maya's reading?`,
  }, [ev(['chat|maya|brooks|meeting'], '2026-11-12', ['15:15', '15:00', '15:30', null], null, '*')]),
];
