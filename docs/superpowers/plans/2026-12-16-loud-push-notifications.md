# Loud Push Notifications Everywhere + Punch Alerts — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every OZZO notification becomes a loud, heads-up push on the phone and a dismissible popup on the admin portal, and punch-in / punch-out become notification events reaching every manager above the rep plus all admins.

**Architecture:** The pipeline already exists and runs entirely in Postgres: triggers write `notification_outbox`, `process_notification_outbox()` fans out `notifications` rows every minute via pg_cron, `send_pending_push()` posts to the Expo push API. This plan adds two events to that pipeline, raises the Android channel to a loud one, and builds the portal's missing visible surface on top of the Realtime feed the bell already consumes.

**Tech Stack:** PostgreSQL 17 + pg_cron + pg_net, Supabase RLS, Next.js 15 / React 19 (portal), Expo / React Native (mobile), Vitest, local Postgres harness (`scripts/run-db-tests.sh`).

**Spec:** `docs/superpowers/specs/2026-12-16-loud-push-notifications-design.md`

## Global Constraints

- Fixes apply to **all tenants**; no per-account feature flag for this work.
- Push directly to `main`; no branches, no PRs.
- Migrations are applied **by hand** by the founder — every DB change also lands in `docs/RUN-THIS-SQL-loud-push-notifications.md`, and the migration file must be re-runnable (`CREATE OR REPLACE`, `DROP TRIGGER IF EXISTS`).
- `process_notification_outbox()` is **patched in place**: a new migration re-states the whole function verbatim and becomes the definition of record, exactly as `20260919120000_notification_actor_fixes.sql` did.
- Recipient key is `profiles.id` everywhere; raw ids from a snapshot go through `notif_resolve_profile()` because actor columns mix `profiles.id` and auth `user_id`.
- A notification failure must NEVER block a punch: every trigger body is wrapped `EXCEPTION WHEN OTHERS THEN RAISE WARNING`.
- Android channel ids are immutable once created on a device — never edit an existing channel to change sound or importance; create a new versioned id.
- Dates and times shown to a user are **account-local**, never UTC.
- Harness runs need their own port and data dir: `PGPORT=544xx PGDATA_DIR=<scratch>/pgtest-<n> bash scripts/run-db-tests.sh`.

---

### Task 1: Delete the dead duplicate TypeScript pipeline

The rules live twice; only the SQL copy runs. `/api/notifications/cron` is not in `vercel.json`'s `crons`, so the TypeScript generator has never executed. Leaving it invites a future edit that silently does nothing.

**Files:**
- Delete: `src/lib/notifications/catalog.ts`, `generator.ts`, `generator-core.ts`, `generator-core.test.ts`, `dispatcher.ts`
- Delete: `src/app/api/notifications/cron/route.ts`
- Verify untouched: `src/components/layout/notification-bell.tsx` (live UI), `src/components/settings/notification-preferences-panel.tsx`

- [ ] **Step 1: Prove nothing else imports them**

```bash
grep -rn "lib/notifications/\(catalog\|generator\|dispatcher\)" src --include=*.ts --include=*.tsx
grep -rn "notifications/cron" src vercel.json
```

Expected: only matches inside the files being deleted. `vercel.json` has no match. If anything else imports them, STOP and report.

- [ ] **Step 2: Delete**

```bash
git rm src/lib/notifications/catalog.ts src/lib/notifications/generator.ts \
       src/lib/notifications/generator-core.ts src/lib/notifications/generator-core.test.ts \
       src/lib/notifications/dispatcher.ts
git rm src/app/api/notifications/cron/route.ts
```

- [ ] **Step 3: Typecheck and test**

Run: `npm run typecheck && npm test`
Expected: PASS. (`generator-core.test.ts` disappears with its subject; the suite total drops.)

- [ ] **Step 4: Commit**

```bash
git commit -m "The notification rules existed twice and the live copy was not the obvious one"
```

---

### Task 2: Punch-in / punch-out events in the database

**Files:**
- Create: `supabase/migrations/20261216120000_punch_notifications_and_loud_push.sql`
- Create: `supabase/tests/96_punch_notifications.sql`
- Modify: `scripts/run-db-tests.sh:101` (add `96_punch_notifications` to the hardcoded `for f in` list — a new file not in that list is silently never run)

**Interfaces:**
- Consumes: `notif_emit_outbox(account_id, event_type, record_id, snapshot, actor, occurred_at)`, `notif_resolve_profile(account, raw_text)`, `notif_has_right(profile, right)`, `notif_is_muted(profile, category)`, `get_reporting_chain(employee_id) RETURNS uuid[]`
- Produces: event types `punch_in` / `punch_out`, category `attendance`, right `receive_attendance_notifications`, `notifications.data = {entity:'attendance', id:<session id>, stale:<bool>}`

- [ ] **Step 1: Write the failing harness scenario**

Create `supabase/tests/96_punch_notifications.sql`. Establish its own state (files inherit each other's end state). Wrap any `auth.users` insert in `ALTER TABLE auth.users DISABLE TRIGGER on_auth_user_created;` … `ENABLE`, or `00_fixture.sql`'s re-enabled trigger provisions a whole tenant and the file aborts silently.

```sql
-- 96_punch_notifications.sql — punch-in/out reach the whole chain above the rep.
--
-- Establishes its own state: 00_fixture.sql gives Tenant A an admin (Admin A) and
-- one agent, but no reporting chain. We add a Team Leader and an Area Manager and
-- make Agent A report upward through them.
--
-- auth.users inserts MUST sit inside DISABLE/ENABLE TRIGGER on_auth_user_created —
-- the fixture re-enables that trigger on its last line, and it provisions a whole
-- tenant per new login, which collides with idx_accounts_one_per_owner and silently
-- aborts the rest of this file.

-- clean up a previous run, by owner_user_id as well as by id
DELETE FROM notifications       WHERE account_id = 'aaaa0000-0000-0000-0000-000000000001';
DELETE FROM notification_outbox WHERE account_id = 'aaaa0000-0000-0000-0000-000000000001';
DELETE FROM notification_preferences WHERE account_id = 'aaaa0000-0000-0000-0000-000000000001';
DELETE FROM tracking_sessions   WHERE account_id = 'aaaa0000-0000-0000-0000-000000000001';
DELETE FROM profiles WHERE id IN ('aaaa1111-0000-0000-0000-00000000000b','aaaa1111-0000-0000-0000-00000000000c');
DELETE FROM auth.users WHERE id IN ('11110000-0000-0000-0000-00000000000b','11110000-0000-0000-0000-00000000000c');

ALTER TABLE auth.users DISABLE TRIGGER on_auth_user_created;
INSERT INTO auth.users(id, email) VALUES
 ('11110000-0000-0000-0000-00000000000b','tl-a@test.local'),
 ('11110000-0000-0000-0000-00000000000c','am-a@test.local');
ALTER TABLE auth.users ENABLE TRIGGER on_auth_user_created;

INSERT INTO profiles(id, user_id, full_name, email, account_id, account_role) VALUES
 ('aaaa1111-0000-0000-0000-00000000000b','11110000-0000-0000-0000-00000000000b','TL A','tl-a@test.local','aaaa0000-0000-0000-0000-000000000001','agent'),
 ('aaaa1111-0000-0000-0000-00000000000c','11110000-0000-0000-0000-00000000000c','AM A','am-a@test.local','aaaa0000-0000-0000-0000-000000000001','agent');

-- rep -> TL -> AM
UPDATE profiles SET manager_id = 'aaaa1111-0000-0000-0000-00000000000b'
 WHERE id = 'aaaa1111-0000-0000-0000-000000000002';
UPDATE profiles SET manager_id = 'aaaa1111-0000-0000-0000-00000000000c'
 WHERE id = 'aaaa1111-0000-0000-0000-00000000000b';

-- TL and AM are plain agents, so they need the right explicitly; Admin A is all-true.
INSERT INTO employee_roles(id, account_id, name, permissions) VALUES
 ('eeee1111-0000-0000-0000-00000000000d','aaaa0000-0000-0000-0000-000000000001','Manager',
  '{"receive_attendance_notifications": true}'::jsonb)
ON CONFLICT (id) DO UPDATE SET permissions = EXCLUDED.permissions;
UPDATE profiles SET employee_role_id = 'eeee1111-0000-0000-0000-00000000000d'
 WHERE id IN ('aaaa1111-0000-0000-0000-00000000000b','aaaa1111-0000-0000-0000-00000000000c');

-- P1: a punch-in emits exactly one outbox row
INSERT INTO tracking_sessions (account_id, user_id, started_at, device_id, policy_version)
VALUES ('aaaa0000-0000-0000-0000-000000000001','11110000-0000-0000-0000-000000000002',
        now(), 'test-device-96', 'v1');
SELECT qa('P1 punch_in emits one outbox row',
  (SELECT count(*) FROM notification_outbox
    WHERE event_type = 'punch_in'
      AND account_id = 'aaaa0000-0000-0000-0000-000000000001') = 1);

-- P2-P4: the worker fans it out up the chain, never back to the rep.
-- Call the worker in its OWN statement before asserting: under READ COMMITTED a
-- single SELECT that both calls it and counts rows counts the pre-call snapshot.
SELECT process_notification_outbox();
SELECT qa('P2 team leader notified',
  EXISTS (SELECT 1 FROM notifications
           WHERE event_type = 'punch_in'
             AND recipient_user_id = 'aaaa1111-0000-0000-0000-00000000000b'));
SELECT qa('P3 area manager two levels up notified',
  EXISTS (SELECT 1 FROM notifications
           WHERE event_type = 'punch_in'
             AND recipient_user_id = 'aaaa1111-0000-0000-0000-00000000000c'));
SELECT qa('P4 rep is not notified of their own punch',
  NOT EXISTS (SELECT 1 FROM notifications
               WHERE event_type = 'punch_in'
                 AND recipient_user_id = 'aaaa1111-0000-0000-0000-000000000002'));
SELECT qa('P5 the account admin is notified',
  EXISTS (SELECT 1 FROM notifications
           WHERE event_type = 'punch_in'
             AND recipient_user_id = 'aaaa1111-0000-0000-0000-000000000001'));

-- P6: the body carries the punch time in the account's own timezone
SELECT qa('P6 body names the rep and a time',
  (SELECT body FROM notifications
    WHERE event_type = 'punch_in'
      AND recipient_user_id = 'aaaa1111-0000-0000-0000-00000000000b' LIMIT 1)
  LIKE 'Agent A punched in at %');

-- P7: punch-out fires only on the NULL -> value transition
UPDATE tracking_sessions SET ended_at = now()
 WHERE account_id = 'aaaa0000-0000-0000-0000-000000000001';
UPDATE tracking_sessions SET ended_at = now()
 WHERE account_id = 'aaaa0000-0000-0000-0000-000000000001';   -- second write
SELECT qa('P7 punch_out emitted once, not on every update',
  (SELECT count(*) FROM notification_outbox
    WHERE event_type = 'punch_out'
      AND account_id = 'aaaa0000-0000-0000-0000-000000000001') = 1);

-- P8: a muted recipient is skipped
DELETE FROM notifications WHERE account_id = 'aaaa0000-0000-0000-0000-000000000001';
INSERT INTO notification_preferences(account_id, user_id, category, muted) VALUES
 ('aaaa0000-0000-0000-0000-000000000001','aaaa1111-0000-0000-0000-00000000000b','attendance',true)
ON CONFLICT (user_id, category) DO UPDATE SET muted = true;
SELECT process_notification_outbox();
SELECT qa('P8 a muted team leader gets nothing',
  NOT EXISTS (SELECT 1 FROM notifications
               WHERE event_type = 'punch_out'
                 AND recipient_user_id = 'aaaa1111-0000-0000-0000-00000000000b'));
SELECT qa('P9 muting one person does not silence the others',
  EXISTS (SELECT 1 FROM notifications
           WHERE event_type = 'punch_out'
             AND recipient_user_id = 'aaaa1111-0000-0000-0000-00000000000c'));

-- P10: an inactive manager is skipped
UPDATE profiles SET status = 'inactive' WHERE id = 'aaaa1111-0000-0000-0000-00000000000c';
DELETE FROM notifications WHERE account_id = 'aaaa0000-0000-0000-0000-000000000001';
UPDATE notification_outbox SET status = 'pending', processed_at = NULL
 WHERE account_id = 'aaaa0000-0000-0000-0000-000000000001';
SELECT process_notification_outbox();
SELECT qa('P10 an inactive area manager is skipped',
  NOT EXISTS (SELECT 1 FROM notifications
               WHERE recipient_user_id = 'aaaa1111-0000-0000-0000-00000000000c'));
UPDATE profiles SET status = 'active' WHERE id = 'aaaa1111-0000-0000-0000-00000000000c';

-- P11: re-running the worker never duplicates
SELECT count(*) AS before_rerun FROM notifications
 WHERE account_id = 'aaaa0000-0000-0000-0000-000000000001' \gset
SELECT process_notification_outbox();
SELECT qa('P11 re-processing creates no duplicates',
  (SELECT count(*) FROM notifications
    WHERE account_id = 'aaaa0000-0000-0000-0000-000000000001') = :before_rerun);
```

Every assertion is a **top-level `SELECT qa(...)`** — a `PERFORM qa(...)` inside a DO block is not counted by the runner's truncation guard, so a file that aborts half way reports nothing at all. `\gset` must come before any `SET ROLE`.

- [ ] **Step 2: Add the file to the runner and run it to watch it fail**

Edit `scripts/run-db-tests.sh:101`, appending ` 96_punch_notifications` to the `for f in` list. Never edit that script while a run is in flight.

Run: `PGPORT=54411 PGDATA_DIR="$SCRATCH/pgtest-96" bash scripts/run-db-tests.sh`
Expected: FAIL — P1 reports 0 outbox rows (no trigger exists yet). ~47 migration errors are expected noise; watch for a jump, not the count.

- [ ] **Step 3: Write the migration**

`supabase/migrations/20261216120000_punch_notifications_and_loud_push.sql`:

```sql
-- Punch-in / punch-out notifications + a loud Android channel.
--
-- process_notification_outbox is RE-STATED IN FULL below (the pattern set by
-- 20260919120000): this file becomes the definition of record. The only changes
-- are the new `punch_in`/`punch_out` branch, the attendance entity/title/body
-- arms, and the `stale` flag in data.

-- 1. Capture ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION notif_punch_in() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  BEGIN PERFORM notif_emit_outbox(NEW.account_id, 'punch_in', NEW.id, to_jsonb(NEW),
    NEW.user_id, NEW.started_at);
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'notif punch_in % : %', NEW.id, SQLERRM; END;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_notif_punch_in ON tracking_sessions;
CREATE TRIGGER trg_notif_punch_in AFTER INSERT ON tracking_sessions
  FOR EACH ROW EXECUTE FUNCTION notif_punch_in();

CREATE OR REPLACE FUNCTION notif_punch_out() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  BEGIN PERFORM notif_emit_outbox(NEW.account_id, 'punch_out', NEW.id, to_jsonb(NEW),
    NEW.user_id, NEW.ended_at);
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'notif punch_out % : %', NEW.id, SQLERRM; END;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_notif_punch_out ON tracking_sessions;
CREATE TRIGGER trg_notif_punch_out AFTER UPDATE OF ended_at ON tracking_sessions
  FOR EACH ROW WHEN (OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL)
  EXECUTE FUNCTION notif_punch_out();
```

Then the re-stated worker. The new branch, placed before the final `ELSE`:

```sql
      ELSIF ev.event_type IN ('punch_in','punch_out') THEN
        v_category := 'attendance'; v_right := 'receive_attendance_notifications';
        v_actor := notif_resolve_profile(ev.account_id, s->>'user_id');
        SELECT array_agg(pid) INTO v_cands FROM (
          SELECT unnest(get_reporting_chain(v_actor)) AS pid
          UNION
          SELECT p.id FROM profiles p
          WHERE p.account_id = ev.account_id
            AND p.account_role IN ('owner','admin') AND p.status <> 'inactive'
        ) q;
```

The entity, title and body arms gain:

```sql
        WHEN 'punch_in' THEN 'attendance' WHEN 'punch_out' THEN 'attendance'
        -- title
        WHEN 'punch_in' THEN 'Punched in' WHEN 'punch_out' THEN 'Punched out'
        -- body (account-local time; account_timezone() already exists for reports)
        WHEN 'punch_in' THEN v_who || ' punched in at ' ||
          to_char((COALESCE((s->>'started_at')::timestamptz, ev.occurred_at)
                   AT TIME ZONE account_timezone(ev.account_id)), 'HH12:MI AM')
        WHEN 'punch_out' THEN v_who || ' punched out at ' ||
          to_char((COALESCE((s->>'ended_at')::timestamptz, ev.occurred_at)
                   AT TIME ZONE account_timezone(ev.account_id)), 'HH12:MI AM')
```

`account_timezone(uuid)` already exists (`20261031120000_dashboard_aggregate_rpcs.sql:69`)
and falls back to `Asia/Kolkata`; call it, do not re-create it.

The INSERT's `data` gains the stale marker:

```sql
          jsonb_build_object('entity', v_entity, 'id', ev.record_id,
                             'stale', (now() - ev.occurred_at) > interval '30 minutes')
```

- [ ] **Step 4: Run the harness until green**

Run: `PGPORT=54412 PGDATA_DIR="$SCRATCH/pgtest-96b" bash scripts/run-db-tests.sh`
Expected: all scenarios pass, no TRUNCATED line, error count still ~47.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261216120000_punch_notifications_and_loud_push.sql \
        supabase/tests/96_punch_notifications.sql scripts/run-db-tests.sh
git commit -m "A punch-in told nobody"
```

---

### Task 3: Stale guard + loud channel in the push sender

A punch made with no signal can land hours later. The bell copy belongs in the day's record; the 11 PM ring does not.

**Files:**
- Modify: the same migration from Task 2 (append; it is not yet deployed)
- Modify: `supabase/tests/96_punch_notifications.sql` (append S1/S2)

**Interfaces:**
- Consumes: `notifications.data->>'stale'` written in Task 2
- Produces: `send_pending_push()` posting `channelId: 'ozzo-alerts-v1'`, `sound: 'ozzo_alert.wav'`

- [ ] **Step 1: Write the failing assertions**

Append to `96_punch_notifications.sql`:

```sql
-- S1: a punch that reached the server late is marked stale
INSERT INTO notification_outbox (account_id, event_type, record_id, record_snapshot, actor_user_id, occurred_at)
VALUES (:'acct','punch_in', gen_random_uuid(),
        jsonb_build_object('user_id', :'rep_uid', 'started_at', (now() - interval '5 hours')),
        :'rep_uid', now() - interval '5 hours');
SELECT process_notification_outbox();
SELECT qa('S1 a 5-hour-old punch is marked stale',
  EXISTS (SELECT 1 FROM notifications WHERE event_type='punch_in' AND data->>'stale' = 'true'));

-- S2: the sender skips stale rows but still stamps them, so they are not retried forever
SELECT send_pending_push();
SELECT qa('S2 stale rows are stamped, not left pending',
  NOT EXISTS (SELECT 1 FROM notifications WHERE pushed_at IS NULL));
```

- [ ] **Step 2: Run to verify failure**

Run: `PGPORT=54413 PGDATA_DIR="$SCRATCH/pgtest-96c" bash scripts/run-db-tests.sh`
Expected: S1 FAIL (no stale key yet if Task 2's data change is not in), S2 FAIL.

- [ ] **Step 3: Re-state `send_pending_push()` in the migration**

```sql
CREATE OR REPLACE FUNCTION send_pending_push()
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, net AS $$
DECLARE
  v_msgs  jsonb;
  v_count int := 0;
BEGIN
  SELECT jsonb_agg(jsonb_build_object(
           'to', t.expo_token,
           'title', n.title,
           'body', COALESCE(n.body, ''),
           'sound', 'ozzo_alert.wav',
           'channelId', 'ozzo-alerts-v1',
           'priority', 'high',
           'data', n.data
         )),
         count(*)
    INTO v_msgs, v_count
  FROM notifications n
  JOIN push_tokens t ON t.user_id = n.recipient_user_id
  WHERE n.pushed_at IS NULL
    AND COALESCE(n.data->>'stale','false') <> 'true';   -- late punch: bell only

  IF v_msgs IS NOT NULL THEN
    PERFORM net.http_post(
      url     := 'https://exp.host/--/api/v2/push/send',
      headers := jsonb_build_object('Content-Type', 'application/json'),
      body    := v_msgs
    );
  END IF;

  -- Stamp EVERY unpushed row, stale included, or the stale ones are reconsidered
  -- every minute forever.
  UPDATE notifications SET pushed_at = now() WHERE pushed_at IS NULL;
  RETURN COALESCE(v_count, 0);
END $$;
```

- [ ] **Step 4: Run to verify pass**

Run: `PGPORT=54414 PGDATA_DIR="$SCRATCH/pgtest-96d" bash scripts/run-db-tests.sh`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git commit -am "A punch synced at midnight must not ring the manager at midnight"
```

---

### Task 4: The attendance right, its seed, and the mute switch

**Files:**
- Modify: `src/lib/auth/permissions-registry.ts:382` area (add `RECEIVE_ATTENDANCE`)
- Modify: `src/lib/auth/permission-groups.ts` (notifications group)
- Modify: `src/components/settings/notification-preferences-panel.tsx:19-51` (new `CATEGORIES` entry)
- Modify: `src/app/api/provision-account/route.ts` (new-account defaults)
- Modify: `src/lib/demo/tenant.ts` (demo tenant defaults)
- Modify: the Task 2 migration (seed the right onto existing roles, mirroring `20260918140000_notification_rights_default_seed.sql`)

**Interfaces:**
- Consumes: nothing
- Produces: `PERMISSIONS.NOTIFICATIONS.RECEIVE_ATTENDANCE = 'receive_attendance_notifications'` — the exact string `notif_has_right()` looks up

- [ ] **Step 1: Add the right**

In `permissions-registry.ts`, beside the other notification rights:

```ts
    RECEIVE_ATTENDANCE: 'receive_attendance_notifications',   // punch-in / punch-out of the team
```

- [ ] **Step 2: Add the mute switch**

In `notification-preferences-panel.tsx`'s `CATEGORIES`:

```ts
  {
    key: "attendance",
    label: "Team punch-in / punch-out",
    desc: "When someone who reports to you punches in or out for the day.",
    right: PERMISSIONS.NOTIFICATIONS.RECEIVE_ATTENDANCE,
  },
```

- [ ] **Step 3: Seed it in the migration**

```sql
-- Existing roles that already receive team activity also hear attendance, so the
-- feature is not invisible on deploy. Owner/admin resolve all-true regardless.
UPDATE employee_roles
   SET permissions = permissions || jsonb_build_object('receive_attendance_notifications', true)
 WHERE (permissions->>'receive_team_activity_notifications') = 'true'
   AND (permissions->>'receive_attendance_notifications') IS NULL;
```

- [ ] **Step 4: Mirror it in the two defaults files**

Add `receive_attendance_notifications: true` wherever `receive_team_activity_notifications` is set in `api/provision-account/route.ts` and `lib/demo/tenant.ts`. Find them with:

```bash
grep -rn "receive_team_activity_notifications" src/app/api/provision-account/route.ts src/lib/demo/tenant.ts
```

- [ ] **Step 5: Typecheck, then commit**

Run: `npm run typecheck`
Expected: PASS

```bash
git commit -am "Attendance alerts get their own right and their own off switch"
```

---

### Task 5: One Realtime feed for the portal

The bell owns its own subscription today. A second subscriber added naively would double every alert and chime twice.

**Files:**
- Create: `src/components/layout/notification-stream.tsx`
- Modify: `src/components/layout/notification-bell.tsx` (consume the provider; drop its own channel and its own `load`)
- Modify: `src/app/(dashboard)/dashboard-shell.tsx` (wrap with the provider)

**Interfaces:**
- Produces:

```ts
export interface NotificationItem {
  id: string; category: string; title: string; body: string | null;
  data: { entity?: string; id?: string; stale?: boolean } | null;
  read_at: string | null; created_at: string;
}
export function NotificationStreamProvider(props: { children: React.ReactNode }): JSX.Element
export function useNotificationStream(): {
  items: NotificationItem[];
  unread: number;
  /** Arrived in THIS browser session and not yet dismissed — what the alert stack shows. */
  live: NotificationItem[];
  markRead: (ids: string[]) => Promise<void>;
  dismiss: (id: string) => void;
  dismissAll: () => void;
}
```

- [ ] **Step 1: Write the provider**

One `supabase.channel("notifications-stream")` subscription on INSERT. On a row arriving: append to `items`, append to `live`, and play the alert sound once. `live` starts empty on every page load — an alert box is for what happens while you are watching; history is the bell's job.

- [ ] **Step 2: Make the bell a consumer**

Delete the bell's `useEffect` subscription, its `load`, its `playChime` and its local `items` state; read everything from `useNotificationStream()`. Keep `ENTITY_ROUTE`, the badge and the dropdown exactly as they are, and add `attendance: "/location-tracking/attendance"` to `ENTITY_ROUTE`.

- [ ] **Step 3: Verify a single subscription**

Run the portal, open the browser console, and confirm exactly one `notifications` channel is subscribed (`supabase.getChannels().length`). Insert a test notification row and confirm the bell count moves once, not twice.

- [ ] **Step 4: Commit**

```bash
git commit -am "The bell and the new alerts share one live feed"
```

---

### Task 6: The alert stack — loud, and it stays until you close it

**Files:**
- Create: `src/components/layout/alert-stack.tsx`
- Create: `src/components/layout/alert-stack.test.ts` (the collapse rule)
- Create: `public/sounds/ozzo-alert.mp3`
- Modify: `src/app/(dashboard)/dashboard-shell.tsx` (mount `<AlertStack />` inside the provider)

**Interfaces:**
- Consumes: `useNotificationStream()` from Task 5
- Produces: `visibleAndCollapsed(items: NotificationItem[]): { visible: NotificationItem[]; hiddenCount: number }`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest'
import { visibleAndCollapsed } from './alert-stack'

const n = (id: string) => ({ id, category: 'attendance', title: 'Punched in', body: null,
  data: null, read_at: null, created_at: new Date().toISOString() })

describe('visibleAndCollapsed', () => {
  it('shows every alert while there are three or fewer', () => {
    const r = visibleAndCollapsed([n('a'), n('b'), n('c')])
    expect(r.visible.map(v => v.id)).toEqual(['a', 'b', 'c'])
    expect(r.hiddenCount).toBe(0)
  })
  it('shows the three NEWEST and counts the rest', () => {
    const r = visibleAndCollapsed([n('a'), n('b'), n('c'), n('d'), n('e')])
    expect(r.visible.map(v => v.id)).toEqual(['c', 'd', 'e'])
    expect(r.hiddenCount).toBe(2)
  })
  it('handles an empty feed', () => {
    expect(visibleAndCollapsed([])).toEqual({ visible: [], hiddenCount: 0 })
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run src/components/layout/alert-stack.test.ts`
Expected: FAIL — `visibleAndCollapsed` is not exported.

- [ ] **Step 3: Implement**

```ts
export function visibleAndCollapsed(items: NotificationItem[]) {
  const visible = items.slice(-3)
  return { visible, hiddenCount: Math.max(0, items.length - visible.length) }
}
```

Then the component: fixed `bottom-4 right-4 z-[60]`, one card per visible alert (title, body, `timeAgo`, a cross calling `dismiss(id)`), and when `hiddenCount > 0` a bar reading `+{hiddenCount} more alerts` that expands the full list and offers "Clear all" (`dismissAll`). Nothing closes on a timer. Clicking a card marks it read and routes via `ENTITY_ROUTE`.

- [ ] **Step 4: Run it and watch it pass**

Run: `npx vitest run src/components/layout/alert-stack.test.ts`
Expected: PASS

- [ ] **Step 5: Replace the gentle chime with a real sound**

In the provider: play `/sounds/ozzo-alert.mp3` at `volume = 1.0`; on any failure (missing asset, autoplay blocked) fall back to the existing synthesised two-note chime, which moves into the provider from the bell. Both paths swallow their errors.

- [ ] **Step 6: Commit**

```bash
git add src/components/layout/alert-stack.tsx src/components/layout/alert-stack.test.ts public/sounds/ozzo-alert.mp3 src/app/\(dashboard\)/dashboard-shell.tsx
git commit -m "An alert you have to close, and a sound you can hear"
```

---

### Task 7: The desktop notification, asked for politely

**Files:**
- Create: `src/components/layout/desktop-alerts-toggle.tsx`
- Modify: `src/components/layout/notification-stream.tsx` (fire the OS notification)
- Modify: `src/components/settings/notification-preferences-panel.tsx` (host the toggle)

**Interfaces:**
- Consumes: `useNotificationStream()`
- Produces: nothing exported beyond the component

- [ ] **Step 1: Build the opt-in control**

A row in Settings → Notifications: "Desktop alerts — show OZZO alerts over other windows while the portal is open in a tab." The button calls `Notification.requestPermission()`. Render the current state from `Notification.permission` (`granted` / `denied` / `default`); when `denied`, say the browser is blocking it and that it has to be re-allowed from the padlock icon, because `requestPermission()` will never prompt again. Never call `requestPermission()` on page load — Chrome penalises sites that do, and a denied permission is permanent.

- [ ] **Step 2: Fire it only when the tab is hidden**

In the provider's INSERT handler:

```ts
if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.hidden) {
  try {
    const os = new Notification(row.title, { body: row.body ?? '', tag: row.id, icon: '/brand/ozzo-icon.png' })
    os.onclick = () => { window.focus(); os.close() }
  } catch { /* some browsers throw outside a service worker — popup still shows */ }
}
```

A visible popup and an OS banner at once is noise, so the `document.hidden` guard is load-bearing, not an optimisation.

- [ ] **Step 3: Verify by hand**

Open the portal, allow desktop alerts, switch to another window, insert a notification row, and confirm one Windows banner appears and the in-portal alert is waiting on return. Then deny permission and confirm the popup and sound still work.

- [ ] **Step 4: Commit**

```bash
git commit -am "Alerts reach the admin even when the portal is behind another window"
```

---

### Task 8: The loud Android channel

Registration already works (`lib/notifications.ts` + `lib/auth-context.tsx:244`). Only loudness and logout cleanup change.

**Files:**
- Modify: `wacrm-mobile/lib/notifications.ts:63-82` (`configureChannels`), plus a `removePushToken()` export
- Modify: `wacrm-mobile/lib/auth-context.tsx` (call `removePushToken()` inside `signOut`)
- Create: `wacrm-mobile/assets/sounds/ozzo_alert.wav`
- Modify: `wacrm-mobile/app.json:95` (`expo-notifications` plugin config)

**Interfaces:**
- Consumes: `supabase`, `Notifications`, `Platform`
- Produces: channel id `ozzo-alerts-v1`; `export async function removePushToken(): Promise<void>`

- [ ] **Step 1: Add the loud channel**

```ts
const ALERT_CHANNEL = 'ozzo-alerts-v1'; // NEVER edit an existing id: Android freezes
                                        // a channel's sound + importance at creation.
await Notifications.setNotificationChannelAsync(ALERT_CHANNEL, {
  name: 'OZZO Alerts',
  importance: Notifications.AndroidImportance.MAX,
  sound: 'ozzo_alert.wav',
  vibrationPattern: [0, 400, 250, 400],
  enableVibrate: true,
  lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
});
```

Keep the existing `default` and `alarms` channels defined — phones that already have them keep working, and the local punch alarms still use `alarms`.

- [ ] **Step 2: Drop the token on logout**

```ts
export async function removePushToken(): Promise<void> {
  try {
    if (!Device.isDevice) return;
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: EAS_PROJECT_ID });
    if (token) await supabase.from('push_tokens').delete().eq('expo_token', token);
  } catch (err) {
    console.warn('[notifications] token removal failed:', err);
  }
}
```

Call it in `auth-context.tsx`'s `signOut` **before** `supabase.auth.signOut()` — after sign-out, RLS no longer permits the delete.

- [ ] **Step 3: Bundle the sound**

`app.json`, replacing the bare `"expo-notifications"` entry:

```json
[
  "expo-notifications",
  {
    "sounds": ["./assets/sounds/ozzo_alert.wav"],
    "color": "#1F6FEB"
  }
]
```

The file must be a real WAV (mono, 44.1 kHz, under ~5 seconds — Android truncates a notification sound at about 10 seconds and ignores some codecs).

- [ ] **Step 4: Check it compiles**

Run: `cd wacrm-mobile && node run-checks.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git commit -am "The phone now rings loudly, on a channel Android will let us set"
```

---

### Task 9: Hand-off and deploy

**Files:**
- Create: `docs/RUN-THIS-SQL-loud-push-notifications.md`
- Modify: `BUGS.md` at `C:\Wacrm\BUGS.md` if any of this closes an open entry

- [ ] **Step 1: Write the paste-ready SQL doc**

Plain English at the top (what it does, that it is safe to re-run), then the complete migration body in one fenced block. Follow `docs/RUN-THIS-SQL-realtime-restore.md`'s shape.

- [ ] **Step 2: Full harness run, clean port**

Run: `PGPORT=54420 PGDATA_DIR="$SCRATCH/pgtest-final" bash scripts/run-db-tests.sh`
Expected: all scenarios pass, ~47 migration errors, no TRUNCATED.

- [ ] **Step 3: Build and push**

```bash
cd wacrm-web && npm run typecheck && npm test && npm run build
git push origin main
```

- [ ] **Step 4: Build the APK**

Per `mobile-build-and-device-ops`: local EAS build, then hand the founder the file.

- [ ] **Step 5: Verify on real devices**

A real punch-in on a real phone, with a second phone and the portal open and watching. Confirm: loud heads-up on the manager's phone, popup with a cross on the portal, Windows banner when the tab is in the background, and the rep gets nothing about their own punch.
