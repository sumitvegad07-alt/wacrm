# OZZO Owner — private Android app for the founder

**Date:** 2026-12-16
**Status:** design approved in chat, section by section. Not yet planned, not yet built.
**Author:** Claude (Opus 5) with the founder.

---

## 1. What this is

A private Android app, for the founder only, that does the work he does today in
two places on a laptop:

- the **Partner portal** (`ozzo-partner`, Next.js, port 3300) — leads, customers,
  employees, invoices, accounting, proposals, renewals, forecast, activity.
- the **Admin portal** (`wacrm-web`, the `/admin` section) — companies, billing,
  users, revenue, health, audit, recovery, retention, announcements, sync,
  view-as.

It is **not** a new product, **not** for customers, and **not** published to any
app store. It is a tool for one person.

### Why

The founder is often away from a laptop. Today that means the work waits. The
cost is not evenly spread: a lead that arrives while he is out goes cold, and a
customer blocked by an expired plan stays blocked.

---

## 2. Decisions already made (2026-12-16, in chat)

| # | Decision | Chosen |
|---|---|---|
| 1 | Scope | All four areas: numbers, money, customers/companies, sales |
| 2 | Shape | **Installed Android app** (not a home-screen web app, not a section inside OZZO) |
| 3 | Platform | **Android only.** No iPhone build. No Apple account, no yearly fee |
| 4 | Alerts | Yes — new leads, money events, and things going wrong |
| 5 | First stage | **Today screen + alerts** |
| 6 | Starting point | **A. Fresh app, borrowed parts** — new app, copy only the plumbing from `wacrm-mobile`, write every screen new |
| 7 | Lock | Fingerprint on every open, auto sign-out when idle |
| 8 | Stage order | Today → Sales → Customers → Money |
| 9 | Offline | **Reads cached, writes not queued.** Stage 1 is honest, not clever |

Decision 2 was made after being told the rebuild cost. Decision 6 reduces that
cost materially, and decision 3 removes the Apple problem entirely.

### Why not the alternatives

- **Home-screen web app (PWA).** Cheapest and recommended at the time, but
  rejected. It also cannot do reliable background alerts on Android, which turned
  out to be a requirement (decision 4), so the rejection holds up.
- **A section inside the OZZO app.** Rejected: it would put cross-tenant admin
  code inside the app customers install. A single rights mistake would be a data
  leak, and every OZZO release would carry it.
- **Copy `wacrm-mobile` and delete the CRM.** Rejected: `ozzo-partner` was built
  that way and left a `COPIED-FROM.md` and code that drifts. A large app with most
  of it deleted hides dead wiring.

---

## 3. Non-goals

- No public URL, no sign-up page, no app store listing, no marketing.
- No second user. The app has exactly one account: the founder's.
- No iPhone build.
- No offline write queue in stages 1–4.
- No new business rules. The app surfaces rules that already exist; where the
  website refuses something, the phone refuses it the same way.
- No rewrite of any existing website screen. Additive changes only.

---

## 4. Architecture

```
Phone (ozzo-owner)              Vercel, Mumbai                 Supabase, Mumbai
┌──────────────────┐           ┌────────────────────┐         ┌──────────────┐
│ sign in once     │──────────────────────────────────────────▶│ auth         │
│ token in         │◀───────────────── access token ───────────│              │
│ SecureStore      │           │                    │          │              │
│                  │           │ /api/admin/*       │  service │ data, under  │
│ every screen     │  Bearer   │ /api/leads, etc.   │  role    │ RLS          │
│ calls a route    │──────────▶│                    │─────────▶│              │
│                  │◀──────────│ owner check FIRST  │◀─────────│              │
└──────────────────┘   JSON    └────────────────────┘          └──────────────┘
```

### The rule this preserves

Both portals already follow one pattern, deliberately:

> the screen calls a server route → the route verifies **who you are and what you
> may do**, using the caller's own RLS-scoped session → only then does it read
> with the service-role key.

`wacrm-web/src/lib/auth/superadmin.ts` says so in its header comment, and
`ozzo-partner/lib/auth/partner-service.ts` repeats the order and pins it with a
test. The owner app joins that pattern as a new *caller*. It does not get its own
copy of the rules, and **the service-role key never goes on the phone.**

This is also why the owner app cannot talk straight to Supabase the way
`wacrm-mobile` does. `wacrm-mobile` makes zero calls to any web API — every read
goes direct to PostgREST under RLS. That works for a single tenant's own rows and
cannot work here, because the admin screens read *across* tenants, which RLS is
built to prevent. Migration `20261016120000` took the `OR is_superadmin()` branch
back out of `profiles_select` precisely to stop that.

### What already exists and is reused unchanged

- Every `/api/admin/*` route in `wacrm-web` (33 route files across 18 areas).
- Every `/api/*` route in `ozzo-partner` (28 route files across 12 areas).
- `requireSuperadmin()`, `requireFounder()`, `serviceClient()` in `wacrm-web`.
- `getPartnerMe()`, `requirePartnerRight()` in `ozzo-partner`.
- The audit log: cross-tenant reads from the phone are recorded exactly as from
  the laptop.
- The whole notification and push pipeline (see section 7).

### What gets copied into the new app

From `wacrm-mobile`, plumbing only:

| Taken | Why |
|---|---|
| `lib/auth-context.tsx` pattern | session restore, sign-out ordering |
| `lib/supabase.ts` | client setup with SecureStore |
| `src/components/ui` | buttons, lists, inputs, sheets — proven on real phones |
| theme / dark mode | one less thing to design |
| `lib/notifications.ts` registration half | Expo token upsert, permission flow |
| `src/core/Result.ts`, `LoadingState.ts` | error and loading conventions |

**Not** taken: every CRM screen, the offline `SyncEngine`, routes, visits, punch,
dispatch, expenses, leaves, schemes, products, quotations.

Each copied file gets a one-line header naming the file it came from, so a later
reader knows where the original lives. This is a deliberate copy, not a shared
library: a shared library between a customer app and an owner app is one more way
for owner code to reach a customer's phone.

---

## 5. The one change to the existing websites

Today the owner check reads a browser cookie. It must also accept a phone token.

### `wacrm-web`

- `src/lib/supabase/server.ts` — `createClient()` gains a bearer fallback. If, and
  only if, there is **no Supabase auth cookie** on the request **and** the
  `Authorization` header begins with `Bearer `, it builds the client with that
  token instead of with cookies.
- `src/lib/auth/superadmin.ts` — `requireSuperadmin()` hands the token to
  `auth.getUser(token)` when the request carries one. **Its signature does not
  change**, so all 33 admin routes serve the phone with no edit at all.

  This corrects an earlier draft of this spec, which claimed the file needed no
  change. It does. `auth-js` `getUser()` called with no argument reads the
  session out of cookie storage; only `getUser(jwt)` validates a token against
  `/auth/v1/user`. Verified at
  `node_modules/@supabase/auth-js/dist/main/GoTrueClient.js:2528`.

The cookie branch is tried first and wins whenever a cookie is present, so every
website request behaves exactly as today.

### `ozzo-partner`

- `lib/supabase/server.ts` — `createServerSupabase()` gains the same fallback,
  written the same way.
- `lib/auth/partner.ts` — `getPartnerMe()` hands the token to
  `auth.getUser(token)` the same way. Signature unchanged, so every existing
  caller and every gated page is untouched.
- `middleware.ts` — unchanged. Its matcher already excludes `/api`, so phone
  requests reach the routes directly.

**Correction, 2026-12-16.** An earlier draft said `wacrm-web` has no middleware
at all. It has one: `src/proxy.ts` — Next.js 16 renamed `middleware` to `proxy`,
so a search for `middleware.ts` found nothing. Its matcher does **not** exclude
`/api`, so every admin request does pass through it.

It is still nothing to change, and that is worth stating precisely rather than
re-checking later:

- it redirects away from auth pages only when a user **is** signed in;
- it redirects to `/login` only for page paths in `protectedPaths`
  (`/dashboard`, `/follow-ups`, `/inbox`, `/contacts`, `/pipelines`,
  `/broadcasts`, `/automations`, `/settings`, `/admin`). `/api/admin/...`
  begins with `/api/`, so `startsWith('/admin')` is false for it;
- it returns 401 only for `/api/whatsapp/*` without a session, which Stage 1
  never calls.

So a bearer request to `/api/admin/*` falls through to the route. If a future
stage needs `/api/whatsapp/*` from the phone, that branch is the one to change,
and it must be changed to accept a bearer token rather than to drop the check.

### Tests, each seen to fail first

For both repos:

1. No `Authorization` header and no cookie → `401`.
2. `Authorization` present but malformed → `401`, and the cookie path is not
   silently used instead.
3. A valid token for a user who is **not** a superadmin → `403` from
   `requireSuperadmin`; for the partner portal, a user who is not portal staff →
   not found.
4. A valid token for the founder → allowed, and the row read matches what the
   cookie path returns for the same user.
5. A request carrying **both** a cookie and a bearer token → the cookie wins, and
   the identity used is the cookie's.

Test 5 is the one that matters most: it pins the precedence that keeps the
websites unchanged.

### How the choice is made, and why it is one pure function

Both repos get the same small file, `auth-mode.ts`, exporting one pure function:

```ts
export type AuthMode =
  | { mode: "cookie" }
  | { mode: "bearer"; token: string }
  | { mode: "none" };

export function chooseAuthMode(
  cookieNames: string[],
  authorizationHeader: string | null,
): AuthMode;
```

A Supabase auth cookie is any cookie named `sb-…-auth-token`, including a `.0`
or `.1` chunk of a split one. If one is present the answer is always `cookie`,
whatever the header says. Otherwise a header of exactly `Bearer <non-empty>`
gives `bearer`. Anything else gives `none`.

It is a pure function over two plain arrays of strings because both repos run
their tests in a `node` environment with no network and no Supabase service, so
this is the only shape of this logic that can be tested at all. The wiring
around it is then three lines per repo.

### Where a screen has no route yet

Some portal screens read the database inside the page (server components) rather
than through `/api`. For those, add a new **read-only** route under the same name
as the screen, calling the same guard then the same query. The existing page is
not moved, not rewritten, and not made to call the new route. Adding only.

Routes known to be needed and not to exist yet will be listed in the
implementation plan, not guessed at here.

---

## 6. Screens

Four bottom tabs plus search: **Today · Money · Customers · Sales**.

### Stage 1 — Today + alerts

One scrolling screen, worst news first. Pull down to refresh. Every card opens
the full list when tapped.

| Card | Shows | Source |
|---|---|---|
| Anything wrong | health failures, unusual cross-company reads, stuck or failed jobs | `src/lib/admin/health.ts`, `alerts.ts`, `digest.ts` |
| Money in | paid today, paid this month | partner accounting routes |
| Money out there | total outstanding, oldest overdue customer | accounting / outstanding |
| Renewals | expiring within 15 days | renewals route |
| New leads | arrived today, and how many are untouched | leads route |
| Today's follow-ups | due today, each tickable from the phone | activity route + `/api/activity/complete` |
| Companies | active, trialing, suspended | `/api/admin/companies`, `/api/admin/users?count=1` |

The 15-day window is not a new number: it is the existing expiry warning window.

Ticking a follow-up is the only write in stage 1, and it goes through the existing
`/api/activity/complete` route.

### Stage 2 — Sales

Add a lead in under ten seconds (name, phone, one note, and nothing else
required). See and tick follow-ups. Open a lead and see its timeline. Send an
existing proposal. Call and WhatsApp buttons on every lead.

### Stage 3 — Customers & companies

Search any client across both portals. Open a company: plan, limits, users,
custom features. Change a plan. Add or suspend a user. Reset a password. Switch a
custom feature on. Everything through existing `/api/admin/*` routes, which
already enforce founder-only where that matters.

### Stage 4 — Money

Outstanding list with one-tap call and WhatsApp. Record a payment. Mark a renewal
done. Create an invoice — last, because a full invoice form on a phone is the
single largest piece of work in the app.

### Offline stance

Reads are cached and shown with an explicit "as of 9:42 am" stamp, so a stale
figure can never be mistaken for a live one. Writes are **not** queued: a write
either reaches the server now or reports that it failed.

This is deliberate. `wacrm-mobile`'s sync engine is the hardest part of that app
and it once retried a write the server had already rejected. An owner app that
silently queues a plan change is worse than one that says "no signal, try again".
If offline writes are wanted later they get their own stage, with their own
tests, and this section gets rewritten.

---

## 7. Alerts

### What already exists

Nothing here is a new system. The database already has:

- `notifications` — the rows, with `recipient_user_id`, `title`, `body`, `data`,
  `pushed_at`.
- `push_tokens` — one row per device: `account_id`, `user_id`, `expo_token`,
  `platform`.
- `process_notification_outbox()` — turns events into notification rows.
- `send_pending_push()` — posts unpushed rows to the Expo push service via
  `pg_net`, then stamps `pushed_at`.
- `run_notifications_tick()` — runs both, scheduled by `pg_cron` **every minute**.

### The trap, and the fix

`send_pending_push()` joins `push_tokens` to `notifications` on `user_id` alone.
Two apps signed in as the same person therefore receive each other's alerts: every
OZZO alert for the founder would also fire on the owner app, and every owner alert
would fire inside OZZO.

**Fix:** add `app text NOT NULL DEFAULT 'ozzo-crm'` to `push_tokens`, with a CHECK
constraint allowing `'ozzo-crm'` and `'ozzo-owner'`. The owner app registers as
`'ozzo-owner'`. `notifications` gains `app text NOT NULL DEFAULT 'ozzo-crm'` the
same way, and `send_pending_push()` joins on `t.user_id = n.recipient_user_id AND
t.app = n.app`.

### The five questions, answered in the migration's own comments

1. **Second foreign key between these tables?** No. Two columns added, no new FK.
2. **Does a touched column appear in a `.select()` string?** `app` is new, so no
   existing select names it. Before writing the migration, grep **both** repos and
   `wacrm-mobile` for `push_tokens` and `notifications` selects and list what was
   found.
3. **New trigger, policy or constraint on a written table?** One CHECK constraint
   on each new column. Both columns have defaults, so inserts that do not name
   them still pass. The `push_tokens` RLS policy is unchanged — it checks
   ownership of the row, not its app.
4. **Can an existing row fail the new rule?** No. Every existing row takes the
   default `'ozzo-crm'`, which satisfies the CHECK.
5. **What happens to a tenant who has not configured this?** Nothing. Every OZZO
   phone in the field keeps its token, keeps its app value, and keeps receiving
   exactly the alerts it receives today.

A test must be seen to fail first: with the column added but the join not yet
filtered, an owner notification reaches an `ozzo-crm` token.

### The new rules

Added to the outbox generator, all targeting the founder's `profiles.id` only:

| Alert | Fires when |
|---|---|
| New lead | a website or portal lead is created with no owner |
| Payment received | a payment row is recorded |
| Invoice overdue | an invoice passes its due date unpaid |
| Renewal near | a company enters the 15-day expiry window |
| Something wrong | a health check fails, or the audit log flags an unusual cross-company read |

Each is silent when there is nothing to report, and each can be switched off from
the app's settings screen.

Every one of these five rules inserts its `notifications` row with
`app = 'ozzo-owner'`. The existing OZZO rules name no `app` at all and so keep
taking the `'ozzo-crm'` default. That is the whole separation: it works because
the old generator is not edited, only added to.

**Identity note.** The recipient is `profiles.id`. `partner_employees.id` is a
different id space and matching the wrong one silently matches nothing — the
mistake already recorded for the CRM's notifications. Every new rule states which
id space it is using.

---

## 8. Security

The phone will hold read access to every customer's data. Therefore:

- **Fingerprint on every open**, and again whenever the app has been in the
  background for more than two minutes. The session itself is signed out after
  thirty days without opening the app, so a forgotten phone in a drawer stops
  being a way in.
- **No service-role key on the phone, ever.** Reads across tenants happen on the
  server, after the owner check.
- **Audit unchanged.** Cross-tenant reads from the phone are recorded exactly as
  from the laptop, so the phone leaves the same paper trail.
- **Revoke from the app's settings**: one tap deletes this device's `push_tokens`
  row and signs the session out, for a lost phone. The same effect is available
  from Supabase if the phone is already gone.
- **Founder-only actions stay founder-only.** `requireFounder()` already guards
  granting superadmin; the phone does not widen it.
- The app is never listed in any store and has no sign-up screen. There is no
  second account to compromise.

---

## 9. Testing and the five gates

Every stage passes all five before it reaches the phone:

1. `npx tsc --noEmit`
2. `npx vitest run`
3. `npm run lint:ui`
4. `bash scripts/run-db-tests.sh`
5. Clicked through by hand, on a real phone, and what was checked is stated
   plainly — "tests pass" and "I opened it and it worked" are separate claims.

Every bug fixed during the build gets a test **seen to fail first**.

### The outstanding problem: there is no practice database

`.env.local` points at production Mumbai (`ltigfpywdbfilsagtpyd`), and the E2E
credentials belong to tenant 001288, which also lives in production. Stage 1 only
reads, so it is safe to build and test against live data.

**Before stage 2 writes anything from a phone, a practice database must exist.**
The founder still owes one decision:

- **(a) Docker Desktop + `supabase start`** — a free, offline, resettable local
  copy built from this repo's migrations. Two values change in `.env.local`. The
  right answer: a mistake cannot reach a customer. Docker is not installed yet.
- **(b) a second Supabase cloud project as staging** — no Docker, but a project to
  pay for and seed, and still a network away.

Until one exists, schema and rule changes are exercised on the local PostgreSQL
harness in `tools/pgsql`, which is genuinely isolated.

---

## 10. Getting the app onto the phone

The founder does not use a terminal, and will not be asked to.

1. The build runs in Expo's cloud (EAS) and produces a download link.
2. He opens the link on his phone, taps it, taps **Install**, and allows
   installing from Chrome once.
3. **After that, updates arrive by themselves.** `expo-updates` is already proven
   in `wacrm-mobile`; the owner app ships with it from day one. A new file is only
   needed by hand when something native changes.

If the build needs a credential, it is obtained as a value or file copied from a
web page, never as a prompt in a terminal.

The new app needs its own EAS project id and its own FCM credentials. It must
**not** reuse `wacrm-mobile`'s project id `c34252dc-4d3c-4384-90c8-2053ed9ec527`,
because push tokens are issued per project and sharing one would undo the
separation section 7 builds.

---

## 11. Where the code lives

- New app: `C:\Wacrm\ozzo-owner`, its own git repository, pushed directly to
  `main` like the others.
- Changes to `wacrm-web` and `ozzo-partner` are small and additive, and ship in
  their own commits, before the app that depends on them.
- Fixes apply to all tenants, as always: the `push_tokens` migration touches every
  tenant's rows and is written so that nothing changes for any of them.

---

## 12. What the implementation plan covers

**Stage 1 only**, plus the two prerequisites it depends on: the bearer-token
change of section 5, and the `push_tokens` / `notifications` migration of
section 7. Those two ship first, in their own commits, to `wacrm-web` and
`ozzo-partner`.

Stages 2, 3 and 4 are described here so the shape of the app is agreed and the
foundations are not built too small. Each gets its own plan when it is reached,
and stage 2 does not start before the practice-database decision in section 9 is
made.

## 13. Definition of done, per stage

A stage is done when:

- it passes all five gates;
- the founder has it installed on his phone and has used it;
- nothing in `wacrm-web`, `ozzo-partner` or `wacrm-mobile` behaves differently
  from before, and a test proves the parts most at risk;
- what was verified, and what was not, is written down.
