# TeamHome

A shared list for couples where every commitment has an owner you both know about.
This is the Phase 1 core from PRD v0.10: the shared list, assigning, Got it,
Can't do it and handoffs, plus the Week view of Upcoming.

- **App:** Expo (React Native, TypeScript), one codebase for iPhone and Android. It also runs in a browser for previews.
- **Backend:** Supabase (Postgres, auth, real-time). Every ownership change is a server function that checks the rules, so both partners always see the same state.

## Try it now (no backend needed)

```bash
npm install
npm run web        # or: npm start, then open in Expo Go on a phone
```

With no Supabase settings the app runs in **demo mode** on sample data for
Priya and Daniel. Use **You → Demo mode** to switch between the two phones and
play both sides: assign something, tap Got it, say Can't do it, ask for a
handoff and accept it.

## Connect a real Supabase project

1. Create a project at supabase.com.
2. Apply the schema: `supabase link --project-ref <ref>` then `supabase db push`
   (or paste `supabase/migrations/*.sql` into the SQL editor, in name order).
3. Sign-in (Auth → Providers):
   - **Email**: on. Auth → Email templates → Magic Link: include `{{ .Token }}` so the email carries the 6-digit code.
   - **Google**: make an OAuth client in Google Cloud (type "Web application"), paste its client ID and secret into the
     Google provider, and add `https://<project-ref>.supabase.co/auth/v1/callback` as its redirect URI in Google Cloud.
   - **Apple** (iPhone): needs the paid Apple Developer account. Turn on Sign in with Apple for the app ID
     `app.teamhome`, then add `app.teamhome` under Client IDs in the Apple provider.
   - Auth → URL Configuration → Redirect URLs: add `teamhome://**`, `exp://**` (development) and your web address.
4. Copy `.env.example` to `.env` and fill in the project URL and anon key.
5. `npm start`. You'll see Continue with Apple / Google (or email), then "Start your shared space".

**Invite links.** You → Send invite link shares a link the partner taps to join, with no code to type; the code still
works on its own. Links use `teamhome://join/<code>` until you have a website. With one, set
`EXPO_PUBLIC_INVITE_BASE_URL=https://yourdomain` so links are normal web links (they open the web app, or the
installed app once iOS universal links / Android app links are set up for the domain).

Invite codes are 8 characters (shown "K7Q2 MF9X"; spaces and dashes are fine when typing) from a secure random
source, used once and valid for 7 days. Wrong codes are counted: the sign-in-free preview stops answering after 20
misses in 10 minutes from one address (500 from everyone), and joining stops after 10 misses an hour per account or
20 in 10 minutes per address.

## How it fits together

| Where | What |
| --- | --- |
| `supabase/migrations/` | Tables, row level security and the ownership state machine as Postgres functions (`create_commitment`, `set_owner`, `got_it`, `cant_do_it`, `request_handoff`, `accept_handoff`, …). Clients can read their own space but never write tables directly. |
| `src/domain/rules.ts` | Pure rules the app uses to decide what to show: states, Got it, Needs action, clashes, what each person can do. |
| `src/domain/engine.ts` | The same state machine in memory. Powers demo mode. |
| `src/data/` | `SupabaseBackend` (real) and `DemoBackend` (in-memory) behind one interface. |
| `src/app/` | Screens (Expo Router): Upcoming / Needs action / You tabs, Add sheet, commitment detail, Can't do it sheet. |
| `supabase/functions/` | Notification delivery. `_shared/plan.ts` holds the rules (quiet hours, batching, daily cap, wording) as pure code; `_shared/worker.ts` runs one pass; `deliver-notifications/` is the Edge Function that wires it to Expo push and Resend email. |
| `src/notify/` | Push on the phone: permission primer, device registration, notification buttons. |
| `tests/` | `ownership.test.ts` runs every scenario against **both** the in-memory engine and the real migration (in PGlite), so the two can't drift. `database.test.ts` covers joining and row level security. |

```bash
npm test           # about 200 tests, about 1 minute
npm run typecheck
```

## Rules implemented

- **Assign** (FR2): "Who's handling it?" must be chosen (I'll do it, partner, Decide later). The partner owns it at once and is told; no reply needed. Volunteering tells nobody.
- **Clash warning** (FR2): giving a timed item to someone who already has an overlapping one warns first, with Pick another time, I'll do it instead, or Assign anyway. All-day and Not decided items never clash.
- **Got it** (FR3): only the owner, from the inbox or the detail; the assigner sees Waiting for Got it, then Got it. No notification for Got it. First Got it shows "You're a team!".
- **Can't do it** (FR3): returns it to Not decided and tells the partner, with an optional reason. Closed on the commitment's day, when only a handoff is possible.
- **Handoff** (FR4): only the owner asks; it stays theirs until the partner accepts. Decline keeps the owner. Checked for a clash before asking.
- **Rule (a)**: the assigner can take it back or make it Not decided (not on the day).
- **Time changes** (FR3): moving the partner's item is blocked by a clash and needs a new Got it.
- **Needs action** (FR5): handoff requests to me, new assignments until Got it, Not decided items (both partners).
- **After saving** (FR1): the sheet closes, the row highlights, "Added · Daniel has it" with View and Undo. Undo within the window means the partner is never told (the notice waits in the outbox).
- **Week view** (FR1): Upcoming has a List / Week switch that remembers each person's last choice. Week starts on Sunday, or on the phone's first day of the week. One row holds the week arrows, date range and legend, above a strip of days with a marker per item (the owner's initial, or an open dashed circle for Not decided, so never colour alone). Below it, a compact agenda of the whole week; tapping a day jumps to it. "N still need an owner" opens Needs action.
- **Delete / Restore** (7 days), **Mark done**, **stale-write protection** (a version number on every item).

## Share to TeamHome

From Mail, Messages, WhatsApp, Safari or any app, Share → **Add to TeamHome** (iPhone) or **TeamHome**
(Android) opens the Add sheet with the title filled in from what was shared. TeamHome also reads the day
("Sat 12 Dec", "19/12", "tomorrow", "next Monday"), the time or time range ("10:00", "3pm", "9am-12pm") and the place
("at Bright Smile Dental", "Where: …") on the phone, with no AI, fills them in and says what it found so the person can
check it. Anything it can't find is left to fill in. Other lines and links go in the note. A share before sign-in
waits until the space is open.

It needs the app's own build (not Expo Go, not the web). On iPhone the share extension uses the App Group
`group.app.teamhome`, which needs the paid Apple Developer account; EAS sets it up during `eas build`.
Logic: `src/share/capture.ts`; wiring: `src/app/_layout.tsx` (expo-share-intent).

## Notifications

Changes the partner needs to know about are queued in `notification_outbox`
(after the 6 second undo window). Every minute a worker sends them.

**What gets sent** (FR11, FR5): assignment, Can't do it, handoff asked /
accepted / declined, time changed, taken back, a reminder 24 hours before
anything you own that has a time (not if you added it under 2 hours before),
and a nudge to both of you when something is still Not decided 48 hours on.

**Rules** (`supabase/functions/_shared/plan.ts`):
- Quiet hours 22:00–07:00: held until morning, unless it starts before then, in which case it's sent silently.
- Several assignments within 10 minutes arrive as one ("Priya assigned you 3 commitments").
- At most 5 non-urgent notifications a day, then one "N more things from Priya today". Anything within 24 hours is urgent and always sent.
- Push if the phone is registered; otherwise email (Email updates: Auto). On means both, Off means never email.
- Hide titles on the lock screen swaps the title for "something".
- Buttons: Got it, Accept, Decline, I'll do it, Give work from the notification; Can't do it and Ask to hand off open the app. If the item changed since, nothing happens and the app opens on the latest ("Priya just updated this").

**Set it up**

1. Push needs an EAS project: `npx eas init`, which fills `expo.extra.eas.projectId` in `app.json`, then a development build (`npx eas build --profile development`). Expo Go can't receive push on Android.
2. Email uses [Resend](https://resend.com). Verify a sending domain and make an API key.
3. Deploy the function and set its secrets:
   ```bash
   supabase functions deploy deliver-notifications --no-verify-jwt
   supabase secrets set CRON_SECRET=<long random string> RESEND_API_KEY=<key> EMAIL_FROM="TeamHome <hello@yourdomain>"
   # optional: EXPO_ACCESS_TOKEN if push security is on for the Expo project
   ```
4. Schedule it every minute (SQL editor; enable the `pg_cron` and `pg_net` extensions first):
   ```sql
   select cron.schedule('deliver-notifications', '* * * * *', $$
     select net.http_post(
       url := 'https://<project-ref>.supabase.co/functions/v1/deliver-notifications',
       headers := jsonb_build_object('Authorization', 'Bearer <CRON_SECRET>')
     );
   $$);
   ```
`delivery_log` records every push and email sent, with any error. Failed
sends retry with backoff and give up after 5 attempts.

## Email forwarding (FR12)

Everyone gets a private address like `priya-7k2fq9x3@in.teamhome.app` (You >
Forward emails). Forward a school, clinic or booking email to it and
TeamHome adds what's in it for both of you, labelled "Added by AI from
email" until either of you edits it. Type "Daniel" or "me" above the
forwarded email to say who has it; otherwise it's Not decided.

- A calendar invitation (.ics) is read directly. Anything else is read by Claude (`supabase/functions/_shared/extract.ts`).
- Fields the AI wasn't sure of show as "08:30?". Check shows the sentence from the email and the other choices; the owner's Got it waits for the check.
- Mail is accepted from your sign-in address. Mail from another address waits, and You asks "Is this your address?" (yes reads it now and from then on).
- Gmail filters (automatic forwarding) keep the school in From. TeamHome recognises them by the `X-Forwarded-For` line Gmail adds, and trusts it only when Postmark's own SPF check passed for that Gmail account's `+caf_=` sender, so the email counts as coming from your Gmail address. Nobody typed an owner on these, so they arrive Not decided.
- The email is deleted once read, and after 7 days at most; only the sentence behind an unsure field is kept, for 7 days at most.
- 50 emails a day, 10 MB each. Spoofed mail (no SPF or DKIM pass) is turned away.

**Set it up**

1. An inbound email service. These steps use [Postmark](https://postmarkapp.com) inbound:
   point an MX record for a subdomain (e.g. `in.yourdomain`) at `inbound.postmarkapp.com`,
   add it as the inbound domain, and set the inbound webhook to
   `https://teamhome:<INBOUND_SECRET>@<project-ref>.supabase.co/functions/v1/inbound-email`.
2. A Claude API key from [console.anthropic.com](https://console.anthropic.com). The PRD asks for a
   provider that keeps no data: ask Anthropic to turn on zero data retention for that organization.
3. Deploy and set secrets:
   ```bash
   supabase functions deploy inbound-email --no-verify-jwt
   supabase secrets set INBOUND_SECRET=<long random string> ANTHROPIC_API_KEY=<key>
   # optional: AI_MODEL (default claude-opus-5-5)
   ```
4. Tell the app the inbound domain: `EXPO_PUBLIC_INBOUND_DOMAIN=in.yourdomain` in `.env`.
5. Schedule the sweep every minute (reads emails released by "Yes, it's mine" and any a stopped reader left):
   ```sql
   select cron.schedule('inbound-email-sweep', '* * * * *', $$
     select net.http_post(
       url := 'https://<project-ref>.supabase.co/functions/v1/inbound-email?sweep=1',
       headers := jsonb_build_object('Authorization', 'Bearer <CRON_SECRET>')
     );
   $$);
   ```

## Your own calendar (FR13)

You > Your calendar (and a one-time card on Upcoming) connects the calendar
you already use. iPhone offers its own calendar or Google; Android and the
rest use Google.

- **Write, one way:** TeamHome makes a calendar called "TeamHome" there and keeps it in step: everything you share, or only what's yours once you've said Got it. Nothing in your other calendars is read, changed or deleted.
- **Read, when you're busy, never what:** checked at the moment someone gives you something, you tap Got it, take it, accept a handoff, or the time of your item changes. Busy shows a warning with "… anyway"; moving your partner's item onto their busy time is blocked. If the check takes over 2 seconds it goes ahead and says "Couldn't check Daniel's calendar".
- **Google** is asked live by the `calendar-busy` function and written every minute by `calendar-sync`. Access: `calendar.app.created` and `calendar.freebusy` only (a test fails if anything else is asked for). Tokens are encrypted before they're stored.
- **iPhone calendar** is written and read on the phone. For the partner's checks the phone sends busy times (start and end only) for the next 60 days each time TeamHome opens, and again whenever iOS wakes TeamHome in the background (iOS picks when: often every few hours, sometimes only overnight). Checks on the partner's iPhone calendar use what that phone last sent, and say so when it's old: busy times over 30 minutes old show "as of 3 hours ago", and a free answer from a phone not heard from in 12 hours adds "Daniel's calendar was last updated 2 days ago." iPhone apps can't be asked live: iOS freezes them when they're off screen.
- Disconnect removes the TeamHome calendar and stops the checks.

**Set it up (Google)**

1. In [Google Cloud console](https://console.cloud.google.com): make a project, turn on **Google Calendar API**, set up the OAuth consent screen with the two scopes above, and make an OAuth client of type **Web application** with this redirect URI:
   `https://<project-ref>.supabase.co/functions/v1/calendar-google/callback`.
   Until Google reviews the app, up to 100 test users you list can connect.
2. Deploy and set secrets:
   ```bash
   supabase functions deploy calendar-google --no-verify-jwt
   supabase functions deploy calendar-busy
   supabase functions deploy calendar-sync --no-verify-jwt
   supabase secrets set GOOGLE_CALENDAR_CLIENT_ID=<id> GOOGLE_CALENDAR_CLIENT_SECRET=<secret> CALENDAR_TOKEN_KEY=<long random string>
   ```
3. Schedule `calendar-sync` every minute, as for notifications:
   ```sql
   select cron.schedule('calendar-sync', '* * * * *', $$
     select net.http_post(
       url := 'https://<project-ref>.supabase.co/functions/v1/calendar-sync',
       headers := jsonb_build_object('Authorization', 'Bearer <CRON_SECRET>')
     );
   $$);
   ```

The iPhone calendar needs the app's own build (not Expo Go); the permission text is in `app.json`.

## Usage tracking (PRD section 8)

Measures the beta against the PRD's hypotheses (H1-H12), metrics, guardrails and North Star, and answers
"who is doing what" per household. IDs and metadata only, never content.

- **From the server's own records** (no extra work for the app): every ownership change already goes into
  `commitment_events`; each row now also records the owner it left, whether both partners know who has it (volunteered,
  or assigned and Got it) and, for edits, which fields changed (names only). Ownership coverage, Got it times, handoffs,
  Needs action, load share, invites, forwarding, AI accuracy and calendars all come from there.
- **From the phone** (`src/telemetry/`): opening the app (and whether notifications are allowed), which tab, the
  List / Week switch, Got it and where it was tapped, tapped notifications, clash warnings and the choice made, invites
  shared, forwarding address copied, calendar connect results, free/busy check speed. The server keeps an event only if
  it is in `analytics.event_catalog` and every property is a true/false, a number or a short lowercase word, so a title,
  note, place, name or email address can't be stored even by mistake.
- **Screens and time** (`src/telemetry/screens.ts`): every screen shown (Upcoming, Needs action, You, item details,
  Add, Edit, Can't do it) and the seconds spent on it, recorded on leaving. A stay is capped at 10 minutes; time after
  coming back from the background adds to the stay without counting as another visit.
- **Switch:** You > Privacy > Share usage data (on by default). Off stops tracking from the phone and the server drops
  that person's events. Demo mode never sends anything.

**See the numbers:** Supabase > SQL Editor, then run one of:

| Query | What it shows |
| --- | --- |
| `select * from analytics.summary;` | Plain answers: setup drop-off, forwarding, calendars, how often, one-person households, share of the load |
| `select * from analytics.households;` | One row per household: setup stage, who uses it, planning and ownership share, forwarding, calendars |
| `select * from analytics.scorecard;` | Each PRD metric with its placeholder target and whether there's enough data yet |
| `select * from analytics.north_star;` | Weekly covered couples, week by week |
| `select * from analytics.screen_summary;` | Each screen: how many people use it, visits, total and typical time |
| `select * from analytics.screen_usage;` | The same for each person (partner A made the space, B was invited) |

Leave your own test spaces out: `insert into analytics.excluded_spaces (space_id, note) values ('<space id>', 'my phone');`

Not covered by tracking: the week 0/4/8 surveys (H2, self-reported drops, satisfaction) run outside the app, and the
sign-in funnel before an account exists (summary shows people who signed in but never made or joined a space). The PRD
has no A/B split in the MVP: AI email forwarding is on for everyone.

## Delete account

You > **Delete account** (at the bottom) opens a confirmation that says what will happen; **Delete my account**
does it. Apple requires this for the App Store (guideline 5.1.1(v)).

What happens (`supabase/migrations/20261212000000_delete_account.sql`, `supabase/functions/delete-account/`):

- **Partner never joined:** the whole space and everything in it is deleted.
- **Partner stays:** they keep the shared list. Anything still coming up that the leaver had becomes Not decided, so
  it shows in the partner's Needs action. The leaver's handoff requests, and the partner's requests to the leaver,
  are cleared. Items the leaver added stay (they're the household's); past and done items stay as history, with the
  leaver's first name on them. The leaver's slot is empty again, so the partner can send a new invite link.
- **The partner is told** once: "Daniel deleted their TeamHome account", by push and also by email (unless their
  email updates are Off). It never counts toward the daily limit and waits for quiet hours like everything else.
- **Deleted:** the sign-in, notification settings and phones, the forwarding address, known senders and forwarded
  emails, the calendar connection (Google access is revoked and the TeamHome calendar removed; on iPhone the phone
  removes its TeamHome calendar), busy times, and their usage data. One row with no person in it goes to
  `analytics.account_deletions` (when, whether the partner stayed, days in the space).
- **Sign in with Apple** is revoked: the phone asks Apple once more (Face ID) and the server uses that to revoke
  TeamHome's access. Google sign-in leaves nothing to revoke on our side (Supabase doesn't keep the Google token);
  people can remove TeamHome at myaccount.google.com > Security > Third-party connections.

Setup:

1. Supabase > SQL Editor: paste and run `supabase/migrations/20261212000000_delete_account.sql`.
2. `supabase functions deploy delete-account` (keeps the normal sign-in check, so no `--no-verify-jwt`).
3. For Apple revocation (once Sign in with Apple is live): Apple Developer > Certificates, IDs & Profiles > Keys > +,
   tick **Sign in with Apple**, Configure > App ID `app.teamhome`, Register, then **Download** the `.p8` file (Apple
   lets you download it only once). Then add three secrets in the Supabase dashboard, Edge Functions > Secrets (see
   [Keeping secrets out of sight](#keeping-secrets-out-of-sight)): `APPLE_TEAM_ID` (your Team ID, shown under
   Membership), `APPLE_KEY_ID` (the key's ID), and `APPLE_PRIVATE_KEY` (open the `.p8` file in TextEdit, copy
   everything in it, and paste it into Value).
   Without these the account is still deleted; only the Apple revocation is skipped (logged in the function's logs).

## Not in this first cut

Repeating items and AI for share-sheet capture.
