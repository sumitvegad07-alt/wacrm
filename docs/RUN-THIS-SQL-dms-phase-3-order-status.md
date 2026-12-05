# Run this SQL — a distributor can approve, reject or cancel an order

> **This is block 2 of 2. Run `RUN-THIS-SQL-dms-phase-2-delivery.md` first.**
> This one reads the columns that block adds. Pasted first, the database will
> say a column does not exist and nothing will have changed.

One block. Copy everything inside the box at the bottom, paste it into
Supabase → **SQL Editor** → **Run**.

## What it gives you

**The right you already see on a distributor — "Approve or reject sales
orders" — starts working.** Until now it saved a tick and did nothing.

When his shop places an order, the distributor opens it and sees the buttons
OZZO has always had, and the same ones:

| The order is | He sees |
|---|---|
| Pending | **Approve** · Reject · Cancel |
| Approved | **Create Dispatch** · Reject · Cancel · Close Order |
| Part Dispatch | **Create Dispatch** · Cancel · Close Order |
| Closed, Rejected, Cancelled, Dispatched | nothing — it is settled |

**Dispatched is not a button, here or in OZZO.** An order becomes Dispatched by
sending the goods, which is what **Create Dispatch** is for.

**On his own order to YOU, he gets no buttons at all.** What a distributor buys
from your company is yours to approve, in OZZO, exactly as it is today. He can
see it and print it; he cannot move it.

## The one rule worth knowing

**It uses your own order rules, not a second set.** Which status may follow
which is decided in one place in the database and has been since the beginning.
This block does not restate those rules, change them or get around them — it
only lets a distributor ask for a change that one of your own staff could
already have made. If an order cannot go from Closed back to Approved for your
staff, it cannot for him either, and he is told so in those words.

Every change he makes is written to the order's **Timeline**, named as coming
from the distributor portal, so you can always see who moved it.

## What it will not let anybody do

- **Set an order to Dispatched or Part Dispatch by hand.** Only sending goods
  does that.
- **Touch an order that is not his.** Another distributor's order, another
  company's order and a made-up order id all answer the same single sentence,
  so guessing an id tells him nothing.
- **Work with the right switched off.** Untick "Approve or reject sales orders"
  on a distributor and the buttons both disappear from his screen and stop
  working if he reaches the page another way.

## What it does not touch

No table, no column and no row changes. Your own order rules and the order
status trigger are **not edited** — this adds a new way in that has to satisfy
them, not a way around them. One existing function is re-issued so the portal's
order screen can read each load's delivery state; it returns everything it
returned before, plus the delivery fields and one flag saying whether the order
is the distributor's own purchase from you.

A company that has no distributor portal is unaffected: nothing in OZZO calls
any of this.

## Order of work

Phase 2 block, then this block, then the two apps are deployed. Between pasting
and the portal going live there is nothing new on screen; after the portal goes
live and before pasting, the buttons appear and say *"not switched on yet — your
company has one last step to finish"* instead of failing silently.

## What to check afterwards

Pasting this block again is safe: it only replaces functions.

1. In the portal, as a distributor, open an order **one of his shops** placed
   that is still Pending. Approve / Reject / Cancel appear.
2. Press **Approve**. The status badge reads Approved and **Create Dispatch**
   appears.
3. Open his **own** purchase order from your company. No status buttons at all.
4. In OZZO, open the order he just approved and look at its Timeline: there is
   a line saying the status was changed by the distributor portal.

```sql
-- ============================================================
-- A distributor approves, rejects, cancels or closes a SALES order.
--
-- Spec 4.4. A thin SECURITY DEFINER gate in front of the ONE state machine,
-- exactly as portal_place_order fronts create_order. The portal cannot call
-- update_order_status itself: that RPC asks has_permission(auth.uid(), ...),
-- which reads profiles, and a portal login has no profiles row.
--
-- THE FIVE QUESTIONS
--   1. Second FK between these tables?  No FK is added at all.
--   2. Does a touched column appear in a .select() string?  orders.status does,
--      everywhere - but its VALUE set is unchanged (the same seven) and no
--      column is added, renamed or retyped, so no select string changes shape.
--   3. New trigger/policy/constraint on a written table?  None. The existing
--      trg_enforce_order_status_transition is DELIBERATELY NOT EDITED; see the
--      app.order_status_system note below.
--   4. Can an existing row fail the new rule?  No row is examined by a new
--      rule; this adds a caller, not a constraint.
--   5. A tenant who has not configured the feature?  Nothing happens. Without
--      the DMS add-on portal_caller() is NULL; without approve_orders on the
--      contact the first gate refuses; and no CRM screen calls this function.
-- ============================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.portal_set_order_status(
  p_order_id uuid,
  p_status   text
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
-- 'public', not '': the orders status triggers name their tables unqualified,
-- which is what portal_create_dispatch was bitten by.
SET search_path TO 'public'
AS $fn$
DECLARE
  v_caller  uuid;
  v_acct    uuid;
  v_order   record;
BEGIN
  SELECT contact_id, account_id INTO v_caller, v_acct FROM portal_caller();
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'This login cannot change an order.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- RULE 3 FIRST, and it is load-bearing. Setting app.order_status_system
  -- below skips the trigger's "Dispatched and Part Dispatch are system-only"
  -- guard as well as its permission check, so THIS whitelist is the only thing
  -- refusing a crafted manual 'Dispatched'. Scenario S7.
  IF p_status NOT IN ('Approved', 'Rejected', 'Cancelled', 'Closed') THEN
    RAISE EXCEPTION 'An order cannot be set to % from the portal.', p_status
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- RULE 2. A right checked in the browser is not a right (R5).
  IF NOT portal_right('approve_orders') THEN
    RAISE EXCEPTION 'Your company has not given this login permission to approve or reject orders.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- RULE 1. Their customers' orders are theirs to approve; their own order on
  -- the company is the company's to approve (D3, R6). The same line
  -- portal_create_dispatch draws.
  SELECT o.id, o.status, o.account_id
    INTO v_order
    FROM orders o
   WHERE o.id = p_order_id
     AND o.account_id = v_acct
     AND o.contact_id = any(portal_visible_contact_ids())
     AND o.contact_id IS DISTINCT FROM v_caller;
  IF NOT FOUND THEN
    -- An order belonging to somebody else must not read differently from a typo.
    RAISE EXCEPTION 'That order is not one of yours to change.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Idempotent, like update_order_status: a double tap is not an error.
  IF v_order.status = p_status THEN
    RETURN jsonb_build_object('order_id', p_order_id, 'status', v_order.status,
                              'unchanged', true);
  END IF;

  -- RULE 4. THE ONE state machine, reused and not restated.
  IF NOT order_status_transition_allowed(v_order.status, p_status) THEN
    RAISE EXCEPTION 'An order that is % cannot be set to %.', v_order.status, p_status
      USING ERRCODE = 'check_violation';
  END IF;

  -- DECISION D6. trg_enforce_order_status_transition calls
  -- has_permission(auth.uid(), ...), which reads profiles - and a portal login
  -- has none, so without this flag the trigger refuses every portal status
  -- change even from inside this definer function. The alternative was editing
  -- a trigger every order in the company depends on. The transition itself is
  -- still validated by that trigger; only its permission branch is skipped,
  -- and the four gates above have already run.
  --
  -- is_local = true, so it is gone at the end of this transaction. Reset
  -- straight after the UPDATE anyway, so nothing later in the same transaction
  -- inherits a system flag it did not ask for.
  PERFORM set_config('app.order_status_system', '1', true);
  UPDATE orders SET status = p_status WHERE id = p_order_id;
  PERFORM set_config('app.order_status_system', '', true);

  -- The same row the CRM writes, so the order's Timeline reads the same either
  -- way. user_id FKs auth.users and a portal login IS an auth user
  -- (contacts.portal_user_id), so this is attributable without inventing a
  -- fake employee.
  INSERT INTO module_activities
    (account_id, user_id, module_name, record_id, action, message)
  VALUES
    (v_order.account_id, auth.uid(), 'order', p_order_id, 'order_status_changed',
     'Order status changed to ' || p_status || ' by the distributor portal');

  RETURN jsonb_build_object('order_id', p_order_id, 'status', p_status,
                            'unchanged', false);
END;
$fn$;

ALTER FUNCTION public.portal_set_order_status(uuid, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.portal_set_order_status(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.portal_set_order_status(uuid, text)
  TO authenticated, service_role;

COMMENT ON FUNCTION public.portal_set_order_status(uuid, text) IS
  'DMS Phase 3: a distributor moves one of their customers'' sales orders to '
  'Approved / Rejected / Cancelled / Closed. Four gates, then the shared '
  'transition table. Dispatched and Part Dispatch are refused by the whitelist '
  '(scenario S7) because app.order_status_system also skips the trigger guard.';

-- ── The order screen learns the delivery state of each load ──
-- Re-emitted whole rather than patched: it is one `jsonb_build_object` and
-- there is nothing to patch into. Everything else is byte-identical to
-- 20261116140000. The signature is unchanged, so CREATE OR REPLACE needs no
-- DROP and there is no window in which a running portal calls a signature that
-- no longer exists - the hole that made portal_place_order answer 404 for a
-- week.
--
-- Two additions, and nothing else:
--   * is_own_order, so the screen knows whether to draw status buttons without
--     comparing ids in the browser;
--   * delivery_status / in_transit_at / delivered_at / delivery_note per load.
--
-- WHAT IS DELIBERATELY NOT ADDED: a delivered-by name (decision D8).
-- 70_portal_visibility T6 asserts against the whole payload text so that a
-- field added later cannot slip an employee's details in front of an outsider.
-- A delivered_by_name key would fail that scenario by design, and correctly.
--
-- Still STABLE and still `SET search_path TO ''`: this reads only, and
-- self-qualifies every name including public.portal_caller().
CREATE OR REPLACE FUNCTION public.portal_order_detail(p_order_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $fn$
  select jsonb_build_object(
           'id',             o.id,
           'order_number',   o.order_number,
           'date',           o.date,
           'customer_id',    o.contact_id,
           'customer_name',  coalesce(c.company, c.name),
           'classification', o.classification,
           'status',         o.status,
           'pricing_status', o.pricing_status,
           'notes',          o.notes,
           'sub_total',      o.sub_total,
           'discount_total', o.discount_total,
           'tax_total',      o.tax_total,
           'total_amount',   o.total_amount,
           'placed_via',     case when o.placed_by_portal_contact_id is not null
                                  then 'portal' else 'company' end,
           'booked_by_name', coalesce(pb.company, pb.name, o.salesman_name),
           'is_own_order',   (o.contact_id = (select pc.contact_id
                                                from public.portal_caller() pc)),
           'lines', (
             select coalesce(jsonb_agg(jsonb_build_object(
                      'position',                oi.position,
                      'product_name',            oi.product_name,
                      'unit',                    oi.unit,
                      'quantity',                oi.quantity,
                      'dispatched_quantity', coalesce((
                         select sum(di.quantity)
                           from public.dispatch_items di
                           join public.order_dispatches d on d.id = di.dispatch_id
                          where di.order_item_id = oi.id and d.order_id = o.id), 0),
                      'price',                   oi.price,
                      'discount_amount',         oi.discount_amount,
                      'scheme_discount_amount',  oi.scheme_discount_amount,
                      'is_scheme_goods',         oi.is_scheme_goods,
                      'tax_rate',                oi.tax_rate,
                      'tax_amount',              oi.tax_amount,
                      'sub_total',               oi.sub_total,
                      'total',                   oi.total
                    ) order by oi.position), '[]'::jsonb)
               from public.order_items oi where oi.order_id = o.id),
           'dispatches', (
             select coalesce(jsonb_agg(jsonb_build_object(
                      'id',              d.id,
                      'dispatch_number', d.dispatch_number,
                      'dispatched_at',   d.dispatched_at,
                      'transport_name',  d.transport_name,
                      'tracking_number', d.tracking_number,
                      'notes',           d.notes,
                      'delivery_status', d.delivery_status,
                      'in_transit_at',   d.in_transit_at,
                      'delivered_at',    d.delivered_at,
                      'delivery_note',   d.delivery_note,
                      'items', (
                        select coalesce(jsonb_agg(jsonb_build_object(
                                 'product_name', di.product_name,
                                 'unit',         di.unit,
                                 'quantity',     di.quantity)), '[]'::jsonb)
                          from public.dispatch_items di where di.dispatch_id = d.id)
                    ) order by d.dispatched_at desc, d.dispatch_number desc), '[]'::jsonb)
               from public.order_dispatches d where d.order_id = o.id)
         )
    from public.orders o
    left join public.contacts c  on c.id  = o.contact_id
    left join public.contacts pb on pb.id = o.placed_by_portal_contact_id
   where o.id = p_order_id
     and o.contact_id = any(public.portal_visible_contact_ids());
$fn$;

ALTER FUNCTION public.portal_order_detail(uuid) OWNER TO postgres;
GRANT EXECUTE ON FUNCTION public.portal_order_detail(uuid) TO authenticated, service_role;

COMMIT;
```
