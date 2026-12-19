/** Several events in one email. Today is Tue 10 Nov 2026. */
import { ev, mk } from '../helpers.ts';
import type { EvalCase } from '../types.ts';

const G = 'multi';

export const multi: EvalCase[] = [
  mk('multi-01', G, 'School term dates list (rest of term)', {
    from: 'Oakwood Primary <office@oakwood-primary.example>',
    subject: 'Key dates for the rest of the autumn term',
    body: `Dear Parents,\n\nKey dates:\n\n- Fri 13 Nov: Children in Need, non-uniform (£1 donation)\n- Wed 25 Nov: Parents' Evening, 3:30-7pm\n- Thu 10 Dec: Reception Nativity, 2pm\n- Wed 16 Dec: Christmas lunch\n- Fri 18 Dec: School closes at 1.30pm for Christmas\n\nThank you,\nOakwood Primary`,
  }, [
    ev(['children in need|non-uniform|non uniform'], '2026-11-13', null, null, '*'),
    ev(['parent'], '2026-11-25', '15:30', '19:00', '*'),
    ev(['nativity'], '2026-12-10', '14:00', null, '*'),
    ev(['christmas lunch|lunch'], '2026-12-16', null, null, '*'),
    ev(['close|finish|pick|end of term|break'], '2026-12-18', '13:30', null, '*'),
  ]),

  mk('multi-02', G, 'Football fixture list with home and away', {
    from: 'Kirkstall FC U9s <dave@kirkstallfc.example>',
    subject: 'Fixtures to Christmas',
    body: `Fixtures (meet 30 mins before KO):\n\n15/11  Horsforth (A)  KO 10:00  Horsforth Hall Park\n22/11  Guiseley (H)   KO 10:30  Kirkstall Rec\n29/11  Otley (A)      KO 11:00  Prince Henry's GS\n06/12  Yeadon (H)     KO 10:30  Kirkstall Rec\n\nDave`,
  }, [
    ev(['horsforth'], '2026-11-15', '09:30', null, ['horsforth hall']),
    ev(['guiseley'], '2026-11-22', '10:00', null, ['kirkstall rec']),
    ev(['otley'], '2026-11-29', '10:30', null, ['prince henry']),
    ev(['yeadon'], '2026-12-06', '10:00', null, ['kirkstall rec']),
  ]),

  mk('multi-03', G, 'Two appointments in one booking email (siblings)', {
    from: 'Smile Studio <bookings@smilestudio.example>',
    subject: 'Appointments booked',
    body: `We have booked:\n\nMaya Shah - Check-up - Mon 30 Nov 2026 - 15:30\nLeo Shah - Check-up - Mon 30 Nov 2026 - 15:45\n\nSmile Studio, 4 High Street, Harrogate`,
  }, [
    ev(['maya'], '2026-11-30', '15:30', null, ['smile studio', '4 high street', 'harrogate']),
    ev(['leo'], '2026-11-30', '15:45', null, ['smile studio', '4 high street', 'harrogate']),
  ]),

  mk('multi-04', G, 'Weekly club with listed session dates', {
    from: 'Code Club <hello@codeclub.example>',
    subject: 'Winter block dates',
    body: `Code Club winter block runs on Thursdays 4-5pm at Headingley Library:\n\n19 November, 26 November, 3 December, 10 December.\n\nNo session on 17 December.`,
  }, [
    ev(['code club'], '2026-11-19', '16:00', '17:00', ['headingley']),
    ev(['code club'], '2026-11-26', '16:00', '17:00', ['headingley']),
    ev(['code club'], '2026-12-03', '16:00', '17:00', ['headingley']),
    ev(['code club'], '2026-12-10', '16:00', '17:00', ['headingley']),
  ]),

  mk('multi-05', G, 'Trip with a meeting beforehand and payment deadline', {
    from: 'Oakwood Primary <office@oakwood-primary.example>',
    subject: 'Year 4 residential: Robinwood',
    body: `Dear Year 4 parents,\n\nThere will be an information meeting about the Robinwood residential on Tuesday 24 November at 6pm in the school hall.\n\nThe final payment of £95 is due by Friday 4 December via ParentPay.\n\nThe trip itself runs Wednesday 13 January to Friday 15 January 2027. Coaches leave school at 9am on the 13th.`,
  }, [
    ev(['meeting|information|robinwood'], '2026-11-24', '18:00', null, ['hall|school']),
    ev(['pay|£95|payment'], '2026-12-04', null, null, '*'),
    ev(['robinwood|residential|trip'], '2027-01-13', '09:00', null, '*'),
  ]),

  mk('multi-06', G, 'Swim gala heats and final', {
    from: 'City of Leeds Swim Club <galas@cols.example>',
    subject: 'Gala entries accepted',
    body: `Leo's entries are accepted for the Winter Gala at the Aquatics Centre.\n\nSession 1: Saturday 5 December, warm-up 8:00, start 9:00\nSession 3: Sunday 6 December, warm-up 13:00, start 14:00\n\nSwimmers must report to the poolside marshal 15 minutes before warm-up.`,
  }, [
    ev(['gala|swim'], '2026-12-05', ['07:45', '08:00'], null, ['aquatics']),
    ev(['gala|swim'], '2026-12-06', ['12:45', '13:00'], null, ['aquatics']),
  ]),

  mk('multi-07', G, 'Christmas events list from the PTA with a non-event line', {
    from: 'Oakwood PTA <pta@oakwood-primary.example>',
    subject: 'PTA Christmas news',
    body: `Hello Oakwood families!\n\nThank you to everyone who came to the Bonfire Night - we raised £1,240!\n\nComing up:\n* Christmas Fair: Saturday 28th November, 11am-2pm, school hall\n* Breakfast with Santa: Saturday 12th December, 9am-10.30am (tickets £5)\n\nWe also need volunteers - reply if you can help!`,
  }, [
    ev(['fair'], '2026-11-28', '11:00', '14:00', ['hall|school']),
    ev(['santa'], '2026-12-12', '09:00', '10:30', '*'),
  ]),

  mk('multi-08', G, 'Flight itinerary out and back', {
    from: 'Jet2 <noreply@jet2.example>',
    subject: 'Your booking is confirmed',
    body: `Booking ref: J2X9QP\n\nOutbound: LBA Leeds Bradford -> TFS Tenerife South\nSat 19 Dec 2026, departs 06:50, arrives 11:15\n\nReturn: TFS -> LBA\nSat 26 Dec 2026, departs 12:20, arrives 16:55\n\nCheck-in closes 40 minutes before departure.`,
  }, [
    ev(['tenerife|flight|lba|outbound'], '2026-12-19', ['06:50', '06:10', '04:50'], '*', ['leeds|lba']),
    ev(['leeds|flight|return|tfs'], '2026-12-26', ['12:20', '11:40', '10:20'], '*', ['tenerife|tfs']),
  ]),

  mk('multi-09', G, 'After-school clubs timetable for one child', {
    from: 'Oakwood Primary <clubs@oakwood-primary.example>',
    subject: 'Club places confirmed',
    body: `Maya has a place at:\n- Gymnastics: Monday 16 Nov, 3:15-4:15pm (sports hall)\n- Choir: Thursday 19 Nov, 12:30-1pm (music room)\nClubs then continue weekly until 14 December.`,
  }, [
    ev(['gym'], '2026-11-16', '15:15', '16:15', ['sports hall']),
    ev(['choir'], '2026-11-19', '12:30', '13:00', ['music room']),
  ]),

  mk('multi-10', G, 'Hospital scan and follow-up', {
    from: 'LTHT Appointments <appointments@ltht.example>',
    subject: 'Your appointments',
    body: `You have the following appointments at St James's University Hospital:\n\n1. Ultrasound scan - Radiology, Lincoln Wing - 27/11/2026 at 09:00\n2. Follow-up consultation - Outpatients B - 11/12/2026 at 10:30\n\nPlease drink 1 litre of water an hour before your scan.`,
  }, [
    ev(['ultrasound|scan'], '2026-11-27', '09:00', null, ['lincoln|radiology|st james']),
    ev(['follow'], '2026-12-11', '10:30', null, ['outpatients|st james']),
  ]),

  mk('multi-11', G, 'Party plus a separate drop-off reminder at a different place', {
    from: 'Sam Lee <sam.lee@example.com>',
    subject: 'Sleepover!',
    body: `Hi! Ava's sleepover is Friday 27th Nov - drop off at ours (9 Oak Close) from 6pm. Pick up Saturday 28th at 10am from the same address. Bring a sleeping bag and pyjamas!`,
  }, [
    ev(['sleepover|drop'], '2026-11-27', '18:00', null, ['9 oak close']),
    ev(['pick'], '2026-11-28', '10:00', null, ['9 oak close']),
  ]),

  mk('multi-12', G, 'Bin collection changes over Christmas', {
    from: 'Leeds City Council <bins@leeds.example>',
    subject: 'Christmas bin collection changes',
    body: `Over Christmas your collection days change:\n\nBlack bin: usually Fri 25 Dec - now Sat 26 Dec 2026\nGreen bin: usually Fri 1 Jan - now Sat 2 Jan 2027\n\nPut bins out by 6am.`,
  }, [
    ev(['black|bin'], '2026-12-26', ['06:00', null], null, null),
    ev(['green|bin'], '2027-01-02', ['06:00', null], null, null),
  ]),

  mk('multi-13', G, 'Cub camp kit list with two meeting points', {
    from: '5th Leeds Cubs <akela@5thleeds.example>',
    subject: 'Winter camp',
    body: `Winter camp is Sat 5 - Sun 6 December at Bramhope Campsite.\nDrop off: Saturday 10am at the campsite gate.\nCollection: Sunday 3pm, same place.\nKit list attached. Cost £35, please pay by 20th November.`,
  }, [
    ev(['camp|drop'], '2026-12-05', '10:00', null, ['bramhope']),
    ev(['collect|pick|camp'], '2026-12-06', '15:00', null, ['bramhope']),
    ev(['pay|£35'], '2026-11-20', null, null, '*'),
  ]),

  mk('multi-14', G, 'Recurring weekly lessons without listed dates (only the first is clear)', {
    from: 'Kate Driving School <kate@drive.example>',
    subject: 'Block booking',
    body: `Hi Daniel, I've booked you in for a block of 5 lessons, every Tuesday 4-6pm starting 17 November. Kate`,
  }, [
    ev(['lesson|driving'], '2026-11-17', '16:00', '18:00', '*'),
    ev(['lesson|driving'], '2026-11-24', '16:00', '18:00', '*', { optional: true }),
    ev(['lesson|driving'], '2026-12-01', '16:00', '18:00', '*', { optional: true }),
    ev(['lesson|driving'], '2026-12-08', '16:00', '18:00', '*', { optional: true }),
    ev(['lesson|driving'], '2026-12-15', '16:00', '18:00', '*', { optional: true }),
  ]),

  mk('multi-15', G, 'Table of exam dates for a teenager', {
    from: 'Abbey Grange Academy <exams@abbeygrange.example>',
    subject: 'Year 11 mock exam timetable',
    body: `Candidate: Aria Shah\n\nDate        Session  Subject              Room\nMon 30 Nov  AM 09:00 English Language P1  Sports Hall\nMon 30 Nov  PM 13:30 Biology P1           Sports Hall\nWed 2 Dec   AM 09:00 Maths P1 (non-calc)   Main Hall\n\nStudents must arrive 15 minutes before the start.`,
  }, [
    ev(['english'], '2026-11-30', ['08:45', '09:00'], '*', ['sports hall']),
    ev(['biology'], '2026-11-30', ['13:15', '13:30'], '*', ['sports hall']),
    ev(['math'], '2026-12-02', ['08:45', '09:00'], '*', ['main hall']),
  ]),
];
