-- ============================================================
-- Bug round two (2 January 2027). Report items S5 S9 S14 W1 W2 W7 W8 W12 W14
-- W20 W21 N1 N5 N6 N9 and the role fault found while fixing S1.
--
-- The five schema questions (docs/engineering/WORKING-AGREEMENT.md):
--   1. Second foreign key between two tables?  None: no column is added.
--   2. Touched column in a .select() string?   None renamed or dropped.
--   3. New trigger or policy?  Yes, scenarios in supabase/tests/99_bug_round_two.sql.
--   4. Can an existing row fail a new rule?    No: nothing validates old rows.
--   5. Tenant who has not set the feature up?  Nothing changes for them.
--
-- Functions whose live body may differ from the repo are patched in place and
-- refuse if the expected text is missing. Safe to run twice.
-- ============================================================

-- Replaces p_from with p_to in a live function; does nothing if p_done is there.
CREATE OR REPLACE FUNCTION pg_temp.patch_fn(p_name text, p_done text, p_from text, p_to text)
RETURNS void LANGUAGE plpgsql AS $f$
DECLARE d text; v_oid oid; n int;
BEGIN
  SELECT count(*), max(p.oid::bigint)::oid INTO n, v_oid FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname = p_name;
  IF n <> 1 THEN RAISE EXCEPTION '% has % versions, expected 1', p_name, n; END IF;
  -- Text pasted on Windows carries a hidden extra character at each line end.
  d := replace(pg_get_functiondef(v_oid), E'\r', '');
  p_from := replace(p_from, E'\r', ''); p_to := replace(p_to, E'\r', '');
  IF position(p_done IN d) > 0 THEN RETURN; END IF;
  IF position(p_from IN d) = 0 THEN
    RAISE EXCEPTION '% is not in the shape this fix expects; nothing was changed', p_name;
  END IF;
  EXECUTE replace(d, p_from, p_to);
END $f$;

-- ── W1: routes built from an area ────────────────────────────
-- The unique rule on (route, customer) became a partial index when one-time
-- stops arrived, and ON CONFLICT must name the same condition.
SELECT pg_temp.patch_fn('route_import_customers', 'contact_id) where one_time_date is null',
  'on conflict (route_id, contact_id)', 'on conflict (route_id, contact_id) where one_time_date is null');
SELECT pg_temp.patch_fn('route_upsert', 'contact_id) where one_time_date is null',
  'on conflict (route_id, contact_id)', 'on conflict (route_id, contact_id) where one_time_date is null');

-- ── S14: opening balance on a NEW customer ───────────────────
DROP TRIGGER IF EXISTS recalc_outstanding_on_opening_insert ON public.contacts;
CREATE TRIGGER recalc_outstanding_on_opening_insert
  AFTER INSERT ON public.contacts FOR EACH ROW
  WHEN (COALESCE(NEW.opening_balance, 0) <> 0)
  EXECUTE FUNCTION public.tg_recalc_outstanding_from_opening();

DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT c.id FROM public.contacts c
            WHERE COALESCE(c.opening_balance, 0) <> 0
              AND COALESCE(c.outstanding_balance, 0) IS DISTINCT FROM public.customer_outstanding(c.id)
  LOOP PERFORM public.recalc_contact_outstanding(r.id); END LOOP;
END $$;

-- ── S9: a pipeline that still has deals cannot be deleted ────
-- Only a person's own delete is refused. Deleting a whole account reaches this
-- through a cascade (trigger depth above 1) or the service role (no user).
CREATE OR REPLACE FUNCTION public.refuse_pipeline_with_deals()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE n bigint;
BEGIN
  IF auth.uid() IS NULL OR pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  SELECT count(*) INTO n FROM deals WHERE pipeline_id = OLD.id;
  IF n > 0 THEN
    RAISE EXCEPTION 'This pipeline still has % deal(s). Move them to another pipeline first.', n
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS pipelines_refuse_with_deals ON public.pipelines;
CREATE TRIGGER pipelines_refuse_with_deals BEFORE DELETE ON public.pipelines
  FOR EACH ROW EXECUTE FUNCTION public.refuse_pipeline_with_deals();

-- ── S5: deleting a dispatch reopens the order ────────────────
-- Closed may go back to Approved or Part Dispatch, but only when the system
-- recounts dispatches. A person still cannot reopen a closed order.
SELECT pg_temp.patch_fn('enforce_order_status_transition', 'reopened by a dispatch change',
  'if not public.order_status_transition_allowed(OLD.status, NEW.status) then',
  'if not public.order_status_transition_allowed(OLD.status, NEW.status)
       -- reopened by a dispatch change
       and not (coalesce(current_setting(''app.order_status_system'', true), '''') = ''1''
                and OLD.status = ''Closed'' and NEW.status in (''Approved'',''Part Dispatch'')) then');

CREATE OR REPLACE FUNCTION public.sync_order_after_dispatch_delete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_any boolean; v_left boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM orders WHERE id = OLD.order_id
                  AND status IN ('Approved','Part Dispatch','Dispatched','Closed')) THEN
    RETURN OLD;
  END IF;
  v_any := EXISTS (SELECT 1 FROM dispatch_items di JOIN order_dispatches od ON od.id = di.dispatch_id
                    WHERE od.order_id = OLD.order_id AND di.quantity > 0);
  v_left := EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = OLD.order_id AND oi.quantity >
              COALESCE((SELECT sum(di.quantity) FROM dispatch_items di
                          JOIN order_dispatches od ON od.id = di.dispatch_id
                         WHERE di.order_item_id = oi.id), 0));
  PERFORM set_config('app.order_status_system', '1', true);
  UPDATE orders
     SET status = CASE WHEN NOT v_any THEN 'Approved' WHEN v_left THEN 'Part Dispatch' ELSE 'Closed' END,
         locked_at = CASE WHEN v_any THEN COALESCE(locked_at, now()) ELSE NULL END
   WHERE id = OLD.order_id;
  PERFORM set_config('app.order_status_system', '', true);
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS trg_sync_order_after_dispatch_delete ON public.order_dispatches;
CREATE TRIGGER trg_sync_order_after_dispatch_delete AFTER DELETE ON public.order_dispatches
  FOR EACH ROW EXECUTE FUNCTION public.sync_order_after_dispatch_delete();

-- ── W2: customer import with Customer Levels on ──────────────
-- The level has to be there when the row is inserted; it used to be written in
-- a second step, and by then every row had been refused.
CREATE OR REPLACE FUNCTION public.import_customer_level(p_account_id uuid, p_value text)
RETURNS integer LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT (l ->> 'position')::int
    FROM accounts a, jsonb_array_elements(
           CASE WHEN jsonb_typeof(a.settings -> 'order_settings' -> 'levels') = 'array'
                THEN a.settings -> 'order_settings' -> 'levels' ELSE '[]'::jsonb END) l
   WHERE a.id = p_account_id AND btrim(COALESCE(p_value, '')) <> ''
     AND (lower(btrim(l ->> 'name')) = lower(btrim(p_value)) OR l ->> 'position' = btrim(p_value))
   ORDER BY (lower(btrim(l ->> 'name')) = lower(btrim(p_value))) DESC LIMIT 1;
$$;
SELECT pg_temp.patch_fn('import_commit', 'import_customer_level',
  'INSERT INTO contacts(user_id,account_id,phone,',
  'v_plevel := public.import_customer_level(v_account, r->>''customer_level'');
          IF v_plevel IS NULL AND EXISTS (SELECT 1 FROM accounts a WHERE a.id = v_account
               AND COALESCE((a.settings->''order_settings''->>''hierarchy_enabled'')::boolean, false)) THEN
            v_failed:=v_failed+1; v_errors := v_errors || jsonb_build_object(''row'',i,''message'',''Customer Level is empty or not one of your levels. Add a Customer Level column, for example Dealer.''); CONTINUE;
          END IF;
          INSERT INTO contacts(hierarchy_level,user_id,account_id,phone,');
SELECT pg_temp.patch_fn('import_commit', 'VALUES (v_plevel,v_uid,v_account,COALESCE(v_phone,',
  'VALUES (v_uid,v_account,COALESCE(v_phone,', 'VALUES (v_plevel,v_uid,v_account,COALESCE(v_phone,');

-- ── W7: expense rate tiers saved by the account owner ────────
DROP POLICY IF EXISTS expense_rate_tiers_all ON public.expense_rate_tiers;
CREATE POLICY expense_rate_tiers_all ON public.expense_rate_tiers FOR ALL
  USING (EXISTS (SELECT 1 FROM public.expense_types t WHERE t.id = expense_type_id
                  AND public.is_account_member(t.account_id, 'admin')))
  WITH CHECK (EXISTS (SELECT 1 FROM public.expense_types t WHERE t.id = expense_type_id
                  AND public.is_account_member(t.account_id, 'admin')));

-- ── W8: an OZZO announcement reaches every company ───────────
CREATE OR REPLACE FUNCTION public.notif_announcement_published()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  BEGIN
    IF NEW.account_id IS NULL THEN
      PERFORM notif_emit_outbox(a.id, 'announcement_published', NEW.id, to_jsonb(NEW), NEW.created_by, now())
         FROM accounts a WHERE a.deleted_at IS NULL;
    ELSE
      PERFORM notif_emit_outbox(NEW.account_id, 'announcement_published', NEW.id, to_jsonb(NEW), NEW.created_by, now());
    END IF;
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'notif announcement_published % : %', NEW.id, SQLERRM; END;
  RETURN NEW;
END $$;

-- ── W20: phone alerts go out 100 at a time ───────────────────
-- Expo refuses a request with more than 100 messages, so one large
-- announcement used to silence every phone in it.
CREATE OR REPLACE FUNCTION public.send_pending_push()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'net' AS $$
DECLARE b record; v_count int := 0; v_now timestamptz := now();
BEGIN
  FOR b IN
    SELECT jsonb_agg(q.msg) AS msgs, count(*) AS n FROM (
      SELECT (row_number() OVER (ORDER BY n.created_at, n.id, t.expo_token) - 1) / 100 AS batch,
             jsonb_build_object('to', t.expo_token, 'title', n.title, 'body', COALESCE(n.body, ''),
               'sound', 'ozzo_alert.wav', 'channelId', 'ozzo-alerts-v1', 'priority', 'high',
               'data', n.data) AS msg
        FROM notifications n
        JOIN push_tokens t ON t.user_id = n.recipient_user_id AND t.app = n.app
       WHERE n.pushed_at IS NULL AND COALESCE(n.data->>'stale','false') <> 'true') q
     GROUP BY q.batch ORDER BY q.batch
  LOOP
    PERFORM net.http_post(url := 'https://exp.host/--/api/v2/push/send',
      headers := jsonb_build_object('Content-Type', 'application/json'), body := b.msgs);
    v_count := v_count + b.n;
  END LOOP;
  UPDATE notifications SET pushed_at = v_now WHERE pushed_at IS NULL;
  RETURN v_count;
END $$;

-- ── New B: Full Access on a role reaches the people in it ────
CREATE OR REPLACE FUNCTION public.sync_members_with_full_access()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF COALESCE(NEW.permissions ->> 'all', '') = 'true' THEN
    UPDATE profiles SET account_role = 'admin'
     WHERE employee_role_id = NEW.id AND account_id = NEW.account_id AND account_role IN ('agent','viewer');
  ELSE
    UPDATE profiles SET account_role = 'agent'
     WHERE employee_role_id = NEW.id AND account_id = NEW.account_id AND account_role = 'admin';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS employee_roles_sync_full_access ON public.employee_roles;
CREATE TRIGGER employee_roles_sync_full_access AFTER UPDATE OF permissions ON public.employee_roles
  FOR EACH ROW WHEN ((COALESCE(NEW.permissions ->> 'all', '') = 'true')
                     IS DISTINCT FROM (COALESCE(OLD.permissions ->> 'all', '') = 'true'))
  EXECUTE FUNCTION public.sync_members_with_full_access();

-- ── W14: HR rights that could be ticked but did nothing ──────
-- Neither right may create, change or hand out Full Access, nor touch the
-- role the person holds themself.
DROP POLICY IF EXISTS employee_roles_insert_by_right ON public.employee_roles;
CREATE POLICY employee_roles_insert_by_right ON public.employee_roles FOR INSERT
  WITH CHECK (public.has_permission((SELECT auth.uid()), account_id, 'manage_roles')
              AND COALESCE(permissions ->> 'all', '') <> 'true');
DROP POLICY IF EXISTS employee_roles_update_by_right ON public.employee_roles;
CREATE POLICY employee_roles_update_by_right ON public.employee_roles FOR UPDATE
  USING (public.has_permission((SELECT auth.uid()), account_id, 'manage_roles')
         AND COALESCE(permissions ->> 'all', '') <> 'true'
         AND id IS DISTINCT FROM (SELECT p.employee_role_id FROM public.profiles p WHERE p.user_id = (SELECT auth.uid())))
  WITH CHECK (public.has_permission((SELECT auth.uid()), account_id, 'manage_roles')
         AND COALESCE(permissions ->> 'all', '') <> 'true');
DROP POLICY IF EXISTS employee_devices_select_by_right ON public.employee_devices;
CREATE POLICY employee_devices_select_by_right ON public.employee_devices FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = profile_id
                  AND public.has_permission((SELECT auth.uid()), p.account_id, 'approve_devices')));
DROP POLICY IF EXISTS employee_devices_update_by_right ON public.employee_devices;
CREATE POLICY employee_devices_update_by_right ON public.employee_devices FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = profile_id
                  AND public.has_permission((SELECT auth.uid()), p.account_id, 'approve_devices')))
  WITH CHECK (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = profile_id
                  AND public.has_permission((SELECT auth.uid()), p.account_id, 'approve_devices')));

-- ── W21: remove ONE planner entry, a one-day route included ──
CREATE OR REPLACE FUNCTION public.route_planner_remove(p_assignment_id uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE v_uid uuid := auth.uid(); v_account uuid; r route_plan_assignments;
BEGIN
  v_account := (SELECT account_id FROM profiles WHERE user_id = v_uid);
  PERFORM _route_assert_module(v_account);
  IF NOT has_permission(v_uid, v_account, 'assign_routes')
     AND NOT has_permission(v_uid, v_account, 'manage_route_schedule') THEN
    RAISE EXCEPTION 'Not allowed to change the planner' USING ERRCODE = '42501';
  END IF;
  DELETE FROM route_plan_assignments WHERE id = p_assignment_id AND account_id = v_account RETURNING * INTO r;
  IF r.id IS NULL THEN RAISE EXCEPTION 'This planner entry was already removed' USING ERRCODE = 'no_data_found'; END IF;
  INSERT INTO module_activities(account_id, user_id, module_name, record_id, action, message, details)
  VALUES (v_account, v_uid, 'route', r.route_id, 'schedule_changed', 'Planner slot cleared',
          jsonb_build_object('assignee_id', r.assignee_id, 'day_of_week', r.day_of_week, 'cleared', true));
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE ALL ON FUNCTION public.route_planner_remove(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.route_planner_remove(uuid) TO authenticated;

-- ── W12: a night shift is not closed at midnight ─────────────
-- The midnight job closes shifts nobody punched out of. For a shift that runs
-- past midnight that is the middle of the work, so the close waits until three
-- hours after the shift ends. Day shifts are closed exactly as before.
CREATE OR REPLACE FUNCTION public.night_shift_close_at(p_account_id uuid, p_user_id uuid, p_started_at timestamptz)
RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT ((d.day + 1) + s.end_time::time) AT TIME ZONE d.tz + interval '3 hours'
    FROM (SELECT z.tz, (p_started_at AT TIME ZONE z.tz)::date AS day
            FROM (SELECT account_timezone(p_account_id) AS tz) z) d,
         LATERAL (SELECT p.id FROM profiles p WHERE p.user_id = p_user_id AND p.account_id = p_account_id LIMIT 1) who,
         LATERAL resolve_shift_for(p_account_id, who.id, d.day) s
   WHERE s.end_time::time <= s.start_time::time;
$$;
REVOKE ALL ON FUNCTION public.night_shift_close_at(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.keep_night_shift_open()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF now() < night_shift_close_at(OLD.account_id, OLD.user_id, OLD.started_at) THEN RETURN NULL; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_keep_night_shift_open ON public.tracking_sessions;
CREATE TRIGGER a_keep_night_shift_open BEFORE UPDATE OF ended_at ON public.tracking_sessions
  FOR EACH ROW WHEN (OLD.ended_at IS NULL AND NEW.end_reason = 'auto_midnight')
  EXECUTE FUNCTION public.keep_night_shift_open();

CREATE OR REPLACE FUNCTION public.close_finished_night_shifts()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE n int;
BEGIN
  UPDATE tracking_sessions s SET ended_at = c.close_at, end_reason = 'auto_midnight'
    FROM (SELECT id, night_shift_close_at(account_id, user_id, started_at) AS close_at
            FROM tracking_sessions WHERE ended_at IS NULL AND started_at > now() - interval '3 days') c
   WHERE c.id = s.id AND c.close_at <= now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.close_finished_night_shifts() FROM PUBLIC, anon, authenticated;
DO $$ BEGIN
  PERFORM cron.schedule('close-night-shifts', '15 * * * *', 'SELECT public.close_finished_night_shifts();');
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'night shift timer not set: %', SQLERRM; END $$;

-- ── W10: no area is demanded while Territory is switched off ─
CREATE OR REPLACE FUNCTION public.is_area_scoped_account(p_account_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(
    (SELECT settings->'territory_settings'->>'assignment_mode' = 'area_wise'
            AND module_settings->>'territory' = 'true'
       FROM public.accounts WHERE id = p_account_id), false);
$$;

-- ── N1: a product's row counts only that product's lines ─────
-- The phone and both dashboards ask for the ORDER total per product, which
-- repeats the whole order on every line. The engine now answers with the line
-- figure, so phones already installed are corrected too.
CREATE OR REPLACE FUNCTION public.report_line_measure(p_module text, p_dimensions text[], p_key text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_module IN ('order','sales')
               AND COALESCE(p_dimensions, '{}') && ARRAY['product','category','sub_category','product_category','product_subcategory']
              THEN CASE p_key WHEN 'net_amount' THEN 'item_net_amount'
                              WHEN 'gross_amount' THEN 'item_gross_amount'
                              WHEN 'product_quantity' THEN 'item_product_quantity'
                              WHEN 'base_quantity' THEN 'item_base_quantity' ELSE p_key END
              ELSE p_key END;
$$;
SELECT pg_temp.patch_fn('execute_report', 'report_line_measure',
  'key = p_measures[i]', 'key = public.report_line_measure(p_module, p_dimensions, p_measures[i])');

-- ── N5: cancelled and rejected orders are not sales ──────────
-- Still shown when the person asks for them, by status column or filter.
SELECT pg_temp.patch_fn('execute_report', 'cancelled orders are not sales',
  'IF p_module = ''sales'' THEN
    v_where_clause',
  '-- cancelled orders are not sales
  IF p_module IN (''order'', ''product_summary'')
     AND NOT (''status'' = ANY (COALESCE(p_dimensions, ''{}'')))
     AND NOT (COALESCE(p_filters, ''{}''::jsonb) ? ''status'') THEN
    v_where_clause := array_append(v_where_clause, ''COALESCE(base.status, '''''''') NOT IN (''''Cancelled'''', ''''Rejected'''')'');
  END IF;

  IF p_module = ''sales'' THEN
    v_where_clause');
INSERT INTO public.report_registry_filters(module_name, key, label, sql_where, required_joins)
VALUES ('order', 'status', 'Order Status', 'base.status = ($2::jsonb->>''status'')', '[]'::jsonb)
ON CONFLICT (module_name, key) DO UPDATE SET sql_where = EXCLUDED.sql_where;

UPDATE public.report_registry_measures
   SET sql_select = replace(sql_select, 'o.user_id = base.user_id',
                            'o.user_id = base.user_id AND COALESCE(o.status, '''') NOT IN (''Cancelled'', ''Rejected'')')
 WHERE module_name = 'dsr' AND key IN ('order_count','order_amount','order_quantity')
   AND sql_select NOT LIKE '%NOT IN (''Cancelled''%';

-- ── N6: one meaning of "Collected" ───────────────────────────
-- Approved (at the verified figure) plus Pending, by PAYMENT DATE, everywhere.
-- A rejected payment never came in; it keeps its own DSR column.
UPDATE public.report_registry_measures
   SET sql_select = replace(sql_select, 'IN (''Pending'', ''Rejected'')', '= ''Pending''')
 WHERE module_name = 'dsr' AND key = 'payment_collected';
-- Leave that was refused or is still waiting is not leave taken.
UPDATE public.report_registry_measures
   SET sql_select = replace(sql_select, 'COALESCE(ld.status, '''') <> ''Cancelled''', 'ld.status = ''Approved''')
 WHERE module_name = 'dsr' AND key = 'leave_days';

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['dashboard_payment_daily','dashboard_collection_totals'] LOOP
    PERFORM pg_temp.patch_fn(f, 'p.payment_date', 'p.created_at',
      'COALESCE(p.payment_date::timestamp AT TIME ZONE public.account_timezone(p_account_id), p.created_at)');
  END LOOP;
END $$;

-- ── N9: rupees and visits are never added together ───────────
-- Mixed targets show no sum; the percentage is the average of each target's own.
UPDATE public.report_registry_measures SET sql_select =
  'CASE WHEN COUNT(DISTINCT (base.report_module, base.measure_key)) > 1 THEN NULL ELSE COALESCE(SUM(base.target_value), 0) END'
 WHERE module_name = 'target' AND key = 'target_value';
UPDATE public.report_registry_measures SET sql_select =
  'CASE WHEN COUNT(DISTINCT (base.report_module, base.measure_key)) > 1 OR bool_or(public.target_achieved(base.id) IS NULL) THEN NULL ELSE COALESCE(SUM(public.target_achieved(base.id)), 0) END'
 WHERE module_name = 'target' AND key = 'achieved_value';
UPDATE public.report_registry_measures SET sql_select =
  'CASE WHEN bool_or(public.target_achieved(base.id) IS NULL) THEN NULL WHEN COUNT(DISTINCT (base.report_module, base.measure_key)) > 1 THEN ROUND(AVG(public.target_achieved(base.id) / NULLIF(base.target_value, 0)) * 100, 1) WHEN COALESCE(SUM(base.target_value), 0) = 0 THEN 0 ELSE ROUND((COALESCE(SUM(public.target_achieved(base.id)), 0) / SUM(base.target_value)) * 100, 1) END'
 WHERE module_name = 'target' AND key = 'achievement_pct';
-- A quarterly or yearly target belongs to every month inside it.
UPDATE public.report_registry_filters SET sql_where =
  'base.period_start <= ($2::jsonb->''date_range''->>''end_date'')::date AND base.period_end >= ($2::jsonb->''date_range''->>''start_date'')::date'
 WHERE module_name = 'target' AND key = 'date_range';
