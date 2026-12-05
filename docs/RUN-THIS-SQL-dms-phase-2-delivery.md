# Run this SQL — "In Transit" and "Delivered" on a dispatch

> **This is block 1 of 2. Run this one FIRST**, then
> `RUN-THIS-SQL-dms-phase-3-order-status.md`.
> The second block reads the columns this one adds. Pasted the other way round,
> the database will say a column does not exist and nothing will have changed.

One block. Copy everything inside the box at the bottom, paste it into
Supabase → **SQL Editor** → **Run**.

## What it gives you

**A load can now be marked "In Transit" and then "Delivered".** Until today a
dispatch went out and that was the end of it — nobody could say whether it had
reached the shop.

Who can mark it:

- **In OZZO (your own staff):** anyone whose role can create a dispatch got the
  two new permissions automatically in the last update. A "Delivery Boy" role
  can be given **Mark Delivered** and nothing else, so he can say a load
  arrived and cannot do anything else with it.
- **In the DMS portal (your distributors):** the two rights you already see on a
  distributor — **Mark In Transit** and **Mark Delivered** — start working the
  moment you paste this. Until now they saved a tick and did nothing.

**The order shows where its goods are, by itself.** You do not set this
anywhere. An order with two loads, one delivered and one not, reads **Part
Delivered**. Both delivered, **Delivered**. Nothing delivered but one on the
road, **In Transit**. Nothing sent yet shows no delivery badge at all.

## The one rule worth knowing

**Delivery is on the LOAD, never on the order's status.** An order's status
still means what it always meant — Pending, Approved, Part Dispatch,
Dispatched, Closed — and marking goods delivered does not move it. This matters
for money: your Sales report counts an order as a sale when it is **Closed**,
and if a delivery could close an order your sales figure would move every time
a delivery boy tapped a button.

So the Sales report, the outstanding figures and every dashboard read exactly
the same before and after you paste this.

## What it will not let anybody do

- **Mark a load delivered before it was sent.** The day is compared in **your
  company's own timezone**, not the server's, so a delivery entered at 9 at
  night in India is still today.
- **Mark a load on a Cancelled or Rejected order.** Goods on a dead order are a
  return, not a delivery.
- **Go backwards.** Delivered is final. A load cannot go from Delivered back to
  In Transit.
- **A distributor marking the load YOUR company sent HIM.** He marks what he
  sends to his own shops. What you send him is yours to confirm. (If you want
  your distributors to be able to tick "I received this", say so — it is a
  small change, but it is a decision, not an oversight.)
- **Tap twice on one bar of signal.** The second tap changes nothing and is not
  an error.

## What it does not touch

No existing column, no existing row and no existing function changes meaning.
It **adds** six columns to the dispatch table, all of them empty for every
dispatch that already exists, and adds three new functions. One existing
function is re-issued so the portal's dispatch screen can read the new columns;
it returns everything it returned before, plus four fields.

Every other company on the system is unaffected: a company that never marks a
delivery simply has a column full of "Not sent".

## Order of work

Paste this block, then the Phase 3 block, then the two apps are deployed. Until
both apps are live there is nothing new on screen, and that does not mean the
SQL failed.

## What to check afterwards

Pasting this block again is safe. The columns are added only if missing and the
functions are simply replaced.

1. In OZZO, open any dispatch. **Mark In Transit** and **Mark Delivered**
   appear (your own role already has the permission).
2. Mark one In Transit. Open its order: a badge beside the status reads
   **In Transit**.
3. Mark it Delivered. The order's badge follows.
4. Open your **Sales report** for the same period as before and check the total
   has not moved.

```sql
-- ============================================================
-- Delivery lives on the LOAD, not on the order.
--
-- Spec docs/superpowers/specs/2026-11-30-dms-order-lifecycle-delivery-rights-
-- passwords-design.md section 4.1. Plan 2026-12-05-dms-phase-2-3, Task 1.
--
-- WHY NOT orders.status. A fully dispatched order is auto-set to `Closed` by
-- sync_order_dispatch_status (20260814151500), the Sales Report counts
-- `status = 'Closed'` as a sale, and `Closed` has no outgoing transition in
-- order_status_transition_allowed. So putting In Transit / Delivered into
-- orders.status gives one of two outcomes: they are unreachable (the trigger
-- closes the order first), or `Closed` stops meaning "fully dispatched" and
-- the company's sales figure MOVES, along with outstanding-config,
-- sfa-analytics, the Sales Report config and portal_report_sales. Neither is
-- acceptable for a change whose whole point is delivery tracking.
--
-- THE KEYSTONE, VERIFIED AND NOT ASSUMED. order_dispatches carries exactly
-- two triggers, and both are INSERT-only:
--   * trg_set_dispatch_number   BEFORE INSERT (068_orders_module.sql:246)
--   * trg_emit_dispatch_created AFTER  INSERT (20260810120000:286)
-- trg_lock_order_on_dispatch, which DID fire on this table, was DROPPED by
-- 089_part_dispatch_status.sql:73 and replaced by trg_sync_order_dispatch_status
-- on dispatch_items. So `UPDATE order_dispatches SET delivery_status = ...`
-- fires NOTHING and cannot move orders.status. Scenario R1 in
-- supabase/tests/91_dms_delivery.sql measures it anyway, because a property
-- nobody tested is a comment.
--
-- WHY BOTH ENTRY POINTS ARE SECURITY DEFINER. 20260913120000 tightened the
-- RLS UPDATE policy on this table to
--   is_account_member(account_id,'agent') AND has_permission(..., 'edit_dispatch')
-- A "Delivery Boy" role is meant to hold view_dispatch +
-- mark_dispatch_delivered and NOTHING else (spec 4.6), so under that policy a
-- direct write is refused for exactly the user this feature is for. The write
-- therefore happens inside a definer function whose own gate is the delivery
-- permission - and a raw write by that role stays refused, which is the point.
--
-- THE FIVE QUESTIONS (docs/engineering/WORKING-AGREEMENT.md)
--   1. Second FK between these tables?  No. order_dispatches has NO foreign
--      key to profiles or to contacts today, so each of these is the FIRST of
--      its kind from this table. The orders->contacts accident (a second FK
--      broke every `contacts(*)` embed on every order screen for three days)
--      cannot repeat here because there is nothing to be ambiguous with.
--   2. Does a touched column appear in a .select() string?  No column is
--      touched - six are added. Both repos were grepped for an embed of
--      `profiles(` or `contacts(` at the order_dispatches level and there is
--      none: every `contacts(...)` in reach is nested under `orders` AND
--      hinted `!orders_contact_id_fkey` (print/dispatch, dispatches/[id],
--      wacrm-mobile pdf.ts and dispatch screens). Nothing embeds
--      order_dispatches FROM contacts or FROM profiles. An added column cannot
--      change the shape of a `*` or of a named list.
--   3. New trigger/policy/constraint on a written table?  One CHECK
--      constraint, on a column that did not exist a line earlier, so no
--      existing row is examined. No new trigger. No policy change.
--   4. Can an existing row fail the new rule?  No. Every existing row takes
--      DEFAULT 'Not sent', which the CHECK permits.
--   5. A tenant who has not configured the feature?  Nothing happens. Every
--      load reads 'Not sent', which spec 4.2 renders as NO badge at all; no
--      screen offers a button without the right; and a role without the two
--      new permission keys sees nothing. Re-running this file changes nothing.
-- ============================================================

BEGIN;

-- ── 1. The columns ───────────────────────────────────────────

ALTER TABLE public.order_dispatches
  ADD COLUMN IF NOT EXISTS delivery_status text NOT NULL DEFAULT 'Not sent',
  ADD COLUMN IF NOT EXISTS in_transit_at timestamptz,
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz,
  ADD COLUMN IF NOT EXISTS delivery_marked_by uuid
    REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delivery_marked_by_contact_id uuid
    REFERENCES public.contacts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delivery_note text;

-- TWO "who" columns, not one. A portal caller is NOT a profiles row, and
-- forcing one would name an employee who never touched the goods - the same
-- reason collected_by_name needed two sources in Plan 6.
COMMENT ON COLUMN public.order_dispatches.delivery_marked_by IS
  'The EMPLOYEE who marked this load. NULL when a portal login did.';
COMMENT ON COLUMN public.order_dispatches.delivery_marked_by_contact_id IS
  'The DISTRIBUTOR who marked this load. NULL when an employee did.';
COMMENT ON COLUMN public.order_dispatches.delivery_status IS
  'Not sent -> In Transit -> Delivered. The LOAD''s own lifecycle; the order''s
   delivery state is DERIVED from its loads in TypeScript, never stored.';

ALTER TABLE public.order_dispatches
  DROP CONSTRAINT IF EXISTS order_dispatches_delivery_status_check;
ALTER TABLE public.order_dispatches
  ADD CONSTRAINT order_dispatches_delivery_status_check
  CHECK (delivery_status IN ('Not sent', 'In Transit', 'Delivered'));

-- Partial on purpose: 'Not sent' is the overwhelming majority and is never
-- what anybody searches for. The only question asked of this column is
-- "which loads are out", so the partial index is the whole index.
CREATE INDEX IF NOT EXISTS idx_order_dispatches_delivery_open
  ON public.order_dispatches (account_id, delivery_status)
  WHERE delivery_status <> 'Not sent';

-- ── 2. The rules, in one place ───────────────────────────────
-- Both entry points below delegate here. Two copies of these rules would
-- drift, and the drift would show as the portal and the CRM disagreeing about
-- whether a load may be marked.
--
-- INTERNAL. `authenticated` has no EXECUTE on it, so the only callers are the
-- two SECURITY DEFINER gates (which run as the owner and so may call it). A
-- caller who reached this directly would arrive with the gate already passed
-- by somebody else, which is the whole hole.
CREATE OR REPLACE FUNCTION public.apply_dispatch_delivery(
  p_dispatch_id uuid,
  p_status      text,
  p_note        text,
  p_by_profile  uuid,
  p_by_contact  uuid
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
-- 'public', not '': this writes module_activities and reads orders, and the
-- legacy triggers and engines in reach name their tables unqualified. A
-- definer function with an empty search_path dies on
-- `relation "accounts" does not exist` (Plan 4 trap 2).
SET search_path TO 'public'
AS $fn$
DECLARE
  v_d      record;
  v_status text;
  v_tz     text;
  v_now    timestamptz := now();
  v_local  date;
BEGIN
  -- 'Not sent' is where a load starts; nothing may be set BACK to it. Going
  -- backwards is an admin correction in the CRM, by hand (spec 4.1 rule 1).
  IF p_status NOT IN ('In Transit', 'Delivered') THEN
    RAISE EXCEPTION 'A load can only be marked In Transit or Delivered.'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT d.id, d.account_id, d.order_id, d.delivery_status,
         d.dispatched_at, d.dispatch_number
    INTO v_d
    FROM order_dispatches d
   WHERE d.id = p_dispatch_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That load no longer exists.'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- RULE 4, and it comes FIRST on purpose: a double tap on a phone with one
  -- bar must not error, and must not be refused by a LATER rule either. If the
  -- load already reads what the caller is asking for, the caller is right.
  IF v_d.delivery_status = p_status THEN
    RETURN jsonb_build_object('id', v_d.id,
                              'delivery_status', v_d.delivery_status,
                              'replayed', true);
  END IF;

  -- RULE 1: Not sent -> In Transit | Delivered, In Transit -> Delivered.
  -- Nothing else. Delivered is terminal.
  IF NOT ((v_d.delivery_status = 'Not sent'   AND p_status IN ('In Transit', 'Delivered'))
       OR (v_d.delivery_status = 'In Transit' AND p_status = 'Delivered')) THEN
    RAISE EXCEPTION 'This load is already %, so it cannot be marked %.',
      v_d.delivery_status, p_status USING ERRCODE = 'check_violation';
  END IF;

  -- RULE 2: goods on a dead order are a return, not a delivery.
  SELECT o.status INTO v_status FROM orders o WHERE o.id = v_d.order_id;
  IF v_status IN ('Cancelled', 'Rejected') THEN
    RAISE EXCEPTION 'This order is %. Goods on it are a return, not a delivery.',
      v_status USING ERRCODE = 'check_violation';
  END IF;

  -- RULE 3: a delivery cannot precede the dispatch, compared in the ACCOUNT's
  -- day. order_dispatches.dispatched_at is a DATE and now() is a timestamptz,
  -- so comparing them in UTC makes a delivery logged the same evening in IST
  -- read as the day before and refuses it. Same trap as
  -- reports-and-dates-are-account-local.
  --
  -- "delivered_at may not be in the future" needs no check at all: the stamp
  -- is now(), never a caller-supplied value (plan decision D9).
  v_tz    := account_timezone(v_d.account_id);
  v_local := (v_now AT TIME ZONE v_tz)::date;
  IF p_status = 'Delivered' AND v_local < v_d.dispatched_at THEN
    RAISE EXCEPTION 'This load was sent on %. It cannot be delivered before it left.',
      to_char(v_d.dispatched_at, 'DD Mon YYYY') USING ERRCODE = 'check_violation';
  END IF;

  UPDATE order_dispatches
     SET delivery_status = p_status,
         in_transit_at   = CASE WHEN p_status = 'In Transit' THEN v_now ELSE in_transit_at END,
         delivered_at    = CASE WHEN p_status = 'Delivered'  THEN v_now ELSE delivered_at  END,
         delivery_marked_by            = p_by_profile,
         delivery_marked_by_contact_id = p_by_contact,
         -- D10: a note is SET, never cleared by a later marking. Marking
         -- Delivered with no note keeps the note typed at In Transit.
         delivery_note   = coalesce(nullif(btrim(coalesce(p_note, '')), ''), delivery_note)
   WHERE id = p_dispatch_id;

  -- RULE 5: it lands on the order's Timeline, which is where a disputed
  -- delivery gets settled. module_activities.user_id FKs auth.users, and a
  -- portal login IS an auth user (contacts.portal_user_id), so the
  -- distributor's own action is attributable without inventing a fake
  -- employee.
  INSERT INTO module_activities
    (account_id, user_id, module_name, record_id, action, message)
  VALUES
    (v_d.account_id, auth.uid(), 'order', v_d.order_id, 'dispatch_delivery_marked',
     coalesce(v_d.dispatch_number, 'Load') || ' marked ' || p_status);

  RETURN jsonb_build_object('id', p_dispatch_id,
                            'delivery_status', p_status,
                            'replayed', false);
END;
$fn$;

ALTER FUNCTION public.apply_dispatch_delivery(uuid, text, text, uuid, uuid)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.apply_dispatch_delivery(uuid, text, text, uuid, uuid)
  FROM public, anon, authenticated;

-- ── 3. Gate 1: a company employee ────────────────────────────
-- The permission is chosen BY THE TARGET: marking In Transit needs
-- mark_dispatch_in_transit, marking Delivered needs mark_dispatch_delivered.
-- Both keys and their backfill shipped in Phase 1 (20261130140000). A
-- "Delivery Boy" role can therefore hold view_dispatch +
-- mark_dispatch_delivered and nothing else (spec 4.6).
--
-- manage_order_status is NOT consulted and NOT touched: this changes no order
-- status.
CREATE OR REPLACE FUNCTION public.set_dispatch_delivery(
  p_dispatch_id uuid,
  p_status      text,
  p_note        text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_acct    uuid;
  v_profile uuid;
  v_key     text;
BEGIN
  SELECT d.account_id INTO v_acct
    FROM order_dispatches d WHERE d.id = p_dispatch_id;
  IF v_acct IS NULL THEN
    RAISE EXCEPTION 'That load no longer exists.'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- The caller must be a member of THAT account. Resolved from profiles rather
  -- than trusted from the argument, so a guessed dispatch id from another
  -- tenant is a refusal and not a cross-tenant write.
  SELECT p.id INTO v_profile
    FROM profiles p
   WHERE p.user_id = auth.uid() AND p.account_id = v_acct;
  IF v_profile IS NULL THEN
    RAISE EXCEPTION 'That load is not on your account.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  v_key := CASE p_status
             WHEN 'In Transit' THEN 'mark_dispatch_in_transit'
             WHEN 'Delivered'  THEN 'mark_dispatch_delivered'
           END;
  IF v_key IS NULL THEN
    RAISE EXCEPTION 'A load can only be marked In Transit or Delivered.'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF NOT has_permission(auth.uid(), v_acct, v_key) THEN
    RAISE EXCEPTION 'You do not have permission to mark a load %.', p_status
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN apply_dispatch_delivery(p_dispatch_id, p_status, p_note, v_profile, NULL);
END;
$fn$;

ALTER FUNCTION public.set_dispatch_delivery(uuid, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.set_dispatch_delivery(uuid, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_dispatch_delivery(uuid, text, text)
  TO authenticated, service_role;

-- ── 4. Gate 2: a portal login ────────────────────────────────
-- THE LINE, drawn exactly as portal_create_dispatch draws it: their
-- customers' loads are theirs to speak for; their own inbound load from the
-- company is the company's (plan decision D7 - marking the company's own
-- inbound load Delivered would be signing for a delivery the company has not
-- confirmed).
CREATE OR REPLACE FUNCTION public.portal_set_dispatch_delivery(
  p_dispatch_id uuid,
  p_status      text,
  p_note        text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_caller uuid;
  v_acct   uuid;
  v_found  uuid;
  v_key    text;
BEGIN
  SELECT contact_id, account_id INTO v_caller, v_acct FROM portal_caller();
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'This login cannot mark a delivery.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  v_key := CASE p_status
             WHEN 'In Transit' THEN 'mark_in_transit'
             WHEN 'Delivered'  THEN 'mark_delivered'
           END;
  IF v_key IS NULL THEN
    RAISE EXCEPTION 'A load can only be marked In Transit or Delivered.'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- A right checked in the browser is not a right (risk R5). This is the
  -- refusal the portal's delivery-message.ts turns into "your company has to
  -- switch this on", rather than "something went wrong, try again".
  --
  -- NOTE the namespace: `mark_in_transit` here is a DISTRIBUTOR right on
  -- contacts.dms_rights. The EMPLOYEE key in gate 1 is
  -- `mark_dispatch_in_transit`. They are deliberately different strings -
  -- two namespaces sharing one string is a grep that lies (spec 4.5).
  IF NOT portal_right(v_key) THEN
    RAISE EXCEPTION 'Your company has not given this login permission to mark a load %.',
      p_status USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT d.id INTO v_found
    FROM order_dispatches d
    JOIN orders o ON o.id = d.order_id
   WHERE d.id = p_dispatch_id
     AND d.account_id = v_acct
     AND o.contact_id = any(portal_visible_contact_ids())
     AND o.contact_id IS DISTINCT FROM v_caller;
  IF v_found IS NULL THEN
    -- Says no, and says nothing about why: an id that belongs to somebody
    -- else must not read differently from a typo.
    RAISE EXCEPTION 'That load is not one of yours to mark.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN apply_dispatch_delivery(p_dispatch_id, p_status, p_note, NULL, v_caller);
END;
$fn$;

ALTER FUNCTION public.portal_set_dispatch_delivery(uuid, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.portal_set_dispatch_delivery(uuid, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.portal_set_dispatch_delivery(uuid, text, text)
  TO authenticated, service_role;

-- ── The load's own screen learns where it is ─────────────────
-- Re-emitted whole rather than patched: it is one `jsonb_build_object` and
-- there is nothing to patch into. Everything else is byte-identical to
-- 20261116150000:274-317. The signature is unchanged, so CREATE OR REPLACE
-- needs no DROP and there is no window in which a running portal calls a
-- signature that no longer exists.
--
-- FOUR additions and nothing else: delivery_status, in_transit_at,
-- delivered_at, delivery_note. No delivered-by name (decision D8) and no
-- is_own_order flag - this function's own WHERE already refuses the caller's
-- OWN inbound load from the company (`o.contact_id is distinct from
-- portal_caller()`), so every load it will show is one of their customers'.
-- That is why the load screen needs no ownership flag while the ORDER screen
-- does: the order screen SHOWS their own purchase orders.
CREATE OR REPLACE FUNCTION public.portal_dispatch_detail(p_dispatch_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $fn$
  select jsonb_build_object(
           'id',                  d.id,
           'dispatch_number',     d.dispatch_number,
           'dispatched_at',       d.dispatched_at,
           'order_id',            d.order_id,
           'order_number',        o.order_number,
           'customer_id',         o.contact_id,
           'customer_name',       coalesce(c.company, c.name),
           'invoice_no',          d.invoice_no,
           'invoice_date',        d.invoice_date,
           'transport_name',      d.transport_name,
           'transport_contact_no', d.transport_contact_no,
           'lr_no',               d.lr_no,
           'lr_date',             d.lr_date,
           'tracking_number',     d.tracking_number,
           'notes',               d.notes,
           'delivery_status',     d.delivery_status,
           'in_transit_at',       d.in_transit_at,
           'delivered_at',        d.delivered_at,
           'delivery_note',       d.delivery_note,
           'lines', (
             select coalesce(jsonb_agg(jsonb_build_object(
                      'product_name', di.product_name,
                      'unit',         di.unit,
                      'quantity',     di.quantity,
                      'price',        oi.price,
                      'ordered',      oi.quantity,
                      'value',        di.quantity * coalesce(oi.price, 0))
                    order by oi.position nulls last, di.product_name), '[]'::jsonb)
               from public.dispatch_items di
               left join public.order_items oi on oi.id = di.order_item_id
              where di.dispatch_id = d.id)
         )
    from public.order_dispatches d
    join public.orders o on o.id = d.order_id
    left join public.contacts c on c.id = o.contact_id
   where d.id = p_dispatch_id
     and o.contact_id = any(public.portal_visible_contact_ids())
     and o.contact_id is distinct from (select contact_id from public.portal_caller());
$fn$;

ALTER FUNCTION public.portal_dispatch_detail(uuid) OWNER TO postgres;
GRANT EXECUTE ON FUNCTION public.portal_dispatch_detail(uuid) TO authenticated, service_role;

COMMIT;
```
