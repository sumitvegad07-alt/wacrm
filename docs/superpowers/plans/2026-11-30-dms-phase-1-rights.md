# DMS Phase 1 — the two rights systems

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every DMS portal write a per-distributor right that the admin ticks under *Provide DMS Access*, and give the company two new Dispatch role permissions for the delivery boy — without taking any ability away from anyone who has one today.

**Architecture:** One new jsonb column, `contacts.dms_rights`, read only through a `security definer` function `portal_right(text)` built on the existing `portal_caller()`. Every `portal_*` write function gains one gate line immediately after its existing caller check, so a right is enforced in the database and not in the browser. The company's side needs no new machinery at all: `has_permission` already answers any key found in `employee_roles.permissions`, so the two delivery keys are a registry entry, a Roles checkbox and a backfill.

**Tech Stack:** PostgreSQL 17 / Supabase (RLS, `security definer` RPCs), Next.js 16 + React 19 (`wacrm-web` admin, `ozzo-dms` portal), Vitest, psql scenario suite under `supabase/tests`.

**Spec:** `docs/superpowers/specs/2026-11-30-dms-order-lifecycle-delivery-rights-passwords-design.md` (§4.5, §4.6; phasing in §8)

## Global Constraints

- **No ability is lost on deploy day.** Every contact that already has `portal_user_id IS NOT NULL` is backfilled to all eight rights true. Every `employee_roles` row holding `create_dispatch` gets both new keys.
- **Both backfills are `UPDATE … WHERE` with a literal jsonb object and no `FROM` clause.** One row per target, nothing to double-match. This is the Route-rights failure (spec R3) and the shape is the defence.
- **`add_shop` can only narrow, never widen.** Effective answer is `accounts.settings->'dms_settings'->>'allow_customer_create'` **AND** the contact right.
- **The eight right keys must not collide with any role-permission key.** The dispatch right is `dispatch_goods`, deliberately not `create_dispatch`.
- **Nothing is pushed until the founder has clicked it.** Migrations reach production only as paste-ready `docs/RUN-THIS-SQL-*.md`, byte-identical to their migration file.
- **Five gates before main:** `npx tsc --noEmit`, `npx vitest run`, `npm run lint:ui`, `bash scripts/run-db-tests.sh`, and clicking it through (`docs/engineering/WORKING-AGREEMENT.md`).
- **The eight keys, in this exact spelling, everywhere:** `place_order`, `add_shop`, `approve_orders`, `dispatch_goods`, `mark_in_transit`, `mark_delivered`, `record_payment`, `view_reports`.
- **The two role keys:** `mark_dispatch_in_transit`, `mark_dispatch_delivered`.
- **Migrations in this phase:** `20261130120000_dms_rights.sql`, `20261130130000_dms_rights_gates.sql`, `20261130140000_dispatch_marking_permissions.sql`. The newest existing migration is `20261129120000`; do not renumber.
- **Two separate `RIGHT_KEYS`, on purpose.** `wacrm-web/src/lib/dms/rights.ts` and `ozzo-dms/lib/portal/rights.ts` are different repos with no shared package, so the list is written twice and the spellings must match by hand — the same arrangement as `src/lib/route/permissions.ts`. Do not try to import across repos.

## How to run the database tests without waiting twelve minutes

`scripts/run-db-tests.sh` rebuilds a cluster and applies all 329 migrations before it reaches a scenario. Do that **once**, at the start:

```bash
cd /c/Wacrm/wacrm-web && PGPORT=54411 bash scripts/run-db-tests.sh
```

After that, apply only the new migration to the cluster that is already up and re-run the scenarios:

```bash
cd /c/Wacrm/wacrm-web
/c/Wacrm/tools/pgsql/bin/psql -p 54411 -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -f supabase/migrations/20261130120000_dms_rights.sql
PGPORT=54411 bash scripts/run-db-scenarios-only.sh
```

`run-db-scenarios-only.sh` with no arguments reruns the whole list, which takes seconds and is what the mutation checks rely on. A single file **cannot** be run on its own once the later files exist — `70` trips a foreign key and `76` trips the status machine — so always run the whole list.

**~46 migration errors during the full run are expected noise** and are not failures (`db-test-harness-runner`).

## File Structure

| File | Responsibility |
|---|---|
| `supabase/migrations/20261130120000_dms_rights.sql` | the column, `portal_right()`, the contact backfill, `portal_me` rights |
| `supabase/migrations/20261130130000_dms_rights_gates.sql` | one gate line inside each existing `portal_*` write and report function |
| `supabase/migrations/20261130140000_dispatch_marking_permissions.sql` | the `employee_roles` backfill for the two delivery keys |
| `supabase/tests/89_dms_rights.sql` | every scenario in this phase |
| `scripts/run-db-tests.sh`, `scripts/run-db-scenarios-only.sh` | add `89_dms_rights` to both lists |
| `src/lib/dms/rights.ts` | **new.** The eight keys, their labels, and the default for a new login. One source for the UI, the API route and the tests. |
| `src/components/contacts/dms-rights-block.tsx` | **new.** The checkbox block. Its own file so `portal-access-block.tsx` (451 lines) does not grow a second responsibility. |
| `src/components/contacts/portal-access-block.tsx` | renders the block when access is on; passes `dmsRights` through |
| `src/components/contacts/contact-form.tsx`, `src/app/(dashboard)/contacts/[id]/page.tsx` | pass `dmsRights={contact?.dms_rights}` |
| `src/app/api/portal-access/route.ts` | gains a `PUT` handler and `planRightsUpdate`; `POST` gains the creation defaults |
| `src/lib/auth/permissions-registry.ts`, `src/lib/auth/permission-groups.ts` | the two new Dispatch keys |
| `ozzo-dms/lib/portal/types.ts`, `ozzo-dms/lib/portal/api.ts` | `PortalMe.rights` |
| `ozzo-dms/components/layout/portal-sidebar.tsx`, the four write screens | honour the rights on screen |

---

### Task 1: `contacts.dms_rights`, `portal_right()`, and the contact backfill

**Files:**
- Create: `supabase/migrations/20261130120000_dms_rights.sql`
- Create: `supabase/tests/89_dms_rights.sql`
- Modify: `scripts/run-db-tests.sh:101` (scenario list), `scripts/run-db-scenarios-only.sh:37` (`ALL`)

**Interfaces:**
- Consumes: `public.portal_caller()` → `TABLE (contact_id uuid, account_id uuid)`; the contact tree built by `supabase/tests/70_portal_visibility.sql` (`DIST_A1` with login `PORTAL_U_A1`, `DIST_A2` with `PORTAL_U_A2`, tenant B's `DIST_B1` with `PORTAL_U_B1`)
- Produces: `public.portal_right(p_key text) RETURNS boolean` — `security definer`, `STABLE`, granted to `authenticated` only; `contacts.dms_rights jsonb NOT NULL DEFAULT '{}'::jsonb`

- [ ] **Step 1: Add `89_dms_rights` to both runner lists**

In `scripts/run-db-tests.sh:101`, insert `89_dms_rights` immediately after `77_portal_reports`:

```bash
for f in 00_fixture 10_buying_status 20_mapping_codes_territory 30_territory_coverage_rls 40_area_channel_mapping 50_rights_and_many_holders 60_dms_foundation 70_dashboard_viewer_scope 70_portal_visibility 75_portal_list_filters 71_portal_customer_create 72_portal_place_order 74_portal_payments_write 76_portal_dispatch_write 77_portal_reports 89_dms_rights 80_partner_rights 81_partner_leads 82_partner_lead_parity 83_partner_customers 84_partner_activity 85_partner_convert_and_territories 86_partner_proposal_account 87_website_lead_intake 88_custom_features; do
```

In `scripts/run-db-scenarios-only.sh:37`, append it to `ALL`:

```bash
ALL="00_fixture 10_buying_status 20_mapping_codes_territory 30_territory_coverage_rls 40_area_channel_mapping 50_rights_and_many_holders 60_dms_foundation 70_dashboard_viewer_scope 70_portal_visibility 75_portal_list_filters 71_portal_customer_create 72_portal_place_order 74_portal_payments_write 76_portal_dispatch_write 77_portal_reports 89_dms_rights"
```

- [ ] **Step 2: Write the failing scenarios**

Create `supabase/tests/89_dms_rights.sql`. It reuses 70's tree and adds no contacts of its own, so it needs no phone block.

```sql
-- ============================================================
-- 2026-11-30 — per-distributor DMS rights. Phase 1 Task 1.
--
-- Reuses the tree 70_portal_visibility.sql builds and creates NO contacts, so
-- it owns no phone block and cannot collide with 71's 6400000xxx range.
--
--   Tenant A                              Tenant B
--     DIST_A1  (login PORTAL_U_A1)          DIST_B1 (login PORTAL_U_B1)
--     DIST_A2  (login PORTAL_U_A2)
--
-- X1-X3 measure the BACKFILL, which has already run by the time this file
-- executes (it is in the migration). X4 onward set rights explicitly as the
-- admin and then read them back as the distributor.
-- ============================================================
\set ON_ERROR_STOP on

\set ACCT_A '''aaaa0000-0000-0000-0000-000000000001'''
\set ADMIN_A '''11110000-0000-0000-0000-000000000001'''
\set PORTAL_U_A1 '''00000000-0000-0000-0000-00000000a001'''
\set DIST_A1 '''cc000000-0000-0000-0000-0000000000a1'''
\set DIST_A2 '''cc000000-0000-0000-0000-0000000000a2'''

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);

SELECT qa('X0 the tree from 70 is still here, so X1-X12 measure something',
  (SELECT count(*) FROM public.contacts WHERE id IN (:DIST_A1, :DIST_A2)) = 2
  AND (SELECT portal_user_id FROM public.contacts WHERE id = :DIST_A1) = :PORTAL_U_A1::uuid,
  '70_portal_visibility must run before this file');

-- ── The backfill ─────────────────────────────────────────────
-- THE ORDER PROBLEM, AND WHY \ir IS HERE. The runner applies every migration
-- BEFORE it runs a single scenario file, so by the time the migration's UPDATE
-- executed, 70_portal_visibility had not yet created DIST_A1 — the backfill
-- never saw it, and asserting on its outcome here would only be reading the
-- column DEFAULT.
--
-- So the pre-state is built on purpose and the REAL migration is re-executed
-- from the REAL file. It is idempotent by construction (ADD COLUMN IF NOT
-- EXISTS, CREATE OR REPLACE, and an UPDATE whose WHERE is `dms_rights = '{}'`),
-- and \ir resolves relative to THIS file rather than to psql's working
-- directory, so it does not depend on where the runner was invoked.
--
-- Re-running the shipped file is the point: a copy of the UPDATE pasted in here
-- would pass while the migration itself was wrong.
RESET ROLE;
UPDATE public.contacts SET dms_rights = '{}'::jsonb WHERE id IN (:DIST_A1, :DIST_A2);
\ir ../migrations/20261130120000_dms_rights.sql
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);

SELECT qa('X1 a contact that already had a portal login holds all eight rights',
  (SELECT count(*) FROM public.contacts c, jsonb_each(c.dms_rights)
    WHERE c.id = :DIST_A1) = 8,
  'the backfill must not leave a live distributor with nothing');

SELECT qa('X2 and every one of them is true',
  (SELECT bool_and(value = 'true'::jsonb)
     FROM public.contacts c, jsonb_each(c.dms_rights)
    WHERE c.id = :DIST_A1),
  'a distributor can already dispatch and take payments today');

SELECT qa('X3 a contact with no portal login was not touched',
  (SELECT dms_rights FROM public.contacts
    WHERE account_id = :ACCT_A AND portal_user_id IS NULL LIMIT 1) = '{}'::jsonb,
  'the backfill is scoped to rows that have a login');

-- ── portal_right as the distributor ──────────────────────────
RESET ROLE;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa('X4 a granted right reads true',
  public.portal_right('dispatch_goods') = true);

SELECT qa('X5 a key that is not in the object at all reads false, and does not raise',
  public.portal_right('no_such_right') = false,
  'an absent key is not granted; it must not be an error either');

-- ── A right explicitly switched off ──────────────────────────
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.contacts
   SET dms_rights = dms_rights || '{"dispatch_goods": false}'::jsonb
 WHERE id = :DIST_A1;

SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;
SELECT qa('X6 a right set false reads false',
  public.portal_right('dispatch_goods') = false);

SELECT qa('X6b and the other seven are unaffected',
  public.portal_right('record_payment') = true,
  'one checkbox must not clear the rest');

-- ── A value that is not a boolean ────────────────────────────
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.contacts
   SET dms_rights = dms_rights || '{"dispatch_goods": "yes"}'::jsonb
 WHERE id = :DIST_A1;

SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;
SELECT qa_allowed('X7 a non-boolean value is false rather than an exception',
  'SELECT public.portal_right(''dispatch_goods'')');
SELECT qa('X7b and it is false',
  public.portal_right('dispatch_goods') = false,
  'a ::boolean cast here would raise and take the whole screen down');

-- ── No portal caller at all ──────────────────────────────────
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
SET ROLE authenticated;
SELECT qa('X8 an employee is not a portal caller, so every right is false',
  public.portal_right('dispatch_goods') = false
  AND public.portal_right('place_order') = false,
  'portal_right is only ever about a portal login');

-- ── Put DIST_A1 back, so later files see the backfilled state ─
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.contacts
   SET dms_rights = '{"place_order":true,"add_shop":true,"approve_orders":true,
                      "dispatch_goods":true,"mark_in_transit":true,"mark_delivered":true,
                      "record_payment":true,"view_reports":true}'::jsonb
 WHERE id = :DIST_A1;
RESET ROLE;
```

- [ ] **Step 3: Run the scenarios and watch them fail**

```bash
cd /c/Wacrm/wacrm-web && PGPORT=54411 bash scripts/run-db-scenarios-only.sh
```

Expected: **X0 passes and the file aborts immediately after it**, at the first statement naming `dms_rights`, with `column "dms_rights" does not exist`. X1–X8 never run, so the suite's scenario count does **not** rise by 11 and the runner's truncation guard reports the file as truncated.

That abort *is* the failure to look for. The file carries its own `\set ON_ERROR_STOP on`, which overrides the runner's `-v ON_ERROR_STOP=0`, so a missing column or function stops the file rather than failing one assertion — the same behaviour every other scenario file has. What must not happen is the count rising by 11 with passes in it: that would mean the assertions are not touching the new column at all.

Record the scenario count now, before the migration:

```bash
/c/Wacrm/tools/pgsql/bin/psql -p 54411 -U postgres -d postgres -tAc \
  "SELECT count(*), count(*) FILTER (WHERE pass) FROM qa_results"
```

- [ ] **Step 4: Write the migration**

Create `supabase/migrations/20261130120000_dms_rights.sql`:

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
-- Blast radius: one column with a default, one new function, one UPDATE over
-- contacts that have a portal login, and one jsonb key added to portal_me's
-- return. No existing policy, trigger or function is altered.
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
--
-- !! THE BODY BELOW IS NOT AUTHORITATIVE. CORRECTED 2026-11-30 !!
-- The first draft of this plan copied portal_me() from 20261108110000, which is
-- NOT its newest definition: 20261116110000_portal_dispatch_and_route.sql
-- redefined it and added 'collection_route'. Re-issuing the older body would
-- have silently DELETED that key from every distributor's payload — a
-- production regression committed by a migration whose stated blast radius was
-- "one jsonb key added". The implementer caught it before it shipped.
--
-- So: find the newest definition first and build on THAT, every time.
--   grep -rln "FUNCTION public.portal_me()" supabase/migrations/*.sql | sort | tail -1
-- Add only the 'rights' key. Change nothing else, delete nothing, and keep the
-- comments the live body carries.
--
-- `add_shop` is reported as the EFFECTIVE answer — the company's account switch
-- AND the contact's right — because a screen only ever wants the effective one,
-- and portal_can_create_customer() stays the single place that rule lives.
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
           'currency',            coalesce(a.default_currency, 'INR'),
           'timezone',            public.account_timezone(c.account_id),
           -- Added by 20261116110000. Absent from this plan's first draft; see
           -- the warning above.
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

- [ ] **Step 5: Apply it and run the scenarios again**

```bash
cd /c/Wacrm/wacrm-web
/c/Wacrm/tools/pgsql/bin/psql -p 54411 -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -f supabase/migrations/20261130120000_dms_rights.sql
PGPORT=54411 bash scripts/run-db-scenarios-only.sh
```

Expected: X0–X8 all **PASS**, and the total scenario count has risen by 11 with **0 failures and no truncation**. A file that aborts mid-way reports a *shorter* suite rather than an error, so check the count, not just the failures.

**Why X1/X2 re-execute the migration.** The runner applies all migrations first and only then runs the scenario files, so the migration's own `UPDATE` ran at a point when none of 70's distributors existed. Asserting on `DIST_A1` without the `\ir` would have been reading the column's `DEFAULT '{}'` — a test that fails against a correct migration, which is worse than no test. Setting the pre-state and re-running the real file is the only way this scenario measures the shipped statement.

**This also means the migration must stay idempotent.** If a later edit adds something that cannot run twice — a bare `ALTER TABLE ADD COLUMN`, a `CREATE FUNCTION` without `OR REPLACE`, an `INSERT` with no guard — the `\ir` aborts and **every assertion below it in the file silently never runs**. That reads as a shorter suite, not as an error, which is why Step 5 checks the scenario count and not just the failure count.

- [ ] **Step 6: Mutation-check the backfill**

Temporarily change the backfill's `WHERE portal_user_id IS NOT NULL` to `WHERE false`, re-apply, re-run.

Expected: **X1 and X2 fail.** Then put it back and confirm they pass again. A backfill that has never been seen to fail is not a backfill.

- [ ] **Step 7: Commit**

```bash
cd /c/Wacrm/wacrm-web
git add supabase/migrations/20261130120000_dms_rights.sql supabase/tests/89_dms_rights.sql scripts/run-db-tests.sh scripts/run-db-scenarios-only.sh
git commit -m "A DMS right a distributor already uses must survive the migration that invents it

contacts.dms_rights plus portal_right(text), and a backfill that gives every
existing portal login all eight rights. Defaulting them to '{}' would have taken
away ordering, dispatch and payments from every live distributor on deploy day:
Plans 4 and 6 shipped all three with no right in front of them.

portal_right compares against the text 'true' rather than casting ::boolean. A
cast raises on a value like \"yes\", and a raise inside a function a screen calls
takes the screen down instead of hiding one button. X7 pins it.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 2: the gate inside every portal write

**Files:**
- Create: `supabase/migrations/20261130130000_dms_rights_gates.sql`
- Modify: `supabase/tests/89_dms_rights.sql` (append scenarios X20–X34)

**Interfaces:**
- Consumes: `public.portal_right(p_key text) RETURNS boolean` from Task 1
- Produces: nothing new. Nine existing functions each gain one `IF NOT public.portal_right(…) THEN RAISE` block: `portal_create_customer`, `portal_can_create_customer`, `portal_place_order`, `portal_create_dispatch`, `portal_record_payment`, `portal_set_payment_status`, `portal_report_sales`, `portal_report_orders`, `portal_report_collection`, `portal_report_outstanding`

**Where the gate goes.** Every one of these functions opens with the same two lines:

```sql
  SELECT contact_id, account_id INTO v_caller, v_acct FROM public.portal_caller();
  IF v_caller IS NULL THEN
    RAISE EXCEPTION '…' USING ERRCODE = 'insufficient_privilege';
  END IF;
```

The gate goes **immediately after that `END IF`** — after "is this a portal login at all", before any parameter is looked at. Do not move the caller check, and do not merge the two: "you are not a portal user" and "you are, but you may not do this" are different refusals and the second must not leak the first's information to an outsider guessing uuids.

- [ ] **Step 1: Write the failing scenarios**

Append to `supabase/tests/89_dms_rights.sql`:

```sql
-- ============================================================
-- X20-X34 — every portal write refuses a caller who lacks its right.
--
-- Each pair is deliberate: the refusal AND the same call succeeding once the
-- right is back. A gate that is on all the time looks identical to a gate that
-- is wired to a constant, and only the second half of each pair tells them
-- apart. Plan 6's D4 is the reminder — it passed for the wrong reason for a day.
-- ============================================================

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);

-- Everything off, one at a time, so a refusal can only come from the right
-- being measured and not from a neighbour.
UPDATE public.contacts SET dms_rights = dms_rights || '{"place_order": false}'::jsonb
 WHERE id = :DIST_A1;

SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

-- portal_place_order(p_order_id uuid, p_buyer_id uuid, p_date date DEFAULT NULL,
--   p_lines jsonb DEFAULT '[]', p_notes text DEFAULT NULL,
--   p_quoted_total numeric DEFAULT NULL, p_accept jsonb DEFAULT NULL)
--   — 20261115120000_portal_place_order.sql:77-85
SELECT qa_refused('X20 place_order off refuses portal_place_order',
  'SELECT public.portal_place_order(gen_random_uuid(), ' ||
  '(SELECT id FROM public.contacts WHERE parent_id = ' || :DIST_A1 || ' LIMIT 1), ' ||
  'current_date, ''[]''::jsonb)');

RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.contacts SET dms_rights = dms_rights || '{"place_order": true}'::jsonb
 WHERE id = :DIST_A1;
SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa('X20b and with place_order back on the gate is no longer what refuses it',
  (SELECT count(*) FROM qa_results WHERE scenario LIKE 'X20 %' AND pass) = 1
  AND public.portal_right('place_order') = true,
  'the pair proves the gate reads the right, not a constant');
```

Repeat the same pair for each remaining right, using the name of the function it guards:

| Scenario | Right off | The call | Signature, verified |
|---|---|---|---|
| X21 / X21b | `add_shop` | `SELECT public.portal_create_customer('Gate Shop', NULL, '6490000001') IS NULL` | `(p_name text, p_company text, p_phone text, p_address text, p_city text, p_gstin text)` — `20261115100000:97-104`. Returns **uuid**, so this one asserts `IS NULL` with plain `qa`, not `qa_refused` |
| X22 / X22b | `dispatch_goods` | `portal_create_dispatch(gen_random_uuid(), <approved sales order id>, '[]'::jsonb, '{}'::jsonb)` | `(p_dispatch_id uuid, p_order_id uuid, p_lines jsonb, p_header jsonb)` — `20261116150000:364-369` |
| X23 / X23b | `record_payment` | `portal_record_payment(gen_random_uuid(), <a shop id>, 100)` | `(p_payment_id uuid, p_contact_id uuid, p_amount numeric, p_payment_type text, p_date date, p_reference text, p_notes text, p_from_salesman boolean)` — newest definition is **`20261116120000_portal_payment_detail_and_proof.sql:37`**, not the 100000 file |
| X24 / X24b | `record_payment` | `portal_set_payment_status(<a payment id>, 'Received')` | `(p_payment_id uuid, p_status text, p_reason text)` — `20261116100000:345-349`. Same right: marking a receipt is part of recording one |
| X25 / X25b | `view_reports` | `portal_report_sales(current_date - 30, current_date) -> 'rows' = '[]'::jsonb` | `(p_from date, p_to date, p_group_by text, p_filters jsonb)` — `20261116160000:57-62` |
| X26 / X26b | `view_reports` | `portal_report_orders(current_date - 30, current_date) -> 'rows' = '[]'::jsonb` | same four — `20261116160000:214-219` |
| X27 / X27b | `view_reports` | `portal_report_collection(current_date - 30, current_date) -> 'rows' = '[]'::jsonb` | same four — `20261116160000:348-353` |
| X28 / X28b | `view_reports` | `portal_report_outstanding() -> 'rows' = '[]'::jsonb` | `(p_group_by text DEFAULT 'order', p_filters jsonb)` — **no date arguments** — `20261116160000:464-467` |

**The four report scenarios use plain `qa`, never `qa_refused`.** These functions do not raise — they already answer a non-portal caller with an empty shape, and the gate joins that same path (step 3). So the refusal to assert is *empty rows*, and the `b` half must assert **non-empty** rows with the right back on, against data `77_portal_reports.sql` has already created. An empty-vs-empty comparison is the trap that bit seven assertions in `77` and three in `76`: compute the expected non-zero figure **as the admin** and capture it with `\gset` before switching to the portal role, because RLS hides `orders` and `order_dispatches` from that role entirely.

**`qa_refused` records a wrong signature as a pass**, because "function does not exist" is caught by its `EXCEPTION WHEN OTHERS`. So before trusting any refusal, run each call once with the right **on** and confirm it is allowed — that is what every `b` half is for, and why none of them may be skipped. For the two functions that return a value instead of raising (`portal_create_customer` → uuid, `portal_set_payment_status` → boolean), assert the value with plain `qa` rather than `qa_refused`.

**Three rights have no enforcement point in this phase**, by design: `approve_orders` is consumed by `portal_set_order_status` in Phase 3, and `mark_in_transit` / `mark_delivered` by the two marking functions in Phase 2. They are stored, shown, saved and backfilled here; nothing reads them yet. Do not invent a function to gate.

Then the narrowing rule:

```sql
-- ── add_shop can only narrow, never widen ────────────────────
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.accounts
   SET settings = jsonb_set(coalesce(settings, '{}'::jsonb),
                            '{dms_settings,allow_customer_create}', 'false'::jsonb, true)
 WHERE id = :ACCT_A;
UPDATE public.contacts SET dms_rights = dms_rights || '{"add_shop": true}'::jsonb
 WHERE id = :DIST_A1;

SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa('X30 add_shop ticked on the customer cannot override the company switch',
  public.portal_can_create_customer() = false,
  'the effective answer is account AND contact, never OR');

SELECT qa('X30b and the create itself is still refused',
  public.portal_create_customer('Gate Shop', NULL, '6490000002') IS NULL);

-- ── and the company switch alone is not enough either ────────
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.accounts
   SET settings = jsonb_set(coalesce(settings, '{}'::jsonb),
                            '{dms_settings,allow_customer_create}', 'true'::jsonb, true)
 WHERE id = :ACCT_A;
UPDATE public.contacts SET dms_rights = dms_rights || '{"add_shop": false}'::jsonb
 WHERE id = :DIST_A1;

SELECT set_config('test.uid', :PORTAL_U_A1, false);
SET ROLE authenticated;

SELECT qa('X31 the company switch on, the contact right off: still no',
  public.portal_can_create_customer() = false,
  'both halves are required');
```

Finish the file by restoring `DIST_A1` to all eight true and the account switch to the value `71_portal_customer_create.sql` leaves it at, so no later file is affected:

```sql
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);
UPDATE public.contacts
   SET dms_rights = '{"place_order":true,"add_shop":true,"approve_orders":true,
                      "dispatch_goods":true,"mark_in_transit":true,"mark_delivered":true,
                      "record_payment":true,"view_reports":true}'::jsonb
 WHERE id = :DIST_A1;
DELETE FROM public.contacts WHERE phone LIKE '649000000%';
RESET ROLE;
```

- [ ] **Step 2: Run them and watch them fail**

```bash
cd /c/Wacrm/wacrm-web && PGPORT=54411 bash scripts/run-db-scenarios-only.sh
```

Expected, because no gate exists yet:

- **X20, X22, X23, X24 FAIL** with `ALLOWED — it should have been refused` (the writes)
- **X21 FAILS** because `portal_create_customer` returns a real uuid
- **X25–X28 FAIL** because the reports return real rows with `view_reports` off
- **X30, X31 FAIL** because `portal_can_create_customer` does not yet consult the contact

The `b` halves pass already. They are there to catch a gate wired to a constant in step 5, not to fail now — and because `qa_refused` reports a mistyped function name as a pass, they are the only thing that proves X20–X24 are calling a function that exists.

- [ ] **Step 3: Write the migration**

Create `supabase/migrations/20261130130000_dms_rights_gates.sql`. For each function, re-issue the whole `CREATE OR REPLACE` **copied verbatim from the migration that last defined it**, with the gate block inserted. Do not retype a body from memory. These are the newest definitions, already looked up — **note that `portal_record_payment` is not in the file its name suggests**:

| Function | Right | Copy its body from |
|---|---|---|
| `portal_create_customer` | `add_shop` | `20261115100000_portal_customer_create.sql:97` |
| `portal_can_create_customer` | — (rewritten, see below) | `20261115100000_portal_customer_create.sql:63` |
| `portal_place_order` | `place_order` | `20261115120000_portal_place_order.sql:77` |
| `portal_record_payment` | `record_payment` | **`20261116120000_portal_payment_detail_and_proof.sql:36`** |
| `portal_set_payment_status` | `record_payment` | `20261116100000_portal_record_payment.sql:345` |
| `portal_create_dispatch` | `dispatch_goods` | `20261116150000_portal_dispatch_write.sql:364` |
| `portal_report_sales` | `view_reports` | `20261116160000_portal_reports.sql:57` |
| `portal_report_orders` | `view_reports` | `20261116160000_portal_reports.sql:214` |
| `portal_report_collection` | `view_reports` | `20261116160000_portal_reports.sql:348` |
| `portal_report_outstanding` | `view_reports` | `20261116160000_portal_reports.sql:464` |

Confirm each one is still the newest before copying — a migration added after this plan was written would change the answer:

```bash
cd /c/Wacrm/wacrm-web
for f in portal_create_customer portal_can_create_customer portal_place_order \
         portal_record_payment portal_set_payment_status portal_create_dispatch \
         portal_report_sales portal_report_orders portal_report_collection \
         portal_report_outstanding; do
  echo -n "$f -> "
  grep -rln "FUNCTION public.$f(" supabase/migrations/*.sql | sort | tail -1 | xargs -n1 basename
done
```

**The four reports do not raise, and must not start.** Each one already answers a non-portal caller with its own empty shape (`20261116160000_portal_reports.sql:83-87`), so the gate is one extra condition on the `IF` that is already there — not a new `RAISE`:

```sql
  SELECT contact_id INTO v_me FROM public.portal_caller();
  IF v_me IS NULL OR NOT public.portal_right('view_reports') THEN
    RETURN jsonb_build_object('columns', '[]'::jsonb, 'rows', '[]'::jsonb,
                              'totals', '{}'::jsonb, 'group_by', v_g);
  END IF;
```

**Copy each function's own empty return verbatim** — `portal_report_outstanding` groups by `'order'`, not `'day'`, so its shape differs. A report is a read, the portal hides the menu item anyway (Task 6), and a raise inside a `STABLE` function that a page awaits takes the whole page down instead of hiding a link. **The writes raise; the reads return nothing.** The six write functions are plpgsql with the `v_caller IS NULL` check described above and take the `RAISE` form.

The header, and the two functions whose change is not a plain insertion:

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
-- THE FIVE QUESTIONS: no column is touched, no table is written, no trigger,
-- policy or constraint is added or altered, no existing row can fail anything,
-- and a tenant who has not configured the feature is unaffected because Task 1's
-- backfill gave every existing login all eight rights. The only risk is a
-- mistyped body, which is why every function here is copied from its newest
-- definition rather than retyped, and why each gate has a paired scenario.
--
-- SEARCH PATH: keep whatever each function already declares. portal_create_dispatch
-- is `SET search_path TO 'public'`, NOT '', because it fires trg_set_dispatch_number
-- and trg_sync_order_dispatch_status and both name their tables unqualified.
-- Changing it to '' is how portal_place_order answered 404 for a week.
-- ============================================================

begin;
```

`portal_can_create_customer` is not an insertion — its whole body changes, because the effective answer is now two things (scenarios X30, X31):

```sql
CREATE OR REPLACE FUNCTION public.portal_can_create_customer()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  select coalesce(
    (select (a.settings->'dms_settings'->>'allow_customer_create')::boolean
              and (c.dms_rights ->> 'add_shop') = 'true'
       from public.portal_caller() pc
       join public.accounts a on a.id = pc.account_id
       join public.contacts c on c.id = pc.contact_id),
    false);
$$;
```

`portal_set_payment_status` shares `record_payment` with `portal_record_payment`: marking a receipt is part of recording one, and a separate right for it would be a checkbox nobody can explain.

End the file with `commit;`.

- [ ] **Step 4: Apply and run**

```bash
cd /c/Wacrm/wacrm-web
/c/Wacrm/tools/pgsql/bin/psql -p 54411 -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -f supabase/migrations/20261130130000_dms_rights_gates.sql
PGPORT=54411 bash scripts/run-db-scenarios-only.sh
```

Expected: every X scenario passes, **and so does every scenario in 71, 72, 74, 76 and 77** — those files exercise the same functions as a distributor who now holds all eight rights, so a gate that reads the wrong key breaks them. The total must be the previous count plus the new scenarios, with 0 failures. If 72 or 76 has started failing, the gate is asking for a right the backfill did not grant.

- [ ] **Step 5: Mutation-check three gates**

One at a time, change the key inside the gate to `'no_such_right'`, re-apply, re-run, confirm the paired scenario fails, then put it back:

- `portal_place_order` → X20 must fail
- `portal_create_dispatch` → X22 must fail
- `portal_report_sales` → X25 must fail

Then invert one: change `IF NOT public.portal_right('place_order')` to `IF public.portal_right('place_order')`. Expected: **X20 passes and 72_portal_place_order fails loudly** — which is the proof that the suite notices a gate pointing the wrong way.

- [ ] **Step 6: Commit**

```bash
cd /c/Wacrm/wacrm-web
git add supabase/migrations/20261130130000_dms_rights_gates.sql supabase/tests/89_dms_rights.sql
git commit -m "A right checked in the browser is not a right

Ten portal functions each ask portal_right() before they look at a parameter:
place_order, add_shop, dispatch_goods, record_payment and view_reports across the
two payment writes and all four reports.

Every gate has a PAIR of scenarios — refused without the right, and the same call
working with it. A gate wired to a constant passes the first half and fails the
second, which is how Plan 6's D4 passed for the wrong reason for a day.

portal_can_create_customer is rewritten rather than gated: the effective answer is
the company's switch AND the contact's right, so a ticked box on one customer can
never turn the feature on for a company that never wanted it.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 3: the portal reads its own rights

**Files:**
- Modify: `ozzo-dms/lib/portal/types.ts` (the `PortalMe` type)
- Modify: `ozzo-dms/lib/portal/api.ts:37-57` (`portalMe`)
- Create: `ozzo-dms/lib/portal/rights.test.ts`

**Interfaces:**
- Consumes: `portal_me()` returning a `rights` object of eight booleans (Task 1)
- Produces: `PortalMe.rights: PortalRights`, where

```ts
export interface PortalRights {
  place_order: boolean;
  add_shop: boolean;
  approve_orders: boolean;
  dispatch_goods: boolean;
  mark_in_transit: boolean;
  mark_delivered: boolean;
  record_payment: boolean;
  view_reports: boolean;
}
```

- [ ] **Step 1: Write the failing test**

Create `ozzo-dms/lib/portal/rights.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { readRights, NO_RIGHTS } from "./rights";

describe("readRights", () => {
  it("reads the eight booleans out of portal_me", () => {
    expect(readRights({ place_order: true, view_reports: true })).toMatchObject({
      place_order: true,
      view_reports: true,
      dispatch_goods: false,
    });
  });

  // The app and the database deploy separately. A portal served against a
  // database that has not had the 2026-11-30 block pasted gets no `rights` key
  // at all, and must not then draw every button as granted.
  it("grants nothing when the key is missing entirely", () => {
    expect(readRights(undefined)).toEqual(NO_RIGHTS);
    expect(readRights(null)).toEqual(NO_RIGHTS);
  });

  it("treats a non-boolean as not granted", () => {
    expect(readRights({ place_order: "yes" }).place_order).toBe(false);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd /c/Wacrm/ozzo-dms && npx vitest run lib/portal/rights.test.ts
```

Expected: FAIL — `Failed to resolve import "./rights"`.

- [ ] **Step 3: Write it**

Create `ozzo-dms/lib/portal/rights.ts`:

```ts
/**
 * The eight DMS rights, as the portal sees them.
 *
 * NOTHING is granted by default. The app and the database deploy separately, so
 * a portal running against a database without the 2026-11-30 block gets no
 * `rights` key — and a missing right must hide a button, never reveal one. The
 * database refuses the write either way (migration 20261130130000); this only
 * decides whether the distributor is shown a button that cannot work.
 */
export const RIGHT_KEYS = [
  "place_order",
  "add_shop",
  "approve_orders",
  "dispatch_goods",
  "mark_in_transit",
  "mark_delivered",
  "record_payment",
  "view_reports",
] as const;

export type RightKey = (typeof RIGHT_KEYS)[number];
export type PortalRights = Record<RightKey, boolean>;

export const NO_RIGHTS: PortalRights = Object.fromEntries(
  RIGHT_KEYS.map((k) => [k, false]),
) as PortalRights;

export function readRights(raw: unknown): PortalRights {
  if (!raw || typeof raw !== "object") return NO_RIGHTS;
  const bag = raw as Record<string, unknown>;
  return Object.fromEntries(
    RIGHT_KEYS.map((k) => [k, bag[k] === true]),
  ) as PortalRights;
}
```

- [ ] **Step 4: Run it and watch it pass**

```bash
cd /c/Wacrm/ozzo-dms && npx vitest run lib/portal/rights.test.ts
```

Expected: PASS, 3 tests.

- [ ] **Step 5: Wire it into `portalMe`**

In `ozzo-dms/lib/portal/types.ts`, add `rights: PortalRights;` to `PortalMe`. In `ozzo-dms/lib/portal/api.ts`, inside `portalMe`, pass the RPC's payload through `readRights(data.rights)` before returning, so every screen gets a complete object whatever the database answered.

- [ ] **Step 6: Typecheck and run the whole suite**

```bash
cd /c/Wacrm/ozzo-dms && npx tsc --noEmit && npx vitest run
```

Expected: typecheck clean; every existing test still passes, **including `app/portal-screens.test.ts` and `lib/supabase/no-privileged-key.test.ts`**.

- [ ] **Step 7: Commit**

```bash
cd /c/Wacrm/ozzo-dms
git add lib/portal/rights.ts lib/portal/rights.test.ts lib/portal/types.ts lib/portal/api.ts
git commit -m "A right the database has not heard of yet must hide a button, not reveal one

portal_me now carries eight booleans and readRights() normalises them. The app and
the database deploy separately, so a portal served against a database without the
2026-11-30 block gets no rights key at all — Object.fromEntries over RIGHT_KEYS
makes that case grant nothing rather than everything.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 4: the two Dispatch role permissions

**Files:**
- Modify: `src/lib/auth/permissions-registry.ts:91-100` (the `DISPATCH` block)
- Modify: `src/lib/auth/permission-groups.ts:124-136` (the Dispatch category)
- Create: `supabase/migrations/20261130140000_dispatch_marking_permissions.sql`
- Create: `src/lib/auth/dispatch-marking-permissions.test.ts`
- Modify: `supabase/tests/89_dms_rights.sql` (append X40–X43)

**Interfaces:**
- Consumes: `has_permission(p_user_id uuid, p_account_id uuid, p_key text)`, unchanged — it already answers any key present in `employee_roles.permissions`, so no SQL function needs editing
- Produces: `PERMISSIONS.DISPATCH.MARK_IN_TRANSIT = 'mark_dispatch_in_transit'` and `PERMISSIONS.DISPATCH.MARK_DELIVERED = 'mark_dispatch_delivered'`, both offered in Roles → Dispatch. **Phase 2 consumes these; nothing in Phase 1 reads them.** They are added now so an admin can build a Delivery Boy role before the feature lands.

**No mobile change in this phase.** `wacrm-mobile` has no central permission registry — it calls `hasPermission('create_dispatch')` with raw strings (`src/components/dispatches/DispatchFormScreen.tsx:75`). The two keys become meaningful on mobile in Phase 2, when the buttons exist.

- [ ] **Step 1: Write the failing test**

Create `src/lib/auth/dispatch-marking-permissions.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { PERMISSIONS } from './permissions-registry'
import { PERMISSION_GROUPS } from './permission-groups'

describe('the two delivery-marking permissions', () => {
  it('are registered', () => {
    expect(PERMISSIONS.DISPATCH.MARK_IN_TRANSIT).toBe('mark_dispatch_in_transit')
    expect(PERMISSIONS.DISPATCH.MARK_DELIVERED).toBe('mark_dispatch_delivered')
  })

  it('are offered in Roles, under Dispatch', () => {
    const dispatch = PERMISSION_GROUPS.find((g) => g.category === 'Dispatch')
    const ids = dispatch!.permissions.map((p) => p.id)
    expect(ids).toContain('mark_dispatch_in_transit')
    expect(ids).toContain('mark_dispatch_delivered')
  })

  // has_permission satisfies a key from `<verb>_*` — split_part(key,'_',1)||'_*'.
  // These two are the only `mark_*` keys, so that family means "all marking
  // rights" and nothing else. A DMS right must never share a spelling with one
  // of these: the two namespaces are read by different functions and a shared
  // string is a grep that lies.
  it('do not collide with a DMS portal right', async () => {
    const { RIGHT_KEYS } = await import('@/lib/dms/rights')
    const roleKeys = PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => p.id))
    for (const dmsKey of RIGHT_KEYS) {
      expect(roleKeys).not.toContain(dmsKey)
    }
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd /c/Wacrm/wacrm-web && npx vitest run src/lib/auth/dispatch-marking-permissions.test.ts
```

Expected: FAIL — `MARK_IN_TRANSIT` is undefined. The third test also fails until Task 5 creates `src/lib/dms/rights.ts`; **do Task 5 Step 1 first if you are running tasks out of order**, or accept this one test failing until then and re-run it at the end of Task 5.

- [ ] **Step 3: Add the keys**

In `src/lib/auth/permissions-registry.ts`, inside `DISPATCH`:

```ts
  DISPATCH: {
    VIEW: 'view_dispatch',
    CREATE: 'create_dispatch',
    EDIT: 'edit_dispatch',
    DELETE: 'delete_dispatch',
    IMPORT: 'import_dispatch',
    EXPORT: 'export_dispatch',
    SHARE: 'share_dispatch',                    // share dispatch details (future)
    TRANSPORT_COMPULSORY: 'transport_compulsory', // field rule: require transport details
    // Delivery, 2026-11-30. On the LOAD, not on the order — spec §4.1. A delivery
    // boy holds MARK_DELIVERED and view_dispatch and nothing else.
    MARK_IN_TRANSIT: 'mark_dispatch_in_transit',
    MARK_DELIVERED: 'mark_dispatch_delivered',
  },
```

In `src/lib/auth/permission-groups.ts`, at the end of the Dispatch category's `permissions` array:

```ts
      { id: PERMISSIONS.DISPATCH.MARK_IN_TRANSIT, label: "Mark Dispatch In Transit" },
      { id: PERMISSIONS.DISPATCH.MARK_DELIVERED, label: "Mark Dispatch Delivered",
        hint: "A delivery boy needs this and View Dispatches, nothing more." },
```

- [ ] **Step 4: Run it and watch it pass**

```bash
cd /c/Wacrm/wacrm-web && npx vitest run src/lib/auth/dispatch-marking-permissions.test.ts
```

Expected: PASS (the collision test needs Task 5 Step 1).

- [ ] **Step 5: Write the backfill scenarios**

Append to `supabase/tests/89_dms_rights.sql`. Use the roles `50_rights_and_many_holders.sql` already creates; read that file for their ids rather than inventing any.

```sql
-- ============================================================
-- X40-X43 — the two delivery keys, and the role backfill.
-- ============================================================
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A, false);

SELECT qa('X40 a role that could already dispatch can now mark delivery',
  (SELECT bool_and((permissions ->> 'mark_dispatch_delivered') = 'true'
               AND (permissions ->> 'mark_dispatch_in_transit') = 'true')
     FROM public.employee_roles
    WHERE coalesce((permissions ->> 'create_dispatch')::boolean, false)),
  'whoever sends the goods may say they arrived');

SELECT qa('X41 a role that could NOT dispatch was not given the keys',
  NOT EXISTS (
    SELECT 1 FROM public.employee_roles
     WHERE coalesce((permissions ->> 'create_dispatch')::boolean, false) = false
       AND (permissions ->> 'mark_dispatch_delivered') = 'true'),
  'the backfill grants from create_dispatch and from nothing else');

SELECT qa('X42 the backfill MERGED rather than replaced',
  NOT EXISTS (
    SELECT 1 FROM public.employee_roles
     WHERE (permissions ->> 'mark_dispatch_delivered') = 'true'
       AND (permissions ->> 'create_dispatch') IS DISTINCT FROM 'true'),
  'holding create_dispatch is the ONLY way to have been given the new key, so a '
  'role that has the key without it means `=` replaced the object instead of `||`');
```

- [ ] **Step 6: Run them and watch them fail**

```bash
cd /c/Wacrm/wacrm-web && PGPORT=54411 bash scripts/run-db-scenarios-only.sh
```

Expected: X40 and X42 **FAIL** (the keys are on no role yet). X41 passes already — it is the guard against a backfill that is too generous, and it is the one that must still pass after step 7.

- [ ] **Step 7: Write the migration**

Create `supabase/migrations/20261130140000_dispatch_marking_permissions.sql`:

```sql
-- ============================================================
-- Two role permissions for delivery: In Transit and Delivered.
--
-- Spec §4.6. They sit in the DISPATCH family because delivery is a property of
-- the LOAD, not of the order — §4.1.
--
-- has_permission needs no edit at all: it already answers any key found in
-- employee_roles.permissions, so a key exists the moment the Roles screen can
-- tick it. This file is only the backfill.
--
-- WHY A BACKFILL FOR A FEATURE THAT DOES NOT EXIST YET. Nobody loses an ability
-- here — nothing reads these keys until Phase 2. It is so that an admin whose
-- team already dispatches does not have to go round every role ticking two new
-- boxes on the day the buttons appear. Owners and admins are unaffected either
-- way: has_permission short-circuits on account_role IN ('owner','admin').
--
-- THE FIVE QUESTIONS: no column, no FK, no trigger, no policy, no function. One
-- UPDATE over employee_roles. `permissions || '{...}'` MERGES — it adds the two
-- keys and leaves every existing one alone (scenario X42 measures exactly that,
-- because `=` instead of `||` would silently strip a role bare). No existing row
-- can fail anything. A tenant with no roles holding create_dispatch is untouched.
--
-- ONE ROW PER ROLE, and no `FROM` clause. The Route-rights backfill
-- (20261105130000 §3) used `UPDATE ... FROM` with a source that matched one role
-- twice, and PostgreSQL applied only one of the matches — a right silently lost
-- by the migration written to preserve rights. There is nothing to match here.
-- ============================================================

begin;

UPDATE public.employee_roles
   SET permissions = permissions || jsonb_build_object(
         'mark_dispatch_in_transit', true,
         'mark_dispatch_delivered',  true)
 WHERE coalesce((permissions ->> 'create_dispatch')::boolean, false);

commit;
```

- [ ] **Step 8: Apply, run, and mutation-check**

```bash
cd /c/Wacrm/wacrm-web
/c/Wacrm/tools/pgsql/bin/psql -p 54411 -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -f supabase/migrations/20261130140000_dispatch_marking_permissions.sql
PGPORT=54411 bash scripts/run-db-scenarios-only.sh
```

Expected: X40–X42 pass, everything else unchanged.

Then mutation-check the merge: change `permissions || jsonb_build_object(...)` to `jsonb_build_object(...)` (replace instead of merge), re-apply to a **fresh** cluster via `run-db-tests.sh`, and confirm **X42 fails and `50_rights_and_many_holders` fails loudly**. Put it back. This is the mutation worth paying twelve minutes for: `=` instead of `||` strips every other right off every dispatching role, and nothing else in the suite is watching that column.

- [ ] **Step 9: Commit**

```bash
cd /c/Wacrm/wacrm-web
git add src/lib/auth/permissions-registry.ts src/lib/auth/permission-groups.ts src/lib/auth/dispatch-marking-permissions.test.ts supabase/migrations/20261130140000_dispatch_marking_permissions.sql supabase/tests/89_dms_rights.sql
git commit -m "Two Dispatch rights so a delivery boy can hold one and nothing else

mark_dispatch_in_transit and mark_dispatch_delivered, in the DISPATCH family
because delivery is a property of the load and not of the order. has_permission
needed no edit — it already answers any key present in employee_roles.permissions.

The backfill grants both to every role that already holds create_dispatch, and X41
is the guard that it grants them from nothing else. X42 exists because `=` instead
of `||` would have stripped every other right off those roles and nothing else in
the suite reads that column.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 5: the checkbox block under *Provide DMS Access*

**Files:**
- Create: `src/lib/dms/rights.ts`
- Create: `src/components/contacts/dms-rights-block.tsx`
- Create: `src/components/contacts/dms-rights-block.test.tsx`
- Modify: `src/app/api/portal-access/route.ts` (add a `PUT` handler and `planRightsUpdate`; add the creation defaults)
- Modify: `src/app/api/portal-access/route.test.ts` (append the `planRightsUpdate` cases)
- Modify: `src/components/contacts/portal-access-block.tsx` (render the block; new `dmsRights` prop)
- Modify: `src/components/contacts/contact-form.tsx:1088`, `src/app/(dashboard)/contacts/[id]/page.tsx:544`

**Interfaces:**
- Consumes: `contacts.dms_rights` (Task 1), which arrives already — both screens load the contact with `.select("*")`
- Produces:

```ts
export const DMS_RIGHTS: { key: DmsRightKey; label: string; hint?: string }[]
export type DmsRightKey =
  | 'place_order' | 'add_shop' | 'approve_orders' | 'dispatch_goods'
  | 'mark_in_transit' | 'mark_delivered' | 'record_payment' | 'view_reports'
export const RIGHT_KEYS: readonly DmsRightKey[]
export const NEW_LOGIN_DEFAULTS: Record<DmsRightKey, boolean>
export function readDmsRights(raw: unknown): Record<DmsRightKey, boolean>
```

and `PUT /api/portal-access` taking `{ contact_id: string, rights: Record<string, boolean> }`, admin-only, returning `{ ok: true }`.

**`PUT` on the existing route, not a new route.** `src/app/api/portal-access/route.ts` already exports `POST`, `PATCH` and `DELETE`; `PUT` is free. That file already has the admin gate (`requireRole` from `@/lib/auth/account`), the service-role client (`admin()`, a module-local factory over `serviceRoleKey()` at line 123), `loadOwnContact` for the tenancy check and `toErrorResponse`. A separate route would have had to duplicate the service-role factory — six lines of credential handling copied for no gain. `PATCH` keeps meaning "reset the password", untouched.

- [ ] **Step 1: Write the failing test for the shared list**

Create `src/lib/dms/rights.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { DMS_RIGHTS, RIGHT_KEYS, NEW_LOGIN_DEFAULTS, readDmsRights } from './rights'

describe('the eight DMS rights', () => {
  it('is eight keys, in the spec order', () => {
    expect(RIGHT_KEYS).toEqual([
      'place_order', 'add_shop', 'approve_orders', 'dispatch_goods',
      'mark_in_transit', 'mark_delivered', 'record_payment', 'view_reports',
    ])
  })

  it('labels every key exactly once', () => {
    expect(DMS_RIGHTS.map((r) => r.key)).toEqual([...RIGHT_KEYS])
    expect(DMS_RIGHTS.every((r) => r.label.length > 0)).toBe(true)
  })

  // A NEW login is not a new distributor the company has decided to trust. The
  // three safe ones only; the migration's all-true backfill is for logins that
  // already existed and could already do these things.
  it('defaults a new login to the three safe rights', () => {
    expect(NEW_LOGIN_DEFAULTS).toEqual({
      place_order: true, add_shop: true, view_reports: true,
      approve_orders: false, dispatch_goods: false,
      mark_in_transit: false, mark_delivered: false, record_payment: false,
    })
  })

  it('reads an unknown shape as nothing granted', () => {
    expect(readDmsRights(null).place_order).toBe(false)
    expect(readDmsRights({ place_order: 'yes' }).place_order).toBe(false)
    expect(readDmsRights({ place_order: true }).place_order).toBe(true)
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd /c/Wacrm/wacrm-web && npx vitest run src/lib/dms/rights.test.ts
```

Expected: FAIL — `Failed to resolve import './rights'`.

- [ ] **Step 3: Write `src/lib/dms/rights.ts`**

```ts
/**
 * The eight per-distributor DMS rights — one source for the customer screen, the
 * API route that saves them and the tests that pin them.
 *
 * Spec §4.5. NONE of these strings may repeat a role-permission key from
 * src/lib/auth/permissions-registry.ts: the two namespaces are read by different
 * functions (portal_right vs has_permission) and a shared spelling is a grep
 * that lies. `dispatch_goods` is deliberately not `create_dispatch`.
 * src/lib/auth/dispatch-marking-permissions.test.ts pins the separation.
 */
export const DMS_RIGHTS = [
  { key: 'place_order', label: 'Place order to the company' },
  {
    key: 'add_shop',
    label: 'Add a shop',
    hint: 'Only works while Settings → DMS has customer creation switched on for the whole company.',
  },
  { key: 'approve_orders', label: 'Approve or reject sales orders' },
  { key: 'dispatch_goods', label: 'Create dispatch' },
  { key: 'mark_in_transit', label: 'Mark In Transit' },
  { key: 'mark_delivered', label: 'Mark Delivered' },
  { key: 'record_payment', label: 'Record payment' },
  { key: 'view_reports', label: 'See reports' },
] as const

export type DmsRightKey = (typeof DMS_RIGHTS)[number]['key']
export type DmsRights = Record<DmsRightKey, boolean>

export const RIGHT_KEYS = DMS_RIGHTS.map((r) => r.key) as readonly DmsRightKey[]

/**
 * What a login created from today onwards starts with.
 *
 * NOT all eight. The migration's all-true backfill exists because the existing
 * logins could already order, dispatch and take payments before any right stood
 * in front of them; a login created tomorrow has no such history to preserve.
 */
export const NEW_LOGIN_DEFAULTS: DmsRights = {
  place_order: true,
  add_shop: true,
  view_reports: true,
  approve_orders: false,
  dispatch_goods: false,
  mark_in_transit: false,
  mark_delivered: false,
  record_payment: false,
}

export function readDmsRights(raw: unknown): DmsRights {
  const bag = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return Object.fromEntries(RIGHT_KEYS.map((k) => [k, bag[k] === true])) as DmsRights
}
```

- [ ] **Step 4: Run it and watch it pass**

```bash
cd /c/Wacrm/wacrm-web && npx vitest run src/lib/dms/rights.test.ts src/lib/auth/dispatch-marking-permissions.test.ts
```

Expected: both files PASS — including the collision test from Task 4 Step 1, which needed this file.

- [ ] **Step 5: Write the failing test for the route**

Append to the existing `src/app/api/portal-access/route.test.ts`, which already imports from `./route` and tests `planPortalGrant` the same pure-function way:

```ts
import { describe, expect, it } from 'vitest'
import { planRightsUpdate } from './route'

describe('planRightsUpdate', () => {
  it('keeps only the eight known keys', () => {
    const out = planRightsUpdate({ place_order: true, is_superadmin: true })
    expect(out).not.toHaveProperty('is_superadmin')
    expect(Object.keys(out).sort()).toHaveLength(8)
  })

  it('coerces anything that is not true to false', () => {
    expect(planRightsUpdate({ place_order: 'yes' }).place_order).toBe(false)
  })

  it('refuses a body that is not an object', () => {
    expect(() => planRightsUpdate(null)).toThrow()
  })
})
```

- [ ] **Step 6: Run it and watch it fail**

```bash
cd /c/Wacrm/wacrm-web && npx vitest run src/app/api/portal-access/route.test.ts
```

Expected: the three new cases FAIL with `planRightsUpdate is not a function`, and **every case already in that file passes** — it tests `planPortalGrant` and the handler shapes, none of which this task touches.

- [ ] **Step 7: Write the handler**

Add to `src/app/api/portal-access/route.ts`. Its imports already cover everything needed — `requireRole` and `toErrorResponse` from `@/lib/auth/account` (line 3) — so add only `import { RIGHT_KEYS, NEW_LOGIN_DEFAULTS, type DmsRights } from '@/lib/dms/rights'`.

```ts
/**
 * Exported for its test: a browser may send anything, and `dms_rights` is a jsonb
 * column, so an unfiltered body would be stored verbatim. Only the eight keys
 * survive, and only the boolean `true` counts as granted — the same rule
 * portal_right() applies on the way out.
 */
export function planRightsUpdate(raw: unknown): DmsRights {
  if (!raw || typeof raw !== 'object') throw new Error('rights must be an object')
  const bag = raw as Record<string, unknown>
  return Object.fromEntries(
    RIGHT_KEYS.map((k) => [k, bag[k] === true]),
  ) as DmsRights
}

export async function PUT(req: NextRequest) {
  try {
    const body = await req.json()
    const rights = planRightsUpdate(body?.rights)
    const ctx = await requireRole('admin')
    const sb = admin()

    // loadOwnContact already refuses a contact in another account and words the
    // refusal for an admin — reuse it rather than trusting the .eq below alone.
    const contact = await loadOwnContact(sb, body?.contact_id, ctx.accountId)

    const { error } = await sb
      .from('contacts')
      .update({ dms_rights: rights })
      .eq('id', contact.id)
      // Tenancy is NOT left to RLS: this is a service-role client, which bypasses it.
      .eq('account_id', ctx.accountId)

    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return toErrorResponse(e)
  }
}
```

`admin()` and `loadOwnContact` are module-local in that file (lines 123 and ~150) and need no import.

- [ ] **Step 8: Also write the defaults on creation**

In `src/app/api/portal-access/route.ts`, in the `POST` handler, add `dms_rights: NEW_LOGIN_DEFAULTS` to the **same `.update()` that already sets `portal_access: true`** (around line 269). One statement, so a new login can never exist with access on and no rights — which would lock a brand-new distributor out of ordering.

- [ ] **Step 9: Run both route tests and watch them pass**

```bash
cd /c/Wacrm/wacrm-web && npx vitest run src/app/api/portal-access
```

Expected: the new file passes and **every existing `portal-access` test still passes** — `route.test.ts` and `route.handlers.test.ts` both assert the shape of that POST update.

- [ ] **Step 10: Write the failing component test**

Create `src/components/contacts/dms-rights-block.test.tsx`, following `src/components/contacts/portal-access-block.test.tsx` for the render helpers:

```tsx
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { DmsRightsBlock } from './dms-rights-block'

describe('DmsRightsBlock', () => {
  it('draws a checkbox for each of the eight rights', () => {
    render(<DmsRightsBlock contactId="c1" rights={{}} onChanged={() => {}} />)
    expect(screen.getAllByRole('checkbox')).toHaveLength(8)
  })

  it('ticks the ones that are granted', () => {
    render(
      <DmsRightsBlock contactId="c1" rights={{ dispatch_goods: true }} onChanged={() => {}} />,
    )
    expect(screen.getByRole('checkbox', { name: /create dispatch/i })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: /record payment/i })).not.toBeChecked()
  })

  // The block sits inside the customer <form>. Enter in it must not submit the
  // customer, and a checkbox must not either — the same trap portal-access-block
  // guards with its noSubmit handler.
  it('does not submit the surrounding form', () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault())
    render(
      <form onSubmit={onSubmit}>
        <DmsRightsBlock contactId="c1" rights={{}} onChanged={() => {}} />
      </form>,
    )
    screen.getByRole('checkbox', { name: /place order/i }).click()
    expect(onSubmit).not.toHaveBeenCalled()
  })
})
```

- [ ] **Step 11: Run it and watch it fail**

```bash
cd /c/Wacrm/wacrm-web && npx vitest run src/components/contacts/dms-rights-block.test.tsx
```

Expected: FAIL — module not found.

- [ ] **Step 12: Write the block**

Create `src/components/contacts/dms-rights-block.tsx`. Its own file because `portal-access-block.tsx` is already 451 lines with one responsibility; saving rights is a second one.

```tsx
'use client';

/**
 * The eight per-distributor DMS rights, under the Provide DMS Access toggle.
 *
 * Founder, 2026-11-30: "i think you can place it where admin have the toggle
 * button of Provide DMS Access." Spec §4.5.
 *
 * Each tick saves on its own — there is no Save button, because this block lives
 * inside the customer form and an admin who ticks a box and then presses Escape
 * must not be left believing it saved. Buttons are disabled while in flight.
 */

import { useState } from 'react';
import { toast } from 'sonner';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { DMS_RIGHTS, readDmsRights, type DmsRightKey } from '@/lib/dms/rights';

export interface DmsRightsBlockProps {
  contactId: string;
  /** contacts.dms_rights, straight from the row. Any shape is tolerated. */
  rights: unknown;
  /** The page's full reload, never a local setState — see PortalAccessBlock. */
  onChanged: () => void;
}

export function DmsRightsBlock({ contactId, rights, onChanged }: DmsRightsBlockProps) {
  const [value, setValue] = useState(() => readDmsRights(rights));
  const [busy, setBusy] = useState(false);

  async function toggle(key: DmsRightKey, on: boolean) {
    if (busy) return;
    const next = { ...value, [key]: on };
    setValue(next);          // optimistic: a checkbox that lags feels broken
    setBusy(true);
    try {
      const res = await fetch('/api/portal-access', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contact_id: contactId, rights: next }),
      });
      const body = await res.json();
      if (!res.ok) {
        setValue(value);     // put the tick back where it was
        toast.error(body.error ?? 'Could not save the rights.');
        return;
      }
      onChanged();
    } catch {
      setValue(value);
      toast.error('Could not reach the server. Nothing was changed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="space-y-2 border-t border-border pt-3"
      data-testid="dms-rights-block"
      // This block sits inside the customer <form>: a checkbox must not submit it.
      onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
    >
      <p className="text-caption font-medium text-foreground">What this distributor may do</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {DMS_RIGHTS.map((r) => (
          <div key={r.key} className="flex items-start gap-2">
            <Checkbox
              id={`dms-right-${r.key}`}
              checked={value[r.key]}
              disabled={busy}
              onCheckedChange={(on: boolean) => void toggle(r.key, on === true)}
            />
            <div className="min-w-0">
              <Label htmlFor={`dms-right-${r.key}`} className="text-caption font-normal">
                {r.label}
              </Label>
              {r.hint ? (
                <p className="text-caption text-muted-foreground">{r.hint}</p>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
```

- [ ] **Step 13: Render it, and pass the column through**

In `src/components/contacts/portal-access-block.tsx`: add `dmsRights?: unknown;` to `PortalAccessBlockProps`, and render the block inside the existing `<section>` **only when `contactId && active`** — rights for a customer with no login are a promise the portal cannot keep, and the block would have nothing to save against.

In `src/components/contacts/contact-form.tsx:1088` and `src/app/(dashboard)/contacts/[id]/page.tsx:544`, add `dmsRights={contact?.dms_rights}` beside the `portalAccess` prop they already pass. Both screens load the contact with `.select("*")`, so the column is already in hand.

- [ ] **Step 14: Run the component tests and watch them pass**

```bash
cd /c/Wacrm/wacrm-web && npx vitest run src/components/contacts
```

Expected: the new file passes and **`portal-access-block.test.tsx` still passes** — it renders that component with no `dmsRights` prop at all, which is exactly the "database block not pasted yet" case.

- [ ] **Step 15: Commit**

```bash
cd /c/Wacrm/wacrm-web
git add src/lib/dms/rights.ts src/lib/dms/rights.test.ts src/components/contacts/dms-rights-block.tsx src/components/contacts/dms-rights-block.test.tsx src/components/contacts/portal-access-block.tsx src/components/contacts/contact-form.tsx "src/app/(dashboard)/contacts/[id]/page.tsx" src/app/api/portal-access/route.ts src/app/api/portal-access/route.test.ts
git commit -m "Eight checkboxes under Provide DMS Access, saved one tick at a time

A new route rather than a method on /api/portal-access, because PATCH there
already means reset the password and requires one in its body.

planRightsUpdate keeps only the eight known keys and only the boolean true: the
body reaches a jsonb column, so an unfiltered one would be stored verbatim. Each
tick saves on its own and rolls back on failure — the block lives inside the
customer form, and an admin who ticks a box then presses Escape must not be left
believing it saved.

A new login gets three rights, not eight. The migration's all-true backfill was
for logins that could already do these things before a right stood in front of
them; a login created tomorrow has no such history.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 6: the portal stops offering what it cannot do

**Files:**
- Modify: `ozzo-dms/components/layout/portal-sidebar.tsx:45-58`
- Modify: `ozzo-dms/app/(portal)/purchase-orders/page.tsx`, `sales-orders/page.tsx` (the place-order button), `payments/page.tsx` (the record-payment button), `dispatches/page.tsx` and `pending-dispatch/page.tsx` (the dispatch buttons), `customers/page.tsx` (add a shop)
- Modify: `ozzo-dms/app/portal-screens.test.ts`

**Interfaces:**
- Consumes: `PortalMe.rights` from Task 3 — every one of these pages already calls `portalMe()`
- Produces: nothing. This is presentation only; the database already refuses the write (Task 2).

**What this task is and is not.** The right is enforced in the database. This only stops the portal **offering** a button whose click would come back refused. Do not move any check out of SQL into a screen.

- [ ] **Step 1: Write the failing test**

In `ozzo-dms/app/portal-screens.test.ts`, add a scan asserting that each write entry point reads a right. Follow the file's existing `codeOf()` helper, which strips comments first — a scan that reads prose gets quietened by deleting a comment.

```ts
it("every write screen consults a right before it draws its button", () => {
  const needs: Record<string, string> = {
    "app/(portal)/customers/page.tsx": "add_shop",
    "app/(portal)/payments/page.tsx": "record_payment",
    "app/(portal)/dispatches/page.tsx": "dispatch_goods",
    "app/(portal)/pending-dispatch/page.tsx": "dispatch_goods",
    "components/layout/portal-sidebar.tsx": "view_reports",
  };
  for (const [file, right] of Object.entries(needs)) {
    expect(codeOf(file), `${file} must gate on ${right}`).toContain(right);
  }
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd /c/Wacrm/ozzo-dms && npx vitest run app/portal-screens.test.ts
```

Expected: FAIL, naming the first file that does not mention its right.

- [ ] **Step 3: Gate each button**

- **Sidebar:** filter `NAV` so `/reports` is dropped unless `me.rights.view_reports`. The sidebar is a client component — pass the rights down from the shell, which already has `me`, rather than calling `portalMe()` a second time. `portal-screens.test.ts` pins that Announcements and Activity are **absent** from `NAV`; keep them absent.
- **Customers:** the add-a-shop button already hangs off `portalCanCreateCustomer()`, and Task 2 folded `add_shop` into that function — so this screen needs no new condition, only the `add_shop` mention the scan asks for, in the comment-stripped code. Read the right from `me.rights.add_shop` for the button and leave the server check where it is.
- **Payments:** hide *Record payment* unless `me.rights.record_payment`.
- **Dispatch and Pending Dispatch:** hide the dispatch buttons unless `me.rights.dispatch_goods`.
- **Sales orders / purchase orders:** hide *New order* unless `me.rights.place_order`.

Each screen already awaits `portalMe()`; use that object. Do not add a round trip. The shape, on `app/(portal)/payments/page.tsx`, where `me` is already in hand:

```tsx
        actions={
          <>
            <ExportButton … />
            {me.rights.record_payment ? (
              <Button size="lg" nativeButton={false} render={<Link href="/payments/new" />}>
                Record payment
              </Button>
            ) : null}
          </>
        }
```

And in the sidebar, which is a client component — the rights come down as a prop from the shell that already has `me`, never from a second `portalMe()` call:

```tsx
const NAV_FOR = (rights: PortalRights) =>
  NAV.filter((n) => (n.href === "/reports" ? rights.view_reports : true));
```

- [ ] **Step 4: Run the whole portal suite**

```bash
cd /c/Wacrm/ozzo-dms && npx tsc --noEmit && npx vitest run
```

Expected: everything passes, **`design-system-parity.test.ts` included** — the sidebar's measurements are pinned there and a filtered `NAV` must not change them.

- [ ] **Step 5: Mutation-check the scan**

Delete the `view_reports` condition from the sidebar. Expected: the new test **fails by name**. Put it back. A scan that cannot fail is the trap this very file hit twice (`dms-portal-app-built`).

- [ ] **Step 6: Commit**

```bash
cd /c/Wacrm/ozzo-dms
git add app components
git commit -m "A button that comes back refused is worse than no button

The sidebar drops Reports, and the add-shop, record-payment, dispatch and
new-order buttons go, when the distributor does not hold the right. Every one of
these pages already awaits portalMe(), so nothing gains a round trip.

The right is still enforced in the database — migration 20261130130000. This only
stops the portal offering a click it knows will fail. portal-screens.test.ts scans
for it over comment-stripped code, and the scan was checked by deleting the
sidebar's condition and watching it fail by name.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 7: the three documents the founder pastes

**Files:**
- Create: `docs/RUN-THIS-SQL-dms-phase-1-rights.md`
- Create: `docs/RUN-THIS-SQL-dms-phase-1-gates.md`
- Create: `docs/RUN-THIS-SQL-dms-phase-1-dispatch-permissions.md`

**Interfaces:**
- Consumes: the three migrations from Tasks 1, 2 and 4
- Produces: three paste-ready documents, **in that order** — 2 calls the function 1 creates.

- [ ] **Step 1: Write the three documents**

Follow `docs/RUN-THIS-SQL-dms-plan-6-dispatch.md` for the shape: a short plain-English explanation of what the block does and what he will see afterwards, then one fenced `sql` block holding the migration **verbatim**.

- [ ] **Step 2: Prove each is byte-identical to its migration**

For each pair, extract the fenced block and diff it:

```bash
cd /c/Wacrm/wacrm-web
for n in rights gates dispatch-permissions; do
  case $n in
    rights) m=20261130120000_dms_rights.sql ;;
    gates) m=20261130130000_dms_rights_gates.sql ;;
    dispatch-permissions) m=20261130140000_dispatch_marking_permissions.sql ;;
  esac
  awk '/^```sql$/{f=1;next} /^```$/{f=0} f' "docs/RUN-THIS-SQL-dms-phase-1-$n.md" > /tmp/block.sql
  echo "== $n"; diff -u "supabase/migrations/$m" /tmp/block.sql && echo "identical"
done
```

Expected: `identical` three times. A document that has drifted from its migration is how production and the repo stop agreeing.

- [ ] **Step 3: Run the five gates**

```bash
cd /c/Wacrm/wacrm-web && npx tsc --noEmit && npx vitest run && npm run lint:ui
cd /c/Wacrm/ozzo-dms && npx tsc --noEmit && npx vitest run
cd /c/Wacrm/wacrm-web && PGPORT=54411 bash scripts/run-db-tests.sh
```

Expected: typecheck clean in both repos, every test passing, and the DB suite reporting **0 failures with no truncation** and a scenario count higher than the 660 Plan 6 left. ~46 migration errors in the full DB run are expected noise.

- [ ] **Step 4: Commit**

```bash
cd /c/Wacrm/wacrm-web
git add docs/RUN-THIS-SQL-dms-phase-1-rights.md docs/RUN-THIS-SQL-dms-phase-1-gates.md docs/RUN-THIS-SQL-dms-phase-1-dispatch-permissions.md
git commit -m "Three blocks to paste, in order, each diff-verified against its migration

The gates block calls portal_right(), which the rights block creates, so the order
is load-bearing and each document says so at the top. Every fenced block was
extracted and diffed against its migration file: identical, three times.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

- [ ] **Step 5: Hand over, do not deploy**

Nothing is pushed and nothing is pasted. Report to the founder: the three documents in order, what each does, and what he should see on the customer screen and in Roles → Dispatch afterwards. He pastes them; then he clicks it through before anything reaches `main`.

---

## Verification checklist for the whole phase

- [ ] Every existing portal login holds all eight rights (X1, X2)
- [ ] A contact with no login was not touched (X3)
- [ ] Each of the ten gated functions refuses without its right **and works with it** (X20–X28 and their `b` halves)
- [ ] `add_shop` needs the company switch **and** the contact right, in both directions (X30, X31)
- [ ] Every role that held `create_dispatch` holds both new keys, and no other role does (X40, X41)
- [ ] The backfill **merged** rather than replaced (X42)
- [ ] A missing `rights` key grants nothing, in the portal and in the admin block (`rights.test.ts`, `portal-access-block.test.tsx`)
- [ ] No DMS right shares a spelling with a role permission (`dispatch-marking-permissions.test.ts`)
- [ ] The portal's three safety tests are still green: no privileged key, no direct table reads, design-system parity
- [ ] `71`, `72`, `74`, `76` and `77` all still pass — they exercise the gated functions as a fully-righted distributor
- [ ] Four mutations were seen to fail: the contact backfill scoped to nothing, a gate asking for the wrong key, a gate inverted, and the role backfill replacing instead of merging
