# Run this SQL — punch-in alerts, and a loud sound for every alert

This is the database half of the work. The portal and the app are already
deployed; nothing starts alerting until this block has run.

## What it does

1. **A punch-in and a punch-out now raise an alert.** Until now they raised
   nothing at all — there was no trigger on the attendance table and no
   attendance branch in the alerting job.
2. **Who hears it:** every manager above the rep (team leader, then their area
   manager, all the way up) plus every owner and admin. Wider than every other
   alert in OZZO, which only ever reaches the rep's *direct* manager — for
   attendance, a rep two levels down being invisible to their area manager was
   the whole problem.
3. **Every phone alert gets our own loud sound.** Pushes used to land on the
   app's "default" channel with whatever quiet tone the user had set. They now
   land on a new channel at maximum importance with a bundled OZZO sound.
4. **A punch that syncs late does not ring anybody.** A rep in a no-signal area
   punches in at 9 AM and the phone only reaches the server at 2 PM. The alert
   is still created and still shows in the bell, but it does not ring a phone
   five hours after the fact. 30 minutes is the cut-off, and it applies to
   punches only — an alert of any other kind is never silenced by it.
5. **Seeds the new right** onto any role that already receives team-activity
   alerts, so the feature is not invisible on the day it starts.

Safe to run more than once. It changes no existing data beyond that one right,
and it does not go back over old punches: only punches made after you run it
produce alerts.

## How to run it

1. Open <https://supabase.com/dashboard/project/ltigfpywdbfilsagtpyd/sql/new>
2. Paste the block below.
3. Press **Run**. You should see `Success. No rows returned`.

## After it runs

Install the new APK on at least two phones and sign in on both — the loud sound
comes from the app, so an old build will keep using the old quiet channel. Then
have one rep punch in and watch the other phone and the portal.

---

```sql
-- ============================================================================
-- Punch-in / punch-out notifications, and a loud Android channel for every alert
--
-- Three things:
--   1. Two triggers on tracking_sessions, so a punch reaches notification_outbox.
--   2. process_notification_outbox() RE-STATED IN FULL with a new attendance
--      branch. Same pattern as 20260919120000: this file becomes the definition
--      of record, so the whole body is here even though only the branch is new.
--   3. send_pending_push() re-stated: the loud channel + sound, and the guard
--      that stops a punch synced hours late from ringing anybody.
--
-- Recipients for a punch are EVERY manager above the rep (get_reporting_chain,
-- added in 106) plus every owner/admin -- wider than the team_activity rule,
-- which reaches only the direct manager. A rep two levels down was invisible to
-- their area manager; for attendance that is the whole point of the alert.
--
-- Re-runnable. No backfill: only punches made after this runs produce alerts.
-- ============================================================================

BEGIN;

-- ── 0. account_timezone, restated as insurance ──────────────────────────────
-- The punch body prints the time in the ACCOUNT's zone. This function came in
-- with 20261031120000 (dashboard RPCs) -- but migrations here are applied by
-- hand, so it may not be on this database. Without it the whole attendance
-- branch raises, the outbox row retries three times and fails, and no punch
-- alert ever appears, with nothing but a RAISE WARNING to say why. Identical
-- body to the original; harmless where it already exists.
CREATE OR REPLACE FUNCTION public.account_timezone(p_account_id uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $fn$
  SELECT COALESCE(
           NULLIF(btrim(COALESCE((SELECT a.settings->>'timezone'
                                    FROM accounts a
                                   WHERE a.id = p_account_id), '')), ''),
           'Asia/Kolkata');
$fn$;
GRANT EXECUTE ON FUNCTION public.account_timezone(uuid) TO authenticated, service_role;

-- ── 1. Capture ──────────────────────────────────────────────────────────────
-- Same discipline as every other notif trigger: never raise, one INSERT, no
-- recipient resolution, no network. A notification must never block a punch --
-- a rep standing outside a shop cannot be stopped by our alerting.

CREATE OR REPLACE FUNCTION notif_punch_in() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  BEGIN
    PERFORM notif_emit_outbox(NEW.account_id, 'punch_in', NEW.id, to_jsonb(NEW),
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
  BEGIN
    PERFORM notif_emit_outbox(NEW.account_id, 'punch_out', NEW.id, to_jsonb(NEW),
      NEW.user_id, NEW.ended_at);
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'notif punch_out % : %', NEW.id, SQLERRM; END;
  RETURN NEW;
END $$;

-- Only the NULL -> value transition is a punch-out. Without the WHEN clause every
-- later write to a closed session (end_reason, odometer photo, distance) would
-- fire a second "punched out" alert.
DROP TRIGGER IF EXISTS trg_notif_punch_out ON tracking_sessions;
CREATE TRIGGER trg_notif_punch_out AFTER UPDATE OF ended_at ON tracking_sessions
  FOR EACH ROW WHEN (OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL)
  EXECUTE FUNCTION notif_punch_out();

-- ── 2. The worker, re-stated in full ────────────────────────────────────────
CREATE OR REPLACE FUNCTION process_notification_outbox(p_limit int DEFAULT 300)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  ev          record;
  s           jsonb;
  v_category  text;
  v_right     text;
  v_entity    text;
  v_actor     uuid;
  v_who       text;
  v_title     text;
  v_body      text;
  v_cands     uuid[];
  v_stale     boolean;
  cand        uuid;
  created     int := 0;
  ins         int;
BEGIN
  FOR ev IN
    SELECT * FROM notification_outbox
    WHERE status = 'pending'
    ORDER BY occurred_at
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      s := ev.record_snapshot;
      v_actor := NULL; v_cands := ARRAY[]::uuid[];

      IF ev.event_type IN ('order_created','customer_created','lead_created',
                           'deal_created','expense_created','payment_created','task_completed') THEN
        v_category := 'team_activity'; v_right := 'receive_team_activity_notifications';
        v_actor := notif_resolve_profile(ev.account_id,
          CASE ev.event_type WHEN 'expense_created' THEN s->>'employee_id'
                             -- orders.user_id is the creator (was hard-coded NULL).
                             WHEN 'order_created' THEN s->>'user_id'
                             -- task_completed: the actor is the COMPLETER, not the creator.
                             WHEN 'task_completed' THEN COALESCE(s->>'assigned_user_id', s->>'user_id')
                             ELSE s->>'user_id' END);
        SELECT array_agg(id) INTO v_cands FROM (
          SELECT p.id FROM profiles p
          WHERE p.account_id = ev.account_id AND p.account_role IN ('owner','admin') AND p.status <> 'inactive'
          UNION
          SELECT p.manager_id FROM profiles p WHERE p.id = v_actor AND p.manager_id IS NOT NULL
        ) q;

      -- NEW: attendance. The chain above the rep, plus every admin.
      ELSIF ev.event_type IN ('punch_in','punch_out') THEN
        v_category := 'attendance'; v_right := 'receive_attendance_notifications';
        v_actor := notif_resolve_profile(ev.account_id, s->>'user_id');
        SELECT array_agg(id) INTO v_cands FROM (
          -- get_reporting_chain walks THROUGH an inactive manager rather than
          -- stopping at one, which is what we want; the join then drops the
          -- inactive person without hiding their boss.
          SELECT p.id FROM profiles p
          WHERE p.id = ANY (get_reporting_chain(v_actor))
            AND p.account_id = ev.account_id AND p.status <> 'inactive'
          UNION
          SELECT p.id FROM profiles p
          WHERE p.account_id = ev.account_id AND p.account_role IN ('owner','admin') AND p.status <> 'inactive'
        ) q;

      ELSIF ev.event_type = 'task_assigned' THEN
        v_category := 'task'; v_right := 'receive_task_notifications';
        v_actor := notif_resolve_profile(ev.account_id, s->>'user_id');
        v_cands := ARRAY[ notif_resolve_profile(ev.account_id, s->>'assigned_user_id') ];

      ELSIF ev.event_type IN ('lead_assigned','deal_assigned') THEN
        v_category := 'assignment'; v_right := 'receive_assignment_notifications';
        v_actor := notif_resolve_profile(ev.account_id, s->>'user_id');
        v_cands := ARRAY[ notif_resolve_profile(ev.account_id,
          CASE ev.event_type WHEN 'lead_assigned' THEN s->>'owner_id' ELSE s->>'assigned_to' END) ];

      ELSIF ev.event_type = 'announcement_published' THEN
        v_category := 'announcement'; v_right := 'receive_announcement_notifications';
        v_actor := notif_resolve_profile(ev.account_id, s->>'created_by');
        IF COALESCE(jsonb_array_length(s->'employee_ids'),0) = 0
           AND COALESCE(jsonb_array_length(s->'employee_role_ids'),0) = 0 THEN
          SELECT array_agg(id) INTO v_cands FROM profiles
          WHERE account_id = ev.account_id AND status <> 'inactive';
        ELSE
          SELECT array_agg(pid) INTO v_cands FROM (
            SELECT notif_resolve_profile(ev.account_id, e) AS pid
            FROM jsonb_array_elements_text(COALESCE(s->'employee_ids','[]'::jsonb)) e
            UNION
            SELECT p.id FROM profiles p
            WHERE p.account_id = ev.account_id AND p.status <> 'inactive'
              AND p.employee_role_id::text IN (
                SELECT jsonb_array_elements_text(COALESCE(s->'employee_role_ids','[]'::jsonb)))
          ) q;
        END IF;

      ELSE
        UPDATE notification_outbox SET status='skipped', processed_at=now() WHERE id = ev.id;
        CONTINUE;
      END IF;

      v_entity := CASE ev.event_type
        WHEN 'order_created' THEN 'order' WHEN 'customer_created' THEN 'contact'
        WHEN 'lead_created' THEN 'lead' WHEN 'lead_assigned' THEN 'lead'
        WHEN 'deal_created' THEN 'deal' WHEN 'deal_assigned' THEN 'deal'
        WHEN 'expense_created' THEN 'expense' WHEN 'payment_created' THEN 'payment'
        WHEN 'task_completed' THEN 'task' WHEN 'task_assigned' THEN 'task'
        WHEN 'punch_in' THEN 'attendance' WHEN 'punch_out' THEN 'attendance'
        ELSE 'announcement' END;

      SELECT COALESCE(full_name, email) INTO v_who FROM profiles WHERE id = v_actor;
      v_who := COALESCE(v_who, 'A team member');

      v_title := CASE ev.event_type
        WHEN 'order_created' THEN 'New order'
        WHEN 'customer_created' THEN 'New customer'
        WHEN 'lead_created' THEN 'New lead'
        WHEN 'deal_created' THEN 'New deal'
        WHEN 'expense_created' THEN 'New expense'
        WHEN 'payment_created' THEN 'Payment collected'
        WHEN 'task_completed' THEN 'Task completed'
        WHEN 'task_assigned' THEN 'Task assigned to you'
        WHEN 'lead_assigned' THEN 'Lead assigned to you'
        WHEN 'deal_assigned' THEN 'Deal assigned to you'
        WHEN 'punch_in' THEN 'Punched in'
        WHEN 'punch_out' THEN 'Punched out'
        ELSE COALESCE(s->>'title','New announcement') END;

      v_body := CASE ev.event_type
        WHEN 'order_created' THEN trim(v_who || ' created order ' || COALESCE(s->>'order_number',''))
        WHEN 'customer_created' THEN v_who || ' added ' || COALESCE(s->>'name','a customer')
        WHEN 'lead_created' THEN trim(v_who || ' added lead ' || COALESCE(s->>'name',''))
        WHEN 'deal_created' THEN trim(v_who || ' created deal ' || COALESCE(s->>'title',''))
        WHEN 'expense_created' THEN trim(v_who || ' submitted expense ' || COALESCE(s->>'expense_number',''))
        WHEN 'payment_created' THEN v_who || ' recorded a payment'
        WHEN 'task_completed' THEN v_who || ' completed "' || COALESCE(s->>'title','a task') || '"'
        WHEN 'task_assigned' THEN COALESCE(s->>'title','You have a new task')
        WHEN 'lead_assigned' THEN COALESCE(s->>'name','A lead was assigned to you')
        WHEN 'deal_assigned' THEN COALESCE(s->>'title','A deal was assigned to you')
        -- Punch times are shown in the ACCOUNT's timezone, not UTC: a 9:42 AM
        -- punch in Ahmedabad must not read "04:12 AM".
        WHEN 'punch_in' THEN v_who || ' punched in at ' ||
          to_char(COALESCE((s->>'started_at')::timestamptz, ev.occurred_at)
                    AT TIME ZONE account_timezone(ev.account_id), 'HH12:MI AM')
        WHEN 'punch_out' THEN v_who || ' punched out at ' ||
          to_char(COALESCE((s->>'ended_at')::timestamptz, ev.occurred_at)
                    AT TIME ZONE account_timezone(ev.account_id), 'HH12:MI AM')
        ELSE left(COALESCE(s->>'content',''),140) END;

      -- A punch made with no signal can reach us hours later. It still belongs in
      -- the bell and in the day's record, but it must not ring a phone at 11 PM.
      -- Deliberately punch-only: an outbox backlog must never silence an
      -- announcement or an assignment.
      v_stale := ev.event_type IN ('punch_in','punch_out')
                 AND (now() - ev.occurred_at) > interval '30 minutes';

      FOREACH cand IN ARRAY v_cands LOOP
        IF cand IS NULL OR cand = v_actor THEN CONTINUE; END IF;
        IF NOT notif_has_right(cand, v_right) THEN CONTINUE; END IF;
        IF notif_is_muted(cand, v_category) THEN CONTINUE; END IF;

        INSERT INTO notifications (account_id, recipient_user_id, category, event_type,
          source_event_id, title, body, data)
        VALUES (ev.account_id, cand, v_category, ev.event_type, ev.id, v_title, v_body,
          jsonb_build_object('entity', v_entity, 'id', ev.record_id, 'stale', v_stale))
        ON CONFLICT (source_event_id, recipient_user_id) DO NOTHING;
        GET DIAGNOSTICS ins = ROW_COUNT;
        created := created + ins;
      END LOOP;

      UPDATE notification_outbox SET status='done', processed_at=now() WHERE id = ev.id;
    EXCEPTION WHEN OTHERS THEN
      UPDATE notification_outbox
      SET status = CASE WHEN attempts + 1 >= 3 THEN 'failed' ELSE 'pending' END,
          attempts = attempts + 1, last_error = SQLERRM
      WHERE id = ev.id;
    END;
  END LOOP;

  RETURN created;
END $$;

-- ── 3. The sender: loud channel, and no ringing for a stale punch ───────────
-- channelId is 'ozzo-alerts-v1', NOT 'default'. Android freezes a notification
-- channel's importance and sound when the channel is first created on a device
-- and ignores every later edit to that id, so the existing 'default' channel
-- (importance HIGH, stock sound) can never be made louder on a phone that
-- already has it. A new id is the only way, and -v1 leaves room for a -v2.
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
    AND COALESCE(n.data->>'stale','false') <> 'true';

  IF v_msgs IS NOT NULL THEN
    PERFORM net.http_post(
      url     := 'https://exp.host/--/api/v2/push/send',
      headers := jsonb_build_object('Content-Type', 'application/json'),
      body    := v_msgs
    );
  END IF;

  -- Stamp EVERY unpushed row, the stale ones included: otherwise they are
  -- reconsidered every minute for ever.
  UPDATE notifications SET pushed_at = now() WHERE pushed_at IS NULL;
  RETURN COALESCE(v_count, 0);
END $$;

-- ── 4. The right ───────────────────────────────────────────────────────────
-- Anyone who already hears team activity also hears attendance, so the feature
-- is not invisible on the day it ships. Owner/admin resolve all-true anyway.
-- Only fills a role that has never been given an explicit answer: a role with
-- the right already set to false stays false.
UPDATE employee_roles
   SET permissions = permissions || jsonb_build_object('receive_attendance_notifications', true)
 WHERE (permissions->>'receive_team_activity_notifications') = 'true'
   AND permissions->'receive_attendance_notifications' IS NULL;

COMMIT;
```
