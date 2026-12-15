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

## Website (homepage, privacy policy, terms)

`docs/` holds a plain HTML site: `index.html` (homepage), `privacy.html` and `terms.html`. GitHub Pages serves it
for free at `https://sumitchharia-ship-it.github.io/SharedCommitments/` (repo Settings > Pages > Deploy from a branch >
`main`, folder `/docs`). These are the links on the Google OAuth consent screen. Keep `privacy.html` in step with what
the code collects and shares: a change to data, providers or Google scopes needs a change there too. The legal text is
a draft, not legal advice.

## Run on the iPhone simulator without a paid Apple account

```bash
TEAMHOME_SIMULATOR=1 npx expo run:ios
```

`app.config.js` leaves Sign in with Apple out of this build only. Its entitlement makes Expo require a code signing
certificate even for the simulator, and it needs the paid Apple Developer account anyway. Continue with Google and email
codes still work. The `ios/` folder keeps whichever way it was made, so delete it (`rm -rf ios`) whenever you switch between a simulator build and a normal local build. The sign-in screen hides the Apple button in this build.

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
3. Deploy the function:
   ```bash
   supabase functions deploy deliver-notifications --no-verify-jwt
   ```
4. Add its secrets in the dashboard (see [Keeping secrets out of sight](#keeping-secrets-out-of-sight)):
   `RESEND_API_KEY`, `EMAIL_FROM` (e.g. `TeamHome <hello@yourdomain>`), and optionally
   `EXPO_ACCESS_TOKEN` if push security is on for the Expo project.
5. Schedule it, and the other every-minute jobs, once: see
   [Every-minute jobs](#every-minute-jobs).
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
   add it as the inbound domain, and set the inbound webhook to the address this gives you in the
   Supabase SQL Editor (it makes the webhook password in Vault the first time; this is the only place
   it is ever shown, so paste it straight into Postmark and close the tab):
   ```sql
   select public.postmark_webhook_url('https://<project-ref>.supabase.co');
   ```
2. A Claude API key from [console.anthropic.com](https://console.anthropic.com). The PRD asks for a
   provider that keeps no data: ask Anthropic to turn on zero data retention for that organization.
3. Deploy, then add `ANTHROPIC_API_KEY` (and optionally `AI_MODEL`, default claude-opus-5-5) in the
   dashboard (see [Keeping secrets out of sight](#keeping-secrets-out-of-sight)):
   ```bash
   supabase functions deploy inbound-email --no-verify-jwt
   ```
4. Tell the app the inbound domain: `EXPO_PUBLIC_INBOUND_DOMAIN=in.yourdomain` in `.env` (no domain yet? see below).
5. The sweep (reads emails released by "Yes, it's mine" and any a stopped reader left) is one of the
   [Every-minute jobs](#every-minute-jobs).

**Testing without a domain (Postmark's shared address, Gemini)**

You can try forwarding before you own a domain:

- Postmark gives every server a free inbound address like `<hash>@inbound.postmarkapp.com`
  (Servers > your server > Default Inbound Stream > Setup instructions). Put it in `.env` as
  `EXPO_PUBLIC_INBOUND_ADDRESS=<hash>@inbound.postmarkapp.com`. The app then shows each person
  `<hash>+sumit-7k2fq9x3@inbound.postmarkapp.com`; the part after the plus says whose it is. Skip the
  MX record; the webhook is set the same way (step 1).
- To test with Gemini instead of Claude, add the function secrets `AI_PROVIDER=gemini` and
  `GEMINI_API_KEY` (from [Google AI Studio](https://aistudio.google.com/apikey)); optionally
  `GEMINI_MODEL` (default gemini-3.6-flash). Remove `AI_PROVIDER` (or set it to `claude`) to go back.
  **Made-up test emails only** (never real family mail, even your own): on Gemini's free tier Google may use what is sent to improve its
  products, which the PRD's zero-retention rule and the privacy policy (Anthropic only) don't allow
  for real family mail. Before real people use Gemini, use a paid (billing-on) project and update
  `docs/privacy.html`.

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
2. Deploy:
   ```bash
   supabase functions deploy calendar-google --no-verify-jwt
   supabase functions deploy calendar-busy
   supabase functions deploy calendar-sync --no-verify-jwt
   ```
3. Add `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET` and `CALENDAR_TOKEN_KEY` in the
   dashboard (see [Keeping secrets out of sight](#keeping-secrets-out-of-sight); it says how to make
   `CALENDAR_TOKEN_KEY` without ever seeing it).
4. `calendar-sync` is one of the [Every-minute jobs](#every-minute-jobs).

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

## Keeping secrets out of sight

No password or key is ever written in this repository, in a scheduled job, or typed on a command line
(where it would stay in the Terminal's history). Each one lives in one of two encrypted places:

| Secret | Where it lives | Who makes it |
| --- | --- | --- |
| Scheduler password (the every-minute jobs) | Supabase Vault, as `teamhome_cron_secret` | Made at random by `setup_teamhome_schedules` |
| Postmark webhook password | Supabase Vault, as `teamhome_inbound_secret` | Made at random by `postmark_webhook_url` |
| `RESEND_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_CALENDAR_CLIENT_SECRET`, `CALENDAR_TOKEN_KEY`, `EXPO_ACCESS_TOKEN` (and the Apple key, if set) | Edge Function secrets | You paste them in once |

Both are encrypted at rest, and the dashboard never shows an Edge Function secret's value again
after you save it. The app's `EXPO_PUBLIC_SUPABASE_ANON_KEY` is not a secret: it's meant to be in the
app, and the database rules decide what it can do.

The one exception: Postmark can only take its password inside the webhook address, so the address
is visible in Postmark's own settings, behind your Postmark sign-in.

**Add an Edge Function secret (click by click)**

1. Open [supabase.com/dashboard](https://supabase.com/dashboard) and click your project.
2. In the left sidebar, click **Edge Functions**, then **Secrets**.
3. Under **Add new secret**, type the name (e.g. `RESEND_API_KEY`) in **Name**, and paste the value
   in **Value**.
4. Click **Save**. The value is stored encrypted and only its fingerprint is shown from then on.
5. If a function is already running, redeploy it so it picks the secret up.

**Make `CALENDAR_TOKEN_KEY` without seeing it:** on your Mac, open **Terminal**, paste
`openssl rand -hex 32 | pbcopy` and press Return. Nothing is shown, but a new random key is now on
your clipboard. Paste it straight into **Value** in step 3 above. Keep this key: if it's lost or
changed, everyone has to connect Google Calendar again.

### Every-minute jobs

Notifications, the email sweep and Google Calendar sync each run every minute. Set all three up
once:

1. In the Supabase dashboard, click **Database** in the left sidebar, then **Extensions**. Search for
   `pg_cron` and switch it on, then do the same for `pg_net`.
2. Click **SQL Editor** in the left sidebar, then **New query**.
3. Paste this, with your project's address in place of `<project-ref>` (it's in
   **Project Settings > Data API**, under **Project URL**), and click **Run**:
   ```sql
   select public.setup_teamhome_schedules('https://<project-ref>.supabase.co');
   ```
   It answers with the three jobs it scheduled. It also makes the scheduler password at random and
   keeps it in Vault. The jobs only say where to find the password, so it never shows up in them
   (you can check under **Integrations > Cron**). Running it again is safe and keeps the same
   password.

**If you set things up before Dec 2026** (with `CRON_SECRET` or `INBOUND_SECRET`):

1. Run `setup_teamhome_schedules` as above. It replaces the three old jobs, which had the password
   written in them.
2. In **Edge Functions > Secrets**, delete `CRON_SECRET` and `INBOUND_SECRET`. They're no longer used.
3. Run `postmark_webhook_url` (in [Email forwarding](#email-forwarding-fr12)) and paste the new address
   into Postmark's inbound webhook setting. The old password stops working.
4. In **SQL Editor**, delete any saved queries that had the old password in them.

