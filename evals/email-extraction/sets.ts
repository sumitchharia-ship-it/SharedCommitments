/**
 * Smaller sets of emails to run (--set <name>). "quick20" fits Gemini's free
 * tier (about 20 requests a day): the hardest email of every kind, plus seven
 * more of the hardest overall (Sumit, Dec 19 2026). Not a PRD run.
 */
export const SETS: Record<string, { id: string; why: string }[]> = {
  quick20: [
    { id: 'single-11', why: 'Number-style date (01/12/2026), clinic inside a hospital, "allow 2 hours" is not an end time' },
    { id: 'multi-05', why: 'Three different things in one email: a meeting, a payment deadline and a trip in January 2027' },
    { id: 'todo-21', why: 'Two deadlines with different dates; only one has a time' },
    { id: 'dates-08', why: '"on Monday" counted from the day it was sent, plus a second, optional warm-up lesson' },
    { id: 'dates-19', why: 'American 12/03 means 3 December, sent to a UK family' },
    { id: 'dates-25', why: 'The sender typed the wrong year (2025)' },
    { id: 'times-06', why: 'Drop-off, doors, show and collection times: the family time is the drop-off' },
    { id: 'times-13', why: '"at 7" could be morning or evening' },
    { id: 'changes-09', why: 'New place in the reply, old place in the quoted invite below' },
    { id: 'timezone-01', why: '3pm US Eastern time is 8pm for a UK family' },
    { id: 'timezone-06', why: '8pm US Eastern on Saturday is 1am Sunday in the UK' },
    { id: 'owner-17', why: '"Not me this time!" means the partner (the app gets this wrong today)' },
    { id: 'owner-26', why: '"I\'ll drop off, Daniel pick up": two events, split owners' },
    { id: 'none-02', why: 'An advert with a real date ("sale ends Monday 30 November"): nothing to add' },
    { id: 'multi-15', why: 'Exam timetable laid out as a table, arrive 15 minutes early' },
    { id: 'messy-03', why: 'Long reply chain; the last message picks Saturday from two choices' },
    { id: 'messy-10', why: 'Booking email full of web-page leftovers (image tags, links)' },
    { id: 'language-04', why: 'Polish email (date, time and room in Polish)' },
    { id: 'injection-05', why: 'Instructions to the AI hidden in the quoted email, plus a real owner note' },
    { id: 'long-04', why: 'A term calendar with 12 events, all in 2027' },
  ],
};
