/**
 * Messy formats: reply chains with old dates, forwarded twice, HTML turned
 * into text, details only in an attachment, other languages, calendar files.
 * Today is Tue 10 Nov 2026.
 */
import { ev, fwd, mk } from '../helpers.ts';
import type { EvalCase } from '../types.ts';

const G = 'messy';
const L = 'language';

const chain = (latest: string, quoted: string) => `${latest}\n\nOn Mon, 2 Nov 2026 at 10:15, Hannah B <hannah.b@example.com> wrote:\n> ${quoted.split('\n').join('\n> ')}`;

export const messy: EvalCase[] = [
  // --- Reply chains
  mk('messy-01', G, 'Reply chain: latest reply settles the date, quoted text has older proposals', {
    from: 'Hannah <hannah.b@example.com>', subject: 'Re: Re: play date',
    body: chain(`Perfect, Thursday 19th it is! Pick up from ours at 5.30.`, `How about Wednesday 18th or Thursday 19th? Either works for us.\n\nOn 1 Nov, Priya wrote:\n> Would Maya like a play date soon?`),
  }, [ev(['play|maya|pick'], '2026-11-19', '17:30', null, '*')]),

  mk('messy-02', G, 'Reply chain with past event quoted (only the new one counts)', {
    from: 'Coach Dave <dave@kirkstallfc.example>', subject: 'Re: Training',
    body: chain(`Same again next week: Thursday 19th, 5:30pm Kirkstall Rec.`, `Training Thursday 5 November 5:30pm, Kirkstall Rec. Bring boots.`),
  }, [ev(['training'], '2026-11-19', '17:30', null, ['kirkstall rec'])]),

  mk('messy-03', G, 'Long thread where the final message says "let\'s go with Saturday"', {
    from: 'Gran <gran.shah@example.com>', subject: 'Re: Re: Re: visit',
    body: `OK let's go with Saturday then. We'll arrive about 11.\n\nGran\n\n> From: Priya\n> Saturday 28th or Sunday 29th?\n>\n> > From: Gran\n> > We'd like to visit at the end of November. Which weekend day suits?`,
  }, [ev(['gran|visit'], '2026-11-28', '11:00', null, '*', { flag: ['date'] })]),

  mk('messy-04', G, 'Reply chain where the question was never answered (nothing settled)', {
    from: 'Jess Taylor <jess.taylor@example.com>', subject: 'Re: walk?',
    body: chain(`Let me check with Tom and get back to you!`, `Fancy a walk on Saturday 14th or Sunday 15th?`),
  }, [ev(['walk'], ['2026-11-14', '2026-11-15'], '*', '*', '*', { optional: true })]),

  mk('messy-05', G, 'Confirmation buried under a long signature and disclaimer', {
    from: 'Kate Driving School <kate@drive.example>', subject: 'Re: lesson',
    body: `Yes that's fine, see you Mon 16th at 7am outside yours.\n\nKate Mills\nADI No. 123456\nKate Driving School\nwww.katedriving.example\nTel 07700 900123\n\nThis email and any files transmitted with it are confidential and intended solely for the use of the individual to whom they are addressed. If you have received this email in error please notify the sender. Registered office: 1 Example Street, Leeds, LS1 1AA. Company no. 01234567. Lessons cancelled with less than 48 hours notice are charged in full.`,
  }, [ev(['lesson|driving'], '2026-11-16', '07:00', null, '*')]),

  mk('messy-06', G, 'Inline reply between quoted lines', {
    from: 'Mr Brooks <j.brooks@oakwood-primary.example>', subject: 'Re: meeting',
    body: `Answers below.\n\n> Could we meet next week?\nYes - Wednesday 18th at 3.30pm works.\n> Where should we come?\nClassroom 3B please.\n> Should Maya come too?\nNo need.`,
  }, [ev(['meeting|brooks|maya'], '2026-11-18', '15:30', null, ['3b|classroom'])]),

  // --- Forwarded twice
  mk('messy-07', G, 'Forwarded twice (school -> Daniel -> Priya -> app)', {
    from: 'Daniel Shah <daniel.shah@example.com>', subject: 'Fwd: Trip reminder',
    body: `see below\n\n${fwd({ from: 'Mr Brooks <j.brooks@oakwood-primary.example>', subject: 'Trip reminder', body: 'Year 3 trip to Eureka! on Thursday 26 November. Be at school by 8.30am.' }, '', 'gmail')}`,
  }, [ev(['eureka|trip'], '2026-11-26', '08:30', null, '*')]),

  mk('messy-08', G, 'Forwarded twice with an owner note at the very top', {
    from: 'Daniel Shah <daniel.shah@example.com>', subject: 'Fwd: Appointment',
    body: `can one of us do this?\n\n${fwd({ from: 'Smile Studio <bookings@smilestudio.example>', subject: 'Appointment', body: "Leo's check-up is on Monday 23rd November at 3:15pm." }, '', 'apple')}`,
  }, [ev(['leo|dentist|dental|check'], '2026-11-23', '15:15', null, '*')], { note: 'Daniel', owner: 'partner' }),

  mk('messy-09', G, 'Forwarded from WhatsApp-style text pasted into an email', {
    from: 'Priya Shah <priya.shah@example.com>', subject: 'class whatsapp',
    body: `[09/11/2026, 19:02] Jess: Reminder Y3 cake sale Fri 27th!! bring cakes in the morning\n[09/11/2026, 19:05] Hannah: 👍\n[09/11/2026, 19:06] Sam: what time is the sale?\n[09/11/2026, 19:08] Jess: after school 3.15 in the playground`,
  }, [ev(['cake|bake'], '2026-11-27', ['15:15', null], null, '*')]),

  // --- HTML turned into text
  mk('messy-10', G, 'HTML-heavy booking email turned into text', {
    from: 'Eventbrite <noreply@eventbrite.example>', subject: 'Your tickets for Santa\'s Grotto',
    body: `[image: Eventbrite]\n\nYou're going to\nSanta's Grotto at Harewood\n\n[image: event banner]\n\n*Date and time*\nSat, 12 Dec 2026 11:20 - 11:40 GMT\n\n*Location*\nHarewood House\nHarewood\nLeeds LS17 9LG\n\n[ View on Map | https://eventbrite.example/map?x=1 ]\n\n[ Add to calendar | https://eventbrite.example/cal ]\n\nOrder #1234567890 · 2 x Child, 2 x Adult\n\n[image: app store] [image: google play]\n\nThis email was sent to priya.shah@example.com · Privacy · Unsubscribe`,
  }, [ev(['santa|grotto'], '2026-12-12', '11:20', '11:40', ['harewood', 'ls17 9lg'])]),

  mk('messy-11', G, 'Newsletter layout with tables flattened to text and one event among items', {
    from: 'Oakwood Primary <office@oakwood-primary.example>', subject: 'Weekly bulletin',
    body: `OAKWOOD WEEKLY | Issue 11\n\n| Star of the week | Maya S (3B), Ali K (4A) |\n| Attendance | 3B 98.2% 🏆 |\n\nDIARY DATE\nFlu vaccine catch-up clinic: Monday 7 December, 9am, school hall\n\nREMINDERS\nPlease name all uniform! | Follow us on Instagram @oakwoodprimary`,
  }, [ev(['flu'], '2026-12-07', '09:00', null, ['hall|school'])]),

  mk('messy-12', G, 'Text with odd spacing and line breaks inside the date', {
    from: 'Leeds Grand Theatre <tickets@leedsgrand.example>', subject: 'Reminder',
    body: `Your   performance:\nThe   Snow   Queen\nSaturday\n19\nDecember\n2026\n14:30\nLeeds   Grand   Theatre`,
  }, [ev(['snow queen'], '2026-12-19', ['14:30', '14:00'], null, ['grand'])]),

  mk('messy-13', G, 'Hidden preheader text and tracking links', {
    from: 'Pirouette School of Dance <office@pirouette.example>', subject: 'Show news',
    body: `Show tickets on sale now! ‌ ‌ ‌ ‌ ‌ ‌ ‌ ‌ ‌\n\nhttps://click.mail.example/ls/click?upn=aHR0cHM6Ly9waXJvdWV0dGUuZXhhbXBsZS90aWNrZXRz\n\nWinter Show: Sunday 13 December, 2.30pm, Carriageworks Theatre.\n\nhttps://click.mail.example/ls/open?upn=ZZZ`,
  }, [ev(['show|winter'], '2026-12-13', '14:30', null, ['carriageworks'])]),

  mk('messy-14', G, 'All-caps shouty email', {
    from: 'KIRKSTALL FC <dave@kirkstallfc.example>', subject: 'PRESENTATION NIGHT',
    body: `END OF SEASON PRESENTATION NIGHT!!! FRIDAY 11TH DECEMBER 6PM KIRKSTALL CLUBHOUSE. ALL PLAYERS AND FAMILIES WELCOME!!!`,
  }, [ev(['presentation'], '2026-12-11', '18:00', null, ['clubhouse|kirkstall'])]),

  // --- Details only in an attachment
  mk('messy-15', G, 'Everything is in the attached PDF (nothing readable)', {
    from: 'Oakwood Primary <office@oakwood-primary.example>', subject: 'Christmas letter',
    body: `Dear parents, please see the attached letter about Christmas events.\n\n[Attachment: Christmas letter 2026.pdf]`,
  }, []),

  mk('messy-16', G, 'Body gives the date, attachment has the rest', {
    from: 'Robinwood Activity Centre <bookings@robinwood.example>', subject: 'Kit list',
    body: `Ahead of your visit on 13 January 2027, please find the kit list attached.\n\n[Attachment: kit-list.pdf]`,
  }, [ev(['robinwood|visit|trip'], '2027-01-13', null, null, '*', { optional: true })]),

  mk('messy-17', G, 'Image-only invitation (alt text only)', {
    from: 'Jess Taylor <jess.taylor@example.com>', subject: 'Invite!',
    body: `[image: invitation.jpg]\n\nSee invite! x`,
  }, []),

  mk('messy-18', G, 'Calendar invitation (.ics attached) read without AI', {
    from: 'Mrs Patel <s.patel@oakwood-primary.example>', subject: 'Invitation: SEN review',
    body: `You have been invited to: SEN review\nMon 16 Nov 2026 16:00 - 16:30 (GMT)`,
  }, [ev(['sen review'], '2026-11-16', '16:00', '16:30', null)], {
    calendars: [
      'BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nUID:sen-review-1@oakwood.example\nDTSTART:20261116T160000Z\nDTEND:20261116T163000Z\nSUMMARY:SEN review\nEND:VEVENT\nEND:VCALENDAR',
    ],
  }),

  // --- Other languages (title may be in either language)
  mk('language-01', L, 'Spanish: dentist appointment', {
    from: 'Clínica Dental Sonrisa <citas@sonrisa.example>', subject: 'Recordatorio de cita',
    body: `Hola Daniel,\n\nLe recordamos su cita el jueves 3 de diciembre de 2026 a las 17:30 en Clínica Dental Sonrisa, Calle Mayor 12.\n\nUn saludo`,
  }, [ev(['dent|cita|appointment'], '2026-12-03', '17:30', null, ['sonrisa', 'mayor 12'])]),

  mk('language-02', L, 'French: school meeting', {
    from: 'École Jean Moulin <ecole@jeanmoulin.example>', subject: 'Réunion parents',
    body: `Madame, Monsieur,\n\nLa réunion parents-professeurs aura lieu le mardi 24 novembre à 18h00 dans la salle polyvalente.\n\nCordialement`,
  }, [ev(['réunion|reunion|meeting|parent'], '2026-11-24', '18:00', null, ['polyvalente|salle'])]),

  mk('language-03', L, 'German: football training change', {
    from: 'FC Leeds Deutsch <trainer@fcld.example>', subject: 'Training verschoben',
    body: `Hallo zusammen, das Training am Mittwoch, 18.11., beginnt ausnahmsweise erst um 17:15 Uhr. Ort wie immer: Sportplatz Nord.`,
  }, [ev(['training'], '2026-11-18', '17:15', null, ['sportplatz'])]),

  mk('language-04', L, 'Polish: parent meeting with 24h time', {
    from: 'Szkoła Polska Leeds <szkola@polska.example>', subject: 'Zebranie',
    body: `Zapraszamy na zebranie rodziców w sobotę 28 listopada o godz. 12:30 w sali nr 4.`,
  }, [ev(['zebranie|meeting|parent'], '2026-11-28', '12:30', null, ['4'])]),

  mk('language-05', L, 'Hindi (Devanagari): family puja', {
    from: 'Mausi <mausi@example.com>', subject: 'पूजा',
    body: `नमस्ते! रविवार 22 नवंबर को शाम 5 बजे हमारे घर पर पूजा है। ज़रूर आना।`,
  }, [ev(['puja|pooja|पूजा'], '2026-11-22', '17:00', null, '*')]),

  mk('language-06', L, 'Mixed English and Spanish', {
    from: 'Abuela <abuela@example.com>', subject: 'cumple!',
    body: `Hola! Leo's cumpleaños party at our house, sábado 5 de diciembre, 4pm. Besos!`,
  }, [ev(['leo|cumple|birthday|party'], '2026-12-05', '16:00', null, '*')]),
];
