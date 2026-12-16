-- ============================================================================
-- Which app a notification is for.
--
-- WHY: send_pending_push() joined push_tokens to notifications on user_id
-- ALONE. The founder is one user_id about to carry two apps — the OZZO CRM and
-- the new private owner app — so every CRM alert for him would also have rung
-- in the owner app, and every owner alert (OZZO's own invoices, OZZO's own
-- leads) would have rung inside the CRM app.
--
-- Scenarios: supabase/tests/97_owner_app_push.sql, seen to fail first.
-- Spec: docs/superpowers/specs/2026-12-16-ozzo-owner-app-design.md
--
-- ── IMPORTANT, for whoever touches send_pending_push() next ──
--
-- This file re-states that function IN FULL and so becomes its definition of
-- record, the same pattern 20260919120000 and 20261216120000 use. It is built
-- on 20261216120000_punch_notifications_and_loud_push.sql — NOT on the original
-- 20260918200000 — because that migration, from earlier the same day, added the
-- loud 'ozzo-alerts-v1' channel, the 'ozzo_alert.wav' sound and the stale-punch
-- guard. Rebuilding from the older copy would silently revert all three, and
-- nobody would notice until a rep reported the alerts had gone quiet again.
-- Scenarios 97.8 and 97.9 exist to catch exactly that.
--
-- ── The five questions ──
--
-- 1. SECOND FOREIGN KEY between these tables? No. Two columns are added and no
--    foreign key is created, so no PostgREST embed can become ambiguous. That
--    is the fault orders/contacts left behind (orders-second-fk-broke-every-order).
--
-- 2. DOES A TOUCHED COLUMN APPEAR IN A .select() STRING? `app` is new, so no
--    existing select can name it. Grepped across wacrm-web/src,
--    wacrm-web/supabase, ozzo-partner and wacrm-mobile before writing this.
--    Everything that touches either table:
--      * wacrm-mobile/lib/notifications.ts:113 — upsert into push_tokens that
--        does not name `app`; it takes the default and stays 'ozzo-crm'.
--      * wacrm-mobile/lib/notifications.ts:137 — delete by expo_token. Unaffected.
--      * wacrm-web/src/lib/implementation/resolvers.ts:47 — existsRows() on
--        push_tokens, an existence check only. Unaffected.
--      * wacrm-web/src/components/layout/notification-stream.tsx:132 — selects
--        notifications by EXPLICIT column list, not *, so an added column
--        cannot change its shape. See the note below about what it will show.
--    No `select("*")` on either table anywhere. Nothing to change.
--
-- 3. NEW TRIGGER, POLICY OR CONSTRAINT ON A WRITTEN TABLE? One CHECK per new
--    column, and no trigger or policy at all. Both columns have defaults, so
--    every existing INSERT that does not name them still passes — including the
--    mobile upsert above. The push_tokens RLS policy is untouched: it checks
--    who owns the row, not which app it is for.
--
-- 4. CAN AN EXISTING ROW FAIL THE NEW RULE? No. Every existing row takes
--    'ozzo-crm', which satisfies the CHECK. Scenario 97.1 pins it.
--
-- 5. WHAT HAPPENS TO A TENANT WHO HAS NOT CONFIGURED THIS? Nothing at all.
--    Every OZZO phone in the field keeps its token, keeps the 'ozzo-crm'
--    default, and keeps receiving exactly the alerts it receives today.
--
-- ── One behaviour change this does NOT make, deliberately ──
--
-- notification-stream.tsx (the web bell) does not filter on `app`, so owner
-- alerts will appear in the founder's own web bell as well as on his phone.
-- That is his row only — the notifications policy scopes to the recipient — so
-- no customer sees anything. Filtering the bell is left to a SEPARATE commit on
-- purpose: adding `.eq("app", "ozzo-crm")` to that query before this SQL has
-- been applied to production would make the bell error for EVERY tenant,
-- because the column would not yet exist. Order: this migration first, confirm
-- the column is live, then the bell.
-- ============================================================================

ALTER TABLE push_tokens
  ADD COLUMN IF NOT EXISTS app text NOT NULL DEFAULT 'ozzo-crm';

ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS app text NOT NULL DEFAULT 'ozzo-crm';

DO $$ BEGIN
  ALTER TABLE push_tokens
    ADD CONSTRAINT push_tokens_app_chk CHECK (app IN ('ozzo-crm', 'ozzo-owner'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE notifications
    ADD CONSTRAINT notifications_app_chk CHECK (app IN ('ozzo-crm', 'ozzo-owner'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- The lookup the send join now does. push_tokens_user_idx covers user_id alone;
-- this covers the pair.
CREATE INDEX IF NOT EXISTS push_tokens_user_app_idx ON push_tokens (user_id, app);

COMMENT ON COLUMN push_tokens.app IS
  'Which app this device token belongs to: ozzo-crm (the customer-facing OZZO app) or ozzo-owner (the founder''s private app). Issued per Expo project, so a token is never valid for both.';
COMMENT ON COLUMN notifications.app IS
  'Which app this notification is addressed to. send_pending_push() matches it against push_tokens.app so the two apps never receive each other''s alerts.';

-- ── The sender ─────────────────────────────────────────────────────────────
-- Re-stated in full from 20261216120000, with ONE change: the join also matches
-- the app. Everything else below is that migration's, kept verbatim and
-- deliberately — the loud channel, the custom sound, the stale guard, and
-- stamping every unpushed row.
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
  JOIN push_tokens t
    ON t.user_id = n.recipient_user_id
   AND t.app     = n.app            -- <<< the fix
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
  -- reconsidered every minute for ever. That now also covers a notification
  -- whose app has no device registered.
  UPDATE notifications SET pushed_at = now() WHERE pushed_at IS NULL;
  RETURN COALESCE(v_count, 0);
END $$;
