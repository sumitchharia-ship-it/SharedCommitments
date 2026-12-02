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
   (or paste `supabase/migrations/*.sql` into the SQL editor).
3. Auth → Providers → Email: turn on email sign-in. Auth → Email templates → Magic Link:
   include `{{ .Token }}` so the email carries the 6-digit code.
4. Copy `.env.example` to `.env` and fill in the project URL and anon key.
5. `npm start`. You'll see sign-in, then "Start your shared space" or "Got an invite code?".

## How it fits together

| Where | What |
| --- | --- |
| `supabase/migrations/` | Tables, row level security and the ownership state machine as Postgres functions (`create_commitment`, `set_owner`, `got_it`, `cant_do_it`, `request_handoff`, `accept_handoff`, …). Clients can read their own space but never write tables directly. |
| `src/domain/rules.ts` | Pure rules the app uses to decide what to show: states, Got it, Needs action, clashes, what each person can do. |
| `src/domain/engine.ts` | The same state machine in memory. Powers demo mode. |
| `src/data/` | `SupabaseBackend` (real) and `DemoBackend` (in-memory) behind one interface. |
| `src/app/` | Screens (Expo Router): Upcoming / Needs action / You tabs, Add sheet, commitment detail, Can't do it sheet. |
| `tests/` | `ownership.test.ts` runs every scenario against **both** the in-memory engine and the real migration (in PGlite), so the two can't drift. `database.test.ts` covers joining and row level security. |

```bash
npm test           # 70 tests, about 1 minute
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

## Not in this first cut

Push and email delivery (notices are queued in `notification_outbox` for a
worker), the weekly review (FR6, P1; the Week view links to Needs action until then), search on Upcoming (P1), Apple / Google sign-in and deep-link invites, share-sheet
capture, repeating items, own-calendar connect (FR13) and AI email capture (FR12).
