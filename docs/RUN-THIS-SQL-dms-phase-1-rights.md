# Run this SQL — what each distributor is allowed to do (the rights)

> **This is block 1 of 3. Run this one first.** Then
> `RUN-THIS-SQL-dms-phase-1-gates.md`, then
> `RUN-THIS-SQL-dms-phase-1-dispatch-permissions.md`.

One block. Copy everything inside the box at the bottom, paste it into
Supabase → **SQL Editor** → **Run**.

## What it gives you

Until now a distributor with a login could do everything the portal offers.
This adds a list of **eight things** you can set for each distributor
separately (five of them are enforced now, three later; more below):

1. Place order to the company
2. Add a shop
3. Approve or reject sales orders
4. Create dispatch
5. Mark In Transit
6. Mark Delivered
7. Record payment
8. See reports

On your screen: **Customers → open a distributor → "Provide DMS Access"**. Once
that customer has access switched on, eight tick boxes appear under the switch,
in two columns. Untick one and that distributor can no longer do it, but only for five of
the eight: Place order, Add a shop, Create dispatch, Record payment and See
reports. They take effect once you have pasted the next block. The other three
(Approve or reject sales orders, Mark In Transit, Mark Delivered) are saved for
a later phase and do not block anything yet.

## Nobody loses anything today

Every distributor who already has a login is given **all eight** the moment you
paste this — including one whose access is currently switched off, so that
switching them back on later does not take anything away. A distributor you set
up *after* this (once the new admin screen is live) starts with three: **Place order, Add a shop, See reports**. Tick
the others when you want them to have them (for the three that are not
enforced yet, the tick is only remembered for later).

A customer with no login is not touched.

## The one rule worth knowing

**"Add a shop" still obeys the company-wide switch in Settings → DMS.** The box
on a distributor can only narrow it. It can never turn adding shops on for a
company that has not enabled it.

## Paste first, deploy second

Paste all three blocks, **then** deploy the two apps (the admin app and the
distributor portal). Do it the other way round and creating a distributor login
fails outright, because the new admin app writes to a place that does not exist
until this block is pasted.

Between pasting and deploying, **avoid creating a new distributor login.** An
existing distributor is unaffected either way. Only a login made in that gap
would start with no rights, until you tick the boxes for them.

## What to check afterwards

1. Open a distributor who has access. Eight boxes should show, all ticked.
2. Open a customer who has no access. No boxes should show.
3. Nothing in the portal changes yet. The portal starts hiding things only after
   the next block and the new portal version are live.

```sql
-- ============================================================
-- Per-distributor DMS rights.
--
-- Founder, 2026-11-30: "i think you can place it where admin have the toggle
-- button of Provide DMS Access."
--
-- Spec: docs/superpowers/specs/2026-11-30-dms-order-lifecycle-delivery-rights-passwords-design.md §4.5
--
-- THE FIVE QUESTIONS (docs/engineering/WORKING-AGREEMENT.md):
--
-- 1. A second FK between these tables? No. One jsonb column on contacts, no
--    reference to anything.
-- 2. Does a touched column appear in a .select() string? `dms_rights` is new, so
--    nothing can be naming it yet — grep for "dms_rights" across wacrm-web,
--    ozzo-dms and wacrm-mobile returns nothing. The screens that read this
--    contact use .select("*"), so it arrives without any edit.
-- 3. A new trigger, policy or constraint on a written table? None. No CHECK
--    either: portal_right() compares to the text 'true', so a value that is not
--    a boolean is simply not granted rather than an error on read.
-- 4. Can an existing row fail the new rule? No. NOT NULL carries a DEFAULT, so
--    every one of the existing contacts is filled by the ALTER itself.
-- 5. What happens to a tenant who has not configured this? Nothing. A tenant
--    with no portal logins has no row the backfill touches, and portal_right()
--    is reachable only through portal_caller(), which already requires the DMS
--    product line.
--
-- Blast radius: one column with a default, one new function (portal_right), one
-- UPDATE over contacts that have a portal login, and ONE EXISTING FUNCTION
-- REPLACED: portal_me() is re-issued with its current body plus the single new
-- 'rights' key and nothing else changed. No other function, policy or trigger
-- is touched.
-- ============================================================

begin;

-- ── 1. The rights themselves ─────────────────────────────────
ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS dms_rights jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.contacts.dms_rights IS
  'Per-distributor DMS portal rights. Keys: place_order, add_shop, approve_orders, '
  'dispatch_goods, mark_in_transit, mark_delivered, record_payment, view_reports. '
  'An absent key means NOT granted. Read only through portal_right(text). '
  'dispatch_goods is deliberately not spelled create_dispatch, which is an '
  'employee role permission — two namespaces sharing a string is a grep that lies.';

-- ── 2. One way to ask ────────────────────────────────────────
-- Compared against the TEXT 'true', not cast with ::boolean. A cast raises on a
-- value like "yes", and a raise inside a STABLE function called from a screen
-- takes the whole screen down rather than hiding one button. Scenario X7.
CREATE OR REPLACE FUNCTION public.portal_right(p_key text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  select coalesce(
    (select (c.dms_rights ->> p_key) = 'true'
       from public.portal_caller() pc
       join public.contacts c on c.id = pc.contact_id),
    false);
$$;

ALTER FUNCTION public.portal_right(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.portal_right(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.portal_right(text) TO authenticated;

COMMENT ON FUNCTION public.portal_right(text) IS
  'Does the CALLING portal login hold this DMS right? False for an employee, for '
  'an absent key and for a value that is not the boolean true.';

-- ── 3. Nobody loses an ability on deploy day ─────────────────
-- Every distributor who has a login today can already place orders, add shops
-- (where the company switched it on), dispatch and record payments — Plans 4 and
-- 6 shipped all of it with no right in front of it. Defaulting them to '{}'
-- would take every one of those away the moment this deploys.
--
-- `UPDATE ... WHERE` with a literal object and NO `FROM` clause: one row per
-- target, so there is nothing for PostgreSQL to double-match. That is the
-- Route-rights backfill bug (20261105130000 §3) and this shape is the defence.
--
-- A REVOKED login is included on purpose: portal_user_id survives a revoke, and
-- restoring access must not silently come back with fewer rights.
UPDATE public.contacts
   SET dms_rights = jsonb_build_object(
         'place_order',     true,
         'add_shop',        true,
         'approve_orders',  true,
         'dispatch_goods',  true,
         'mark_in_transit', true,
         'mark_delivered',  true,
         'record_payment',  true,
         'view_reports',    true)
 WHERE portal_user_id IS NOT NULL
   AND dms_rights = '{}'::jsonb;

-- ── 4. The portal learns its own rights in one round trip ────
-- `add_shop` is reported as the EFFECTIVE answer — the company's account switch
-- AND the contact's right — because a screen only ever wants the effective one,
-- and portal_can_create_customer() stays the single place that rule lives.
--
-- Everything else in this body is the CURRENT portal_me, kept as it is: that
-- includes 'collection_route' and the currency comment below. Only 'rights' is
-- new.
CREATE OR REPLACE FUNCTION public.portal_me()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  select jsonb_build_object(
           'contact_id',          c.id,
           'account_id',          c.account_id,
           'name',                c.name,
           'company',             c.company,
           'phone',               c.phone,
           'email',               c.email,
           'address',             c.address,
           'city',                c.city,
           'state',               c.state,
           'hierarchy_level',     c.hierarchy_level,
           'credit_limit',        c.credit_limit,
           'outstanding_balance', c.outstanding_balance,
           'account_name',        a.name,
           -- a.default_currency, NOT settings->>'currency'. Rewriting this
           -- function from memory reached for the settings key and would have
           -- changed the currency symbol on every figure for any tenant not on
           -- INR - invisibly here, because this one IS on INR.
           'currency',            coalesce(a.default_currency, 'INR'),
           'timezone',            public.account_timezone(c.account_id),
           'collection_route',    coalesce(c.portal_collection_route, 'direct'),
           'rights',              jsonb_build_object(
             'place_order',     (c.dms_rights ->> 'place_order')     = 'true',
             'add_shop',        public.portal_can_create_customer()
                                  and (c.dms_rights ->> 'add_shop')  = 'true',
             'approve_orders',  (c.dms_rights ->> 'approve_orders')  = 'true',
             'dispatch_goods',  (c.dms_rights ->> 'dispatch_goods')  = 'true',
             'mark_in_transit', (c.dms_rights ->> 'mark_in_transit') = 'true',
             'mark_delivered',  (c.dms_rights ->> 'mark_delivered')  = 'true',
             'record_payment',  (c.dms_rights ->> 'record_payment')  = 'true',
             'view_reports',    (c.dms_rights ->> 'view_reports')    = 'true')
         )
    from public.portal_caller() pc
    join public.contacts c on c.id = pc.contact_id
    join public.accounts a on a.id = pc.account_id;
$$;

ALTER FUNCTION public.portal_me() OWNER TO postgres;
GRANT EXECUTE ON FUNCTION public.portal_me() TO authenticated, service_role;

commit;
```
