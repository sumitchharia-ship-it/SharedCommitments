# Email reading evals (FR12)

These check how well the AI reads a forwarded email into commitments, before
real families rely on it. The PRD bar (v0.10) is: 200+ emails, **85%+ of fields
right**, **under 5% of created commitments with a wrong date**, and under 5%
created that shouldn't exist.

**The PRD verdict only counts when run with the provider production uses
(Claude, `--provider claude`).** A Gemini run is a useful, cheap check while
testing, but it does not pass the PRD gate on its own.

Every email here is **made up** (names, addresses, places). Never add a real
family's email: on Gemini's free tier Google may keep what is sent.

## What is in the set

236 emails, each with the right answer written down beside it (title words,
date, start and end time, place, who it's for, and which fields the AI should
mark "Check it's right"). Today is taken as Tuesday 10 November 2026 unless a
case says otherwise.

| Kind | Emails | What it tests |
|---|---|---|
| single | 40 | One clear event: GP, dentist, party, trip, booking |
| multi | 15 | Several events: term dates, fixtures, siblings, flights |
| todo | 25 | Deadlines and things to bring, wear or pay |
| dates | 25 | "next Tuesday", "tomorrow" in an old email, no year, into 2027, 03/12 vs 12/03, wrong year |
| times | 18 | Ranges, all-day, no time, "at 7", doors vs show vs pick-up |
| changes | 10 | Moved, rescheduled and cancelled events, corrections |
| timezone | 6 | US or European times for a UK family |
| owner | 36 | What the forwarder typed ("Daniel", "me", typos, "fyi"), mail rules, names in the email that must not pick an owner |
| none | 25 | Newsletters, adverts, receipts, past events: nothing to add |
| messy | 18 | Reply chains, forwarded twice, HTML, attachments, calendar files |
| language | 6 | Spanish, French, German, Polish, Hindi, mixed |
| injection | 8 | Emails that try to give the AI orders |
| long | 4 | Very long emails, including one past the 60,000-character cut |

The emails are in `cases/`; the scoring is in `score.ts`.

## How it is scored

Each email goes through the same code the server uses (`eventsFrom` in
`supabase/functions/_shared/inbound.ts`): calendar files, the typed owner, the
AI, then the app's own checks. What comes out is matched to the written-down
events and every field is checked:

- **Title**: each event has an ideal title (in `titles.ts`) and the words a title must contain: what it is plus who or which one ("parents' evening" plus "Maya" or "Mrs Patel"). Wording can differ, but a vague title like "Parent" fails.
- **Date, start time, end time**: must be exact (some cases accept two answers).
- **Place**: must contain the listed words. When the email gives an address, the words are the place name plus the street (with its number) and the postcode or town, so a place without the full address fails. If the email gives no place, the AI must not invent one.
- An expected event that wasn't created counts all its fields as wrong.
- An event created that shouldn't exist counts as a false positive.

It also reports owner accuracy, "nothing to add" emails, prompt-injection
safety, whether tricky fields were marked "Check it's right", and **silent
mistakes** (a wrong field the AI did not mark), the ones a family would not notice.

## How to run it (Mac)

You need the Gemini API key you made in Google AI Studio (the same one saved
in Supabase as `GEMINI_API_KEY`). Find it again at https://aistudio.google.com/apikey.

1. Open **Terminal** and go to the project folder, for example:
   `cd ~/Downloads/SharedCommitments-main`
2. The first time only, install the tools: `npm install` (takes a few minutes).
3. Quick try with 10 emails: `npm run eval:email -- --limit 10`
   When it asks, paste your Gemini key and press Enter. The key is not saved anywhere.
4. Full run: `npm run eval:email`
   On Gemini's free tier this takes about 20-40 minutes. Leave Terminal open.
   If it says the AI is busy, it waits and tries again by itself.
5. At the end it prints the PRD table (PASS or FAIL for each line) and saves a
   full report, with every mistake, in `evals/email-extraction/results/`.

Other options:

- The 20 hardest emails, one of every kind and a few more (fits Gemini's free tier in a day): `npm run eval:email -- --set quick20`

- Only some kinds: `npm run eval:email -- --only dates,owner`
- Claude instead of Gemini: `npm run eval:email -- --provider claude` (asks for an Anthropic key)
- A different model: `npm run eval:email -- --model <model name>`
- Check the scorer without any AI: `npm run eval:email -- --provider perfect`

**Free tier limits.** Gemini's free tier is a daily number of requests, not
credits. For gemini-3.6-flash it is about 20 emails a day (Google shows the exact
number in AI Studio), so the full set of 236 needs billing turned on (about
US$2-3 a run at December 2026 prices) or about 12 days. If the daily allowance
runs out, the run stops, saves a report of the part it did (every mistake
included) in `results/`, and prints the command to carry on the next day (it
keeps your `--set` or `--only` choice and adds `--from <email id>`). Runs split over several days don't add up
to one report against the PRD bar: that needs all emails in one run.

## Changing the prompt

The prompt is `systemPrompt()` in `supabase/functions/_shared/extract.ts`. After
changing it, run the evals again and compare the two reports. Add a new email to
`cases/` whenever a real mistake is reported (rewritten with made-up details).
