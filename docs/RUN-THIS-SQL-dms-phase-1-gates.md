# Run this SQL — the portal now checks each right before it saves

> **This is block 2 of 3. Run `RUN-THIS-SQL-dms-phase-1-rights.md` first.**
> This one will not run without it: it uses a small function the first block
> creates. If you paste it first, the database will say that function does not
> exist, and nothing will have changed.

One block, and a long one. Copy everything inside the box at the bottom, paste
it into Supabase → **SQL Editor** → **Run**.

## What it gives you

**Five of the eight rights are enforced from now on:** Place order, Add a shop,
Create dispatch, Record payment and See reports. Nine of the portal's actions
now ask "is this distributor allowed?" before they save or show anything, and
one more, the add-a-shop check, is rewritten so it needs both switches (see
below). Asking in the database, not just on the screen, means a right cannot be
got around. This takes effect **the moment you paste this block**.

**The other three do nothing yet:** Approve or reject sales orders, Mark In
Transit and Mark Delivered. Ticking or unticking them is saved, but nothing
reads them until a later phase, so unticking one does **not** stop that
distributor from anything today.

In the portal, what a distributor cannot do is **hidden, not broken**: the
Reports menu item, and the add-shop, record-payment, dispatch and new-order
buttons simply are not there. The buttons disappear only once the new portal
version is live. What the database refuses works from the moment you paste.

> **Order matters:** paste all three blocks first, then deploy the two apps.
> See the end of the first document, "Paste first, deploy second".

## The one rule worth knowing

**Adding a shop needs two yeses:** the company-wide switch in Settings → DMS
**and** the "Add a shop" box on that distributor. Either one off, and a shop
cannot be added.

## What it does not touch

No table and no column is changed, and no data is moved. It re-writes nine
existing functions so each asks first, and re-writes the add-a-shop check, so
ten functions are re-issued in all.
Every distributor who had a login before still has all eight, so on the day you
paste this nobody finds a button missing.

## Order of work

Paste all three blocks first, then deploy the two apps. See the end of
`RUN-THIS-SQL-dms-phase-1-rights.md`, "Paste first, deploy second".

## What to check afterwards

Do these checks **once both apps are live**. The tick boxes and the hidden
buttons belong to the new apps; before they are deployed there is nothing to
see, and that does not mean the SQL failed.

Pasting this block again is safe: it only replaces functions, and replacing them
twice changes nothing.

1. Sign in to the portal as a distributor who has all eight. Everything works
   as before.
2. In Customers, untick **Record payment** for a test distributor. Reload their
   portal: the record-payment button is gone.
3. Tick it again.

```sql
-- ============================================================
-- Every DMS portal write asks for its right first.
--
-- Spec §4.5: "A right checked only in the browser is not a right" (R5).
--
-- Each function below is its newest definition, re-issued with ONE block added
-- immediately after its existing "is there a portal caller at all" check:
--
--     IF NOT public.portal_right('<key>') THEN
--       RAISE EXCEPTION '...' USING ERRCODE = 'insufficient_privilege';
--     END IF;
--
-- The two checks stay separate on purpose. "You are not a portal user" and "you
-- are, but you may not do this" are different refusals, and collapsing them
-- would tell an outsider guessing uuids which of the two they had hit.
--
-- Each refusal keeps the style its function already had:
--   - the writes RAISE insufficient_privilege (place_order, record_payment,
--     set_payment_status, create_dispatch);
--   - portal_create_customer already answers every refusal with NULL, so its
--     add_shop gate does too;
--   - the four reports never raise. They already answer a non-portal caller with
--     their own empty shape, and the gate is one more condition on that same IF.
--     A raise inside a STABLE function a page awaits takes the whole page down
--     instead of hiding a link.
--
-- Which key guards which function:
--   place_order      portal_place_order
--   add_shop         portal_create_customer, portal_can_create_customer
--   dispatch_goods   portal_create_dispatch
--   record_payment   portal_record_payment, portal_set_payment_status
--   view_reports     portal_report_sales / _orders / _collection / _outstanding
-- approve_orders, mark_in_transit and mark_delivered guard nothing yet: they are
-- consumed by functions that arrive in Phases 2 and 3.
--
-- portal_can_create_customer is REWRITTEN rather than gated: the effective answer
-- is the company's switch AND the contact's right, so a ticked box on one
-- customer can never turn the feature on for a company that never wanted it.
-- Its switch is read as TEXT and compared to 'true', not cast to boolean: since
-- the previous migration portal_me() calls this function, so a cast that raised
-- on a malformed setting would take down every portal screen, not just add-a-shop.
--
-- THE FIVE QUESTIONS: no column is touched, no table is written, no trigger,
-- policy or constraint is added or altered, no existing row can fail anything,
-- and a tenant who has not configured the feature is unaffected because the
-- previous migration's backfill gave every existing login all eight rights. The
-- only risk is a mistyped body, which is why every function here is copied from
-- its newest definition rather than retyped, and why each gate has a paired
-- scenario.
--
-- CREATE OR REPLACE keeps each function's owner and grants, so none are
-- re-issued here.
--
-- SEARCH PATH: each function keeps exactly what it already declares.
-- portal_create_dispatch is `SET search_path TO 'public'`, NOT '', because it
-- fires trg_set_dispatch_number and trg_sync_order_dispatch_status and both name
-- their tables unqualified. Changing it to '' is how portal_place_order answered
-- 404 for a week.
-- ============================================================

begin;


CREATE OR REPLACE FUNCTION public.portal_can_create_customer()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  select coalesce(
    (select (a.settings->'dms_settings'->>'allow_customer_create') = 'true'
              and (c.dms_rights ->> 'add_shop') = 'true'
       from public.portal_caller() pc
       join public.accounts a on a.id = pc.account_id
       join public.contacts c on c.id = pc.contact_id),
    false);
$$;


CREATE OR REPLACE FUNCTION public.portal_create_customer(
  p_name    text,
  p_company text DEFAULT NULL,
  p_phone   text DEFAULT NULL,
  p_address text DEFAULT NULL,
  p_city    text DEFAULT NULL,
  p_gstin   text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller  uuid;
  v_account uuid;
  v_owner   uuid;
  v_level   int;
  v_new     uuid;
BEGIN
  SELECT contact_id, account_id INTO v_caller, v_account FROM public.portal_caller();
  IF v_caller IS NULL THEN
    RETURN NULL;
  END IF;

  -- add_shop: answered the way this function answers every refusal, with NULL.
  -- NOTE: this gate is redundant with the portal_can_create_customer() check on the
  -- next lines, which now includes add_shop itself. It is kept deliberately so the
  -- function states its own requirement, but no scenario can detect its removal.
  IF NOT public.portal_right('add_shop') THEN
    RETURN NULL;
  END IF;

  IF NOT public.portal_can_create_customer() THEN
    RETURN NULL;
  END IF;

  IF coalesce(btrim(p_name), '') = '' OR coalesce(btrim(p_phone), '') = '' THEN
    RAISE EXCEPTION 'A name and a phone number are needed.' USING ERRCODE = '23514';
  END IF;

  -- The owner and the level both come from the caller's own row. Neither is a
  -- parameter, so neither can be supplied by a browser.
  SELECT user_id, hierarchy_level INTO v_owner, v_level
    FROM public.contacts WHERE id = v_caller;

  -- parent_locked, and this is not a detail. In AREA mapping mode
  -- trg_area_parent_sync owns parent_id: it fires BEFORE INSERT and replaces
  -- whatever was passed with the parent its area/level table resolves — which
  -- for a brand-new shop with no territory is NULL. The shop would then belong
  -- to nobody, and portal_visible_contact_ids walks parent_id, so the
  -- distributor who had just added it could not see it. parent_locked is that
  -- trigger's own documented escape hatch ("deliberately overridden, leave
  -- it"), and a shop a distributor adds IS a deliberate override: they supply
  -- it. Scenario V3b proves it with the account in area mode.
  INSERT INTO public.contacts (
    account_id, user_id, name, company, phone, address, city, gst_number,
    parent_id, parent_locked, hierarchy_level, created_via
  ) VALUES (
    v_account, v_owner, btrim(p_name), nullif(btrim(coalesce(p_company, '')), ''),
    btrim(p_phone), nullif(btrim(coalesce(p_address, '')), ''),
    nullif(btrim(coalesce(p_city, '')), ''), nullif(btrim(upper(coalesce(p_gstin, ''))), ''),
    v_caller,
    true,
    CASE WHEN v_level IS NULL THEN NULL ELSE v_level + 1 END,
    'portal'
  )
  RETURNING id INTO v_new;

  RETURN v_new;
END;
$$;

CREATE OR REPLACE FUNCTION public.portal_place_order(
  p_order_id     uuid,
  p_buyer_id     uuid,
  p_date         date    DEFAULT NULL,
  p_lines        jsonb   DEFAULT '[]'::jsonb,
  p_notes        text    DEFAULT NULL,
  p_quoted_total numeric DEFAULT NULL,
  p_accept       jsonb   DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_caller    uuid;
  v_acct      uuid;
  v_ids       uuid[];
  v_existing  record;
  v_today     date;
  v_lines     jsonb;
  v_applied   jsonb;
  v_bad       int;
  v_result    jsonb;
  v_expected  numeric;
  v_credit    text;
  v_owner     uuid;
BEGIN
  -- 1. Is this a portal login at all? portal_caller() is empty for an employee,
  --    for a revoked login, and for an account whose DMS add-on was taken away
  --    (it checks account_has_line itself), so this one question covers three
  --    of the plan's five checks. A second copy of the add-on check here would
  --    be a rule whose removal broke nothing.
  SELECT contact_id, account_id INTO v_caller, v_acct FROM public.portal_caller();
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'You cannot place orders. Ask your company.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NOT public.portal_right('place_order') THEN
    RAISE EXCEPTION 'Your company has not given this login the right to place orders.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'This order has no id.' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- 2. Whose order is this? Only themselves, or someone below them.
  v_ids := public.portal_visible_contact_ids();
  IF p_buyer_id IS NULL OR NOT (p_buyer_id = any(v_ids)) THEN
    RAISE EXCEPTION 'That customer is not one of yours.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- 3. A retried submit must replay, not duplicate — and must not become a way
  --    to read somebody else's order. create_order replays by id and returns
  --    the existing order NUMBER, so without this check a guessed id would hand
  --    an outsider a real order number from another tenant.
  SELECT o.id, o.order_number, o.contact_id, o.pricing_status
    INTO v_existing FROM public.orders o WHERE o.id = p_order_id;
  IF v_existing.id IS NOT NULL THEN
    IF NOT (v_existing.contact_id = any(v_ids)) THEN
      RAISE EXCEPTION 'That order is not yours.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN jsonb_build_object(
      'order_id', v_existing.id, 'order_number', v_existing.order_number,
      'pricing_status', v_existing.pricing_status, 'idempotent_replay', true);
  END IF;

  -- 4. A blacklisted buyer cannot be ordered for, and is not told why.
  IF EXISTS (SELECT 1 FROM public.contacts c
              WHERE c.id = p_buyer_id AND c.buying_status = 'blacklist') THEN
    RAISE EXCEPTION 'Orders are blocked for this customer. Ask your company.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- 5. The lines, normalised, then every product checked. An inactive or
  --    deleted product is refused rather than priced at zero.
  v_lines := public.portal_normalize_lines(v_acct, p_lines);
  IF v_lines = '[]'::jsonb THEN
    RAISE EXCEPTION 'Add at least one product.' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT count(*) INTO v_bad
    FROM jsonb_array_elements(v_lines) ln
   WHERE NOT EXISTS (
     SELECT 1 FROM public.products p
      WHERE p.id = (ln->>'product_id')::uuid
        AND p.account_id = v_acct
        AND coalesce(p.active, true));
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'A product on this order is not available.'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- 6. The date is today in the ACCOUNT's own day, never the browser's. A
  --    distributor choosing the date is a distributor moving an order into last
  --    month, which moves money between two months' reports.
  v_today := (now() AT TIME ZONE public.account_timezone(v_acct))::date;
  IF p_date IS NOT NULL AND p_date <> v_today THEN
    RAISE EXCEPTION 'An order can only be dated today.'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- 7. Apply the offers, from the detector rather than from the browser, and
  --    hand the result to the one order path. The quote screen applied exactly
  --    the same function to exactly the same lines, so the reader has already
  --    seen this price.
  v_applied := public.portal_apply_schemes(v_acct, p_buyer_id, v_lines, p_accept);

  v_result := public.create_order(
                p_order_id      => p_order_id,
                p_account_id    => v_acct,
                p_contact_id    => p_buyer_id,
                p_site_visit_id => NULL,
                p_date          => v_today,
                p_lines         => v_applied->'lines',
                p_order_discount  => NULL,
                p_client_breakdown => CASE WHEN p_quoted_total IS NULL THEN NULL
                                          ELSE jsonb_build_object('total_amount', p_quoted_total,
                                                                  'engine_version', 5) END,
                p_source        => 'online',
                p_notes         => p_notes,
                p_platform      => 'portal',
                p_app_version   => NULL,
                p_order_schemes => v_applied->'order_schemes');

  -- 8. Stamp who placed it, and decide the sales credit.
  v_credit := coalesce(
    nullif((SELECT a.settings->'dms_settings'->>'portal_order_sales_credit'
              FROM public.accounts a WHERE a.id = v_acct), ''),
    'dealer_salesman');

  IF v_credit = 'dealer_salesman' THEN
    SELECT c.user_id INTO v_owner FROM public.contacts c WHERE c.id = p_buyer_id;
  END IF;

  UPDATE public.orders
     SET placed_by_portal_contact_id = v_caller,
         user_id = coalesce(v_owner, user_id)
   WHERE id = p_order_id;

  -- 9. Did the price move between the quote and the save? The saved figure is
  --    the database's either way — create_order re-priced it — so this does not
  --    change a number. It holds the order for review, because a distributor who
  --    agreed to one total and is invoiced another has a dispute, and the
  --    company should see it before dispatch, not after.
  v_expected := (v_result->>'expected_total')::numeric;
  IF p_quoted_total IS NOT NULL AND v_expected IS NOT NULL
     AND abs(p_quoted_total - v_expected) > 0.01 THEN
    UPDATE public.orders
       SET pricing_status = 'review',
           pricing_variance = coalesce(pricing_variance, '[]'::jsonb) || jsonb_build_object(
             'kind', 'portal_quote_changed',
             'quoted_total', p_quoted_total,
             'expected_total', v_expected,
             'note', 'The price changed between the portal quote and this order. The current price was saved; check it before dispatch.')
     WHERE id = p_order_id;
    v_result := v_result || jsonb_build_object('pricing_status', 'review');
  END IF;

  RETURN v_result;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.portal_record_payment(
  p_payment_id    uuid,
  p_contact_id    uuid,
  p_amount        numeric,
  p_payment_type  text DEFAULT 'Cash',
  p_date          date DEFAULT NULL,
  p_reference     text DEFAULT NULL,
  p_notes         text DEFAULT NULL,
  p_from_salesman boolean DEFAULT false,
  -- The object path in the payment_attachments bucket, uploaded by the browser
  -- just before this call. A PATH, never a URL: the bucket is private and the
  -- app mints a short-lived signed URL to read it back, exactly as the admin
  -- app does.
  p_proof_path    text DEFAULT NULL,
  p_proof_name    text DEFAULT NULL,
  p_proof_size    bigint DEFAULT NULL,
  p_proof_type    text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_caller   uuid;
  v_acct     uuid;
  v_ids      uuid[];
  v_existing record;
  v_today    date;
  v_number   text;
  v_owner    uuid;
BEGIN
  SELECT contact_id, account_id INTO v_caller, v_acct FROM public.portal_caller();
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'You cannot record payments. Ask your company.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NOT public.portal_right('record_payment') THEN
    RAISE EXCEPTION 'Your company has not given this login the right to record payments.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_payment_id IS NULL THEN
    RAISE EXCEPTION 'This receipt has no id.' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  v_ids := public.portal_visible_contact_ids();
  IF p_contact_id IS NULL OR NOT (p_contact_id = any(v_ids)) THEN
    RAISE EXCEPTION 'That customer is not one of yours.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT id, payment_number, contact_id, status INTO v_existing
    FROM public.payments WHERE id = p_payment_id;
  IF v_existing.id IS NOT NULL THEN
    IF NOT (v_existing.contact_id = any(v_ids)) THEN
      RAISE EXCEPTION 'That receipt is not yours.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN jsonb_build_object('payment_id', v_existing.id,
                              'payment_number', v_existing.payment_number,
                              'status', v_existing.status,
                              'idempotent_replay', true);
  END IF;

  IF coalesce(p_amount, 0) <= 0 THEN
    RAISE EXCEPTION 'Enter an amount.' USING ERRCODE = 'check_violation';
  END IF;

  v_today := (now() AT TIME ZONE public.account_timezone(v_acct))::date;
  SELECT user_id INTO v_owner FROM public.contacts WHERE id = p_contact_id;

  PERFORM public.portal_payment_flag_on();
  -- The date is the reader's now, not just today: the admin form has a date
  -- field and so does this one. What keeps it honest is the trigger, which
  -- still refuses a future date and still enforces the account's backdating
  -- limit — for a distributor exactly as for a rep.
  INSERT INTO public.payments (
    id, account_id, user_id, contact_id, amount,
    payment_type, payment_date, reference_number, notes, source, status
  ) VALUES (
    p_payment_id, v_acct, v_owner, p_contact_id, round(p_amount, 2),
    coalesce(nullif(btrim(p_payment_type), ''), 'Cash'),
    coalesce(p_date, v_today), nullif(btrim(coalesce(p_reference, '')), ''),
    nullif(btrim(coalesce(p_notes, '')), ''), 'customer', 'Pending'
  );

  IF p_from_salesman THEN
    INSERT INTO public.payment_handovers
      (account_id, payment_id, seq, from_party, to_party, amount, by_contact_id)
    VALUES (v_acct, p_payment_id, 1, 'shop', 'salesman', round(p_amount, 2), v_caller);
  END IF;
  INSERT INTO public.payment_handovers
    (account_id, payment_id, seq, from_party, to_party, amount, by_contact_id)
  VALUES (v_acct, p_payment_id,
          CASE WHEN p_from_salesman THEN 2 ELSE 1 END,
          CASE WHEN p_from_salesman THEN 'salesman' ELSE 'shop' END,
          'distributor', round(p_amount, 2), v_caller);

  -- The proof, if the browser managed to upload one. payment_attachments.user_id
  -- is NOT NULL and references an auth user; the portal login IS one, so the
  -- row records who really attached it.
  IF nullif(btrim(coalesce(p_proof_path, '')), '') IS NOT NULL THEN
    INSERT INTO public.payment_attachments
      (payment_id, user_id, file_name, file_url, file_size, content_type)
    VALUES (p_payment_id, (SELECT auth.uid()),
            coalesce(nullif(btrim(p_proof_name), ''), 'proof'),
            btrim(p_proof_path), p_proof_size, p_proof_type);
  END IF;
  PERFORM public.portal_payment_flag_off();

  SELECT payment_number INTO v_number FROM public.payments WHERE id = p_payment_id;

  RETURN jsonb_build_object('payment_id', p_payment_id, 'payment_number', v_number,
                            'status', 'Pending', 'idempotent_replay', false);
END;
$fn$;

CREATE OR REPLACE FUNCTION public.portal_set_payment_status(
  p_payment_id uuid,
  p_status     text,
  p_reason     text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_caller uuid;
  v_ids    uuid[];
  v_row    record;
  v_hit    int;
BEGIN
  SELECT contact_id INTO v_caller FROM public.portal_caller();
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'You cannot change a receipt. Ask your company.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NOT public.portal_right('record_payment') THEN
    RAISE EXCEPTION 'Your company has not given this login the right to record payments.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_status NOT IN ('Approved', 'Rejected', 'Cancelled') THEN
    RAISE EXCEPTION 'A receipt can be Approved, Rejected or Cancelled.'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  v_ids := public.portal_visible_contact_ids();
  SELECT id, contact_id, status INTO v_row FROM public.payments WHERE id = p_payment_id;
  IF v_row.id IS NULL OR NOT (v_row.contact_id = any(v_ids)) THEN
    RAISE EXCEPTION 'That receipt is not yours.' USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- The line the money draws: his shops' money is his, his own dues are ours.
  IF v_row.contact_id = v_caller THEN
    RAISE EXCEPTION 'Your company confirms this one.' USING ERRCODE = 'insufficient_privilege';
  END IF;

  PERFORM public.portal_payment_flag_on();
  UPDATE public.payments
     SET status = p_status,
         rejection_reason = CASE WHEN p_status = 'Rejected'
                                 THEN nullif(btrim(coalesce(p_reason, '')), '')
                                 ELSE rejection_reason END,
         cancellation_reason = CASE WHEN p_status = 'Cancelled'
                                    THEN nullif(btrim(coalesce(p_reason, '')), '')
                                    ELSE cancellation_reason END
   WHERE id = p_payment_id;
  GET DIAGNOSTICS v_hit = ROW_COUNT;

  -- A rejection is a hop that did not complete: the money went back.
  IF p_status = 'Rejected' THEN
    INSERT INTO public.payment_handovers
      (account_id, payment_id, seq, from_party, to_party, outcome, reason, by_contact_id)
    SELECT p.account_id, p.id,
           (SELECT coalesce(max(h.seq), 0) + 1 FROM public.payment_handovers h
             WHERE h.payment_id = p.id),
           'distributor', 'salesman', 'rejected',
           nullif(btrim(coalesce(p_reason, '')), ''), v_caller
      FROM public.payments p WHERE p.id = p_payment_id;
  END IF;
  PERFORM public.portal_payment_flag_off();

  RETURN v_hit = 1;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.portal_create_dispatch(
  p_dispatch_id uuid,
  p_order_id    uuid,
  p_lines       jsonb,
  p_header      jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
-- Not '': this writes, so `trg_set_dispatch_number` and
-- `trg_sync_order_dispatch_status` run, and both name their tables unqualified.
SET search_path TO 'public'
AS $fn$
DECLARE
  v_caller  uuid;
  v_acct    uuid;
  v_ids     uuid[];
  v_order   record;
  v_today   date;
  v_date    date;
  v_count   int := 0;
  v_line    jsonb;
  v_item    record;
  v_qty     numeric;
  v_shipped numeric;
  v_existing record;
BEGIN
  SELECT contact_id, account_id INTO v_caller, v_acct FROM public.portal_caller();
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'This login cannot dispatch.' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NOT public.portal_right('dispatch_goods') THEN
    RAISE EXCEPTION 'Your company has not given this login the right to dispatch goods.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_dispatch_id IS NULL THEN
    RAISE EXCEPTION 'A dispatch needs an id.' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- A REPLAY, not a second load. The ownership check matters as much as the
  -- idempotence: without it a guessed uuid hands an outsider a real dispatch
  -- number from another tenant (the same hole W11b found in create_order).
  SELECT d.id, d.dispatch_number, d.order_id INTO v_existing
    FROM public.order_dispatches d
    JOIN public.orders o ON o.id = d.order_id
   WHERE d.id = p_dispatch_id
     AND o.contact_id = any(public.portal_visible_contact_ids())
     AND o.contact_id IS DISTINCT FROM v_caller;
  IF FOUND THEN
    RETURN jsonb_build_object('id', v_existing.id,
                              'dispatch_number', v_existing.dispatch_number,
                              'replayed', true);
  END IF;
  IF EXISTS (SELECT 1 FROM public.order_dispatches WHERE id = p_dispatch_id) THEN
    -- Somebody else's row carries this id. Say no, and say nothing about it.
    RAISE EXCEPTION 'This dispatch cannot be saved.' USING ERRCODE = 'insufficient_privilege';
  END IF;

  v_ids := public.portal_visible_contact_ids();

  SELECT o.id, o.account_id, o.contact_id, o.status
    INTO v_order
    FROM public.orders o
   WHERE o.id = p_order_id
     AND o.contact_id = any(v_ids)
     -- THE LINE: their customers' orders are theirs to ship; their own order
     -- on the company is the company's to ship.
     AND o.contact_id IS DISTINCT FROM v_caller;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That order is not one of yours to dispatch.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF v_order.account_id IS DISTINCT FROM v_acct THEN
    RAISE EXCEPTION 'That order is not one of yours to dispatch.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF v_order.status NOT IN ('Approved', 'Part Dispatch') THEN
    RAISE EXCEPTION 'An order must be approved before it can be dispatched. This one is %.',
      v_order.status USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'Enter a quantity for at least one item.'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  v_today := (now() AT TIME ZONE public.account_timezone(v_acct))::date;
  v_date  := coalesce(public.portal_filter_date(p_header, 'dispatched_at'), v_today);
  IF v_date > v_today THEN
    RAISE EXCEPTION 'A dispatch cannot be dated in the future.'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  INSERT INTO public.order_dispatches (
    id, account_id, order_id, dispatched_at,
    invoice_no, invoice_date, transport_name, transport_contact_no,
    lr_no, lr_date, tracking_number, notes
  ) VALUES (
    p_dispatch_id, v_acct, p_order_id, v_date,
    nullif(btrim(coalesce(p_header ->> 'invoice_no', '')), ''),
    public.portal_filter_date(p_header, 'invoice_date'),
    nullif(btrim(coalesce(p_header ->> 'transport_name', '')), ''),
    nullif(btrim(coalesce(p_header ->> 'transport_contact_no', '')), ''),
    nullif(btrim(coalesce(p_header ->> 'lr_no', '')), ''),
    public.portal_filter_date(p_header, 'lr_date'),
    nullif(btrim(coalesce(p_header ->> 'tracking_number', '')), ''),
    nullif(btrim(coalesce(p_header ->> 'notes', '')), '')
  );

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    -- A quantity that is not a number is not a quantity. Checked rather than
    -- cast, so a hostile value is a refusal with a sentence on it and not a
    -- raw cast error from the middle of a transaction.
    IF coalesce(v_line ->> 'quantity', '') !~ '^[0-9]+(\.[0-9]+)?$' THEN
      RAISE EXCEPTION 'Quantity must be a number.' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    v_qty := (v_line ->> 'quantity')::numeric;
    CONTINUE WHEN v_qty = 0;
    IF v_qty < 0 THEN
      RAISE EXCEPTION 'Quantity must be more than zero.'
        USING ERRCODE = 'invalid_parameter_value';
    END IF;

    -- The line must belong to THIS order. Without this a caller could ship
    -- another order's item under this order's number.
    SELECT oi.id, oi.product_name, oi.unit, oi.quantity
      INTO v_item
      FROM public.order_items oi
     WHERE oi.id = (v_line ->> 'order_item_id')::uuid
       AND oi.order_id = p_order_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'That item is not on this order.'
        USING ERRCODE = 'invalid_parameter_value';
    END IF;

    SELECT coalesce(sum(di.quantity), 0) INTO v_shipped
      FROM public.dispatch_items di
      JOIN public.order_dispatches d ON d.id = di.dispatch_id
     WHERE di.order_item_id = v_item.id
       AND d.order_id = p_order_id
       AND d.id <> p_dispatch_id;

    IF v_qty > v_item.quantity - v_shipped THEN
      RAISE EXCEPTION '% — you can send % more, not %.',
        v_item.product_name, v_item.quantity - v_shipped, v_qty
        USING ERRCODE = 'invalid_parameter_value';
    END IF;

    INSERT INTO public.dispatch_items
      (dispatch_id, order_item_id, product_name, unit, quantity)
    VALUES (p_dispatch_id, v_item.id, v_item.product_name, v_item.unit, v_qty);
    v_count := v_count + 1;
  END LOOP;

  IF v_count = 0 THEN
    RAISE EXCEPTION 'Enter a quantity for at least one item.'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  RETURN jsonb_build_object(
           'id', p_dispatch_id,
           'dispatch_number',
             (SELECT dispatch_number FROM public.order_dispatches WHERE id = p_dispatch_id),
           'order_status', (SELECT status FROM public.orders WHERE id = p_order_id),
           'lines', v_count,
           'replayed', false);
END;
$fn$;

CREATE OR REPLACE FUNCTION public.portal_report_sales(
  p_from     date DEFAULT NULL,
  p_to       date DEFAULT NULL,
  p_group_by text DEFAULT 'day',
  p_filters  jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $fn$
DECLARE
  v_me   uuid;
  v_ids  uuid[];
  v_g    text := lower(coalesce(nullif(btrim(p_group_by), ''), 'day'));
  v_cust text := public.portal_filter_text(p_filters, 'customer_name');
  v_rows jsonb;
  v_tot  jsonb;
  v_cols jsonb;
BEGIN
  IF v_g NOT IN ('day', 'month', 'customer', 'product') THEN
    RAISE EXCEPTION 'Group by day, month, customer or product.'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT contact_id INTO v_me FROM public.portal_caller();
  IF v_me IS NULL OR NOT public.portal_right('view_reports') THEN
    RETURN jsonb_build_object('columns', '[]'::jsonb, 'rows', '[]'::jsonb,
                              'totals', '{}'::jsonb, 'group_by', v_g);
  END IF;
  v_ids := public.portal_visible_contact_ids();

  -- The window is on the dispatch-completion date, which is the order's latest
  -- dispatch. An order placed on the 9th and finished on the 14th is the 14th's
  -- revenue, exactly as the admin app's Sales report counts it.
  WITH sold AS (
    SELECT o.id,
           o.contact_id,
           coalesce(c.company, c.name) AS customer_name,
           o.sub_total, o.discount_total, o.tax_total, o.total_amount,
           (SELECT max(d.dispatched_at) FROM public.order_dispatches d
             WHERE d.order_id = o.id) AS sold_on
      FROM public.orders o
      LEFT JOIN public.contacts c ON c.id = o.contact_id
     WHERE o.contact_id = any(v_ids)
       AND o.contact_id IS DISTINCT FROM v_me
       AND o.status = 'Closed'
       AND (v_cust IS NULL OR coalesce(c.company, c.name, '') ILIKE '%' || v_cust || '%')
  ), win AS (
    SELECT * FROM sold
     WHERE sold_on IS NOT NULL
       AND (p_from IS NULL OR sold_on >= p_from)
       AND (p_to   IS NULL OR sold_on <= p_to)
  )
  SELECT
    CASE v_g
      WHEN 'product' THEN (
        SELECT coalesce(jsonb_agg(x ORDER BY x ->> 'label'), '[]'::jsonb) FROM (
          SELECT jsonb_build_object(
                   'label',    oi.product_name,
                   'orders',   count(DISTINCT w.id),
                   'quantity', sum(oi.quantity),
                   'amount',   sum(oi.total)) AS x
            FROM win w JOIN public.order_items oi ON oi.order_id = w.id
           GROUP BY oi.product_name) s)
      WHEN 'customer' THEN (
        SELECT coalesce(jsonb_agg(x ORDER BY x ->> 'label'), '[]'::jsonb) FROM (
          SELECT jsonb_build_object(
                   'label',    w.customer_name,
                   'orders',   count(*),
                   'quantity', coalesce(sum((SELECT sum(oi.quantity) FROM public.order_items oi
                                              WHERE oi.order_id = w.id)), 0),
                   'gross',    sum(w.sub_total),
                   'discount', sum(w.discount_total),
                   'tax',      sum(w.tax_total),
                   'amount',   sum(w.total_amount)) AS x
            FROM win w GROUP BY w.customer_name) s)
      ELSE (
        SELECT coalesce(jsonb_agg(x ORDER BY x ->> 'label'), '[]'::jsonb) FROM (
          SELECT jsonb_build_object(
                   'label', CASE WHEN v_g = 'month'
                                 THEN to_char(w.sold_on, 'YYYY-MM')
                                 ELSE to_char(w.sold_on, 'YYYY-MM-DD') END,
                   'orders',   count(*),
                   'quantity', coalesce(sum((SELECT sum(oi.quantity) FROM public.order_items oi
                                              WHERE oi.order_id = w.id)), 0),
                   'gross',    sum(w.sub_total),
                   'discount', sum(w.discount_total),
                   'tax',      sum(w.tax_total),
                   'amount',   sum(w.total_amount)) AS x
            FROM win w
           GROUP BY CASE WHEN v_g = 'month'
                         THEN to_char(w.sold_on, 'YYYY-MM')
                         ELSE to_char(w.sold_on, 'YYYY-MM-DD') END) s)
    END,
    -- THE TOTALS MUST BE COMPUTED AT THE SAME GRAIN AS THE ROWS.
    --
    -- Grouping by product moves the grain from the order to the ORDER LINE,
    -- and an order-level total under item-level rows is a footer that does not
    -- equal the column above it — the one thing a report must never do. The
    -- admin app's own configs carry the same warning: "never put an
    -- order-level quantity or amount on an item-level tab".
    CASE WHEN v_g = 'product' THEN
      (SELECT jsonb_build_object(
                'orders',   count(DISTINCT w.id),
                'quantity', coalesce(sum(oi.quantity), 0),
                'amount',   coalesce(sum(oi.total), 0))
         FROM win w JOIN public.order_items oi ON oi.order_id = w.id)
    ELSE
      (SELECT jsonb_build_object(
                'orders',   count(*),
                'quantity', coalesce(sum((SELECT sum(oi.quantity) FROM public.order_items oi
                                           WHERE oi.order_id = w.id)), 0),
                'gross',    coalesce(sum(w.sub_total), 0),
                'discount', coalesce(sum(w.discount_total), 0),
                'tax',      coalesce(sum(w.tax_total), 0),
                'amount',   coalesce(sum(w.total_amount), 0))
         FROM win w)
    END
  INTO v_rows, v_tot;

  v_cols := CASE v_g
    WHEN 'product' THEN '[{"key":"label","label":"Product","type":"text"},
                          {"key":"orders","label":"Orders","type":"number"},
                          {"key":"quantity","label":"Quantity","type":"number"},
                          {"key":"amount","label":"Amount","type":"money"}]'::jsonb
    WHEN 'customer' THEN '[{"key":"label","label":"Customer","type":"text"},
                           {"key":"orders","label":"Orders","type":"number"},
                           {"key":"quantity","label":"Quantity","type":"number"},
                           {"key":"gross","label":"Gross","type":"money"},
                           {"key":"discount","label":"Discount","type":"money"},
                           {"key":"tax","label":"Tax","type":"money"},
                           {"key":"amount","label":"Net","type":"money"}]'::jsonb
    ELSE '[{"key":"label","label":"Date","type":"text"},
           {"key":"orders","label":"Orders","type":"number"},
           {"key":"quantity","label":"Quantity","type":"number"},
           {"key":"gross","label":"Gross","type":"money"},
           {"key":"discount","label":"Discount","type":"money"},
           {"key":"tax","label":"Tax","type":"money"},
           {"key":"amount","label":"Net","type":"money"}]'::jsonb
  END;

  RETURN jsonb_build_object('columns', v_cols, 'rows', coalesce(v_rows, '[]'::jsonb),
                            'totals', coalesce(v_tot, '{}'::jsonb), 'group_by', v_g);
END;
$fn$;

CREATE OR REPLACE FUNCTION public.portal_report_orders(
  p_from     date DEFAULT NULL,
  p_to       date DEFAULT NULL,
  p_group_by text DEFAULT 'day',
  p_filters  jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $fn$
DECLARE
  v_me   uuid;
  v_ids  uuid[];
  v_g    text := lower(coalesce(nullif(btrim(p_group_by), ''), 'day'));
  v_cust text   := public.portal_filter_text(p_filters, 'customer_name');
  v_st   text[] := public.portal_filter_list(p_filters, 'status');
  v_rows jsonb;
  v_tot  jsonb;
  v_cols jsonb;
BEGIN
  IF v_g NOT IN ('day', 'month', 'customer', 'status', 'product') THEN
    RAISE EXCEPTION 'Group by day, month, customer, status or product.'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT contact_id INTO v_me FROM public.portal_caller();
  IF v_me IS NULL OR NOT public.portal_right('view_reports') THEN
    RETURN jsonb_build_object('columns', '[]'::jsonb, 'rows', '[]'::jsonb,
                              'totals', '{}'::jsonb, 'group_by', v_g);
  END IF;
  v_ids := public.portal_visible_contact_ids();

  WITH win AS (
    SELECT o.id, o.date, o.status, o.total_amount,
           coalesce(c.company, c.name) AS customer_name,
           coalesce((SELECT sum(oi.quantity) FROM public.order_items oi
                      WHERE oi.order_id = o.id), 0) AS ordered,
           coalesce((SELECT sum(di.quantity)
                       FROM public.dispatch_items di
                       JOIN public.order_dispatches d ON d.id = di.dispatch_id
                      WHERE d.order_id = o.id), 0) AS dispatched
      FROM public.orders o
      LEFT JOIN public.contacts c ON c.id = o.contact_id
     WHERE o.contact_id = any(v_ids)
       AND o.contact_id IS DISTINCT FROM v_me
       AND (p_from IS NULL OR o.date >= p_from)
       AND (p_to   IS NULL OR o.date <= p_to)
       AND (v_cust IS NULL OR coalesce(c.company, c.name, '') ILIKE '%' || v_cust || '%')
       AND (v_st   IS NULL OR o.status = any(v_st))
  )
  SELECT
    CASE v_g
      WHEN 'product' THEN (
        SELECT coalesce(jsonb_agg(x ORDER BY x ->> 'label'), '[]'::jsonb) FROM (
          SELECT jsonb_build_object(
                   'label',    oi.product_name,
                   'orders',   count(DISTINCT w.id),
                   'ordered',  sum(oi.quantity),
                   'amount',   sum(oi.total)) AS x
            FROM win w JOIN public.order_items oi ON oi.order_id = w.id
           GROUP BY oi.product_name) s)
      ELSE (
        SELECT coalesce(jsonb_agg(x ORDER BY x ->> 'label'), '[]'::jsonb) FROM (
          SELECT jsonb_build_object(
                   'label', CASE v_g
                              WHEN 'customer' THEN w.customer_name
                              WHEN 'status'   THEN w.status
                              WHEN 'month'    THEN to_char(w.date, 'YYYY-MM')
                              ELSE to_char(w.date, 'YYYY-MM-DD') END,
                   'orders',     count(*),
                   'ordered',    sum(w.ordered),
                   'dispatched', sum(w.dispatched),
                   'pending',    sum(greatest(w.ordered - w.dispatched, 0)),
                   'amount',     sum(w.total_amount)) AS x
            FROM win w
           GROUP BY CASE v_g
                      WHEN 'customer' THEN w.customer_name
                      WHEN 'status'   THEN w.status
                      WHEN 'month'    THEN to_char(w.date, 'YYYY-MM')
                      ELSE to_char(w.date, 'YYYY-MM-DD') END) s)
    END,
    -- Same rule as the Sales report: by product the grain is the order LINE,
    -- so the footer has to be summed over lines or it will not equal the
    -- column above it.
    CASE WHEN v_g = 'product' THEN
      (SELECT jsonb_build_object(
                'orders',  count(DISTINCT w.id),
                'ordered', coalesce(sum(oi.quantity), 0),
                'amount',  coalesce(sum(oi.total), 0))
         FROM win w JOIN public.order_items oi ON oi.order_id = w.id)
    ELSE
      (SELECT jsonb_build_object(
                'orders',     count(*),
                'ordered',    coalesce(sum(w.ordered), 0),
                'dispatched', coalesce(sum(w.dispatched), 0),
                'pending',    coalesce(sum(greatest(w.ordered - w.dispatched, 0)), 0),
                'amount',     coalesce(sum(w.total_amount), 0))
         FROM win w)
    END
  INTO v_rows, v_tot;

  v_cols := CASE v_g
    WHEN 'product' THEN '[{"key":"label","label":"Product","type":"text"},
                          {"key":"orders","label":"Orders","type":"number"},
                          {"key":"ordered","label":"Quantity","type":"number"},
                          {"key":"amount","label":"Amount","type":"money"}]'::jsonb
    ELSE jsonb_build_array(
           jsonb_build_object('key', 'label', 'type', 'text', 'label',
             CASE v_g WHEN 'customer' THEN 'Customer'
                      WHEN 'status'   THEN 'Status'
                      ELSE 'Date' END),
           '{"key":"orders","label":"Orders","type":"number"}'::jsonb,
           '{"key":"ordered","label":"Ordered","type":"number"}'::jsonb,
           '{"key":"dispatched","label":"Dispatched","type":"number"}'::jsonb,
           '{"key":"pending","label":"Still to send","type":"number"}'::jsonb,
           '{"key":"amount","label":"Amount","type":"money"}'::jsonb)
  END;

  RETURN jsonb_build_object('columns', v_cols, 'rows', coalesce(v_rows, '[]'::jsonb),
                            'totals', coalesce(v_tot, '{}'::jsonb), 'group_by', v_g);
END;
$fn$;

CREATE OR REPLACE FUNCTION public.portal_report_collection(
  p_from     date DEFAULT NULL,
  p_to       date DEFAULT NULL,
  p_group_by text DEFAULT 'day',
  p_filters  jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $fn$
DECLARE
  v_me   uuid;
  v_ids  uuid[];
  v_g    text := lower(coalesce(nullif(btrim(p_group_by), ''), 'day'));
  v_cust text   := public.portal_filter_text(p_filters, 'customer_name');
  v_st   text[] := public.portal_filter_list(p_filters, 'status');
  v_rows jsonb;
  v_tot  jsonb;
  v_cols jsonb;
BEGIN
  IF v_g NOT IN ('day', 'month', 'customer', 'mode', 'status', 'collected_by') THEN
    RAISE EXCEPTION 'Group by day, month, customer, mode, status or collected_by.'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT contact_id INTO v_me FROM public.portal_caller();
  IF v_me IS NULL OR NOT public.portal_right('view_reports') THEN
    RETURN jsonb_build_object('columns', '[]'::jsonb, 'rows', '[]'::jsonb,
                              'totals', '{}'::jsonb, 'group_by', v_g);
  END IF;
  v_ids := public.portal_visible_contact_ids();

  WITH win AS (
    SELECT p.id, p.payment_date, p.amount, p.status, p.payment_type,
           coalesce(c.company, c.name) AS customer_name,
           coalesce(CASE WHEN p.source = 'customer' THEN coalesce(hc.company, hc.name) END,
                    pr.full_name, 'Company') AS collected_by
      FROM public.payments p
      LEFT JOIN public.contacts c  ON c.id = p.contact_id
      LEFT JOIN public.profiles pr ON pr.user_id = p.user_id AND pr.account_id = p.account_id
      LEFT JOIN LATERAL (
        SELECT h.by_contact_id FROM public.payment_handovers h
         WHERE h.payment_id = p.id AND h.by_contact_id IS NOT NULL
         ORDER BY h.seq LIMIT 1
      ) hv ON TRUE
      LEFT JOIN public.contacts hc ON hc.id = hv.by_contact_id
     WHERE p.contact_id = any(v_ids)
       AND p.contact_id IS DISTINCT FROM v_me
       AND (p_from IS NULL OR p.payment_date >= p_from)
       AND (p_to   IS NULL OR p.payment_date <= p_to)
       AND (v_cust IS NULL OR coalesce(c.company, c.name, '') ILIKE '%' || v_cust || '%')
       AND (v_st   IS NULL OR p.status = any(v_st))
  )
  SELECT
    (SELECT coalesce(jsonb_agg(x ORDER BY x ->> 'label'), '[]'::jsonb) FROM (
       SELECT jsonb_build_object(
                'label', CASE v_g
                           WHEN 'customer'     THEN w.customer_name
                           WHEN 'mode'         THEN coalesce(w.payment_type, 'Not said')
                           WHEN 'status'       THEN w.status
                           WHEN 'collected_by' THEN w.collected_by
                           WHEN 'month'        THEN to_char(w.payment_date, 'YYYY-MM')
                           ELSE to_char(w.payment_date, 'YYYY-MM-DD') END,
                'receipts', count(*),
                'amount',   sum(w.amount),
                -- Approved is the money that has actually been accepted; the
                -- rest is still a claim, and a collection report that showed
                -- only one total would be read as the first and be the second.
                'approved', sum(w.amount) FILTER (WHERE w.status = 'Approved')) AS x
         FROM win w
        GROUP BY CASE v_g
                   WHEN 'customer'     THEN w.customer_name
                   WHEN 'mode'         THEN coalesce(w.payment_type, 'Not said')
                   WHEN 'status'       THEN w.status
                   WHEN 'collected_by' THEN w.collected_by
                   WHEN 'month'        THEN to_char(w.payment_date, 'YYYY-MM')
                   ELSE to_char(w.payment_date, 'YYYY-MM-DD') END) s),
    (SELECT jsonb_build_object(
              'receipts', count(*),
              'amount',   coalesce(sum(w.amount), 0),
              'approved', coalesce(sum(w.amount) FILTER (WHERE w.status = 'Approved'), 0))
       FROM win w)
  INTO v_rows, v_tot;

  v_cols := jsonb_build_array(
    jsonb_build_object('key', 'label', 'type', 'text', 'label',
      CASE v_g WHEN 'customer'     THEN 'Customer'
               WHEN 'mode'         THEN 'Mode'
               WHEN 'status'       THEN 'Status'
               WHEN 'collected_by' THEN 'Collected by'
               ELSE 'Date' END),
    '{"key":"receipts","label":"Receipts","type":"number"}'::jsonb,
    '{"key":"amount","label":"Collected","type":"money"}'::jsonb,
    '{"key":"approved","label":"Approved","type":"money"}'::jsonb);

  RETURN jsonb_build_object('columns', v_cols, 'rows', coalesce(v_rows, '[]'::jsonb),
                            'totals', coalesce(v_tot, '{}'::jsonb), 'group_by', v_g);
END;
$fn$;

CREATE OR REPLACE FUNCTION public.portal_report_outstanding(
  p_group_by text  DEFAULT 'order',
  p_filters  jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $fn$
DECLARE
  v_me   uuid;
  v_ids  uuid[];
  v_g    text := lower(coalesce(nullif(btrim(p_group_by), ''), 'order'));
  v_cust text := public.portal_filter_text(p_filters, 'customer_name');
  v_rows jsonb;
  v_tot  jsonb;
  v_cols jsonb;
BEGIN
  IF v_g NOT IN ('order', 'customer') THEN
    RAISE EXCEPTION 'Group by order or customer.' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT contact_id INTO v_me FROM public.portal_caller();
  IF v_me IS NULL OR NOT public.portal_right('view_reports') THEN
    RETURN jsonb_build_object('columns', '[]'::jsonb, 'rows', '[]'::jsonb,
                              'totals', '{}'::jsonb, 'group_by', v_g);
  END IF;
  v_ids := public.portal_visible_contact_ids();

  IF v_g = 'customer' THEN
    SELECT coalesce(jsonb_agg(x ORDER BY (x ->> 'balance')::numeric DESC), '[]'::jsonb),
           jsonb_build_object('customers', count(*),
                              'balance', coalesce(sum((x ->> 'balance')::numeric), 0))
      INTO v_rows, v_tot
      FROM (
        SELECT jsonb_build_object(
                 'label',   coalesce(c.company, c.name),
                 'phone',   c.phone,
                 'balance', coalesce(c.outstanding_balance, 0),
                 -- The age of the oldest order still carrying debt, which is
                 -- what makes a collections list actionable rather than a list
                 -- of names.
                 'oldest_days', (
                    SELECT max(((now() AT TIME ZONE public.account_timezone(o.account_id))::date - o.date))
                      FROM public.orders o
                      JOIN public.order_outstanding_balances b ON b.order_id = o.id
                     WHERE o.contact_id = c.id AND b.outstanding > 0)
               ) AS x
          FROM public.contacts c
         WHERE c.id = any(v_ids)
           AND c.id IS DISTINCT FROM v_me
           AND coalesce(c.outstanding_balance, 0) <> 0
           AND (v_cust IS NULL OR coalesce(c.company, c.name, '') ILIKE '%' || v_cust || '%')
      ) s;

    v_cols := '[{"key":"label","label":"Customer","type":"text"},
                {"key":"phone","label":"Phone","type":"text"},
                {"key":"oldest_days","label":"Oldest (days)","type":"number"},
                {"key":"balance","label":"Owes you","type":"money"}]'::jsonb;
  ELSE
    SELECT coalesce(jsonb_agg(x ORDER BY x ->> 'date'), '[]'::jsonb),
           jsonb_build_object('orders', count(*),
                              'outstanding', coalesce(sum((x ->> 'outstanding')::numeric), 0))
      INTO v_rows, v_tot
      FROM (
        SELECT jsonb_build_object(
                 'label',       o.order_number,
                 'date',        o.date,
                 'customer',    coalesce(c.company, c.name),
                 'total',       o.total_amount,
                 'outstanding', b.outstanding,
                 -- The account's OWN day, never the server's and never the
                 -- reader's: an account in Mumbai and a server in UTC disagree
                 -- about what day it is for five and a half hours out of
                 -- twenty-four, and a debt one day old must not read as two.
                 'days',        ((now() AT TIME ZONE public.account_timezone(o.account_id))::date - o.date),
                 -- The four buckets a collections conversation is had in.
                 'bucket', CASE
                   WHEN ((now() AT TIME ZONE public.account_timezone(o.account_id))::date - o.date) <= 30 THEN '0-30'
                   WHEN ((now() AT TIME ZONE public.account_timezone(o.account_id))::date - o.date) <= 60 THEN '31-60'
                   WHEN ((now() AT TIME ZONE public.account_timezone(o.account_id))::date - o.date) <= 90 THEN '61-90'
                   ELSE '90+' END
               ) AS x
          FROM public.orders o
          JOIN public.order_outstanding_balances b ON b.order_id = o.id
          LEFT JOIN public.contacts c ON c.id = o.contact_id
         WHERE o.contact_id = any(v_ids)
           AND o.contact_id IS DISTINCT FROM v_me
           AND b.outstanding > 0
           AND (v_cust IS NULL OR coalesce(c.company, c.name, '') ILIKE '%' || v_cust || '%')
      ) s;

    v_cols := '[{"key":"label","label":"Order","type":"text"},
                {"key":"date","label":"Date","type":"date"},
                {"key":"customer","label":"Customer","type":"text"},
                {"key":"days","label":"Days","type":"number"},
                {"key":"bucket","label":"Age","type":"text"},
                {"key":"total","label":"Order total","type":"money"},
                {"key":"outstanding","label":"Still owed","type":"money"}]'::jsonb;
  END IF;

  RETURN jsonb_build_object('columns', v_cols, 'rows', coalesce(v_rows, '[]'::jsonb),
                            'totals', coalesce(v_tot, '{}'::jsonb), 'group_by', v_g);
END;
$fn$;

commit;
```
