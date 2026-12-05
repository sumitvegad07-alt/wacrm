# DMS Phase 2 + 3 — delivery status on the load, and the portal order screen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A distributor opens a sales order in the DMS portal, sees it in OZZO's
exact shape, presses **Approve / Reject / Cancel** then **Create Dispatch**, and
marks each load **In Transit** and **Delivered** — and the company's delivery boy
marks Delivered from the OZZO mobile app — without `orders.status` ever gaining a
new value.

**Architecture:** Delivery is a lifecycle on `order_dispatches` (`Not sent → In
Transit → Delivered`), never on `orders.status`, so the auto-close to `Closed` and
every money figure built on it stay untouched. One `plpgsql` rule function holds
every delivery rule; two thin `security definer` gates in front of it — one for a
company employee (`has_permission`), one for a portal login (`portal_right`) —
decide who may call it. Order status in the portal goes through
`portal_set_order_status`, a gate in front of the one existing state machine, the
same way `portal_place_order` fronts `create_order`. The order's delivery badge is
**derived in TypeScript on every read**, from the dispatch rows all three screens
already load, by one function copied verbatim into all three repos.

**Tech Stack:** PostgreSQL 15 (Supabase, Mumbai) · Next.js 16 / React 19 /
Tailwind 4 (`wacrm-web`, `ozzo-dms`) · React Native / Expo (`wacrm-mobile`) ·
vitest · psql scenario harness (`scripts/run-db-scenarios-only.sh`)

**Spec:** `docs/superpowers/specs/2026-11-30-dms-order-lifecycle-delivery-rights-passwords-design.md`
(sections 4.1, 4.2, 4.3, 4.4 — this plan is Phases 2 and 3 of its §8 phasing)

**Phase 1 is already built and pushed** (`docs/superpowers/plans/2026-11-30-dms-phase-1-rights.md`,
record in `-RECORD.md`). This plan consumes it and assumes nothing else from it:
`contacts.dms_rights`, `portal_right(text)`, `portal_me().rights`, the eight
checkboxes, and the two role permissions `mark_dispatch_in_transit` /
`mark_dispatch_delivered` with their backfill all exist.

---

## Global Constraints

Every task's requirements implicitly include this section.

- **`orders.status` never gains a value.** The seven in `src/lib/orders/statuses.ts`
  are the whole list. In Transit and Delivered are **not** order statuses.
- **These are never edited:** `sync_order_dispatch_status`,
  `order_status_transition_allowed`, `update_order_status`,
  `enforce_order_status_transition`, `lock_order_on_dispatch`,
  `trg_set_dispatch_number`, `ORDER_STATUSES`, `ORDER_STATUS_TRANSITIONS`.
- **`SET search_path TO 'public'`** on any function that writes or calls a trigger
  or engine. `TO ''` only on a read-only function that self-qualifies every name.
  A definer function with `''` dies on `relation "accounts" does not exist`.
- **Every migration carries the WORKING-AGREEMENT five questions in its own
  comments**: second FK between these tables? does a touched column appear in a
  `.select()` string (grep BOTH repos)? new trigger/policy/constraint on a written
  table? can an existing row fail the new rule? what happens to a tenant who has
  not configured the feature (must be "nothing")?
- **The portal payload never names a company employee.** `70_portal_visibility`
  T6 asserts against the *whole payload text*, so a `delivered_by_name` field
  would fail it by design. Delivery reaches the portal as status + timestamps
  only (decision D8 below).
- **`ozzo-dms` design-system files are verbatim copies of `wacrm-web`'s** — copy
  again, never approximate, never edit in place. `app/design-system-parity.test.ts`
  pins the tokens.
- **The portal holds `SELECT` on no table.** Every read and write goes through a
  `portal_*` function by name. `app/portal-screens.test.ts` and
  `lib/supabase/no-privileged-key.test.ts` must stay green.
- **Nothing is applied to production by us.** Each migration ships as a
  paste-ready `docs/RUN-THIS-SQL-*.md`, diff-verified byte-identical to its
  migration file. The founder pastes it.
- **Five gates before main:** `npx tsc --noEmit`, `npx vitest run`,
  `npm run lint:ui`, `bash scripts/run-db-scenarios-only.sh`, and clicking it
  through.
- **Money, dates and statuses come from their existing single source.** Dates are
  account-local (`public.account_timezone(account_id)`), never the server's.

---

## Decisions taken in this plan

Recorded because the founder was not asked. Each says what it costs if wrong.

| # | Decision | Why | Cost if wrong |
|---|---|---|---|
| **D6** | `portal_set_order_status` sets `app.order_status_system = '1'` for its own statement instead of editing `enforce_order_status_transition` | That trigger calls `has_permission(auth.uid(), …)`, which reads `profiles`. **A portal login has no `profiles` row**, so the trigger would refuse every portal status change even from inside a definer function. The alternative is editing a trigger every order in the company depends on. | Our own whitelist becomes the only thing refusing a manual `Dispatched` / `Part Dispatch`, because that flag also bypasses the system-only guard (20260823120000:270). Pinned by scenario **S7** and mutation-checked. |
| **D7** | A distributor may mark delivery **only on a load going to one of their customers** — the same `contact_id IS DISTINCT FROM portal_caller()` line `portal_create_dispatch` draws | Marking the company's own inbound load "Delivered" is signing for the company's delivery performance. The company's employee or delivery boy does that in OZZO. | A distributor cannot confirm receipt of their own inbound load in the portal; the company marks it. **Flag this to the founder** — if he wants proof-of-receipt, it is one `OR` and its own scenario. |
| **D8** | The portal is told the delivery **status and timestamps**, never who marked it | `70_portal_visibility` T6 asserts no employee detail anywhere in a portal payload. The 2026-11-16 reversal was narrowed to *booked by* and *collected by* only. | A distributor cannot see which of the company's men delivered. The CRM and mobile both show the name. |
| **D9** | `delivered_at` / `in_transit_at` are stamped `now()` by the database, never passed in by the caller | A caller-supplied timestamp needs a future check, a timezone, and a trust decision. Stamping it removes all three. Spec §4.1 rule 3's "may not be in the future" becomes structurally impossible. | A delivery logged the next morning carries the next morning's time. The `delivery_note` is where "delivered yesterday evening" goes. |
| **D10** | `delivery_note` is only ever **set**, never cleared by a later marking | `coalesce(nullif(btrim(p_note),''), delivery_note)` — marking Delivered without a note keeps the note typed at In Transit. | Correcting a note needs the CRM; there is no portal path to blank one. |

---

## File Structure

### `wacrm-web` (database + CRM screens)

| File | Responsibility |
|---|---|
| `supabase/migrations/20261205120000_dispatch_delivery.sql` | **Create.** The six columns, the CHECK, `apply_dispatch_delivery` (every rule), `set_dispatch_delivery` (employee gate), `portal_set_dispatch_delivery` (portal gate) |
| `supabase/migrations/20261205130000_portal_order_status.sql` | **Create.** `portal_set_order_status`, and `portal_order_detail` re-emitted with the delivery fields |
| `supabase/tests/91_dms_delivery.sql` | **Create.** Phase 2 scenarios (R1, R2, R10, delivery rules, both gates) |
| `supabase/tests/92_dms_order_status.sql` | **Create.** Phase 3 scenarios (R5, R6, D6's whitelist, the state machine) |
| `scripts/run-db-scenarios-only.sh:36` | **Modify.** Add both files to `ALL` |
| `scripts/mutation-check-dms-delivery.sh` | **Create.** Remove each delivery rule in turn, watch its named scenario fail |
| `src/lib/orders/delivery.ts` | **Create.** `orderDeliveryState(dispatches)` — the one derivation, and `DELIVERY_BADGE` classes |
| `src/lib/orders/delivery.test.ts` | **Create.** The case table from spec §4.2, including the Part-Delivered fallback |
| `src/app/(dashboard)/orders/[id]/page.tsx` | **Modify.** Delivery badge in the header; `delivery_status` + marking buttons in the Dispatches tab |
| `src/app/(dashboard)/dispatches/[id]/page.tsx` | **Modify.** Delivery badge and the two marking buttons on one load |
| `src/components/orders/delivery-actions.tsx` | **Create.** The two buttons + optional note, shared by both screens above |
| `docs/RUN-THIS-SQL-dms-phase-2-delivery.md` | **Create.** Paste doc for `20261205120000` |
| `docs/RUN-THIS-SQL-dms-phase-3-order-status.md` | **Create.** Paste doc for `20261205130000` |

### `ozzo-dms` (the portal)

| File | Responsibility |
|---|---|
| `components/shared/detail-page-layout.tsx` | **Create (verbatim copy** of `wacrm-web/src/components/shared/detail-page-layout.tsx`, minus `DetailPageLayout` itself — the portal has its own `PageHeader`) |
| `components/shared/line-items-table.tsx` | **Create (verbatim copy** of `wacrm-web/src/components/shared/line-items-table.tsx`) |
| `lib/portal/delivery.ts` | **Create.** Verbatim copy of `src/lib/orders/delivery.ts` |
| `lib/portal/delivery.test.ts` | **Create.** The same case table, so the two copies cannot drift |
| `lib/portal/types.ts` | **Modify.** Delivery fields on `PortalOrderDispatch`; `is_own_order` on `PortalOrderDetail` |
| `lib/portal/api.ts` | **Modify.** `portalSetOrderStatus`, `portalSetDispatchDelivery` |
| `lib/portal/order-status-message.ts` + `.test.ts` | **Create.** The sentence a distributor can act on when a gate refuses |
| `lib/portal/delivery-message.ts` + `.test.ts` | **Create.** Same, for a delivery refusal |
| `app/(portal)/orders/[id]/page.tsx` | **Modify.** Three tabs — Details, Dispatches, Summary — in the CRM's order |
| `app/(portal)/orders/[id]/actions.ts` | **Create.** `setOrderStatusAction`, `setDispatchDeliveryAction` |
| `app/(portal)/orders/[id]/order-actions.tsx` | **Create.** Approve / Reject / Cancel / Close Order / Create Dispatch |
| `app/(portal)/orders/[id]/delivery-actions.tsx` | **Create.** Mark In Transit / Mark Delivered, per load |
| `app/(portal)/orders/[id]/order-tabs.tsx` | **Create.** The client tab bar, the CRM's `TabBtn` verbatim |
| `app/(portal)/dispatches/page.tsx:158` | **Modify.** `New dispatch` → `Pending dispatch` (the reported bug) |
| `app/(portal)/dispatches/[id]/page.tsx` | **Modify.** Delivery status + the two buttons on one load |
| `app/portal-screens.test.ts` | **Modify.** Pin the new RPC names and the new right gates |

### `wacrm-mobile` (the delivery boy)

| File | Responsibility |
|---|---|
| `src/lib/orders/delivery.ts` + `.test.ts` | **Create.** Verbatim copy + the same case table |
| `src/lib/orders/dispatch-marking-keys.ts` + `.test.ts` | **Create.** The two permission strings, pinned so web and mobile cannot drift (R7) |
| `app/dispatch/[id].tsx` | **Modify.** Delivery badge + Mark In Transit / Mark Delivered, gated by `hasPermission` |
| `app/order/[id].tsx` | **Modify.** Delivery badge beside the order status |

---

# PHASE 2 — delivery status on the load

### Task 1: The delivery lifecycle in the database

**Files:**
- Create: `supabase/migrations/20261205120000_dispatch_delivery.sql`
- Create: `supabase/tests/91_dms_delivery.sql`
- Modify: `scripts/run-db-scenarios-only.sh:36` (append `91_dms_delivery` to `ALL`)
- Create: `scripts/mutation-check-dms-delivery.sh`

**Interfaces:**
- Consumes: `public.portal_caller()`, `public.portal_right(text)`,
  `public.portal_visible_contact_ids()`, `public.account_timezone(uuid)`,
  `public.has_permission(uuid, uuid, text)` — all exist.
- Produces:
  - `order_dispatches.delivery_status text NOT NULL DEFAULT 'Not sent'`,
    `in_transit_at timestamptz`, `delivered_at timestamptz`,
    `delivery_marked_by uuid`, `delivery_marked_by_contact_id uuid`,
    `delivery_note text`
  - `public.set_dispatch_delivery(p_dispatch_id uuid, p_status text, p_note text DEFAULT NULL) RETURNS jsonb`
    → `{id, delivery_status, replayed}` — the employee entry point
  - `public.portal_set_dispatch_delivery(p_dispatch_id uuid, p_status text, p_note text DEFAULT NULL) RETURNS jsonb`
    → same shape — the portal entry point
  - `public.apply_dispatch_delivery(...)` — internal, **no `EXECUTE` for
    `authenticated`**; later tasks must never call it directly

#### Why only one trigger matters here, and it is not on this table

`order_dispatches` carries exactly **one** trigger — `trg_set_dispatch_number
BEFORE INSERT` (`068_orders_module.sql:246`). `sync_order_dispatch_status` and
`lock_order_on_dispatch` fire on **`dispatch_items`**, which this task never
writes. So an `UPDATE order_dispatches SET delivery_status = …` cannot move
`orders.status`. That is the single most important property of the design (spec
§4.1) and it is **structural**, not a promise — scenario **R1** measures it
anyway, because a promise nobody tested is a comment.

- [x] **Step 1: Write the five questions, then the columns**

Create `supabase/migrations/20261205120000_dispatch_delivery.sql`:

```sql
-- ============================================================
-- Delivery lives on the LOAD, not on the order.
--
-- Spec 4.1. `orders.status` never gains a value: a fully dispatched order is
-- auto-set to `Closed` by sync_order_dispatch_status, the Sales Report counts
-- `Closed` as a sale, and `Closed` has no outgoing transition. Putting
-- In Transit / Delivered into orders.status therefore either makes them
-- unreachable or moves the company's sales figure. Neither is acceptable for a
-- change whose whole point is delivery tracking.
--
-- THE FIVE QUESTIONS (docs/engineering/WORKING-AGREEMENT.md)
--   1. Second FK between these tables?  No. order_dispatches has NO foreign key
--      to profiles or to contacts today (068_orders_module.sql:138), so each of
--      these is the FIRST of its kind from this table. The orders->contacts
--      accident (two FKs broke every `contacts(*)` embed) cannot repeat here
--      because there is nothing to be ambiguous with.
--   2. Does a touched column appear in a .select() string?  No column is
--      touched - six are added. Both repos were grepped for an embed of
--      `profiles(` or `contacts(` FROM order_dispatches and there is none;
--      every existing read is `order_dispatches` with `*` or a named list, and
--      an added column cannot change the shape of either.
--   3. New trigger/policy/constraint on a written table?  One CHECK constraint
--      on a column that did not exist a line earlier, so no existing row is
--      examined. No new trigger. No policy change - the existing
--      order_dispatches_update policy (is_account_member) already governs a
--      direct write, and both new functions are SECURITY DEFINER anyway.
--   4. Can an existing row fail the new rule?  No. Every existing row takes
--      DEFAULT 'Not sent', which the CHECK permits.
--   5. A tenant who has not configured the feature?  Nothing happens. Every
--      load reads `Not sent`, which spec 4.2 renders as NO badge at all, and
--      no screen offers a button without the right (which defaults false for a
--      new login and was backfilled true only for live DMS logins, Phase 1).
-- ============================================================

BEGIN;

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

ALTER TABLE public.order_dispatches
  DROP CONSTRAINT IF EXISTS order_dispatches_delivery_status_check;
ALTER TABLE public.order_dispatches
  ADD CONSTRAINT order_dispatches_delivery_status_check
  CHECK (delivery_status IN ('Not sent', 'In Transit', 'Delivered'));

-- Only ever read by "which loads are still out", so the partial index is the
-- whole index: 'Not sent' is the overwhelming majority and is never searched.
CREATE INDEX IF NOT EXISTS idx_order_dispatches_delivery_open
  ON public.order_dispatches (account_id, delivery_status)
  WHERE delivery_status <> 'Not sent';
```

- [x] **Step 2: Write the one function that holds every rule**

Append to the same migration:

```sql
-- ── The rules, in one place ──────────────────────────────────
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
-- legacy triggers and engines in reach name their tables unqualified.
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
  -- bar must not error, and must not be refused by a later rule either. If the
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

  -- RULE 3: delivered_at cannot precede dispatched_at, compared in the
  -- ACCOUNT's day. order_dispatches.dispatched_at is a DATE and now() is a
  -- timestamptz, so comparing them in UTC makes a delivery logged on the same
  -- evening in IST read as the day before and refuses it. Same trap as
  -- reports-and-dates-are-account-local.
  --
  -- "may not be in the future" needs no check: the stamp is now(). See D9.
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
         -- D10: a note is set, never cleared by a later marking.
         delivery_note   = coalesce(nullif(btrim(coalesce(p_note, '')), ''), delivery_note)
   WHERE id = p_dispatch_id;

  -- RULE 5: it lands on the order's Timeline, which is where a disputed
  -- delivery gets settled. user_id FKs auth.users, and a portal login IS an
  -- auth user (contacts.portal_user_id), so the distributor's own action is
  -- attributable without inventing a fake employee.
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
```

- [x] **Step 3: Write the two gates**

Append to the same migration:

```sql
-- ── Gate 1: a company employee ───────────────────────────────
-- The permission is chosen BY THE TARGET: marking In Transit needs
-- mark_dispatch_in_transit, marking Delivered needs mark_dispatch_delivered.
-- A "Delivery Boy" role can therefore hold view_dispatch +
-- mark_dispatch_delivered and nothing else (spec 4.6).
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

-- ── Gate 2: a portal login ───────────────────────────────────
-- THE LINE, drawn exactly as portal_create_dispatch draws it: their
-- customers' loads are theirs to speak for; their own inbound load from the
-- company is the company's (decision D7).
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

  -- A right checked in the browser is not a right (R5). This refusal is the
  -- one the portal's delivery-message.ts turns into "your company has to
  -- switch this on", rather than "something went wrong, try again".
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
    -- Says no, and says nothing about why: an id that belongs to somebody else
    -- must not read differently from a typo.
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

COMMIT;
```

- [x] **Step 4: Write the failing scenarios**

Create `supabase/tests/91_dms_delivery.sql`. Follow `76_portal_dispatch_write.sql`
for the fixture conventions and the `qa_refused` helper. **Expected figures are
computed AS THE ADMIN and captured with `\gset` before any `SET ROLE`** — RLS
hides `orders` and `order_dispatches` from the portal role, so a second opinion
computed as the portal user compares a real number against NULL (Plan 6 trap 3).
Remember `qa_refused` stores only `left(SQLERRM, 70)`, so a `detail LIKE` check
on a phrase past character 70 fails for a reason that has nothing to do with the
rule.

| ID | Scenario | Expected |
|---|---|---|
| **R1** | Mark a load Delivered on a `Part Dispatch` order; read `orders.status` before (`\gset`) and after | identical. **This is the design's keystone.** |
| **R2** | Order with 2 loads: mark load 1 Delivered, add load 2, re-read | the rows say `Delivered` + `Not sent`; the TS case table (Task 2) turns that into `Part Delivered` |
| **R10** | Cancel an order, then mark its load Delivered | refused, `check_violation`, message names the status |
| **D11** | `Not sent → In Transit → Delivered` | both allowed; `in_transit_at` and `delivered_at` both set |
| **D12** | `Not sent → Delivered` directly | allowed (the shop was next door) |
| **D13** | `Delivered → In Transit` | refused, `check_violation` |
| **D14** | `Delivered → Delivered` (double tap) | `replayed: true`, no error, `delivered_at` unchanged |
| **D15** | `p_status` of `'Not sent'`, `'Closed'`, `'banana'` | refused, `invalid_parameter_value` |
| **D16** | A load whose `dispatched_at` is tomorrow, marked Delivered today | refused; and with `dispatched_at` = today in an `Asia/Kolkata` account at 23:00 IST, **allowed** |
| **D17** | Employee with neither key | refused, `insufficient_privilege` |
| **D18** | Employee with `mark_dispatch_delivered` only, marking In Transit | refused; marking Delivered, allowed |
| **D19** | Employee of account A on a load of account B | refused, 'not on your account' |
| **D20** | Portal login without `mark_delivered` | refused; message contains 'has not given this login permission' |
| **D21** | Portal login marking **their own inbound purchase order's** load (D7) | refused, 'not one of yours to mark' |
| **D22** | Portal login marking a load on one of their customers' orders, holding the right | allowed; `delivery_marked_by_contact_id` = the caller, `delivery_marked_by` IS NULL |
| **D23** | `module_activities` after any successful marking | exactly one new row, `action = 'dispatch_delivery_marked'`, `module_name = 'order'`, `record_id` = the order |
| **D24** | `authenticated` calling `apply_dispatch_delivery` directly | refused for lack of EXECUTE |
| **D25** | A note typed at In Transit, then Delivered marked with no note (D10) | the note survives |

- [x] **Step 5: Run them and watch them fail**

```powershell
bash scripts/run-db-scenarios-only.sh 91_dms_delivery
```

Expected: every R/D scenario fails with
`function public.set_dispatch_delivery(uuid, text, text) does not exist`.

- [x] **Step 6: Add the file to the runner and re-run everything**

Modify `scripts/run-db-scenarios-only.sh:36` — append `91_dms_delivery` to the
end of `ALL` (order matters: it depends on `60_dms_foundation` and `76`).

```powershell
bash scripts/run-db-scenarios-only.sh
```

Expected: PASS, 0 failed, and every earlier count unchanged.

- [x] **Step 7: Mutation-check every delivery rule**

Create `scripts/mutation-check-dms-delivery.sh` in the shape of
`scripts/mutation-check-portal-dispatch.sh`. Remove each rule in turn and assert
the NAMED scenario fails. A guard that has never failed is not a guard — Plan 6's
D4 passed for two reasons that had nothing to do with the rule it claimed to test.

| Rule removed | Scenario that must fail |
|---|---|
| the forward-only `IF NOT (...)` block | D13 |
| the `Cancelled/Rejected` check | R10 |
| the `dispatched_at` comparison | D16 |
| the `delivery_status = p_status` early return | D14 |
| `has_permission` in gate 1 | D17 |
| the `profiles` lookup in gate 1 | D19 |
| `portal_right` in gate 2 | D20 |
| `o.contact_id IS DISTINCT FROM v_caller` in gate 2 | D21 |
| the `REVOKE` on `apply_dispatch_delivery` | D24 |

```powershell
bash scripts/mutation-check-dms-delivery.sh
```

Expected: nine rules, nine named failures, nothing else failing in any run (clean
attribution).

- [x] **Step 8: Commit**

```powershell
git add supabase/migrations/20261205120000_dispatch_delivery.sql supabase/tests/91_dms_delivery.sql scripts/run-db-scenarios-only.sh scripts/mutation-check-dms-delivery.sh
```

```powershell
git commit -m "Delivery is a lifecycle on the load, so the sales figure cannot move"
```

---

### Task 2: One derivation of the order's delivery state, in three repos

**Files:**
- Create: `src/lib/orders/delivery.ts`
- Create: `src/lib/orders/delivery.test.ts`
- Create: `C:\Wacrm\ozzo-dms\lib\portal\delivery.ts` + `delivery.test.ts`
- Create: `C:\Wacrm\wacrm-mobile\src\lib\orders\delivery.ts` + `delivery.test.ts`

**Interfaces:**
- Consumes: the dispatch rows every screen already loads — only
  `{ delivery_status }` is read.
- Produces: `orderDeliveryState(dispatches): DeliveryState` where
  `type DeliveryState = 'In Transit' | 'Part Delivered' | 'Delivered' | null`,
  and `DELIVERY_BADGE: Record<Exclude<DeliveryState, null>, string>`.
  `null` means **draw nothing**, not "unknown".

**Why three copies and not one package.** `src/lib/route/permissions.ts` is
already copied this way across the repos, and the three build systems share no
module resolution. The three identical test files are what stops the drift: a
change to one copy that is not made to the others fails that repo's own suite.

- [x] **Step 1: Write the failing test (wacrm-web)**

Create `src/lib/orders/delivery.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { orderDeliveryState } from './delivery'

const d = (delivery_status: string) => ({ delivery_status })

describe('orderDeliveryState — the case table from spec section 4.2', () => {
  it('draws nothing when there are no loads', () => {
    expect(orderDeliveryState([])).toBeNull()
  })

  it('draws nothing when every load is still here', () => {
    expect(orderDeliveryState([d('Not sent'), d('Not sent')])).toBeNull()
  })

  it('is In Transit when any load is on the road and none has landed', () => {
    expect(orderDeliveryState([d('In Transit'), d('Not sent')])).toBe('In Transit')
    expect(orderDeliveryState([d('In Transit')])).toBe('In Transit')
  })

  it('is Part Delivered when some landed and some did not', () => {
    expect(orderDeliveryState([d('Delivered'), d('In Transit')])).toBe('Part Delivered')
    expect(orderDeliveryState([d('Delivered'), d('Not sent')])).toBe('Part Delivered')
  })

  it('is Delivered only when every load landed', () => {
    expect(orderDeliveryState([d('Delivered'), d('Delivered')])).toBe('Delivered')
  })

  // THE TRAP (spec section 4.2). A part-dispatched order that was fully
  // delivered can receive a SECOND load, which starts at 'Not sent'. The badge
  // must fall back from Delivered to Part Delivered. A denormalised delivery
  // column goes stale exactly here, which is why this is derived on every read.
  it('falls back from Delivered to Part Delivered when a new load appears', () => {
    const before = [d('Delivered')]
    expect(orderDeliveryState(before)).toBe('Delivered')
    expect(orderDeliveryState([...before, d('Not sent')])).toBe('Part Delivered')
  })

  it('ignores a value it has never heard of rather than guessing', () => {
    expect(orderDeliveryState([d('Teleported')])).toBeNull()
    expect(orderDeliveryState([d('Delivered'), d('Teleported')])).toBe('Part Delivered')
  })

  it('survives a row with no delivery_status at all', () => {
    // The app and the database deploy separately: a portal or a CRM served
    // against a database without the 2026-12-05 block gets rows with no such
    // key, and must draw NO badge rather than crash.
    expect(orderDeliveryState([{}, {}])).toBeNull()
  })
})
```

- [x] **Step 2: Run it and watch it fail**

```powershell
npx vitest run src/lib/orders/delivery.test.ts
```

Expected: FAIL — `Cannot find module './delivery'`.

- [x] **Step 3: Write the implementation**

Create `src/lib/orders/delivery.ts`:

```ts
// ------------------------------------------------------------
// The order's delivery state - DERIVED, never stored.
//
// Spec 4.2. Delivery lives on each load (`order_dispatches.delivery_status`),
// so the order's own state is an answer about its loads and is computed on
// every read. A denormalised column would go stale the moment a second load is
// added to an order whose first load was already delivered.
//
// 'Part Delivered' is a LABEL, not a status: nothing can be set to it, nothing
// stores it, and no transition leads to it.
//
// THIS FILE IS COPIED VERBATIM into `ozzo-dms/lib/portal/delivery.ts` and
// `wacrm-mobile/src/lib/orders/delivery.ts`, the way
// `src/lib/route/permissions.ts` already is. The identical test file in each
// repo is what stops the three from drifting. Change one, change all three.
// ------------------------------------------------------------

export type DeliveryState = 'In Transit' | 'Part Delivered' | 'Delivered' | null

/** Only `delivery_status` is read, so every repo's own dispatch type fits. */
export interface DeliveryBearing {
  delivery_status?: string | null
}

export function orderDeliveryState(dispatches: readonly DeliveryBearing[]): DeliveryState {
  if (!dispatches || dispatches.length === 0) return null

  let delivered = 0
  let inTransit = 0
  for (const d of dispatches) {
    if (d?.delivery_status === 'Delivered') delivered++
    else if (d?.delivery_status === 'In Transit') inTransit++
  }

  if (delivered === dispatches.length) return 'Delivered'
  if (delivered > 0) return 'Part Delivered'
  if (inTransit > 0) return 'In Transit'
  // Every load is 'Not sent', or carries a value this build has never heard
  // of. Either way there is nothing honest to draw.
  return null
}

/**
 * Badge classes, in the order-status badge's own vocabulary
 * (`STATUS_BADGE` in `src/app/(dashboard)/orders/[id]/page.tsx`).
 *
 * Deliberately NOT the order-status colours: In Transit is indigo and
 * Delivered is teal, so a delivery badge beside a status badge never reads as
 * a second opinion about the status.
 */
export const DELIVERY_BADGE: Record<Exclude<DeliveryState, null>, string> = {
  'In Transit': 'bg-indigo-600 text-white shadow-sm border-transparent',
  'Part Delivered': 'bg-teal-700/80 text-white shadow-sm border-transparent',
  Delivered: 'bg-teal-600 text-white shadow-sm border-transparent',
}
```

- [x] **Step 4: Run it and watch it pass**

```powershell
npx vitest run src/lib/orders/delivery.test.ts
```

Expected: PASS, 8 tests.

- [x] **Step 5: Copy both files to `ozzo-dms`**

Copy `src/lib/orders/delivery.ts` to `C:\Wacrm\ozzo-dms\lib\portal\delivery.ts`
and the test to `C:\Wacrm\ozzo-dms\lib\portal\delivery.test.ts`, changing
nothing at all (`'./delivery'` is already the right import). Then prove the
copies are identical:

```powershell
if ((Get-FileHash C:\Wacrm\wacrm-web\src\lib\orders\delivery.ts).Hash -eq (Get-FileHash C:\Wacrm\ozzo-dms\lib\portal\delivery.ts).Hash) { "IDENTICAL" } else { "DRIFTED" }
```

Expected: `IDENTICAL`.

```powershell
cd C:\Wacrm\ozzo-dms; npx vitest run lib/portal/delivery.test.ts
```

Expected: PASS, 8 tests.

- [x] **Step 6: Copy both files to `wacrm-mobile`**

Copy to `C:\Wacrm\wacrm-mobile\src\lib\orders\delivery.ts` + `delivery.test.ts`.
The mobile app has no Tailwind, so `DELIVERY_BADGE` is unused there — leave it in
the file anyway, because a copy that is not byte-identical is not a copy, and the
hash check above is the test. Run the hash check again for this repo's path.

```powershell
cd C:\Wacrm\wacrm-mobile; npx vitest run src/lib/orders/delivery.test.ts
```

Expected: PASS, 8 tests. If this repo's runner is not vitest, match the style of
`src/lib/customers/outstanding-config.test.ts` and use its runner instead.

- [x] **Step 7: Commit, in each repo**

```powershell
cd C:\Wacrm\wacrm-web; git add src/lib/orders/delivery.ts src/lib/orders/delivery.test.ts; git commit -m "The order's delivery state is one derivation, computed on every read"
```

```powershell
cd C:\Wacrm\ozzo-dms; git add lib/portal/delivery.ts lib/portal/delivery.test.ts; git commit -m "The order's delivery state, copied verbatim from the admin app"
```

```powershell
cd C:\Wacrm\wacrm-mobile; git add src/lib/orders/delivery.ts src/lib/orders/delivery.test.ts; git commit -m "The order's delivery state, copied verbatim from the admin app"
```

---

### Task 3: The CRM shows and sets delivery

**Files:**
- Create: `src/components/orders/delivery-actions.tsx`
- Create: `src/components/orders/delivery-actions.test.tsx`
- Modify: `src/app/(dashboard)/orders/[id]/page.tsx` (header badge; Dispatches tab)
- Modify: `src/app/(dashboard)/dispatches/[id]/page.tsx` (badge + buttons)

**Interfaces:**
- Consumes: `orderDeliveryState`, `DELIVERY_BADGE` (Task 2);
  `set_dispatch_delivery` (Task 1); `PERMISSIONS.DISPATCH.MARK_IN_TRANSIT` and
  `.MARK_DELIVERED` from `src/lib/auth/permissions-registry.ts:102-103` (Phase 1).
- Produces: `<DeliveryActions dispatchId status onDone />` — used unchanged by
  both screens.

- [x] **Step 1: Write the failing test**

Create `src/components/orders/delivery-actions.test.tsx`. **First** grep an
existing `src/components/**/*.test.tsx` that mocks `useAuth` and copy that mock's
module path exactly — do not invent one:

```tsx
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { DeliveryActions } from './delivery-actions'

vi.mock('@/contexts/auth-context', () => ({
  useAuth: () => ({ hasPermission: (k: string) => k === 'mark_dispatch_delivered' }),
}))

describe('DeliveryActions', () => {
  it('offers Delivered but not In Transit when only one key is held', () => {
    render(<DeliveryActions dispatchId="d1" status="Not sent" onDone={() => {}} />)
    expect(screen.getByRole('button', { name: /mark delivered/i })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /in transit/i })).toBeNull()
  })

  it('offers nothing once the load has landed', () => {
    render(<DeliveryActions dispatchId="d1" status="Delivered" onDone={() => {}} />)
    expect(screen.queryByRole('button')).toBeNull()
  })
})
```

- [x] **Step 2: Run it and watch it fail**

```powershell
npx vitest run src/components/orders/delivery-actions.test.tsx
```

Expected: FAIL — `Cannot find module './delivery-actions'`.

- [x] **Step 3: Write the component**

Create `src/components/orders/delivery-actions.tsx`. Confirm the import paths for
`useAuth`, `supabase` and `toast` against `src/app/(dashboard)/dispatches/[id]/page.tsx:40`
and use those if they differ from these:

```tsx
'use client'

import { useState } from 'react'
import { Truck, PackageCheck, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/contexts/auth-context'
import { supabase } from '@/lib/supabase/client'
import { PERMISSIONS } from '@/lib/auth/permissions-registry'

/**
 * Mark one load In Transit or Delivered.
 *
 * The buttons a user cannot use are not drawn - the database refuses the call
 * either way (`set_dispatch_delivery` checks `has_permission`), and a button
 * that always comes back refused is worse than no button.
 *
 * Going BACKWARDS is deliberately not offered. Spec 4.1 rule 1 makes it an
 * admin correction by hand, not a screen.
 */
export function DeliveryActions({
  dispatchId,
  status,
  onDone,
}: {
  dispatchId: string
  status: string | null | undefined
  onDone: () => void
}) {
  const { hasPermission } = useAuth()
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState('')

  const current = status || 'Not sent'
  if (current === 'Delivered') return null

  const canTransit = current === 'Not sent' && hasPermission(PERMISSIONS.DISPATCH.MARK_IN_TRANSIT)
  const canDeliver = hasPermission(PERMISSIONS.DISPATCH.MARK_DELIVERED)
  if (!canTransit && !canDeliver) return null

  async function mark(next: 'In Transit' | 'Delivered') {
    setBusy(next)
    const { error } = await supabase.rpc('set_dispatch_delivery', {
      p_dispatch_id: dispatchId,
      p_status: next,
      p_note: note.trim() || null,
    })
    setBusy(null)
    if (error) {
      // The database's own sentence, which names the load's current state or
      // the missing permission. Nothing is added to it.
      toast.error(error.message)
      return
    }
    toast.success(`Load marked ${next}`)
    setNote('')
    onDone()
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Note (optional) — e.g. left with the shop boy"
        className="h-8 max-w-xs text-sm"
      />
      {canTransit && (
        <Button size="sm" variant="outline" className="gap-1.5" disabled={busy !== null} onClick={() => mark('In Transit')}>
          {busy === 'In Transit' ? <Loader2 className="size-4 animate-spin" /> : <Truck className="size-4" />}
          Mark In Transit
        </Button>
      )}
      {canDeliver && (
        <Button size="sm" className="gap-1.5" disabled={busy !== null} onClick={() => mark('Delivered')}>
          {busy === 'Delivered' ? <Loader2 className="size-4 animate-spin" /> : <PackageCheck className="size-4" />}
          Mark Delivered
        </Button>
      )}
    </div>
  )
}
```

- [x] **Step 4: Run it and watch it pass**

```powershell
npx vitest run src/components/orders/delivery-actions.test.tsx
```

Expected: PASS, 2 tests.

- [x] **Step 5: Put the badge in the order header**

In `src/app/(dashboard)/orders/[id]/page.tsx`:

1. Add `import { orderDeliveryState, DELIVERY_BADGE } from '@/lib/orders/delivery'`
   and `import { DeliveryActions } from '@/components/orders/delivery-actions'`.
2. Extend the `Dispatch` interface (line 86) with
   `delivery_status?: string | null; in_transit_at?: string | null; delivered_at?: string | null; delivery_note?: string | null;`
   — the existing `select('*, dispatch_items(*)')` on line 138 already returns
   them, so **no query changes**.
3. After `const anyRemaining = …` (line ~208) add:

```tsx
  // Derived on every render, from the loads already in state. Spec section 4.2.
  const deliveryState = orderDeliveryState(dispatches);
```

4. In the `badges` block, after the status badge and before the classification
   badge:

```tsx
          {deliveryState && (
            <Badge variant="outline" className={`text-caption px-2.5 py-1 ${DELIVERY_BADGE[deliveryState]}`}>
              {deliveryState}
            </Badge>
          )}
```

- [x] **Step 6: Put delivery in the Dispatches tab**

In the same file's `tab === 'dispatches'` block (line ~406):

1. Add `<LineItemsHead>Delivery</LineItemsHead>` after `Transport / Tracking`.
2. Add the matching cell to each `LineItemsRow`. **Stop the row's `onClick` from
   firing** — the row navigates to the dispatch, so a click on Mark Delivered
   would navigate away mid-write:

```tsx
                        <LineItemsCell className="whitespace-normal" onClick={(e) => e.stopPropagation()}>
                          <div className="space-y-1.5">
                            {d.delivery_status && d.delivery_status !== 'Not sent' ? (
                              <Badge variant="outline" className={`text-caption ${DELIVERY_BADGE[d.delivery_status as 'In Transit' | 'Delivered'] || ''}`}>
                                {d.delivery_status}
                              </Badge>
                            ) : (
                              <span className="text-caption text-muted-foreground">Not sent</span>
                            )}
                            {d.delivery_note ? (
                              <p className="text-caption text-muted-foreground">{d.delivery_note}</p>
                            ) : null}
                            <DeliveryActions dispatchId={d.id} status={d.delivery_status} onDone={fetchOrder} />
                          </div>
                        </LineItemsCell>
```

3. `minWidth` on that `LineItemsTable` goes from `38rem` to `52rem` — a column
   that is never on screen is the one the money sat in on a phone
   (`dms-portal-app-built`).

- [x] **Step 7: Put delivery on the dispatch detail page**

In `src/app/(dashboard)/dispatches/[id]/page.tsx`: the badge beside the
`dispatch_number` badge (line ~115), a `<Meta label="Delivered" …>` reading
`delivered_at` or `in_transit_at`, and `<DeliveryActions … onDone={…} />` in the
actions row beside Edit/Export. **Use the page's own existing refetch function**
— read it first; do not add a second one.

- [x] **Step 8: Run the gates and click it through**

```powershell
npx tsc --noEmit
```

```powershell
npx vitest run
```

```powershell
npm run lint:ui
```

Then in the browser preview, on a real order with at least two loads: the header
badge appears only once a load is marked, the Dispatches tab's buttons work, the
badge becomes `Part Delivered` when a second load is added to a delivered order,
and the row still navigates when the row — not a button — is clicked.

- [x] **Step 9: Commit**

```powershell
git add src/components/orders/delivery-actions.tsx src/components/orders/delivery-actions.test.tsx "src/app/(dashboard)/orders/[id]/page.tsx" "src/app/(dashboard)/dispatches/[id]/page.tsx"
```

```powershell
git commit -m "The admin app shows which loads landed, and lets the right people say so"
```

---

### Task 4: The delivery boy's two buttons, on the phone

**Files:**
- Create: `C:\Wacrm\wacrm-mobile\src\lib\orders\dispatch-marking-keys.ts` + `.test.ts`
- Modify: `C:\Wacrm\wacrm-mobile\app\dispatch\[id].tsx`
- Modify: `C:\Wacrm\wacrm-mobile\app\order\[id].tsx`

**Interfaces:**
- Consumes: `orderDeliveryState` (Task 2), `set_dispatch_delivery` (Task 1),
  `hasPermission` from the app's existing `useAuth`.
- Produces: nothing other tasks consume.

**Why a keys file in a repo with no registry.** Mobile's `hasPermission(key)`
takes a free string — there is no literal list to extend (verified: only
`app/dispatch/[id].tsx` and `src/components/dispatches/DispatchFormScreen.tsx`
name a dispatch key, both inline). R7 is "the two keys exist on web but not
mobile, or vice versa", so the two strings get a file and a test that spells
them out, and the screens import them instead of typing them.

- [x] **Step 1: Write the failing test**

Create `src/lib/orders/dispatch-marking-keys.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { MARK_IN_TRANSIT, MARK_DELIVERED } from './dispatch-marking-keys'

// These two strings are the contract with
// wacrm-web/src/lib/auth/permissions-registry.ts:102-103. A role ticked on the
// web admin reaches this app as a key in employee_roles.permissions, so a typo
// here is a button that never appears for anybody and no error anywhere.
describe('the dispatch marking permission keys', () => {
  it('match the web registry exactly', () => {
    expect(MARK_IN_TRANSIT).toBe('mark_dispatch_in_transit')
    expect(MARK_DELIVERED).toBe('mark_dispatch_delivered')
  })

  it('are not the DMS portal right names, which are a different namespace', () => {
    // Spec 4.5: `mark_in_transit` is a DISTRIBUTOR right on contacts.dms_rights.
    // Two namespaces sharing a string is a grep that lies.
    expect(MARK_IN_TRANSIT).not.toBe('mark_in_transit')
    expect(MARK_DELIVERED).not.toBe('mark_delivered')
  })
})
```

- [x] **Step 2: Run it and watch it fail**

```powershell
cd C:\Wacrm\wacrm-mobile; npx vitest run src/lib/orders/dispatch-marking-keys.test.ts
```

Expected: FAIL — module not found.

- [x] **Step 3: Write it**

Create `src/lib/orders/dispatch-marking-keys.ts`:

```ts
/**
 * The two EMPLOYEE permission keys for delivery.
 *
 * They live in the DISPATCH family because delivery is a property of the load,
 * not of the order (spec 4.6). A "Delivery Boy" role holds `view_dispatch` +
 * MARK_DELIVERED and nothing else.
 *
 * Mirror of wacrm-web/src/lib/auth/permissions-registry.ts:102-103.
 */
export const MARK_IN_TRANSIT = 'mark_dispatch_in_transit'
export const MARK_DELIVERED = 'mark_dispatch_delivered'
```

- [x] **Step 4: Run it and watch it pass**

```powershell
npx vitest run src/lib/orders/dispatch-marking-keys.test.ts
```

Expected: PASS, 2 tests.

- [x] **Step 5: Add the two buttons to the dispatch screen**

In `app/dispatch/[id].tsx` the screen already loads `order_dispatches` with
`select('*', …)` on line 67, so `delivery_status` arrives with no query change.
Add the handler, using the screen's existing `load()` refetch and `Alert`:

```tsx
  // The database holds every rule (migration 20261205120000). This sends the
  // target and shows whatever sentence comes back, because a delivery boy with
  // one bar of signal needs the real reason, not "try again".
  async function markDelivery(next: 'In Transit' | 'Delivered') {
    const { error } = await supabase.rpc('set_dispatch_delivery', {
      p_dispatch_id: dispatch.id,
      p_status: next,
      p_note: null,
    });
    if (error) { Alert.alert('Could not update', error.message); return; }
    await load();
  }
```

and the buttons, in the existing permission-gated action block (line ~261), in
that block's own button component rather than a new one:

```tsx
{dispatch.delivery_status !== 'Delivered' && (
  <>
    {(dispatch.delivery_status ?? 'Not sent') === 'Not sent' && hasPermission(MARK_IN_TRANSIT) && (
      <ActionButton label="Mark In Transit" onPress={() => markDelivery('In Transit')} />
    )}
    {hasPermission(MARK_DELIVERED) && (
      <ActionButton label="Mark Delivered" onPress={() => markDelivery('Delivered')} />
    )}
  </>
)}
```

Also show the state: a badge beside the dispatch number reading
`dispatch.delivery_status` when it is not `Not sent`, in the screen's own badge
component.

- [x] **Step 6: Add the badge to the mobile order screen**

In `app/order/[id].tsx`, beside the order status badge, render
`orderDeliveryState(dispatches)` when it is not null. The screen already loads
the order's dispatches for the Create Dispatch gate at line ~399 — reuse that
array. If it does not carry `delivery_status`, add the column to that existing
`select()` string rather than issuing a second query, then re-run
`src/lib/supabase/ambiguous-embeds.test.ts`.

- [x] **Step 7: Run the gates**

```powershell
npx tsc --noEmit
```

```powershell
npx vitest run
```

Then build and install on a device per `mobile-build-and-device-ops`, sign in as
a user holding only `view_dispatch` + `mark_dispatch_delivered`, and confirm:
Mark Delivered appears, Mark In Transit does not, and the order screen's badge
follows.

- [x] **Step 8: Commit**

```powershell
git add src/lib/orders/dispatch-marking-keys.ts src/lib/orders/dispatch-marking-keys.test.ts "app/dispatch/[id].tsx" "app/order/[id].tsx"
```

```powershell
git commit -m "The delivery boy marks a load delivered from the app"
```

---

# PHASE 3 — the portal order screen, in OZZO's shape

### Task 5: The portal may move an order's status

**Files:**
- Create: `supabase/migrations/20261205130000_portal_order_status.sql`
- Create: `supabase/tests/92_dms_order_status.sql`
- Modify: `scripts/run-db-scenarios-only.sh:36` (append `92_dms_order_status`)
- Create: `scripts/mutation-check-dms-order-status.sh`

**Interfaces:**
- Consumes: `portal_caller()`, `portal_right('approve_orders')`,
  `portal_visible_contact_ids()`, `order_status_transition_allowed(text,text)`
  (never edited), the delivery columns from Task 1.
- Produces:
  - `public.portal_set_order_status(p_order_id uuid, p_status text) RETURNS jsonb`
    → `{order_id, status, unchanged}`
  - `public.portal_order_detail(uuid)` re-emitted: each dispatch now carries
    `delivery_status`, `in_transit_at`, `delivered_at`, `delivery_note`, and the
    order carries `is_own_order boolean`

#### THE TRAP THE SPEC DID NOT CATCH — read this before writing a line

`portal_set_order_status` cannot simply `UPDATE orders SET status`.
`trg_enforce_order_status_transition` fires on every `orders` UPDATE and calls
`has_permission(auth.uid(), NEW.account_id, 'manage_order_status')`
(`20260823120000_hardening_sprint1_permissions.sql:274-277`). **A portal login
has no `profiles` row**, so `has_permission` returns false and the trigger
refuses the write — *even from inside a `SECURITY DEFINER` function*, because
`auth.uid()` still resolves to the caller.

The fix is **decision D6**: set `app.order_status_system = '1'` for the
statement, the way `lock_order_on_dispatch` already does for the dispatch
auto-advance. The trigger still validates the transition itself; only its
permission branch is skipped, and our own gate has already run.

**The cost, and it is real.** That same flag also skips the trigger's
"Dispatched and Part Dispatch are system-only" guard (line 270). So **our own
four-value whitelist is the only thing standing between a crafted portal call
and a manual `Dispatched`.** It is the first rule in the function, it has
scenario **S7**, and it is mutation-checked.

- [x] **Step 1: Write the migration**

Create `supabase/migrations/20261205130000_portal_order_status.sql`:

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
  PERFORM set_config('app.order_status_system', '0', true);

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
```

- [x] **Step 2: Re-emit `portal_order_detail` with the delivery fields**

Append to the same migration. **Copy the whole body from
`20261116140000_portal_column_filters_and_who.sql:501-570` and change only what
is listed below** — it is one `jsonb_build_object` and there is nothing to patch
into. The signature is unchanged (`uuid`), so `CREATE OR REPLACE` needs no
`DROP` and there is no window in which a running portal calls a signature that
no longer exists (the hole that made `portal_place_order` answer 404 for a week).

Two additions, and nothing else:

```sql
-- 1. A new top-level key, so the screen knows whether to draw status buttons
--    without comparing ids in the browser:
           'is_own_order',  (o.contact_id = (select pc.contact_id
                                               from public.portal_caller() pc)),

-- 2. Four new keys inside each element of 'dispatches':
                      'delivery_status', d.delivery_status,
                      'in_transit_at',   d.in_transit_at,
                      'delivered_at',    d.delivered_at,
                      'delivery_note',   d.delivery_note,
```

**What is deliberately NOT added: a delivered-by name.** Decision D8.
`70_portal_visibility` T6 asserts against the whole payload text so that a field
added later cannot slip an employee's details in front of an outsider — a
`delivered_by_name` key would fail that scenario by design, and correctly.

Keep `STABLE` and `SET search_path TO ''`: this function reads only, and
self-qualifies every name including `public.portal_caller()`.

```sql
COMMIT;
```

- [x] **Step 3: Write the failing scenarios**

Create `supabase/tests/92_dms_order_status.sql`, following
`76_portal_dispatch_write.sql`. Expected statuses are captured **as the admin**
with `\gset` before any `SET ROLE`.

| ID | Scenario | Expected |
|---|---|---|
| **S1** | Portal login with `approve_orders`, on a customer's `Pending` order → `Approved` | allowed; `orders.status` is `Approved`; one `module_activities` row, `action = 'order_status_changed'` |
| **S2** | Same, → `Rejected`, and → `Cancelled` from `Pending` | both allowed |
| **S3** | `Approved` → `Closed` | allowed (the pair exists in `order_status_transition_allowed`) |
| **S4** | `Part Dispatch` → `Cancelled`, and → `Closed` | both allowed |
| **S5** | `Closed` → anything | refused, `check_violation` (`Closed` has no outgoing pair) |
| **S6** | **R6** — portal login on **their own inbound purchase order** | refused, 'not one of yours to change' |
| **S7** | **D6's cost** — `p_status = 'Dispatched'`, and `'Part Dispatch'` | refused, `invalid_parameter_value`, and `orders.status` unchanged (captured before with `\gset`) |
| **S8** | `p_status = 'Pending'` / `'banana'` | refused, `invalid_parameter_value` |
| **S9** | **R5** — portal login WITHOUT `approve_orders` | refused; message contains 'has not given this login permission' |
| **S10** | A login whose `portal_access` was revoked | refused (`portal_caller()` is NULL) |
| **S11** | An order id from another tenant | refused, same sentence as a typo — assert the message, not just the failure |
| **S12** | `Approved` → `Approved` | `unchanged: true`, no error, no second activity row |
| **S13** | A RAW `UPDATE orders SET status` as the portal role, with no function | still refused — the flag is set inside the function, never granted to the role |
| **S14** | `portal_order_detail` on an order with a load marked In Transit | the dispatch element carries `delivery_status = 'In Transit'` and `in_transit_at` is not null |
| **S15** | `portal_order_detail` on the caller's own purchase order | `is_own_order = true`; on a customer's order, `false` |
| **S16** | `70_portal_visibility` T6, re-run after this migration | still PASSES — no employee detail reached the payload |

- [x] **Step 4: Run them and watch them fail**

```powershell
bash scripts/run-db-scenarios-only.sh 92_dms_order_status
```

Expected: every S scenario fails with
`function public.portal_set_order_status(uuid, text) does not exist`.

- [x] **Step 5: Add to the runner and re-run everything**

```powershell
bash scripts/run-db-scenarios-only.sh
```

Expected: PASS, 0 failed. **`70_portal_visibility` T6 must still pass** — if it
does not, a field reached the payload that should not have (step 2).

- [x] **Step 6: Mutation-check the gates**

Create `scripts/mutation-check-dms-order-status.sh`:

| Rule removed | Scenario that must fail |
|---|---|
| the four-value whitelist | S7 |
| `portal_right('approve_orders')` | S9 |
| `o.contact_id IS DISTINCT FROM v_caller` | S6 |
| `o.account_id = v_acct` | S11 |
| `order_status_transition_allowed` | S5 |
| the `v_order.status = p_status` early return | S12 |
| the `set_config('app.order_status_system','1')` line | **S1** — and this one proves the trap is real rather than imagined: without the flag, the permission branch of `trg_enforce_order_status_transition` refuses a legitimate approval |

```powershell
bash scripts/mutation-check-dms-order-status.sh
```

Expected: seven rules, seven named failures, clean attribution.

- [x] **Step 7: Commit**

```powershell
git add supabase/migrations/20261205130000_portal_order_status.sql supabase/tests/92_dms_order_status.sql scripts/run-db-scenarios-only.sh scripts/mutation-check-dms-order-status.sh
```

```powershell
git commit -m "A distributor may approve a sales order, and nothing else about an order"
```

---

### Task 6: The portal order screen, rebuilt in three tabs

**Files:**
- Create: `C:\Wacrm\ozzo-dms\components\shared\detail-grid.tsx` (verbatim `DetailGrid` + `DetailItem`)
- Create: `C:\Wacrm\ozzo-dms\components\shared\line-items-table.tsx` (verbatim copy)
- Modify: `C:\Wacrm\ozzo-dms\lib\portal\types.ts`
- Modify: `C:\Wacrm\ozzo-dms\lib\portal\api.ts`
- Create: `C:\Wacrm\ozzo-dms\lib\portal\order-status-message.ts` + `.test.ts`
- Create: `C:\Wacrm\ozzo-dms\app\(portal)\orders\[id]\actions.ts`
- Create: `C:\Wacrm\ozzo-dms\app\(portal)\orders\[id]\order-tabs.tsx`
- Create: `C:\Wacrm\ozzo-dms\app\(portal)\orders\[id]\order-actions.tsx`
- Modify: `C:\Wacrm\ozzo-dms\app\(portal)\orders\[id]\page.tsx`
- Modify: `C:\Wacrm\ozzo-dms\app\portal-screens.test.ts`

**Interfaces:**
- Consumes: `portal_set_order_status` and the re-emitted `portal_order_detail`
  (Task 5); `me.rights.approve_orders` and `me.rights.dispatch_goods` from
  `portalMe()` (Phase 1); `orderDeliveryState` / `DELIVERY_BADGE` (Task 2).
- Produces:
  - `portalSetOrderStatus(orderId, status): Promise<{status: string|null; unchanged: boolean}>`
  - `setOrderStatusAction(orderId, status): Promise<OrderStatusResult>`
  - `<OrderTabs>` with the CRM's `TabBtn` markup verbatim
  - `<OrderActions order={…} rights={…} />`

**The button table, which is the founder's ask #2 and is law here:**

| Order status | Buttons |
|---|---|
| Pending | `Approve` · `Reject` · `Cancel` |
| Approved | **`Create Dispatch`** · `Reject` · `Cancel` · `Close Order` |
| Part Dispatch | **`Create Dispatch`** · `Cancel` · `Close Order` |
| Closed / Rejected / Cancelled / Dispatched | none |

`Dispatched` is not offered as a button, exactly as the CRM does not offer it —
it is reached by dispatching, not by choosing it. On the distributor's **own**
purchase order (`is_own_order`), **no status buttons at all**.

- [x] **Step 1: Copy the two design-system files, verbatim**

From `C:\Wacrm\wacrm-web\src\components\shared\detail-page-layout.tsx` take
**only** `DETAIL_GRID_COLS`, `DetailGridProps`, `DetailGrid`, `DetailItemProps`,
`DETAIL_ITEM_SPANS` and `DetailItem` (lines 157-226) into
`C:\Wacrm\ozzo-dms\components\shared\detail-grid.tsx`, bodies unchanged. The
portal has its own `PageHeader`, so `DetailPageLayout` and `DetailSection` are
not copied. Copy `line-items-table.tsx` whole.

Both import `cn` from `@/lib/utils`, which the portal already has (it was copied
in `8287fb1`). Re-copy these files when the CRM changes them; never edit them
here.

- [x] **Step 2: Pin the copies in the parity test**

Add to `app/design-system-parity.test.ts` an assertion that
`components/shared/detail-grid.tsx` and `components/shared/line-items-table.tsx`
exist and that `DETAIL_GRID_COLS` still reads
`grid-cols-1 sm:grid-cols-2 lg:grid-cols-4` for `4`. Then **mutation-check the
assertion**: change one class, watch the test fail by name, change it back.

```powershell
cd C:\Wacrm\ozzo-dms; npx vitest run app/design-system-parity.test.ts
```

- [x] **Step 3: Write the failing message-mapper test**

Create `lib/portal/order-status-message.test.ts`, in the exact shape of the
existing `lib/portal/payment-message.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { orderStatusMessage } from "./order-status-message";

describe("orderStatusMessage", () => {
  it("tells them their company has to switch the right on", () => {
    const m = orderStatusMessage({
      message: "Your company has not given this login permission to approve or reject orders.",
    });
    expect(m).toContain("company");
    expect(m).not.toContain("try again");
  });

  it("passes the state machine's own sentence through", () => {
    const m = orderStatusMessage({ message: "An order that is Closed cannot be set to Approved." });
    expect(m).toContain("Closed");
  });

  it("says the function is not switched on yet, not 'something went wrong'", () => {
    // The app and the database deploy separately. Until the 2026-12-05 block is
    // pasted, PostgREST answers 404 with PGRST202 - the same trap that made
    // portal_place_order look broken for a week.
    const m = orderStatusMessage({ code: "PGRST202" });
    expect(m).toMatch(/not switched on/i);
  });

  it("falls back to something a shopkeeper can act on", () => {
    expect(orderStatusMessage(null)).toMatch(/could not/i);
  });
});
```

- [x] **Step 4: Run it, watch it fail, then write the mapper**

```powershell
npx vitest run lib/portal/order-status-message.test.ts
```

Expected: FAIL — module not found. Then write
`lib/portal/order-status-message.ts` modelled line-for-line on
`lib/portal/payment-message.ts` (read it first): pass a `insufficient_privilege`
or `check_violation` message straight through, map `PGRST202` to "This is not
switched on yet — your company has to run one update.", and fall back to "Could
not change the order. Please try once more." Re-run: PASS, 4 tests.

- [x] **Step 5: Extend the types and the api**

In `lib/portal/types.ts`:

```ts
// On PortalOrderDispatch — all four optional, because the app and the database
// deploy separately and a portal served against a database without the
// 2026-12-05 block must show no delivery information rather than break.
  delivery_status?: string | null;
  in_transit_at?: string | null;
  delivered_at?: string | null;
  delivery_note?: string | null;

// On PortalOrderDetail — optional for the same reason. Absent is treated as
// FALSE nowhere: absent means "we do not know", and the status buttons are
// hidden, because showing a button on the distributor's own purchase order is
// the one mistake this flag exists to prevent.
  is_own_order?: boolean;
```

In `lib/portal/api.ts`, beside `portalSetPaymentStatus`:

```ts
export async function portalSetOrderStatus(
  orderId: string,
  status: "Approved" | "Rejected" | "Cancelled" | "Closed",
): Promise<{ status: string | null; unchanged: boolean }> {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc("portal_set_order_status", {
    p_order_id: orderId,
    p_status: status,
  });
  if (error) throw error;
  const out = (data ?? {}) as { status?: string | null; unchanged?: boolean };
  return { status: out.status ?? null, unchanged: out.unchanged === true };
}
```

- [x] **Step 6: Write the server action**

Create `app/(portal)/orders/[id]/actions.ts`, in the shape of
`app/(portal)/payments/actions.ts`:

```ts
"use server";

import { revalidatePath } from "next/cache";

import { portalSetOrderStatus } from "@/lib/portal/api";
import { orderStatusMessage } from "@/lib/portal/order-status-message";

export type OrderStatusResult =
  | { ok: true; status: string | null; unchanged: boolean }
  | { ok: false; error: string };

/**
 * Approve, reject, cancel or close ONE sales order.
 *
 * Thin on purpose: the database decides whose order it is, whether the right
 * is held, and whether the status may move. What this adds is the sentence a
 * distributor can act on when the answer is no.
 */
export async function setOrderStatusAction(
  orderId: string,
  status: "Approved" | "Rejected" | "Cancelled" | "Closed",
): Promise<OrderStatusResult> {
  try {
    const moved = await portalSetOrderStatus(orderId, status);
    revalidatePath(`/orders/${orderId}`);
    revalidatePath("/sales-orders");
    revalidatePath("/purchase-orders");
    revalidatePath("/pending-dispatch");
    revalidatePath("/");
    return { ok: true, status: moved.status, unchanged: moved.unchanged };
  } catch (e) {
    return { ok: false, error: orderStatusMessage(e) };
  }
}
```

- [x] **Step 7: Write the status buttons**

Create `app/(portal)/orders/[id]/order-actions.tsx`:

```tsx
"use client";

import { useState } from "react";
import { CheckCircle2, XCircle, Ban, Truck } from "lucide-react";

import { useRouter } from "@/lib/navigation";
import { Link } from "@/components/ui/link";
import { Button } from "@/components/ui/button";
import { setOrderStatusAction } from "./actions";
import type { PortalRights } from "@/lib/portal/rights";

type Target = "Approved" | "Rejected" | "Cancelled" | "Closed";

/**
 * The order's own buttons, in the admin app's order and wording.
 *
 * NEXT is the CRM's own table (src/app/(dashboard)/orders/[id]/page.tsx:42-61)
 * narrowed to what a distributor may do. 'Dispatched' is absent here exactly as
 * it is absent there: it is reached by dispatching, not by choosing it.
 *
 * NOTHING is drawn on the distributor's OWN purchase order to the company
 * (spec 4.4, D3) - the company approves those in OZZO - and nothing is drawn
 * without the right, because a button that comes back refused is worse than no
 * button.
 */
const NEXT: Record<string, { to: Target; label: string; icon: typeof CheckCircle2; variant: "primary" | "outline" | "destructive" }[]> = {
  Pending: [
    { to: "Approved", label: "Approve", icon: CheckCircle2, variant: "primary" },
    { to: "Rejected", label: "Reject", icon: XCircle, variant: "destructive" },
    { to: "Cancelled", label: "Cancel", icon: Ban, variant: "outline" },
  ],
  Approved: [
    { to: "Rejected", label: "Reject", icon: XCircle, variant: "destructive" },
    { to: "Cancelled", label: "Cancel", icon: Ban, variant: "outline" },
    { to: "Closed", label: "Close Order", icon: CheckCircle2, variant: "outline" },
  ],
  "Part Dispatch": [
    { to: "Cancelled", label: "Cancel", icon: Ban, variant: "outline" },
    { to: "Closed", label: "Close Order", icon: CheckCircle2, variant: "outline" },
  ],
};

const DISPATCHABLE = new Set(["Approved", "Part Dispatch"]);

export function OrderActions({
  orderId,
  status,
  isOwnOrder,
  rights,
  anyRemaining,
}: {
  orderId: string;
  status: string | null;
  isOwnOrder: boolean;
  rights: PortalRights;
  anyRemaining: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<Target | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (isOwnOrder) return null;

  const moves = rights.approve_orders ? (NEXT[status ?? ""] ?? []) : [];
  const canDispatch =
    rights.dispatch_goods && DISPATCHABLE.has(status ?? "") && anyRemaining;
  if (moves.length === 0 && !canDispatch) return null;

  async function send(to: Target) {
    setBusy(to);
    setError(null);
    const result = await setOrderStatusAction(orderId, to);
    setBusy(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-2 border-t border-border pt-4">
      <div className="flex flex-wrap items-center gap-2">
        {moves.map((m) => {
          const Icon = m.icon;
          return (
            <Button
              key={m.to}
              size="sm"
              variant={m.variant}
              disabled={busy !== null}
              onClick={() => send(m.to)}
              className="gap-1.5"
            >
              <Icon className="size-4" />
              {busy === m.to ? "Saving…" : m.label}
            </Button>
          );
        })}
        {canDispatch ? (
          // A button that is a link must SAY so, or Base UI drops its
          // semantics - commit 919020e.
          <Button
            size="sm"
            className="gap-1.5"
            nativeButton={false}
            render={<Link href={`/dispatches/new?orderId=${orderId}`} />}
          >
            <Truck className="size-4" />
            Create Dispatch
          </Button>
        ) : null}
      </div>
      {error ? <p className="text-caption text-destructive">{error}</p> : null}
    </div>
  );
}
```

Check `Button`'s real `variant` names in `components/ui/button.tsx` before
writing this and use those; `primary` / `destructive` above are a guess at the
portal's vocabulary and a wrong one is a silently unstyled button.

- [x] **Step 8: Write the tab bar**

Create `app/(portal)/orders/[id]/order-tabs.tsx` — a client component holding
the `useState<Tab>` and rendering the CRM's `TabBtn` markup **verbatim** from
`src/app/(dashboard)/orders/[id]/page.tsx:210-221`, with
`details | dispatches | summary` in that order and the dispatch count in the
label. It takes the three panels as props (`details`, `dispatches`, `summary`:
`React.ReactNode`) so the page stays a server component and the data is still
fetched once.

- [x] **Step 9: Rebuild the page around the tabs**

Modify `app/(portal)/orders/[id]/page.tsx`:

1. `const dispatches = order.dispatches ?? []` stays. Add:

```tsx
  const deliveryState = orderDeliveryState(dispatches);
  const anyRemaining = order.lines.some(
    (l) => Number(l.quantity ?? 0) - Number(l.dispatched_quantity ?? 0) > 0.0001,
  );
```

2. In `PageHeader`'s `badge`, after `<StatusCell status={order.status} />`:

```tsx
            {deliveryState ? <Badge variant="outline">{deliveryState}</Badge> : null}
```

Use the portal's own `Badge` variants, not the CRM's Tailwind classes — the
portal's `StatusCell` owns the status vocabulary here.

3. Immediately under the header, before the grid:

```tsx
      <OrderActions
        orderId={order.id}
        status={order.status}
        isOwnOrder={order.is_own_order === true}
        rights={me.rights}
        anyRemaining={anyRemaining}
      />
```

4. The existing items table + totals block becomes the **Details** panel, with
   `<OrderHistory>` still in the right column outside the tabs (the CRM keeps
   its Timeline outside the tab card too). Convert the items table to
   `LineItemsTable` / `LineItemsHead` / `LineItemsRow` / `LineItemsCell`,
   keeping **every column, every conditional and every class exactly as it is
   now** — the `Sent` column, its amber short-quantity colour, the `sm:`
   hiding, and the totals block.
5. The **Dispatches** panel: one `LineItemsTable` with `Dispatch #`, `Date`,
   `Items`, `Transport / Tracking`, `Delivery` — the CRM's own columns — and
   `<DeliveryActions>` from Task 7 in the Delivery cell. Empty state: the
   portal's `EmptyState`, body "Nothing has been sent against this order yet."
6. The **Summary** panel: `DetailGrid cols={4}` with `DetailItem`s for Order #,
   Customer, Date, Status, then the product table, mirroring the CRM's Summary
   tab.

- [x] **Step 10: Pin the new calls in the screens test**

In `app/portal-screens.test.ts` add `portal_set_order_status` and
`portal_set_dispatch_delivery` to the allowed `portal_*` list, and add an
assertion that `order-actions.tsx` names `rights.approve_orders` and
`rights.dispatch_goods`. **Then mutation-check it**: delete the
`rights.approve_orders` condition from `order-actions.tsx` and watch the test
fail by name (Phase 1's `32153f5` did exactly this for the sidebar).

- [x] **Step 11: Run the gates**

```powershell
cd C:\Wacrm\ozzo-dms; npx tsc --noEmit
```

```powershell
npx vitest run
```

```powershell
npx next build
```

Expected: typecheck clean, every test passing (136 + the new ones), build clean.
`lib/supabase/no-privileged-key.test.ts` and `app/portal-screens.test.ts` must
both still be green.

- [x] **Step 12: Commit**

```powershell
git add components/shared/detail-grid.tsx components/shared/line-items-table.tsx lib/portal/types.ts lib/portal/api.ts lib/portal/order-status-message.ts lib/portal/order-status-message.test.ts "app/(portal)/orders/[id]" app/portal-screens.test.ts app/design-system-parity.test.ts
```

```powershell
git commit -m "The order opens in the admin app's shape, and a distributor can approve it"
```

---

### Task 7: The portal marks a load, and the misleading button is renamed

**Files:**
- Create: `C:\Wacrm\ozzo-dms\lib\portal\delivery-message.ts` + `.test.ts`
- Modify: `C:\Wacrm\ozzo-dms\lib\portal\api.ts`
- Modify: `C:\Wacrm\ozzo-dms\app\(portal)\orders\[id]\actions.ts`
- Create: `C:\Wacrm\ozzo-dms\app\(portal)\orders\[id]\delivery-actions.tsx`
- Modify: `C:\Wacrm\ozzo-dms\app\(portal)\dispatches\page.tsx:158`
- Modify: `C:\Wacrm\ozzo-dms\app\(portal)\dispatches\[id]\page.tsx`

**Interfaces:**
- Consumes: `portal_set_dispatch_delivery` (Task 1), `me.rights.mark_in_transit`
  and `me.rights.mark_delivered` (Phase 1), the tabs from Task 6.
- Produces: `portalSetDispatchDelivery(dispatchId, status, note?)`,
  `setDispatchDeliveryAction(...)`, `<DeliveryActions>` (the portal's own, not
  the CRM's).

- [x] **Step 1: Write the failing message-mapper test**

Create `lib/portal/delivery-message.test.ts` in the shape of
`lib/portal/dispatch-message.test.ts`, covering: the rights refusal ("your
company has to switch it on"), the already-Delivered refusal passed through,
`PGRST202` → "not switched on yet", and the fallback.

```powershell
npx vitest run lib/portal/delivery-message.test.ts
```

Expected: FAIL — module not found. Write `lib/portal/delivery-message.ts`
modelled on `dispatch-message.ts`, re-run: PASS.

- [x] **Step 2: Add the api call and the action**

In `lib/portal/api.ts`:

```ts
export async function portalSetDispatchDelivery(
  dispatchId: string,
  status: "In Transit" | "Delivered",
  note?: string,
): Promise<{ deliveryStatus: string | null; replayed: boolean }> {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc("portal_set_dispatch_delivery", {
    p_dispatch_id: dispatchId,
    p_status: status,
    p_note: note?.trim() || null,
  });
  if (error) throw error;
  const out = (data ?? {}) as { delivery_status?: string | null; replayed?: boolean };
  return { deliveryStatus: out.delivery_status ?? null, replayed: out.replayed === true };
}
```

In `app/(portal)/orders/[id]/actions.ts` add `setDispatchDeliveryAction(dispatchId, orderId, status, note?)`
returning the same `{ok}` shape, mapping errors through `deliveryMessage`, and
revalidating `/orders/${orderId}`, `/dispatches` and `/pending-dispatch`.

- [x] **Step 3: Write the portal's delivery buttons**

Create `app/(portal)/orders/[id]/delivery-actions.tsx`: a client component in
the shape of `payment-actions.tsx` — an optional note `Input`, then
`Mark In Transit` (only when the load is `Not sent` and `rights.mark_in_transit`)
and `Mark Delivered` (when `rights.mark_delivered`), nothing at all once the
load reads `Delivered`, and the refusal sentence under the buttons on failure.
Controls are `h-control-touch md:h-control`, as `payment-actions.tsx` does —
this is used on a phone in a shop.

**It is not drawn at all on the distributor's own purchase order** (decision
D7): pass `isOwnOrder` and return `null`. Say so in the component's comment,
with the reason — marking the company's own inbound load Delivered would be
signing for a delivery the company has not confirmed.

- [x] **Step 4: Wire it into the Dispatches panel**

In the Dispatches panel built in Task 6 step 9.5, render the badge from
`d.delivery_status`, the `delivery_note` under it, the `delivered_at` /
`in_transit_at` date, and `<DeliveryActions …>`.

- [x] **Step 5: Fix the reported bug — the misleading button**

`app/(portal)/dispatches/page.tsx:158`: the button labelled **New dispatch**
links to `/pending-dispatch`, which is the founder's complaint #1. Dispatch now
starts on the order, so **rename the label to `Pending dispatch`** and leave the
destination alone. The list stays — it is the useful "everything waiting" screen
— but a button that says one thing and does another is the bug, and renaming it
is the honest fix rather than inventing a second way in (spec §4.4).

Add an assertion to `app/portal-screens.test.ts` that the string
`"New dispatch"` appears nowhere in `app/(portal)/dispatches/page.tsx`, so it
cannot come back.

- [x] **Step 6: Delivery on the dispatch detail page**

`app/(portal)/dispatches/[id]/page.tsx`: the badge, the timestamps, and
`<DeliveryActions>` — the same component, so the two places cannot disagree.

- [x] **Step 7: Run the gates and walk it signed in**

```powershell
npx tsc --noEmit
```

```powershell
npx vitest run
```

```powershell
npx next build
```

Then with the dev server (`preview_start` name `ozzo-dms`, port 3100) and the
founder's own signed-in browser pane: open a **customer's** Pending order —
Approve / Reject / Cancel appear; approve it — Create Dispatch appears; create a
part dispatch — the Dispatches tab lists the load with `Not sent` and the two
buttons; mark it In Transit then Delivered — the header badge follows
`In Transit` → `Delivered`; add a second load — the header badge falls back to
`Part Delivered`. Then open the distributor's **own purchase order** — **no
status buttons and no delivery buttons at all.** Then re-check every figure a
second time from the base tables, as `dms-portal-app-built` did.

- [x] **Step 8: Commit**

```powershell
git add lib/portal/delivery-message.ts lib/portal/delivery-message.test.ts lib/portal/api.ts "app/(portal)/orders/[id]" "app/(portal)/dispatches" app/portal-screens.test.ts
```

```powershell
git commit -m "A distributor marks a load on the road and at the shop, and the dispatch button says what it does"
```

---

### Task 8: Two paste documents, the full gates, and the record

**Files:**
- Create: `docs/RUN-THIS-SQL-dms-phase-2-delivery.md`
- Create: `docs/RUN-THIS-SQL-dms-phase-3-order-status.md`
- Create: `docs/superpowers/plans/2026-12-05-dms-phase-2-3-RECORD.md`
- Modify: this plan file (tick every box)

**Interfaces:**
- Consumes: the two migrations from Tasks 1 and 5.
- Produces: nothing code depends on.

**The founder cannot use a terminal.** Each document is one paste into the
Supabase SQL editor, in plain English at the top: what it switches on, what
happens to every other tenant (nothing), and that it is safe to run twice.

- [x] **Step 1: Write both paste documents**

Each one: a short "what this does" in simple English, then **one fenced SQL
block that is the migration file's content, byte for byte**. Order matters —
Phase 2's document must be pasted **first**, because `portal_order_detail` in
Phase 3's document reads the columns Phase 2 adds.

- [x] **Step 2: Prove each is byte-identical to its migration**

```powershell
cd C:\Wacrm\wacrm-web; node scripts/verify-paste-doc.mjs docs/RUN-THIS-SQL-dms-phase-2-delivery.md supabase/migrations/20261205120000_dispatch_delivery.sql
```

If that script does not exist, extract the fenced block and compare hashes:

```powershell
$doc = (Get-Content docs\RUN-THIS-SQL-dms-phase-2-delivery.md -Raw) -split '```sql',2 | Select-Object -Last 1; $doc = ($doc -split '```',2)[0]; $mig = Get-Content supabase\migrations\20261205120000_dispatch_delivery.sql -Raw; if ($doc.Trim() -ceq $mig.Trim()) { "IDENTICAL" } else { "DRIFTED" }
```

Expected: `IDENTICAL`. Repeat for the Phase 3 pair. A paste document that has
drifted from its migration is how a database ends up in a state no repo
describes.

- [x] **Step 3: Run every gate, in every repo**

```powershell
cd C:\Wacrm\wacrm-web; npx tsc --noEmit; npx vitest run; npm run lint:ui
```

```powershell
cd C:\Wacrm\wacrm-web; bash scripts/run-db-tests.sh
```

A **from-scratch full rebuild**, not the fast runner — the fast runner skips the
migration replay, and a migration that only applies cleanly to an already-built
database is a migration that fails for the founder. Expected: the Phase 1
baseline (754 / 0) plus this plan's new scenarios, 0 failed.

```powershell
cd C:\Wacrm\ozzo-dms; npx tsc --noEmit; npx vitest run; npx next build
```

```powershell
cd C:\Wacrm\wacrm-mobile; npx tsc --noEmit; npx vitest run
```

- [x] **Step 4: Write the record**

Create `docs/superpowers/plans/2026-12-05-dms-phase-2-3-RECORD.md` in the shape
of `2026-11-30-dms-phase-1-rights-RECORD.md`: the final counts, **every
decision taken on the founder's behalf** (D6–D10 above plus any taken during the
build) with what it costs if wrong, the traps found while building, and what is
**not** done. It is kept in git because the working directory may be scratch.

Name explicitly in "what is not done":
- **Phase 4, admin-visible passwords** — spec §4.7, untouched.
- **Assigning a load to a named delivery boy** — spec §9. Without it, any
  employee holding the right sees every dispatch in their data scope and picks
  his own.
- **Proof of delivery** — signature, photo or OTP at the shop.
- **Delivery on the four portal reports** — they stay as they are.
- **My Activity / Follow-ups** in the portal — still blocked by
  `tasks.user_id NOT NULL → auth.users`.
- **Export carries the page, not the whole filtered set** — pre-existing.
- **Dispatch print sheet** — orders and payments print; dispatches do not.

- [x] **Step 5: Push all three repos to main**

Directly to `main`, no branch and no PR — the founder's standing instruction.

```powershell
cd C:\Wacrm\wacrm-web; git push origin main
```

```powershell
cd C:\Wacrm\ozzo-dms; git push origin main
```

```powershell
cd C:\Wacrm\wacrm-mobile; git push origin master
```

> `wacrm-mobile`'s default branch is **`master`**, not `main` — this plan said
> `main` and the push was refused with "src refspec main does not match any".

`ozzo-dms` pushing to `main` redeploys `dms.ozzo.co.in` on Vercel by itself.

- [ ] **Step 6: Tell the founder what to paste, in order, and what is still off**

Two documents, Phase 2 first. Until he pastes them: the CRM and the portal both
show no delivery badge and no buttons (every screen treats the missing column as
"nothing to draw"), and the portal's status buttons appear but the call answers
`PGRST202`, which both message mappers turn into "not switched on yet — your
company has to run one update."

Also tell him the three rights that were dead until now — **Approve or reject
sales orders**, **Mark In Transit**, **Mark Delivered** — are live from the
moment he pastes, and that a login created before Phase 1 has all eight ticked
while a new one gets only place order / add a shop / see reports.

---

## Self-Review

**Spec coverage.** Every item of §1 asks 1–4 and the designs in §4.1–§4.4 maps to
a task:

| Spec | Task |
|---|---|
| §1 ask 1 — the misleading New dispatch button | 7 step 5 |
| §1 ask 2 — Pending → Approve/Reject/Cancel → Create Dispatch | 5, 6 |
| §1 ask 3 — the order view same to same as OZZO | 6 |
| §1 ask 4 — In Transit and Delivered, distributor and delivery boy | 1, 3, 4, 7 |
| §1 ask 5 — the rights | **Phase 1, already built** |
| §1 ask 6 — admin-visible passwords | **Phase 4, not this plan** |
| §4.1 — columns and the five rules | 1 |
| §4.2 — derived state, three repos, the Part Delivered fallback | 2 |
| §4.3 — three tabs, copied primitives, Timeline on the right | 6 |
| §4.4 — the button table, `portal_set_order_status`, the renamed button | 5, 6, 7 |
| §5 — what does not change | Global Constraints |
| §6 — R1, R2, R5, R6, R7, R10 | 1 (R1/R2/R10), 4 (R7), 5 (R5/R6) |
| §7 — testing, `\gset` as admin, mutation checks, paste docs | 1, 5, 8 |

R3, R4, R8 and R9 belong to Phase 1 and Phase 4 and are deliberately not here.

**Type consistency.** `orderDeliveryState` / `DeliveryState` / `DELIVERY_BADGE`
are spelled the same in Tasks 2, 3, 4, 6 and 7. `set_dispatch_delivery` is the
employee RPC everywhere (Tasks 1, 3, 4) and `portal_set_dispatch_delivery` the
portal one (Tasks 1, 7). `{id, delivery_status, replayed}` is the return shape in
Tasks 1 and 7; `{order_id, status, unchanged}` in Tasks 5 and 6.
`<DeliveryActions>` is **two different components with the same name** — the
CRM's in `src/components/orders/` (Task 3) and the portal's in
`app/(portal)/orders/[id]/` (Task 7) — which is deliberate, because they share no
UI library, and it is stated in both tasks so nobody imports across repos.

**Ordering.** 1 → 2 → (3, 4 in any order) → 5 → 6 → 7 → 8. Tasks 3 and 4 need
Task 1's RPC and Task 2's function. Task 6 needs Task 5's two functions. Task 7
needs Task 6's tabs to render into.
