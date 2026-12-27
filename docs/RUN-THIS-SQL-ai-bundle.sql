-- OZZO: Smart Selling refresh + AI Bundle. One paste. Safe to run twice.
BEGIN;
SET LOCAL lock_timeout = '3s';

-- Stops here, with nothing changed, if an earlier file is missing.
DO $check$
BEGIN
  IF to_regprocedure('public.smart_selling_compute(uuid,uuid[],date)') IS NULL
     OR to_regprocedure('public.smart_selling_reader_account()') IS NULL THEN
    RAISE EXCEPTION 'STOP: the Smart Selling database file has not been run yet. Nothing was changed.';
  END IF;
  IF to_regprocedure('public.has_permission(uuid,uuid,text)') IS NULL
     OR to_regprocedure('public.account_has_line(uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'STOP: an older OZZO database file is missing. Nothing was changed.';
  END IF;
END
$check$;

-- ===== PART 1: 20261227160000_smart_selling_refresh_customer.sql =====

-- Smart Selling: bring ONE customer up to date now, not at the next 10-minute run.
--
-- The founder booked an order at 14:32 and the shop still said "due since last 8
-- days" until the 14:40 run. The phone now calls this after it saves an order and
-- when a customer is opened.
--
-- Still NOT a trigger on orders: a fault here must never stop an order saving.
-- The 10-minute and nightly runs stay as they are and remain the safety net.
--
-- Needs 20261227120000_smart_selling_summary.sql.

CREATE OR REPLACE FUNCTION public.smart_selling_refresh_customer(p_contact_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
-- If a big run is holding this customer, give up: that run is doing the work.
SET lock_timeout = '2s'
AS $$
DECLARE
  -- Null unless the caller's company has it switched on AND they may view orders.
  v_account uuid := public.smart_selling_reader_account();
BEGIN
  -- Silent for a customer of another company, so it cannot be used to ask
  -- whether one exists.
  IF v_account IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.contacts c WHERE c.id = p_contact_id AND c.account_id = v_account
  ) THEN
    RETURN;
  END IF;
  PERFORM public.smart_selling_compute(v_account, ARRAY[p_contact_id]);
END;
$$;

COMMENT ON FUNCTION public.smart_selling_refresh_customer(uuid) IS
  'Recalculates one customer''s buying pattern for a signed-in user of that company. Returns nothing; the figures are read from customer_selling_summary under its own rules.';

REVOKE ALL ON FUNCTION public.smart_selling_refresh_customer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.smart_selling_refresh_customer(uuid) TO authenticated;

-- ===== PART 2: 20261227180000_ai_bundle.sql =====

-- ============================================================
-- AI Bundle (Snap & Speak): who has it, how much, and what was used.
--
-- Design: docs/superpowers/specs/2026-12-27-ai-bundle-design.md
-- Undo:   ROLLBACK-ai-bundle.md
--
-- The five questions (WORKING-AGREEMENT section 3):
--   1. Second FK between two tables? No. Three new tables, each pointing only at
--      accounts. The people columns (user_id, updated_by, created_by) carry NO
--      foreign key on purpose, see ai_bundle_usage.
--   2. A column in an existing .select()? None. No existing table is altered.
--   3. Trigger, policy or constraint on a table with writes? None. The new
--      tables have RLS on and no policy at all.
--   4. Can an existing row fail? There are no existing rows.
--   5. A company that never bought it? No row means off, everywhere below.
--
-- Safe to run twice. One transaction.
-- ============================================================

-- The foreign keys to accounts need a lock that every other writer queues behind.
-- A timeout leaves nothing behind: just run the file again.

-- ── Tables ───────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.ai_bundle_accounts (
  account_id        uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  enabled           boolean NOT NULL DEFAULT false,
  ends_on           date,
  seats             integer CHECK (seats > 0),
  entries_per_user  integer NOT NULL DEFAULT 150 CHECK (entries_per_user BETWEEN 0 AND 10000),
  max_voice_seconds integer NOT NULL DEFAULT 60  CHECK (max_voice_seconds BETWEEN 5 AND 120),
  strong_percent    integer NOT NULL DEFAULT 30  CHECK (strong_percent BETWEEN 0 AND 100),
  note              text,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  updated_by        uuid
);
COMMENT ON TABLE public.ai_bundle_accounts IS
  'AI Bundle switch and limits, one row per company. No row = off. Written only by Super Admin through the service role.';
COMMENT ON COLUMN public.ai_bundle_accounts.ends_on IS 'Last day it works, India date. NULL = no end.';
COMMENT ON COLUMN public.ai_bundle_accounts.seats IS 'NULL = the paid user count, accounts.user_count.';

CREATE TABLE IF NOT EXISTS public.ai_bundle_packs (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  month      date NOT NULL CHECK (extract(day FROM month) = 1),
  entries    integer NOT NULL CHECK (entries > 0),
  note       text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);
CREATE INDEX IF NOT EXISTS ai_bundle_packs_account_month_idx
  ON public.ai_bundle_packs (account_id, month);
COMMENT ON TABLE public.ai_bundle_packs IS 'Extra entries for one company for one month. They do not carry over.';

CREATE TABLE IF NOT EXISTS public.ai_bundle_usage (
  request_id    uuid NOT NULL,
  account_id    uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL,
  record_type   text NOT NULL CHECK (record_type IN ('customer','lead','order','quotation','expense','payment')),
  kind          text NOT NULL CHECK (kind IN ('photo','voice')),
  month         date NOT NULL CHECK (extract(day FROM month) = 1),
  state         text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved','done','failed')),
  tries         integer NOT NULL DEFAULT 1 CHECK (tries > 0),
  reserved_at   timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz,
  strong        boolean NOT NULL DEFAULT false,
  model         text,
  input_tokens  integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  audio_seconds numeric NOT NULL DEFAULT 0,
  cost_paise    numeric(12,3) NOT NULL DEFAULT 0,
  error_code    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  -- The id is made on a phone. Keyed by company, so one company's id can neither
  -- block another's nor tell anybody that it exists.
  PRIMARY KEY (account_id, request_id)
);
CREATE INDEX IF NOT EXISTS ai_bundle_usage_month_account_idx
  ON public.ai_bundle_usage (month, account_id);
CREATE INDEX IF NOT EXISTS ai_bundle_usage_user_recent_idx
  ON public.ai_bundle_usage (account_id, user_id, reserved_at);
COMMENT ON TABLE public.ai_bundle_usage IS
  'One row per photo or voice note. Never the photo, the voice or the text that was read.';
COMMENT ON COLUMN public.ai_bundle_usage.user_id IS
  'auth user id. No foreign key on purpose: it would give PostgREST a second path between accounts and profiles, and deleting a person must not delete what was spent.';
COMMENT ON COLUMN public.ai_bundle_usage.reserved_at IS
  'When the LATEST try started. The 10-minute hold and the hourly limit both read this, not created_at.';

ALTER TABLE public.ai_bundle_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_bundle_packs    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_bundle_usage    ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_bundle_accounts, public.ai_bundle_packs, public.ai_bundle_usage FROM PUBLIC, anon, authenticated;
GRANT  ALL ON public.ai_bundle_accounts, public.ai_bundle_packs, public.ai_bundle_usage TO service_role;

-- ── Internal helpers ─────────────────────────────────────────

-- Takes the moment as an argument so the month boundary can be tested.
CREATE OR REPLACE FUNCTION public.ai_bundle_month(p_at timestamptz)
RETURNS date
LANGUAGE sql STABLE
SET search_path = ''
AS $$ SELECT date_trunc('month', p_at AT TIME ZONE 'Asia/Kolkata')::date $$;

-- Today in India, for ends_on. An argument for the same reason.
CREATE OR REPLACE FUNCTION public.ai_bundle_day(p_at timestamptz)
RETURNS date
LANGUAGE sql STABLE
SET search_path = ''
AS $$ SELECT (p_at AT TIME ZONE 'Asia/Kolkata')::date $$;

CREATE OR REPLACE FUNCTION public.ai_bundle_figures(p_account_id uuid, p_month date)
RETURNS TABLE (seats integer, entry_limit bigint, used bigint, strong_used bigint)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  WITH s AS (
    SELECT coalesce(
             b.seats,
             nullif(a.user_count, 0),
             (SELECT count(*)::integer FROM public.profiles p
               WHERE p.account_id = a.id AND coalesce(p.status, 'active') = 'active')
           ) AS seats,
           coalesce(b.entries_per_user, 0) AS each
      FROM public.accounts a
      LEFT JOIN public.ai_bundle_accounts b ON b.account_id = a.id
     WHERE a.id = p_account_id
  )
  SELECT s.seats,
         s.seats::bigint * s.each
           + coalesce((SELECT sum(k.entries) FROM public.ai_bundle_packs k
                        WHERE k.account_id = p_account_id AND k.month = p_month), 0),
         u.used, u.strong_used
    FROM s,
         (SELECT count(*) FILTER (WHERE x.state = 'done'
                    OR (x.state = 'reserved' AND x.reserved_at > now() - interval '10 minutes')) AS used,
                 -- Any state: a strong read that failed was paid for too.
                 count(*) FILTER (WHERE x.strong) AS strong_used
            FROM public.ai_bundle_usage x
           WHERE x.account_id = p_account_id AND x.month = p_month) u
$$;

-- The four keys every answer carries.
CREATE OR REPLACE FUNCTION public.ai_bundle_usage_json(p_used bigint, p_limit bigint)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'used', coalesce(p_used, 0),
    'limit', coalesce(p_limit, 0),
    'remaining', greatest(coalesce(p_limit, 0) - coalesce(p_used, 0), 0),
    'resets_on', to_char(public.ai_bundle_month(now()) + interval '1 month', 'YYYY-MM-DD'))
$$;

-- ── Status: any signed-in person, about their own company ────

CREATE OR REPLACE FUNCTION public.ai_bundle_status()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid;
  v_seconds integer;
  f record;
BEGIN
  SELECT b.account_id, b.max_voice_seconds INTO v_account, v_seconds
    FROM public.profiles p
    JOIN public.accounts a ON a.id = p.account_id AND a.deleted_at IS NULL
    JOIN public.ai_bundle_accounts b ON b.account_id = a.id
   WHERE p.user_id = auth.uid()
     AND coalesce(p.status, 'active') = 'active'
     AND b.enabled
     AND (b.ends_on IS NULL OR b.ends_on >= public.ai_bundle_day(now()))
   LIMIT 1;

  IF v_account IS NULL THEN
    RETURN jsonb_build_object('enabled', false, 'max_voice_seconds', 0) || public.ai_bundle_usage_json(0, 0);
  END IF;

  SELECT * INTO f FROM public.ai_bundle_figures(v_account, public.ai_bundle_month(now()));
  RETURN jsonb_build_object('enabled', true, 'max_voice_seconds', v_seconds)
      || public.ai_bundle_usage_json(f.used, f.entry_limit);
END
$$;

-- ── Reserve: called before any AI is paid for ────────────────

CREATE OR REPLACE FUNCTION public.ai_bundle_reserve(
  p_account_id uuid, p_user_id uuid, p_request_id uuid, p_record_type text, p_kind text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_month   date := public.ai_bundle_month(now());
  v_bundle  public.ai_bundle_accounts%ROWTYPE;
  v_row     public.ai_bundle_usage%ROWTYPE;
  v_modules jsonb;
  v_module  text;
  v_line    text;
  v_right   text;
  v_code    text;
  v_retry   boolean;
  v_holds   boolean := false;
  f record;
BEGIN
  IF p_request_id IS NULL
     OR p_record_type IS NULL OR p_record_type NOT IN ('customer','lead','order','quotation','expense','payment')
     OR p_kind IS NULL OR p_kind NOT IN ('photo','voice') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'bad_request') || public.ai_bundle_usage_json(0, 0);
  END IF;

  -- One reservation at a time per company. Everything counted below is counted
  -- after this lock is held, so two phones cannot both see the last entry free.
  SELECT * INTO v_bundle FROM public.ai_bundle_accounts WHERE account_id = p_account_id FOR UPDATE;
  IF NOT FOUND OR NOT v_bundle.enabled
     OR v_bundle.ends_on < public.ai_bundle_day(now()) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_enabled') || public.ai_bundle_usage_json(0, 0);
  END IF;

  SELECT * INTO f FROM public.ai_bundle_figures(p_account_id, v_month);

  -- An active person of this company, and the company not deleted: the same two
  -- tests as is_account_member(), which cannot be used here because it asks
  -- about auth.uid() and the caller is the server.
  SELECT a.module_settings INTO v_modules
    FROM public.profiles p
    JOIN public.accounts a ON a.id = p.account_id
   WHERE p.user_id = p_user_id AND p.account_id = p_account_id
     AND a.deleted_at IS NULL AND coalesce(p.status, 'active') = 'active';
  IF NOT FOUND THEN
    v_code := 'no_right';
  ELSE
    SELECT t.line, t.module, t.perm INTO v_line, v_module, v_right
      FROM (VALUES ('customer',  NULL,  NULL,        'create_contacts'),
                   ('lead',      'crm', NULL,        'create_leads'),
                   ('order',     'sfa', NULL,        'create_orders'),
                   ('quotation', 'crm', 'quotation', 'create_quotations'),
                   ('expense',   'wfa', 'expense',   'create_expenses'),
                   ('payment',   'sfa', 'payment',   'create_payments')) AS t(rec, line, module, perm)
     WHERE t.rec = p_record_type;

    -- A module key that is absent (or not true/false) falls back the way
    -- normalizeModuleSettings does in both apps: payment off, the others on.
    IF NOT coalesce(public.has_permission(p_user_id, p_account_id, v_right), false)
       OR (v_line IS NOT NULL AND NOT coalesce(public.account_has_line(p_account_id, v_line), false))
       OR (v_module IS NOT NULL AND NOT CASE
             WHEN jsonb_typeof(v_modules -> v_module) = 'boolean' THEN (v_modules ->> v_module)::boolean
             ELSE v_module <> 'payment' END) THEN
      v_code := 'no_right';
    END IF;
  END IF;

  -- 30 tries an hour. reserved_at is the row's LATEST try, so a retry of an old
  -- row counts now. That row's earlier tries are counted with it: at most two
  -- too many, never one too few.
  IF v_code IS NULL AND (
       SELECT coalesce(sum(x.tries), 0) FROM public.ai_bundle_usage x
        WHERE x.account_id = p_account_id AND x.user_id = p_user_id
          AND x.reserved_at > now() - interval '1 hour') >= 30 THEN
    v_code := 'too_many_tries';
  END IF;

  IF v_code IS NULL THEN
    -- FOR UPDATE: ai_bundle_finish takes no company lock, and a 'done' written
    -- between this read and the update below must not be turned back.
    SELECT * INTO v_row FROM public.ai_bundle_usage
     WHERE account_id = p_account_id AND request_id = p_request_id FOR UPDATE;
    v_retry := FOUND;
    IF v_retry THEN
      IF v_row.user_id <> p_user_id OR v_row.record_type <> p_record_type OR v_row.kind <> p_kind THEN
        v_code := 'bad_request';
      ELSIF v_row.tries >= 3 THEN
        v_code := 'too_many_tries';
      ELSE
        -- Does it hold a place already? Done holds one for good, in its own
        -- month. A live reservation holds one in this month.
        v_holds := v_row.state = 'done'
          OR (v_row.state = 'reserved' AND v_row.month = v_month
              AND v_row.reserved_at > now() - interval '10 minutes');
      END IF;
    END IF;
  END IF;

  IF v_code IS NULL AND NOT v_holds THEN
    -- Counted again: waiting for the row above may have let a finish through.
    SELECT * INTO f FROM public.ai_bundle_figures(p_account_id, v_month);
    IF f.used >= f.entry_limit THEN
      v_code := 'limit_reached';
    END IF;
  END IF;

  IF v_code IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', v_code) || public.ai_bundle_usage_json(f.used, f.entry_limit);
  END IF;

  IF v_retry THEN
    -- A done entry stays done while it is read again: it is counted once, and a
    -- failure this time takes nothing away.
    UPDATE public.ai_bundle_usage
       SET tries = tries + 1,
           reserved_at = now(),
           state = CASE WHEN state = 'done' THEN 'done' ELSE 'reserved' END,
           month = CASE WHEN state = 'done' THEN month ELSE v_month END
     WHERE account_id = p_account_id AND request_id = p_request_id;
  ELSE
    INSERT INTO public.ai_bundle_usage (request_id, account_id, user_id, record_type, kind, month)
    VALUES (p_request_id, p_account_id, p_user_id, p_record_type, p_kind, v_month);
  END IF;

  -- The strong share is counted per entry: one entry read strongly on all three
  -- of its tries uses it once.
  SELECT * INTO f FROM public.ai_bundle_figures(p_account_id, v_month);
  RETURN jsonb_build_object(
           'ok', true,
           'max_voice_seconds', v_bundle.max_voice_seconds,
           'allow_strong', f.strong_used < ceil(f.entry_limit * v_bundle.strong_percent / 100.0))
      || public.ai_bundle_usage_json(f.used, f.entry_limit);
END
$$;

-- ── Finish: called once after every reserved try ─────────────

CREATE OR REPLACE FUNCTION public.ai_bundle_finish(
  p_account_id uuid, p_request_id uuid, p_outcome text, p_strong boolean, p_model text,
  p_input_tokens integer, p_output_tokens integer, p_audio_seconds numeric, p_cost_paise numeric,
  p_error_code text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  f record;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('done', 'failed') THEN
    RAISE EXCEPTION 'ai_bundle_finish: outcome must be done or failed' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- Costs are added, not replaced: every try is paid for, failures too.
  UPDATE public.ai_bundle_usage
     SET state         = CASE WHEN state = 'done' THEN 'done' ELSE p_outcome END,
         finished_at   = now(),
         strong        = strong OR coalesce(p_strong, false),
         model         = coalesce(p_model, model),
         input_tokens  = input_tokens  + greatest(coalesce(p_input_tokens, 0), 0),
         output_tokens = output_tokens + greatest(coalesce(p_output_tokens, 0), 0),
         audio_seconds = audio_seconds + greatest(coalesce(p_audio_seconds, 0), 0),
         cost_paise    = cost_paise    + greatest(coalesce(p_cost_paise, 0), 0),
         error_code    = CASE WHEN state = 'done' OR p_outcome = 'done' THEN NULL ELSE p_error_code END
   WHERE account_id = p_account_id AND request_id = p_request_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ai_bundle_finish: no such entry' USING ERRCODE = 'no_data_found';
  END IF;

  SELECT * INTO f FROM public.ai_bundle_figures(p_account_id, public.ai_bundle_month(now()));
  RETURN public.ai_bundle_usage_json(f.used, f.entry_limit);
END
$$;

-- ── Super Admin: one month, every company ────────────────────
-- photo + voice = used. cost_paise is everything spent, failures included.
-- Settings have no history, so a past month shows TODAY's seats and limit.

CREATE OR REPLACE FUNCTION public.ai_bundle_admin_usage(p_month date)
RETURNS TABLE (account_id uuid, seats integer, entry_limit bigint, used bigint, photo bigint, voice bigint,
               failed bigint, strong bigint, cost_paise numeric, last_used_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  WITH m AS (SELECT date_trunc('month', p_month::timestamp)::date AS month),
  u AS (
    SELECT x.account_id,
           count(*) FILTER (WHERE x.kind = 'photo' AND (x.state = 'done'
             OR (x.state = 'reserved' AND x.reserved_at > now() - interval '10 minutes'))) AS photo,
           count(*) FILTER (WHERE x.kind = 'voice' AND (x.state = 'done'
             OR (x.state = 'reserved' AND x.reserved_at > now() - interval '10 minutes'))) AS voice,
           count(*) FILTER (WHERE x.state = 'failed') AS failed,
           sum(x.cost_paise) AS cost_paise,
           max(x.reserved_at) AS last_used_at
      FROM public.ai_bundle_usage x, m
     WHERE x.month = m.month
     GROUP BY x.account_id
  ),
  who AS (SELECT b.account_id FROM public.ai_bundle_accounts b UNION SELECT u.account_id FROM u)
  SELECT who.account_id, f.seats, f.entry_limit, f.used,
         coalesce(u.photo, 0), coalesce(u.voice, 0), coalesce(u.failed, 0), f.strong_used,
         coalesce(u.cost_paise, 0), u.last_used_at
    FROM who
    CROSS JOIN m
    CROSS JOIN LATERAL public.ai_bundle_figures(who.account_id, m.month) f
    LEFT JOIN u ON u.account_id = who.account_id
$$;

-- ── Who may call what ────────────────────────────────────────
-- Supabase's default privileges hand EXECUTE on every new function to anon and
-- authenticated by name, so revoking from PUBLIC alone would leave them in.

REVOKE ALL ON FUNCTION public.ai_bundle_month(timestamptz)            FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_bundle_day(timestamptz)              FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_bundle_figures(uuid, date)           FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_bundle_usage_json(bigint, bigint)    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_bundle_status()                      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_bundle_reserve(uuid, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_bundle_finish(uuid, uuid, text, boolean, text, integer, integer, numeric, numeric, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_bundle_admin_usage(date)             FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.ai_bundle_status()                   TO authenticated;
GRANT EXECUTE ON FUNCTION public.ai_bundle_reserve(uuid, uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.ai_bundle_finish(uuid, uuid, text, boolean, text, integer, integer, numeric, numeric, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.ai_bundle_admin_usage(date)          TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- The answer you should see: 1 | 3 | 4 | 0
SELECT
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'smart_selling_refresh_customer') AS smart_selling,
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
      AND c.relname IN ('ai_bundle_accounts', 'ai_bundle_packs', 'ai_bundle_usage')) AS ai_tables,
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('ai_bundle_status', 'ai_bundle_reserve', 'ai_bundle_finish', 'ai_bundle_admin_usage')) AS ai_functions,
  (SELECT count(*) FROM public.ai_bundle_accounts WHERE enabled) AS companies_switched_on;
