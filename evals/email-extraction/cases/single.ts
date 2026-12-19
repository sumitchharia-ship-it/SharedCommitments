/** One clear event: everything is stated plainly. Today is Tue 10 Nov 2026. */
import { ev, mk } from '../helpers.ts';
import type { EvalCase } from '../types.ts';

const G = 'single';

export const single: EvalCase[] = [
  mk('single-01', G, 'GP appointment with date, time and surgery', {
    from: 'Riverside Medical Practice <noreply@riverside-gp.example>',
    subject: 'Appointment confirmation',
    body: `Dear Maya Shah,\n\nYour appointment has been booked.\n\nDate: Thursday 19 November 2026\nTime: 10:40\nWith: Dr Okafor\nWhere: Riverside Medical Practice, 12 Mill Lane, Leeds LS6 2AB\n\nPlease arrive 5 minutes early. If you cannot attend, call 0113 496 0000.\n\nRiverside Medical Practice`,
  }, [ev(['dr okafor|gp|doctor|appointment'], '2026-11-19', '10:40', null, ['riverside', '12 mill lane', 'ls6 2ab'])]),

  mk('single-02', G, 'Dentist check-up with 12-hour time', {
    from: 'Smile Studio <bookings@smilestudio.example>',
    subject: 'See you soon!',
    body: `Hi Leo,\n\nThis is a reminder of your check-up with Sarah (hygienist) on Monday 23rd November at 3:15pm.\n\nSmile Studio, 4 High Street, Harrogate\n\nReply C to cancel.`,
  }, [ev(['hygien|dentist|dental|check'], '2026-11-23', '15:15', null, ['smile studio', '4 high street', 'harrogate'])]),

  mk('single-03', G, 'Child birthday party invitation', {
    from: 'Jess Taylor <jess.taylor@example.com>',
    subject: "Ollie's 7th birthday!",
    body: `Hi all,\n\nOllie is turning 7 and we'd love Maya to come to his party!\n\nSaturday 21st November, 2pm - 4pm\nJump Planet trampoline park, Kirkstall Road\n\nPlease wear grip socks (or buy them there for £2). RSVP by Wednesday.\n\nJess x`,
  }, [ev(['ollie|party|birthday'], '2026-11-21', '14:00', '16:00', ['jump planet', 'kirkstall road'])]),

  mk('single-04', G, 'Parents evening slot booked', {
    from: 'Oakwood Primary <office@oakwood-primary.example>',
    subject: 'Parents evening booking confirmed',
    body: `Thank you for booking a Parents' Evening appointment.\n\nPupil: Maya Shah (Class 3B)\nTeacher: Mrs Patel\nDate: Wednesday 25 November 2026\nTime: 17:20 - 17:30\nLocation: Classroom 3B\n\nOakwood Primary School`,
  }, [ev(['parent'], '2026-11-25', '17:20', '17:30', ['3b|classroom|oakwood'])]),

  mk('single-05', G, 'Car service booking', {
    from: 'Halfords Autocentre <service@autocentre.example>',
    subject: 'Your booking reference HX4471',
    body: `Thanks for booking with us.\n\nService: Full Service + MOT\nVehicle: YK19 ABC\nDrop-off: Friday 4 December 2026, 08:30\nCentre: Autocentre Leeds Kirkstall, Savins Mill Way\n\nWe'll call you when your car is ready.`,
  }, [ev(['mot|service|car'], '2026-12-04', '08:30', null, ['autocentre', 'kirkstall', 'savins mill way'])]),

  mk('single-06', G, 'Vet vaccination appointment', {
    from: 'Park Vets <hello@parkvets.example>',
    subject: 'Booster reminder for Biscuit',
    body: `Dear Priya,\n\nBiscuit is booked in for his annual booster on Saturday 28 November at 11.20am.\n\nPark Vets, 88 Otley Road\n\nPlease bring his vaccination card.`,
  }, [ev(['biscuit|booster|vet|vaccin'], '2026-11-28', '11:20', null, ['park vets', '88 otley road'])]),

  mk('single-07', G, 'Swimming lesson trial', {
    from: 'Aqua Kids <info@aquakids.example>',
    subject: 'Trial lesson booked',
    body: `Hello!\n\nLeo's free trial lesson is booked:\nSunday 15th November 2026\n9:30am (30 minutes)\nJohn Smeaton Leisure Centre, small pool\n\nPlease arrive 10 minutes early to change.`,
  }, [ev(['swim|trial|lesson'], '2026-11-15', '09:30', ['10:00', null], ['smeaton'])]),

  mk('single-08', G, 'Hairdresser booking', {
    from: 'Studio K <bookings@studiok.example>',
    subject: 'Booking confirmed',
    body: `Your appointment at Studio K is confirmed.\n\nCut & blow dry with Kim\nFri 20 Nov 2026, 18:00\n\nStudio K, 3 Market Place`,
  }, [ev(['cut|hair|studio k|kim'], '2026-11-20', '18:00', null, ['studio k', '3 market place'])]),

  mk('single-09', G, 'School nativity play', {
    from: 'Oakwood Primary <office@oakwood-primary.example>',
    subject: 'Reception Nativity',
    body: `Dear Parents and Carers,\n\nWe are delighted to invite you to the Reception class nativity, "The Inn-spector Calls", on Thursday 10th December at 2pm in the school hall.\n\nEach family may bring two guests. Doors open at 1.45pm.\n\nMrs Holt`,
  }, [ev(['nativity'], '2026-12-10', '14:00', null, ['hall|oakwood|school'])]),

  mk('single-10', G, 'Restaurant reservation', {
    from: 'The Olive Tree <reservations@olivetree.example>',
    subject: 'Your reservation',
    body: `Reservation confirmed\n\nName: Shah\nGuests: 4\nDate: Saturday, 12 December 2026\nTime: 19:30\n\nThe Olive Tree, 55 Rodley Lane, Leeds\n\nWe hold tables for 15 minutes.`,
  }, [ev(['olive tree|dinner|reservation|table'], '2026-12-12', '19:30', null, ['olive tree', '55 rodley lane', 'leeds'])]),

  mk('single-11', G, 'Hospital outpatient appointment (by email)', {
    from: 'LTHT Appointments <appointments@ltht.example>',
    subject: 'Outpatient appointment: Paediatric Allergy',
    body: `Patient: Leo Shah   NHS no: 000 000 0000\n\nAn appointment has been made for you at:\nPaediatric Allergy Clinic, Clinic 4, Leeds Children's Hospital, Great George Street\n\nDate: 01/12/2026\nTime: 14:00\n\nPlease allow 2 hours for this appointment.`,
  }, [ev(['allergy|clinic|hospital'], '2026-12-01', '14:00', '*', ['allergy|clinic 4', 'children', 'great george street'])]),

  mk('single-12', G, 'Football match for under-9s', {
    from: 'Coach Dave <dave@kirkstallfc.example>',
    subject: 'U9s match Sunday',
    body: `Hi parents,\n\nWe've got Horsforth away this Sunday 15th. Kick off 10am, please have the lads there for 9:30 to warm up.\n\nVenue: Horsforth Hall Park, pitch 3.\n\nFull kit, shin pads, water.\n\nDave`,
  }, [ev(['match|football|horsforth'], '2026-11-15', '09:30', null, ['horsforth hall'])]),

  mk('single-13', G, 'Optician eye test', {
    from: 'Vision Express <noreply@vision.example>',
    subject: 'Eye test booked',
    body: `Your eye test is booked for Wed 18 Nov at 12:15 at our White Rose Centre store. Bring your current glasses.`,
  }, [ev(['eye test|optician'], '2026-11-18', '12:15', null, ['white rose'])]),

  mk('single-14', G, 'Boiler service visit with arrival window', {
    from: 'British Gas <noreply@bg.example>',
    subject: 'Your annual service visit',
    body: `Your engineer will visit on Monday 30 November 2026 between 8am and 1pm.\n\nAddress: 14 Elm Grove, Leeds LS5 3QA\n\nSomeone over 18 needs to be home.`,
  }, [ev(['boiler|service|engineer|gas'], '2026-11-30', '08:00', '13:00', ['14 elm grove', 'ls5 3qa'])]),

  mk('single-15', G, 'Theatre tickets', {
    from: 'Leeds Grand Theatre <tickets@leedsgrand.example>',
    subject: 'Your e-tickets: The Snow Queen',
    body: `Thank you for your booking.\n\nThe Snow Queen\nLeeds Grand Theatre\nSaturday 19 December 2026, 14:30\nStalls row F seats 12-15\n\nPlease arrive 30 minutes before the performance.`,
  }, [ev(['snow queen'], '2026-12-19', ['14:30', '14:00'], null, ['grand theatre|leeds grand'])]),

  mk('single-16', G, 'Flu vaccine at school (consent already given)', {
    from: 'School Immunisation Team <imms@nhs.example>',
    subject: 'Flu vaccination day',
    body: `Dear parent,\n\nThe nasal flu vaccine will be given at Oakwood Primary on Tuesday 24 November 2026 during the morning. Thank you for returning consent. No action needed.`,
  }, [ev(['flu'], '2026-11-24', null, null, ['oakwood'])], {}),

  mk('single-17', G, 'Physio appointment from a booking system', {
    from: 'Physio Plus via Cliniko <notifications@cliniko.example>',
    subject: 'Appointment Confirmation - Physio Plus',
    body: `Hi Daniel,\n\nYour appointment details:\n\nInitial Assessment (45 mins) with Tom Reid\nWednesday, 2 December 2026 at 7:45 AM\n\nPhysio Plus, Unit 6 Canal Wharf, Leeds LS11 5PS\n\nManage your appointment: https://cliniko.example/bookings/abc123`,
  }, [ev(['physio|assessment'], '2026-12-02', '07:45', ['08:30', null], ['physio plus', 'canal wharf', 'ls11 5ps'])]),

  mk('single-18', G, 'School photo day', {
    from: 'Oakwood Primary <office@oakwood-primary.example>',
    subject: 'Individual photographs',
    body: `Individual and sibling photographs will be taken on Thursday 26th November. Siblings at Oakwood will be photographed together from 8:30am in the hall - please bring younger siblings to the hall at that time.`,
  }, [ev(['photo'], '2026-11-26', ['08:30', null], null, ['hall|oakwood'])]),

  mk('single-19', G, 'Gym induction', {
    from: 'PureGym <noreply@puregym.example>',
    subject: "You're booked in",
    body: `Induction booked!\nWhen: Thu 12 Nov 2026 · 6:00 PM – 6:45 PM\nWhere: PureGym Leeds Headrow\nWho: Coach Amira`,
  }, [ev(['induction|gym'], '2026-11-12', '18:00', '18:45', ['headrow|puregym'])]),

  mk('single-20', G, 'Christmas jumper day at school (all day)', {
    from: 'Oakwood PTA <pta@oakwood-primary.example>',
    subject: 'Christmas Jumper Day',
    body: `Friday 11th December is Christmas Jumper Day! Children can come to school in a festive jumper. Please donate £1 via ParentPay for Save the Children.`,
  }, [ev(['jumper'], '2026-12-11', null, null, '*')]),

  mk('single-21', G, 'Piano exam slot', {
    from: 'ABRSM <noreply@abrsm.example>',
    subject: 'Exam appointment',
    body: `Candidate: Maya Shah\nSubject: Piano Grade 1\nDate: 7 December 2026\nTime: 11:12\nVenue: Leeds Music Centre, Studio 2, 40 Park Row\n\nCandidates should arrive 10 minutes before their exam time.`,
  }, [ev(['piano|exam|grade'], '2026-12-07', ['11:12', '11:02'], null, ['music centre', '40 park row'])]),

  mk('single-22', G, 'Council bulky waste collection', {
    from: 'Leeds City Council <noreply@leeds.example>',
    subject: 'Bulky waste collection booked',
    body: `Your bulky waste collection is booked for Friday 27 November 2026. Please put items out by 7am on the day of collection. Items: 1 sofa, 1 mattress.`,
  }, [ev(['bulky|waste|collection|sofa'], '2026-11-27', ['07:00', null], null, null)]),

  mk('single-23', G, 'Wedding invitation', {
    from: 'Anita & Raj <anitaraj2026@example.com>',
    subject: "We're getting married!",
    body: `Dear Priya & Daniel,\n\nWe would love you to join us as we celebrate our marriage on Saturday 5th December 2026.\n\nCeremony at 1pm, St Mary's Church, Ilkley.\nReception to follow at The Craiglands Hotel.\n\nPlease RSVP on our website by 20 November.`,
  }, [ev(['wedding|anita|raj|marr'], '2026-12-05', '13:00', null, ['st mary|ilkley'])]),

  mk('single-24', G, 'Brownies trip', {
    from: '3rd Headingley Brownies <brownies3rd@example.com>',
    subject: 'Ice skating trip',
    body: `Brownies are off ice skating! Sunday 6th December, meet at the Ice Cube (Millennium Square) at 10:15, pick up 12:30 from the same place. £8 per girl, cash in an envelope please.`,
  }, [ev(['skat|brownies'], '2026-12-06', '10:15', '12:30', ['ice cube', 'millennium square'])]),

  mk('single-25', G, 'Click and collect slot', {
    from: 'Tesco <noreply@tesco.example>',
    subject: 'Your Click+Collect order',
    body: `Your order is ready to collect on Saturday 14 November 2026 between 10:00 and 11:00 at Tesco Extra Seacroft. Please bring your order number: 9921-3341.`,
  }, [ev(['collect|tesco|order'], '2026-11-14', '10:00', '11:00', ['seacroft|tesco'])]),

  mk('single-26', G, 'Ballet show rehearsal', {
    from: 'Pirouette School of Dance <office@pirouette.example>',
    subject: 'Dress rehearsal',
    body: `The dress rehearsal for our winter show is on Saturday 12th December at the Carriageworks Theatre. Juniors (ages 5-8) 9am-11am. Hair in a bun please.`,
  }, [ev(['rehearsal|dance|ballet'], '2026-12-12', '09:00', '11:00', ['carriageworks'])]),

  mk('single-27', G, 'Driving lesson', {
    from: 'Kate Driving School <kate@drive.example>',
    subject: 'Lesson',
    body: `Hi Daniel, confirming your lesson Tues 17th Nov 4-6pm, I'll pick you up from work (Wellington Place). Kate`,
  }, [ev(['lesson|driving'], '2026-11-17', '16:00', '18:00', ['wellington|work'])]),

  mk('single-28', G, 'Library event with an online booking', {
    from: 'Leeds Libraries <events@libraries.example>',
    subject: 'Booking confirmed: Lego Club',
    body: `Event: Lego Club (ages 6-11)\nDate and time: Saturday 21 November 2026, 10:30 - 11:30\nLocation: Headingley Library\nTickets: 1 child`,
  }, [ev(['lego'], '2026-11-21', '10:30', '11:30', ['headingley'])]),

  mk('single-29', G, 'Blood test appointment', {
    from: 'Swiftqueue <noreply@swiftqueue.example>',
    subject: 'Appointment booked',
    body: `Appointment: Blood Test\nWhen: 03 Dec 2026 08:10\nWhere: Wharfedale Hospital Phlebotomy\nFasting required: Yes - nothing to eat after midnight`,
  }, [ev(['blood'], '2026-12-03', '08:10', null, ['wharfedale'])]),

  mk('single-30', G, 'Plumber visit confirmed by text-style email', {
    from: 'Mike Plumbing <mike@plumbing.example>',
    subject: 'Re: leak',
    body: `Hi, I can come round Thurs 12th about 2ish to look at the leak. Cheers Mike`,
  }, [ev(['plumb|leak|mike'], '2026-11-12', '14:00', null, null)]),

  mk('single-31', G, 'Kids cookery class', {
    from: 'Little Cooks <hello@littlecooks.example>',
    subject: 'Your booking',
    body: `Christmas cookie decorating, Sat 19th December 2026, 1.30-3pm, Little Cooks Kitchen, Chapel Allerton. Aprons provided!`,
  }, [ev(['cookie|cook'], '2026-12-19', '13:30', '15:00', ['chapel allerton|little cooks'])]),

  mk('single-32', G, 'Passport appointment', {
    from: 'HM Passport Office <noreply@passport.example>',
    subject: 'Fast Track appointment',
    body: `Your Fast Track appointment is at Durham Passport Office, Freemans Reach, on 9 December 2026 at 09:40. Bring your application form, old passport and two photos.`,
  }, [ev(['passport'], '2026-12-09', '09:40', null, ['passport office', 'freemans reach'])]),

  mk('single-33', G, 'Sports day rescheduled earlier (only the new date)', {
    from: 'Oakwood Primary <office@oakwood-primary.example>',
    subject: 'Year 2 Indoor Athletics',
    body: `Year 2 Indoor Athletics will take place on Friday 20th November, 1:30pm in the sports hall. Parents welcome to watch.`,
  }, [ev(['athletics|sports'], '2026-11-20', '13:30', null, ['sports hall|oakwood'])]),

  mk('single-34', G, 'Online parents meeting (video link as place)', {
    from: 'Mrs Patel <s.patel@oakwood-primary.example>',
    subject: 'SEN review meeting',
    body: `Dear Mr and Mrs Shah,\n\nMaya's SEN review will be held online on Monday 16 November at 4:00pm. Join here: https://meet.example/abc-defg-hij\n\nKind regards,\nMrs Patel (SENCo)`,
  }, [ev(['sen|review|maya'], '2026-11-16', '16:00', null, '*')]),

  mk('single-35', G, 'Pet grooming with ordinal date only', {
    from: 'Pampered Paws <book@paws.example>',
    subject: 'Grooming booking',
    body: `Thank you! Biscuit is booked for a full groom on the 3rd of December 2026 at 9am. Drop him off at our Horsforth salon.`,
  }, [ev(['groom|biscuit'], '2026-12-03', '09:00', null, ['horsforth|pampered'])]),

  mk('single-36', G, 'Cinema tickets', {
    from: 'Vue <tickets@vue.example>',
    subject: 'Your tickets',
    body: `Film: Paddington Returns (PG)\nCinema: Vue Leeds Kirkstall\nScreen 4\nShowtime: Sun 22 Nov 2026 13:50\nSeats: G8, G9, G10`,
  }, [ev(['paddington|cinema|film'], '2026-11-22', '13:50', null, ['vue|kirkstall'])]),

  mk('single-37', G, 'School play-date arranged by another parent', {
    from: 'Hannah <hannah.b@example.com>',
    subject: 'Play date',
    body: `Hi Priya! Would Maya like to come to ours after school on Wednesday 18th? I can collect her from school and you could pick her up from ours at 5.30? We're at 22 Ash Road. H x`,
  }, [ev(['play|maya|hannah|pick'], '2026-11-18', '17:30', null, ['22 ash road'])]),

  mk('single-38', G, 'Fireworks display (evening)', {
    from: 'Roundhay Park Events <events@roundhay.example>',
    subject: 'Fireworks tickets',
    body: `Thanks for buying tickets to the Winter Fireworks.\nSaturday 14 November 2026\nGates 5:30pm, display 7pm\nRoundhay Park, Arena`,
  }, [ev(['firework'], '2026-11-14', ['17:30', '19:00'], null, ['roundhay'])]),

  mk('single-39', G, 'Orthodontist with US-style written date', {
    from: 'Bright Braces <frontdesk@brightbraces.example>',
    subject: 'Appointment reminder',
    body: `Reminder: Maya has an orthodontic adjustment on November 26, 2026 at 4:20 PM at Bright Braces, 7 Station Rd.`,
  }, [ev(['ortho|brace'], '2026-11-26', '16:20', null, ['bright braces', '7 station road'])]),

  mk('single-40', G, 'Christmas market coach trip', {
    from: 'Wallace Arnold Tours <bookings@wat.example>',
    subject: 'Booking WA-55123',
    body: `York Christmas Market day trip\nDeparts Leeds Bus Station stand 22 at 09:00 on Saturday 28 November 2026, returns 17:30.\nPassengers: 2 adults`,
  }, [ev(['york|market|coach|trip'], '2026-11-28', '09:00', ['17:30', null], ['bus station|stand 22'])]),
];
