-- ============================================================
-- AI Bundle: a whole visit, several expenses, activities and leave.
--
-- Adds the record types 'visit', 'expenses', 'activity' and 'leave' to what a photo
-- or voice note may be, and lets ai_bundle_status() say so. The phone shows the new
-- screens only when it reads "visit": true and "more": true, so until this runs every
-- phone keeps today's screens.
--
-- Also ai_bundle_credits_asked(): the phone calls it when somebody taps Photo or
-- Speak and no entry is left. The admins of that company then get one message in
-- the bell, once a month.
--
-- What a person may ADD in a visit is not decided here. An order, a payment, a
-- deal and a quotation are saved by their own ways, with their own rights.
--
-- Undo:  ROLLBACK-ai-bundle.md, "Only the visit part".
--
-- The five questions (WORKING-AGREEMENT section 3):
--   1. Second FK between two tables? No.
--   2. A column in an existing .select()? None.
--   3. Trigger, policy or constraint on a table with writes? The check on
--      ai_bundle_usage.record_type gets four more allowed words.
--   4. Can an existing row fail? No, the six old words stay allowed.
--   5. A company without the bundle? Still off, the first test in reserve.
--
-- Safe to run twice. One transaction. Needs 20261227180000_ai_bundle.sql.
-- ============================================================

BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE public.ai_bundle_usage DROP CONSTRAINT IF EXISTS ai_bundle_usage_record_type_check;
ALTER TABLE public.ai_bundle_usage ADD CONSTRAINT ai_bundle_usage_record_type_check
  CHECK (record_type IN ('customer','lead','order','quotation','expense','payment','visit','expenses','activity','leave'));

-- As before, with 'visit' and 'more' true for a company that has the bundle.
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
  RETURN jsonb_build_object('enabled', true, 'max_voice_seconds', v_seconds, 'visit', true, 'more', true)
      || public.ai_bundle_usage_json(f.used, f.entry_limit);
END
$$;

-- As before, with four more types. 'visit': a plan with field visits, and the right to
-- check in. 'expenses': as one expense. 'activity' and 'leave' are in every plan; the
-- right for leave is the one that opens the Leaves screen, everybody may apply there.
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
     OR p_record_type IS NULL OR p_record_type NOT IN ('customer','lead','order','quotation','expense','payment','visit','expenses','activity','leave')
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
                   ('payment',   'sfa', 'payment',   'create_payments'),
                   ('visit',     'wfa', NULL,        'mobile_visit_checkin'),
                   ('expenses',  'wfa', 'expense',   'create_expenses'),
                   ('activity',  NULL,  NULL,        'create_task'),
                   ('leave',     NULL,  NULL,        'view_leaves')) AS t(rec, line, module, perm)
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

-- Somebody wanted to use Photo or Speak and nothing is left. True when the admins were
-- told now, false when there was no reason to or they know already. It takes nothing from
-- the phone: whether the entries are finished is counted here.
CREATE OR REPLACE FUNCTION public.ai_bundle_credits_asked()
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid;
  v_me      uuid;
  v_month   date := public.ai_bundle_month(now());
  v_told    integer;
  f record;
BEGIN
  SELECT b.account_id, p.id INTO v_account, v_me
    FROM public.profiles p
    JOIN public.accounts a ON a.id = p.account_id AND a.deleted_at IS NULL
    JOIN public.ai_bundle_accounts b ON b.account_id = a.id
   WHERE p.user_id = auth.uid()
     AND coalesce(p.status, 'active') = 'active'
     AND b.enabled
     AND (b.ends_on IS NULL OR b.ends_on >= public.ai_bundle_day(now()))
   LIMIT 1;
  IF v_account IS NULL THEN RETURN false; END IF;

  -- One at a time, so two phones cannot both send the message.
  PERFORM 1 FROM public.ai_bundle_accounts WHERE account_id = v_account FOR UPDATE;
  SELECT * INTO f FROM public.ai_bundle_figures(v_account, v_month);
  IF f.used < f.entry_limit THEN RETURN false; END IF;

  INSERT INTO public.notifications (account_id, recipient_user_id, category, title, body, data)
  SELECT v_account, p.id, 'ai_credits', 'AI credits are finished',
         'Somebody in your team wanted to use AI Photo or Speak, but the credits of this month are used. Buy more credits to use AI again.',
         jsonb_build_object('month', v_month)
    FROM public.profiles p
   WHERE p.account_id = v_account AND p.id <> v_me
     AND p.account_role IN ('owner', 'admin') AND coalesce(p.status, 'active') = 'active'
     AND NOT EXISTS (SELECT 1 FROM public.notifications n
                      WHERE n.recipient_user_id = p.id AND n.category = 'ai_credits'
                        AND n.data ->> 'month' = v_month::text);
  GET DIAGNOSTICS v_told = ROW_COUNT;
  RETURN v_told > 0;
END
$$;

-- CREATE OR REPLACE keeps who may call what. Said again, because a wrong answer here
-- would let a phone reserve entries by itself.
REVOKE ALL ON FUNCTION public.ai_bundle_status() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_bundle_reserve(uuid, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_bundle_credits_asked() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_bundle_status() TO authenticated;
GRANT EXECUTE ON FUNCTION public.ai_bundle_credits_asked() TO authenticated;
GRANT EXECUTE ON FUNCTION public.ai_bundle_reserve(uuid, uuid, uuid, text, text) TO service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';
