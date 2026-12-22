-- ============================================================================
-- Owner alert rules — the private owner app's three alerts
-- 2026-12-21
--
-- THE FIVE QUESTIONS
--
-- 1. What breaks if this is wrong?
--    Nothing a customer touches. Every write here is a row in `notifications`
--    for ONE person. Both triggers are wrapped so that a failure returns NEW
--    and the business write lands anyway: a lead is a customer wanting to buy,
--    and losing one because nobody could be told about it would be far worse
--    than a missed buzz. Scenario 98.5 proves it with no owner at all.
--
-- 2. What else reads these tables?
--    `notifications` is read by the web bell
--    (wacrm-web/src/components/layout/notification-stream.tsx), by the mobile
--    CRM app, and by send_pending_push(). The `app` column added in
--    20261216180000 is what keeps these rows out of the CRM app's push; the
--    bell's own filter is still to come, so until then these appear in his web
--    bell too — his own row only, never another tenant's.
--    `partner_leads` and `platform_payments` had NO trigger before this.
--
-- 3. Why not go through the outbox?
--    process_notification_outbox() is per-tenant and rights-gated: it fans one
--    event out to the people in a tenant who hold the right to see it. These
--    are one person's alerts about OZZO's OWN business. Putting owner branches
--    in that generator would place owner logic on the path every tenant's
--    notifications take, for no gain.
--
-- 4. What is NOT here, and why:
--    - "Invoice overdue". OZZO raises an invoice only once the customer has
--      paid in FULL (the founder, 2026-12-21), so nothing is ever outstanding.
--      platform_invoices has no due_date either, so "overdue" would have meant
--      a number of days since raising that nobody has chosen.
--    - "Something wrong with a company". The severity shown on the Health
--      screen is computed in TypeScript (summarise/healthLevel in
--      wacrm-web/src/lib/admin/health.ts) from the admin_tenant_health RPC.
--      Restating that rule in SQL would be a second copy free to drift, and
--      then the phone and the Health screen would disagree about what is
--      wrong. The owner app shows it on the Today card instead, computed by
--      the same code the Health screen uses. A PUSH for it needs one decision
--      about what counts as wrong; until then it is deliberately absent.
--
-- 5. How is it undone?
--    DROP the two triggers and the three functions, and unschedule
--    'owner-daily-alerts'. No column is added, no data is changed, nothing
--    else depends on them.
--
-- WHO IS THE OWNER: whoever carries profiles.is_superadmin — the same flag
-- requireSuperadmin() checks. No email and no uuid is written into these
-- rules, so a rebuilt profile row cannot silently kill every alert, and no
-- personal address sits in a committed migration.
--
-- notifications.category has NO check constraint; the known values are listed
-- only in a comment (20260918120000_notifications_foundation.sql:79). Nothing
-- to extend, so the three new categories need no constraint change.
-- ============================================================================

-- ── refuse to install on the wrong schema ───────────────────────────────────
-- Both trigger bodies end in `EXCEPTION WHEN OTHERS THEN RETURN NEW`, which is
-- right: a broken alert must never cost a lead. But it also means a missing
-- column here would be swallowed forever -- every INSERT would fail, every
-- lead would save, and no alert would ever arrive, with nothing in any log to
-- say why. So the shape is checked ONCE, now, and loudly.
DO $$
DECLARE missing text[] := '{}';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'notifications'
                    AND column_name = 'app')
  THEN missing := array_append(missing, 'notifications.app'); END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'profiles'
                    AND column_name = 'is_superadmin')
  THEN missing := array_append(missing, 'profiles.is_superadmin'); END IF;

  IF array_length(missing, 1) > 0 THEN
    RAISE EXCEPTION
      'Owner alert rules not installed: % missing. Apply the earlier migration first; without it every alert would be silently dropped.',
      array_to_string(missing, ', ');
  END IF;
END $$;

-- ── who to tell ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.owner_notify(
  p_category text,
  p_title    text,
  p_body     text,
  p_data     jsonb DEFAULT '{}'::jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record;
BEGIN
  FOR r IN SELECT id, account_id FROM profiles WHERE is_superadmin = true LOOP
    INSERT INTO notifications (account_id, recipient_user_id, category, app, title, body, data)
    VALUES (r.account_id, r.id, p_category, 'ozzo-owner', p_title, p_body, p_data);
  END LOOP;
  -- No owner found: return quietly. Raising here would take the business write
  -- down with it.
END $$;

COMMENT ON FUNCTION public.owner_notify IS
  'Writes one ozzo-owner notification per superadmin. Silent when there is none.';

-- ── a new lead ──────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.owner_alert_new_lead()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM owner_notify(
    'owner_lead',
    'New lead',
    NEW.name || COALESCE(' — ' || NEW.company, '') || COALESCE(' · ' || NEW.phone, ''),
    jsonb_build_object('entity', 'lead', 'id', NEW.id)
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- The same defence run_notifications_tick() puts around send_pending_push().
  -- A broken alert must never fail a business write.
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS owner_alert_new_lead ON public.partner_leads;
CREATE TRIGGER owner_alert_new_lead
  AFTER INSERT ON public.partner_leads
  FOR EACH ROW EXECUTE FUNCTION public.owner_alert_new_lead();

-- ── money landing ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.owner_alert_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM owner_notify(
    'owner_money',
    'Payment received',
    -- trim_scale drops the trailing .00 that numeric(12,2) would otherwise
    -- print, so the body reads "4500" and not "4500.00".
    '₹' || trim_scale(NEW.amount)::text
         || COALESCE(' from ' || NULLIF(NEW.party_name, ''), '')
         || ' · ' || NEW.receipt_no,
    jsonb_build_object('entity', 'payment', 'id', NEW.id)
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS owner_alert_payment ON public.platform_payments;
CREATE TRIGGER owner_alert_payment
  AFTER INSERT ON public.platform_payments
  FOR EACH ROW EXECUTE FUNCTION public.owner_alert_payment();

-- ── once a day: what is about to renew ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.owner_daily_alerts()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s      record;
  v_key  text;
  v_days int;
BEGIN
  FOR s IN
    SELECT id, company_name, end_date
      FROM platform_subscriptions
     WHERE status <> 'lost'
       AND end_date IS NOT NULL
       -- Fifteen days is the product's established warning window, not a
       -- number chosen here. Already expired counts: that is worse than
       -- "about to", not better.
       AND end_date <= current_date + 15
       AND end_date >= current_date - 30
  LOOP
    -- One stable key per thing per end date, so a renewal that moves is a new
    -- alert and a renewal that does not is never repeated.
    v_key  := 'renewal:' || s.id::text || ':' || s.end_date::text;
    v_days := s.end_date - current_date;

    CONTINUE WHEN EXISTS (
      SELECT 1 FROM notifications
       WHERE app = 'ozzo-owner'
         AND data->>'key' = v_key
         AND created_at > now() - interval '7 days'
    );

    PERFORM owner_notify(
      'owner_alert',
      'Renewal coming up',
      s.company_name || CASE
        WHEN v_days < 0 THEN ' expired ' || abs(v_days) || ' days ago'
        WHEN v_days = 0 THEN ' ends today'
        ELSE ' renews in ' || v_days || ' days'
      END,
      jsonb_build_object('entity', 'subscription', 'id', s.id, 'key', v_key)
    );
  END LOOP;
END $$;

COMMENT ON FUNCTION public.owner_daily_alerts IS
  'Daily owner alerts. Deduped by data->>''key'' within 7 days, so running it '
  'twice in one day adds nothing (scenario 98.3b).';

-- ── the schedule ────────────────────────────────────────────────────────────
-- Guarded, unlike 20260918200000''s bare call: the test harness applies every
-- migration to a bare PostgreSQL with no pg_cron, and an unguarded schedule
-- would add a permanent failure to the count the runner prints to make a NEW
-- failure visible.
DO $$ BEGIN PERFORM cron.unschedule('owner-daily-alerts');
EXCEPTION WHEN OTHERS THEN NULL; END $$;

DO $$ BEGIN
  PERFORM cron.schedule('owner-daily-alerts', '30 3 * * *',
                        $cron$ SELECT public.owner_daily_alerts(); $cron$);
EXCEPTION WHEN OTHERS THEN NULL; END $$;
