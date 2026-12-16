# Loud push notifications everywhere + punch-in / punch-out alerts

**Date:** 2026-12-16
**Status:** Approved by founder, building
**Scope:** `wacrm-web` (admin portal), `wacrm-mobile` (Android/iOS app), Supabase (pg_cron pipeline)

---

## 1. Why

The founder asked: "when a mobile user punches in, does the admin get a notification?"
Answer: no — and the investigation found that **no notification has ever reached any
phone at all**, for any event. The scope then widened: *all* existing notifications
must become loud push notifications, on the phone and on the portal, and punch-in /
punch-out must be added as new events.

## 2. What was actually wrong (findings, 2026-12-16)

1. **Mobile push registration already exists** (corrected 2026-12-16 — an earlier
   reading of this missed `wacrm-mobile/lib/`, searching only `src/` and `app/`).
   `lib/notifications.ts` requests OS permission, fetches the Expo token and upserts
   `push_tokens`, and `lib/auth-context.tsx:244` calls `initNotifications()` on every
   profile read (login, session restore, foreground). Two Android channels exist:
   `default` (importance HIGH, `sound: 'default'`) and `alarms` (MAX). The SQL sender
   posts `channelId: 'default'`, so that path is wired end to end. **What is missing
   is loudness, not delivery.**
   *The Android trap this creates:* a notification channel's importance and sound are
   frozen when the channel is first created on a device; later edits to the same
   channel id are ignored by Android forever. The loud sound therefore requires a
   NEW channel id, and the payload must name it.

2. **The portal has no popup and no desktop notification.** `notification-bell.tsx`
   subscribes to Realtime and plays a quiet two-note Web Audio chime. There is no
   service worker, no `Notification` API use, no toast.
3. **The notification rules exist twice, and the copy a developer would edit is
   dead.** `src/lib/notifications/{catalog,generator,generator-core,dispatcher}.ts`
   duplicate the rules that live inside the SQL function
   `process_notification_outbox` (current definition of record:
   `20260919120000_notification_actor_fixes.sql`). Only the SQL copy runs, via
   pg_cron. The TypeScript copy is reached solely by `GET /api/notifications/cron`,
   and that path is **not in `vercel.json`'s `crons` list** — it has never been
   invoked. Adding an event to `catalog.ts` would do nothing, silently.
4. **No attendance event exists.** No trigger on `tracking_sessions`, no attendance
   entry in the event list, and automations cannot fire on it either
   (`AutomationEventType` is only customer/order/dispatch).
5. **`punch_alarm` is already built — as a local alarm, not a server alert**
   (corrected 2026-12-16). `schedulePunchAlarms()` in `lib/notifications.ts` schedules
   on-device notifications at the account's shift start/end times, reminding the REP to
   punch. It writes no `notifications` rows and involves no server. Unrelated to this
   work and left untouched.

## 3. Decisions (founder, 2026-12-16)

| Question | Decision |
|---|---|
| Portal reach | Alert must reach the admin whenever the portal is **open in any tab**, including a background tab (desktop notification then). Not building service-worker web push for a closed browser. |
| Which attendance events | **Both** punch-in and punch-out, both loud. |
| Punch recipients | **Every manager above the rep** via `get_reporting_chain()`, **plus all owners/admins**. Right-gated, so any level can be switched off. |
| Phone sound | **Bundled loud OZZO sound**, max channel importance, heads-up, vibration, plays once. |
| Portal popups | Stay until the cross is clicked. **3 visible**, the rest collapse into a `+N more` bar. |
| Everything else | The same loud treatment applies to **every existing category**, not only attendance. |

### Accepted limits

- **iPhone cannot be made to override silent mode.** Apple's Critical Alerts
  entitlement is granted only to medical/safety apps. iOS gets a normal
  notification sound; Android gets the loud insistent one.
- **Browser closed = no alert.** By decision, not by accident.
- **One "Allow" click per browser** is unavoidable for desktop notifications.

## 4. Design

### 4.0 Repair first: one source of truth

Delete `src/lib/notifications/{catalog,generator,generator-core,dispatcher}.ts`,
`generator-core.test.ts` and `src/app/api/notifications/cron/route.ts`. The SQL
functions become the only definition. Nothing in production changes — that code has
never run. This removes the trap where editing the obvious file does nothing.

The `notification-bell.tsx` `ENTITY_ROUTE` map stays (it is live UI, not pipeline).

### 4.1 Punch-in / punch-out events

**Capture.** Two triggers on `tracking_sessions`, following the existing
`notif_emit_outbox` discipline (never raise, one INSERT, no recipient resolution):

- `AFTER INSERT` → `punch_in`, `occurred_at = NEW.started_at`
- `AFTER UPDATE OF ended_at` when `OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL`
  → `punch_out`, `occurred_at = NEW.ended_at`

Actor = `tracking_sessions.user_id` (auth space; `notif_resolve_profile` already
normalises either id space).

**Fan-out.** A new branch in `process_notification_outbox`:

- category `attendance`, right `receive_attendance_notifications`
- candidates = `get_reporting_chain(actor)` ∪ every `owner`/`admin` in the account,
  `status <> 'inactive'`; the actor is self-skipped by the existing loop guard
- entity `attendance` → portal `/location-tracking/attendance`, mobile
  `field/attendance`
- title `Punched in` / `Punched out`; body
  `<name> punched in at 9:42 AM` using the **account-local** time
  (`reports-and-dates-are-account-local` — format with the account timezone, not UTC)

**Stale guard.** A punch made offline can reach the server hours later. The
notification row is still created (it belongs in the bell and in the day's record),
but it is marked `data.stale = true` and **excluded from push** when
`now() - occurred_at > 30 minutes`. No admin gets rung at 11 PM for a 9 AM punch.
Implemented in `send_pending_push()`'s WHERE clause, not at generation time, so the
bell copy is unaffected.

### 4.2 Mobile: a louder channel (registration is already there)

Registration, permission handling and `push_tokens` upsert already work and are not
touched. What changes:

- **New channel `ozzo-alerts-v1`** in `configureChannels()`: `IMPORTANCE_MAX`, bundled
  sound `ozzo_alert.wav`, vibration `[0, 400, 250, 400]`, `lockscreenVisibility:
  public`. A new id is mandatory — Android freezes a channel's sound and importance at
  creation, so raising `default` from HIGH would change nothing on any existing phone.
  The id carries `-v1` so a future change of sound can ship as `-v2`.
- **`send_pending_push()` payload** switches `channelId` from `'default'` to
  `'ozzo-alerts-v1'` and `sound` from `'default'` to `'ozzo_alert.wav'`.
- **`app.json`**: the `expo-notifications` plugin gains `sounds: ['./assets/sounds/
  ozzo_alert.wav']` plus notification `icon` and `color`, so the file is bundled
  natively.
- **Logout** removes this device's `push_tokens` row, so a shared handset stops ringing
  for the previous user. (Not currently done — `signOut` leaves the token behind.)
- The old `default` channel stays defined, for phones that received a notification
  before this release.
- `lib/notification-routes.ts` gains `attendance: '/field/attendance'`, or tapping a
  punch alert on the phone opens the notification centre and stops there.
- Needs a fresh APK/IPA: a bundled sound and a channel are native.

### 4.3 Portal: one Realtime channel, a dismissible alert stack, a desktop ping

- `src/components/layout/notification-stream.tsx` (new): a provider owning **one**
  `notifications` Realtime subscription plus the fetch/mark-read helpers. The bell
  and the alert stack both consume it. Today the bell opens its own channel; adding
  a second subscriber without this would double every alert.
- `src/components/layout/alert-stack.tsx` (new): fixed bottom-right. Each alert
  shows title, body, relative time, and a cross. **Nothing auto-closes.** Three
  visible; the remainder collapse into a `+N more alerts` bar that expands or clears
  in one click. Clicking an alert marks it read and routes to the entity, reusing
  `ENTITY_ROUTE`.
- **Sound:** the two-note chime is replaced by three rapid rising double-pulses,
  still synthesised with the Web Audio API rather than loaded from a file — no asset
  to 404, no codec to disagree about, and the pattern stays in code where it can be
  tuned. Peak gain 0.45 against the old 0.16. Browsers block audio before first
  interaction; by the time an alert arrives the admin has logged in, so this is safe
  in practice and silent-failing where it is not.
- **Desktop notification:** fired only when `document.hidden` (a visible popup plus
  an OS banner at the same time is noise). Permission is requested from a small
  "Turn on desktop alerts" control in the portal — never auto-prompted on load,
  which Chrome penalises. Dismissing the OS banner does not clear the in-portal
  alert; the cross is the single dismiss.

### 4.4 Rights, mute and defaults

- New category `attendance` + right `receive_attendance_notifications` in
  `permissions-registry.ts`, `permission-groups.ts`, the notification preferences
  panel, `api/provision-account` defaults and `lib/demo/tenant.ts`.
- Seeded **on** for any existing role that already receives team activity. NOT
  added to the base rep defaults in `api/provision-account` or `lib/demo/tenant.ts`,
  for the same reason team activity is not: a plain rep is never a candidate for an
  attendance alert, since recipients are the chain above the rep plus the admins.
  Owner/admin resolve all-true regardless.
- Every category keeps its own mute switch, so an admin can silence attendance alone
  and keep order/lead alerts loud. This is the pressure valve for 80 alerts a day.

## 5. Error handling

| Failure | Behaviour |
|---|---|
| No push token (never opened app, denied permission) | In-app bell only. Already how `send_pending_push` behaves. |
| Expo rejects a token (uninstalled app) | Token row pruned on `DeviceNotRegistered`; notification still in the bell. |
| Browser notification permission denied | In-portal alert box and sound still work; no OS banner. |
| Autoplay blocked | Silent fallback, popup still appears. |
| Punch synced hours late | Bell row yes, push no (30-minute stale guard). |
| Trigger raises | `EXCEPTION WHEN OTHERS THEN RAISE WARNING` — a punch is never blocked by a notification failure. |
| Outbox row fails 3× | `status='failed'`, existing behaviour. |

## 6. Testing

- **Postgres harness** (`tools/pgsql`): punch-in trigger emits exactly one outbox
  row; punch-out fires only on the NULL→value transition (not on every update);
  an area manager two levels up receives it; the rep does not receive their own; an
  inactive manager is skipped; a muted admin is skipped; a right-less role is
  skipped; re-running the worker does not duplicate.
- **Unit tests:** stale-guard boundary (29 vs 31 minutes), the 3-visible/collapse
  logic, account-local time formatting of the punch time.
- **Device test:** real punch-in on a real phone with a second phone and the portal
  watching, before this is called done.

## 7. Deploy

1. One SQL file for the founder to paste into Supabase
   (`docs/RUN-THIS-SQL-loud-push-notifications.md`) — triggers, worker branch,
   payload change, stale guard, right seed.
2. Web: push to `main`, Vercel deploys.
3. Mobile: new APK (and IPA) — push registration cannot be shipped over the air.
