# Feature Specification: Target Management v1

**Status:** Confirmed
**Module:** SFA (Sales Force Automation)
**Date:** 2026-12-18

> **Relationship to `target-and-incentive-plan.md` (2026-11-02).** That document is the
> research and the long-range plan, and its §1 (how FMCG actually runs targets) still stands —
> read it. This spec is the **build spec for its Phase 1 (targets and achievement only)**,
> with four deliberate departures, each confirmed with the founder on 2026-12-18:
>
> 1. **Incentives are out of scope.** No schemes, slabs, payouts or approval in this spec.
>    The target schema below stays compatible so the plan's incentive tables drop in later.
> 2. **The plan's §1.1 and §6 are stale.** They say a target can only measure secondary sales
>    "until the DMS exists". Secondary Sales shipped on 2026-11-04, two days after that plan,
>    and `orders.classification` now holds `direct` / `primary` / `secondary` live. Primary
>    and secondary targets are both buildable now.
> 3. **Achievement rides the existing report registry** instead of the plan's eight bespoke
>    per-measure RPCs. Reasoning in §4.2.
> 4. **Manager roll-up is in v1**, gated on `module_settings.reporting_hierarchy`, where the
>    plan deferred it to v2.
>
> Its open question **#7 (is Targets inside the SFA plan or a paid add-on?) remains open** and
> is a pricing decision. This spec implements the plan's §4 proposal — SFA and CRM+SFA — which
> is one line in the surface-gate table if the founder moves it.

---

## 1. Feature Overview

- **Problem:** OZZO collects every number a sales target needs — order value, quantity,
  dispatched sales, secondary sales, visits, productive visits — and can report on all of
  them, but cannot state what any of them *should* have been. A rep has no idea whether they
  are ahead or behind until a manager tells them, and a manager has to work it out by hand
  from a report. The plan calls this "the single largest hole in the SFA line", and every FMCG
  prospect asks for it.
- **Business justification:** Target vs Achievement is the first screen an FMCG buyer looks
  for. It is also mostly a measurement and presentation layer over data already collected, not
  a new collection problem — which is why it is worth building before anything that needs new
  field input.
- **Target use case / industries:** FMCG distributors and any SFA tenant running a field sales
  team against monthly numbers; managers who need gap-to-target early enough to intervene.

---

## 2. Scope

**In scope**

- Fully customisable targets: any registry **measure** + any registry **filter**, so product,
  category, sub-category, order count, order amount, dispatched sales amount, secondary sales
  volume and amount, visits and productive visits are all expressible — as are combinations
  not listed here.
- **Monthly, quarterly and yearly** periods.
- Assignment to **individual employees**; plus **manager roll-up** when
  `reporting_hierarchy` is on.
- **Target vs Achievement on the mobile home screen**, read-only.
- A web **Targets** list, a **Set Targets** entry screen, and an **Achievement** view.
- A **Target vs Achievement report** registered in the existing report engine.
- Period **freeze**: once a period is closed, its achievement figures never move again.
- Org switch `module_settings.target`, **off by default**.

**Out of scope**

- Everything in the incentive half of `target-and-incentive-plan.md`: schemes, weighted
  multi-KPI scoring, slabs, thresholds, accelerators, payouts, approval, statements.
- Territory-, route- and distributor-owned targets (the plan's other owner types). v1 owns
  targets by **employee** only; a manager's own target is an employee target.
- Target import. The plan wants it ("nobody types 200 targets by hand") and it is right, but
  it is a descriptor in the Universal Import Framework and can follow immediately after.
- Mid-period target revision with audit. v1 edits in place and logs to the timeline.
- **Primary vs secondary visit targets — built but shipped dark.** See §10.

---

## 3. User Roles & Permissions

| Role | Can see | Can do | RLS / tenant implications |
|---|---|---|---|
| Owner / Admin | All targets and achievement | Create, edit, delete targets; set for anyone; close a period | Full access within `account_id` |
| Manager (`reporting_hierarchy` on) | Own target + targets and achievement of everyone beneath them; own roll-up | Nothing in v1 — read only | Scoped by the existing hierarchy helper, same as dashboards |
| Agent / field user | **Own targets only** | Nothing | `targets` readable only where `employee_id` is the caller's profile |
| Viewer | Nothing new | Nothing | — |

New permission keys in `lib/auth/permissions-registry.ts`: `view_targets`, `manage_targets`,
`view_team_targets`, `view_own_target`. `view_own_target` is granted to every field role by
default — it is the point of the module.

---

## 4. Data Model

### 4.1 Tables

```sql
-- ── A target ──────────────────────────────────────────────────────────────
-- One measure, one employee, one period. Everything else composes through the
-- filter payload, which is what makes "fully customised" real without a column
-- per target type.
create table if not exists public.targets (
  id            uuid primary key default gen_random_uuid(),
  account_id    uuid not null references accounts(id) on delete cascade,
  -- WHAT is measured. Both halves name rows that already exist in
  -- report_registry_measures — validated on write by target_validate_measure().
  report_module text not null,                  -- 'order' | 'sales' | 'visit'
  measure_key   text not null,                  -- e.g. 'item_net_amount'
  -- HOW it is narrowed. Keys must exist in report_registry_filters for this
  -- module. `user` and `date_range` are injected at read time and must NOT be
  -- stored here — storing them would let a target disagree with its own period.
  filters       jsonb not null default '{}'::jsonb,
  -- A human label for the dropdown the admin actually picked, so the UI can
  -- show "Category — Beverages (Value)" without re-deriving it.
  label         text not null,
  -- WHO. Employee-owned in v1 (see §2 Out of scope).
  employee_id   uuid not null references profiles(id) on delete cascade,
  -- WHEN. period_start/end are always the real boundaries of period_type, in
  -- the ACCOUNT's timezone, computed server-side — never typed.
  period_type   text not null check (period_type in ('month','quarter','year')),
  period_start  date not null,
  period_end    date not null,
  target_value  numeric(14,2) not null check (target_value > 0),
  notes         text,
  created_by    uuid references profiles(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (period_end >= period_start),
  -- One target per person per measure per narrowing per period. The filter
  -- payload is part of the key, so "Beverages" and "Snacks" can both be set
  -- for the same month without colliding.
  unique (account_id, employee_id, report_module, measure_key, period_start, period_type, filters)
);

create index if not exists targets_lookup_idx
  on public.targets (account_id, employee_id, period_start, period_end);
create index if not exists targets_period_idx
  on public.targets (account_id, period_type, period_start);

-- ── Achievement, frozen per period ────────────────────────────────────────
-- Recomputed on demand while the period is open; written once and never
-- recomputed after the period is closed. This is the plan's §1.4 rule 5, and
-- it is what stops a reviewed month from silently changing because somebody
-- edited an old order.
create table if not exists public.target_achievements (
  id              uuid primary key default gen_random_uuid(),
  account_id      uuid not null references accounts(id) on delete cascade,
  target_id       uuid not null references targets(id) on delete cascade,
  achieved_value  numeric(14,2) not null default 0,
  achievement_pct numeric(6,2)  not null default 0,
  computed_at     timestamptz not null default now(),
  -- Non-null = frozen. Never recomputed after this is set.
  frozen_at       timestamptz null,
  unique (target_id)
);
```

**Migration notes — the five questions, answered**

1. *Second FK between these tables?* `targets` has one FK each to `accounts` and `profiles`.
   `target_achievements` has one each to `accounts` and `targets`. **No table gains a second
   FK to a table it already references**, so no PostgREST embed becomes ambiguous. This is
   checked deliberately: the `orders.parent_contact_id` incident was exactly this.
2. *Does a touched column appear in a `.select()` string?* No existing column is altered. Grep
   both repos for `report_registry` before merging, because §4.3 **does** change registry rows.
3. *New trigger/policy/constraint on a written table?* All constraints are on new tables. One
   validation function (`target_validate_measure`) runs as a `BEFORE INSERT OR UPDATE` trigger
   on `targets` only. It needs a scenario test (§11).
4. *Can an existing row fail the new rule?* No — both tables start empty. §4.3's registry fix
   does touch existing rows; its own risk is covered there.
5. *What happens to a tenant who has not configured the feature?* **Nothing.**
   `module_settings.target` absent → false → no menu item, no mobile card, no queries.

**RLS** — account-scoped, following the dashboard scoping rule (hierarchy **and** plan):

- `SELECT` on `targets`: `account_id = current_account_id()` and (`view_targets`, or
  `employee_id` is the caller's own profile, or the caller is above them in the hierarchy and
  `reporting_hierarchy` is on).
- `INSERT`/`UPDATE`/`DELETE`: `manage_targets` only.
- `target_achievements` mirrors its parent target's visibility.
- `(select auth.uid())` initplan form, per `20260913120000_perf_rls_initplan_optimization.sql`.

### 4.2 Where achievement comes from — the architectural decision

**Achievement is computed by `execute_report`, the engine the reports already use.** Not by
new per-measure RPCs.

```ts
runReport(supabase, accountId, target.report_module,
          ['user'], [target.measure_key],
          { ...target.filters, user: [userId], date_range: { start_date, end_date } })
```

Why this and not the plan's eight bespoke RPCs:

- **The numbers cannot disagree.** A target screen that says ₹4.1 L against a report that says
  ₹4.3 L destroys trust in both. Same engine, same answer, always.
- **Every measure already exists**: `net_amount`, `order_count`, `product_quantity`,
  `base_quantity`, `item_net_amount`, `item_product_quantity`, `visit_count`,
  `productive_visit_count`, and the `sales` module already means dispatched-and-closed.
- **It already aggregates in SQL** and is `SECURITY INVOKER`, so it respects the caller's RLS
  and data scope — which satisfies the plan's own two traps (§2.1) for free.
- **Reuse Before Create** is the handbook rule, and eight new RPCs duplicating registered SQL
  is exactly what it exists to prevent.

**The fan-out rule is not optional.** Grouping by a product column joins `order_items` and
repeats the order's totals once per line. The registry already solves this with `item_*` twin
measures, and `salesReportConfig.ts` states the rule: *never put an order-level quantity or
amount on an item-level tab.* Targets inherit it mechanically — a target whose filters touch
`product`, `product_category` or `product_subcategory` **must** use an `item_*` measure. This
is enforced in `target_validate_measure()`, not left to the admin.

### 4.3 Required fix: category and sub-category are currently the same thing

**This is a live bug in existing reports, found while specifying this feature, and category
targets are impossible until it is fixed.**

`report_registry_filters` and `_dimensions` define both `product_category` and
`product_subcategory` identically, as `p.category` — the legacy free-text column. But products
have moved to `products.category_id`, a real FK into `product_categories`, which is
self-referencing with `level` and `parent_id`. Measured on live data: of 400 products sampled,
**285 have a real `category_id` and `category` is NULL on them**; only 273 have the legacy text.

Consequences today: grouping a report by sub-category returns the same rows as category, and
every properly-categorised product is bucketed as "General".

The fix, as part of this work:

- `product_category` resolves to the **level-1 ancestor** of `products.category_id`.
- `product_subcategory` resolves to the **level-2 category** itself.
- Both fall back to `products.category` text when `category_id` is NULL, so tenants still on
  free-text categories keep working.
- Filters take a `category_id`, not a name — names are not unique (live data has two distinct
  category rows both named "Beverages").

This changes **existing registry rows**, so: the migration updates them in place, the rollback
file restores the previous `sql_select` / `sql_where` verbatim, and the DB test suite gains a
case asserting that category and sub-category now return *different* groupings for a product
with a two-level category.

---

## 5. API Contract

### 5.1 `target_period_bounds(p_account_id uuid, p_period_type text, p_anchor date)`

`STABLE`. Returns `(period_start date, period_end date)` — the real boundaries of the period
containing `p_anchor`, in the **account's** timezone. Every target is created through this;
the client never computes a month boundary. A month target that includes 1 June 00:00 IST as
May is wrong by a day's sales, which is the exact trap the plan warns about.

### 5.2 `target_achievement(p_account_id uuid, p_target_ids uuid[])`

`SECURITY INVOKER`. For each target: if `frozen_at` is set, returns the stored row untouched.
Otherwise calls `execute_report` with the target's module, measure and filters, scoped to the
owning employee and the target period, upserts `target_achievements`, and returns it.

```
returns table (
  target_id       uuid,
  achieved_value  numeric,
  achievement_pct numeric,
  computed_at     timestamptz,
  frozen         boolean
)
```

### 5.3 `target_rollup(p_account_id uuid, p_profile_id uuid, p_period_start date, p_period_type text)`

`SECURITY INVOKER`. Only meaningful when `reporting_hierarchy` is on; returns an empty set
otherwise. Sums the team's targets and achievement beneath `p_profile_id` using the **existing**
hierarchy helper — it must not re-implement the descendant walk.

### 5.4 `target_close_period(p_account_id uuid, p_period_start date, p_period_type text)`

Requires `manage_targets`. Sets `frozen_at` on every achievement row in that period. Idempotent.

**Errors:** an unknown `measure_key` or a filter key not registered for the module raises
`22023 invalid_parameter_value` with the offending key named. An empty result set is returned
rather than an error when a tenant has no targets.

---

## 6. Mobile Behavior

- **Read-only.** A rep sees targets; they never edit them. The plan's reasoning holds: a
  salesman needs to know the number and trust it, never to change it.
- **Offline:** the home card reads from a cached snapshot written on each successful fetch, so
  the card renders the last known figures with an "as of" line when offline rather than a
  spinner or a blank. **No new writes, so no `SyncEngine` work is needed** — stated explicitly
  because the handbook warns offline support is never automatic. Achievement is a derived
  number; recomputing it offline is impossible and must not be attempted.
- **Local storage:** one `AsyncStorage` key holding the last snapshot. No local DB — there is
  none on mobile, and WatermelonDB is web-only.
- **Background service / battery:** no change. Achievement is fetched on focus, not polled.

---

## 7. UI States

**Mobile — home (`app/(drawer)/home.tsx`)**: a Target vs Achievement card below the existing
plan-aware KPI tiles, added to the same `kpiTiles`-adjacent section and gated by
`isModuleEnabled('target')` exactly as the other tiles are gated by line.

| State | Behaviour |
|---|---|
| Module off / no targets | Card not rendered at all. No empty card. |
| Loading | Skeleton card, not a spinner — the screen already renders around it. |
| Populated | Per target: label, target, achieved, a progress bar, % and days remaining. |
| Behind pace | The bar is coloured by *pace*, not by raw %: 60% achieved on day 18 of 30 is on track. |
| Offline / stale | Renders the cached snapshot with "as of <time>". |
| Error | The card collapses to one quiet retry line; it never takes the home screen down. |

**Web — Targets list**: server-paged table (Employee · Target · Period · Target · Achieved ·
% · Status) with the standard filter row and saved views. Loading skeleton, empty state with a
*Set targets* action, permission-denied hides the menu item.

**Web — Set Targets**: pick measure and narrowing, pick period, then enter a value per
employee. Shows each employee's current and previous-period figure as context. Validation is
inline; the fan-out rule means selecting a product narrowing silently switches the measure to
its `item_*` twin and says so in a hint line.

**Web — Achievement**: target vs achieved vs % per employee, each row drilling through to the
underlying report **with the target's own filters pre-applied** — so "why is this number what
it is" is one click, which is the plan's "show the arithmetic" rule applied to targets.

A closed period is visibly marked read-only everywhere.

---

## 8. Edge Cases & Failure Scenarios

| Scenario | Expected behaviour | Severity |
|---|---|---|
| Module off | No menu item, no mobile card, no queries issued. | Blocker |
| Target set on a product, measure is order-level | Rejected by `target_validate_measure()`; UI switches to the `item_*` twin before it can happen. | Blocker |
| Order cancelled after contributing to achievement | Achievement drops on next recompute, while the period is open. Once closed, it does not move. | Blocker |
| Period closed, then an old order is edited | Figures do **not** change. `frozen_at` is the whole point. | Blocker |
| Employee leaves mid-period | Target stays, achievement stops growing. Not deleted — the month still has to report. | Warning |
| Employee has no orders at all | Achievement 0, not NULL, and the card renders 0% rather than an error. | Warning |
| Two categories with the same name | Filters key on `category_id`, never name. Live data has duplicate "Beverages" rows. | Blocker |
| Manager roll-up with `reporting_hierarchy` off | Roll-up hidden entirely; the manager still sees their own target. | Blocker |
| Secondary target with secondary sales not configured | Achievement is legitimately 0. The UI must say "no customers have a channel level set" rather than showing a bare 0%. | Warning |
| Tenant in a non-IST timezone | Period boundaries via `target_period_bounds`, which is account-timezone aware. Never `toISOString()`. | Blocker |
| >1,000 contributing rows | Irrelevant — `execute_report` aggregates in SQL. Never sum in JS over a `.select()`. | Blocker |
| Quarterly target, mid-quarter view | Days-remaining and pace are computed against the quarter, not the month. | Warning |

---

## 9. Reuse Check

**Antigravity must search for and read these before writing code:**

- `wacrm-web/src/lib/dashboard/report-rpc.ts` — `runReport`. This is the wrapper to use. Do
  **not** call `execute_report` directly and do not write a new wrapper.
- `wacrm-web/src/lib/reports/orderReportConfig.ts` and `salesReportConfig.ts` — the measure and
  filter vocabulary, the `order` vs `sales` distinction, and the item-level fan-out rule.
- `wacrm-web/src/lib/reports/types.ts` — `ReportDefinition`, for registering the Target vs
  Achievement report.
- `report_registry_measures` / `_filters` / `_dimensions` / `_joins` / `_scopes` — the live
  registry. Read it before inventing any measure.
- `wacrm-web/src/app/actions/reports.ts` — how a report is executed from a server action.
- `wacrm-web/src/app/actions/sfa-analytics.ts` — the closest existing pattern: KPIs built from
  `execute_report`, hierarchy- and plan-scoped.
- `wacrm-web/src/lib/plans/catalog.ts` — `ModuleKey`, `MODULE_KEYS`, `MODULE_LINE`,
  `DEFAULT_OFF`; and `lib/plans/surface-gates.ts` for the gate. One place only.
- `wacrm-web/src/lib/customers/mapping.ts` — `effectiveMappingMode`, for whether secondary
  sales is genuinely configured rather than merely switched on.
- `wacrm-mobile/app/(drawer)/home.tsx` — `kpiTiles`, `isModuleEnabled`, `hasLine`.
- `docs/engineering/specifications/target-and-incentive-plan.md` — §1 research and §7 risks.

---

## 10. Open Questions

Resolved with the founder on 2026-12-18: periods are month/quarter/year; assignment is
individual plus manager roll-up gated on `reporting_hierarchy`; "order volume" ships as **two**
target types (order count and quantity sold); `order` means booked and `sales` means
dispatched/closed, per the founder's own existing definitions.

**Carried forward, not blocking:**

1. **Pricing — plan §8 Q7, still the founder's call.** Implemented as SFA and CRM+SFA per the
   plan's §4 proposal. One line in the surface-gate table to change.
2. **Primary / secondary visit targets ship dark.** The classification is built —
   `site_visits` → `contacts.hierarchy_level`, needing one new `visit` registry filter — but
   **only 9 of roughly 1,000 live customers have a level set**, so these two target types
   would read 0 for nearly everyone and look broken. They are therefore built, tested, and
   **hidden behind the existing secondary-sales setup check** (`secondary_sales_setup_status`),
   appearing in the measure dropdown only once an account actually has levels mapped. Flagged
   to the founder on 2026-12-18.

---

## 11. Acceptance Criteria

**Functional**

- [ ] With `target` off, no menu item, no mobile card, and no target query is issued at all.
- [ ] Admin can create each of: order amount, order count, quantity sold, dispatched sales
      amount, product value, category value, sub-category value, secondary sales amount,
      secondary sales volume, visits, productive visits.
- [ ] A category target and a sub-category target on a two-level category return **different**
      achieved values (this is the §4.3 fix, and it fails before the fix).
- [ ] A product-narrowed target uses an `item_*` measure and its achieved value equals the same
      figure read off the Product tab of the Order report, to the rupee.
- [ ] A rep sees their own targets on the mobile home screen and nobody else's.
- [ ] A manager with `reporting_hierarchy` on sees their team roll-up; with it off they do not.
- [ ] Closing a period freezes it: editing a contributing order afterwards does not move the
      figure.
- [ ] Target vs Achievement report renders and exports.

**Code Quality** — `npx tsc --noEmit` clean; no `any`; `npm run lint:ui` clean; no measure SQL
written in TypeScript.

**Architecture** — achievement computed **only** through `runReport`; zero new per-measure
RPCs; `target` registered only in `plans/catalog.ts` + `surface-gates.ts`; the hierarchy walk
reuses the existing helper.

**Testing** — tests seen to **FAIL first** for: the category/sub-category fix, fan-out
(item-level vs order-level on a product target), frozen period immutability, a non-IST month
boundary, measure validation rejecting an order-level measure on a product target, and RLS
(a rep cannot read another rep's target). Plus `bash scripts/run-db-tests.sh` green.

**Security** — cross-tenant test: account A cannot read account B's targets or achievements. A
rep cannot read a peer's target. A non-admin cannot write `targets`. Policies use
`(select auth.uid())`.

**Performance** — the mobile home card costs **one** round trip regardless of how many targets
a rep has (batched by module). The web Achievement screen issues no query per row. Verified by
counting queries with 20 targets across 10 employees.

**Documentation** — this spec committed; `target-and-incentive-plan.md` gains a header pointing
here as the build spec for its Phase 1; handbook module inventory updated with both tables and
the registry fix.

**Production Readiness** — `ROLLBACK-target-management.md` written before the migration ships,
**including the verbatim previous `sql_select` / `sql_where` for every registry row §4.3
changes**; feature ships off; SQL handed to the founder to paste.

---

## 12. Antigravity Implementation Contract

You are implementing the feature described above. Follow this process in order. Do not skip
steps, and do not proceed past a "STOP AND ASK" trigger without getting an answer first.

### Step 1 — Read before writing anything

1. Read `docs/engineering/WORKING-AGREEMENT.md` and the Engineering Handbook.
2. Read this entire specification, **and §1 and §7 of `target-and-incentive-plan.md`** — the
   research and the risk register are there, not here.
3. Search the codebase before writing new code. Read every file in §9 "Reuse Check", and query
   the live `report_registry_*` tables to see the real measure and filter vocabulary.
4. Identify the real naming conventions by inspecting those files — do not assume.
5. **Do not assume offline support exists.** This feature needs none: it adds no mobile writes
   (§6). If you find yourself adding one, that is a STOP AND ASK.

### Step 2 — STOP AND ASK triggers

- Anything in §10 is relevant to code you are about to write — in particular the pricing gate.
- You find existing code that conflicts with this spec, especially any other place that
  computes an achievement-like figure outside `execute_report`.
- You are tempted to add a measure to `report_registry_measures` that does not already exist.
  New measures are a product decision, not an implementation detail.
- The spec does not specify behaviour for a case you hit.
- You are about to add a library, dependency or pattern not already used in the repo.
- You are about to change a shared component/service/table affecting other features. **§4.3
  changes live registry rows that existing reports depend on** — if your change would alter
  any grouping other than category/sub-category, STOP AND ASK.

Ask a specific, answerable question, not "should I proceed?"

### Step 3 — Implementation rules

- TypeScript strict: zero errors, no `any` without a comment justifying it.
- Reuse Before Create / Extend Before Replace.
- Match §4 and §5 exactly. Deviating is a STOP AND ASK.
- Respect multi-tenant isolation on every new table and query.
- **Never write measure SQL in TypeScript.** If a number cannot be expressed as a registry
  measure plus filters, stop — do not hand-roll a query.
- **Honour the fan-out rule.** A product/category/sub-category narrowing always uses an
  `item_*` measure. Enforce it in the database, not only in the form.
- Every period boundary comes from `target_period_bounds` in the account's timezone. Never
  `toISOString().split('T')[0]`.
- Aggregate in SQL. Never sum money in JS over a PostgREST `.select()` — it caps silently at
  1,000 rows, which has already produced wrong money totals in this app.
- Scope every read by reporting hierarchy **and** plan, per the standing dashboard rule.

### Step 4 — Self-verification before declaring done

Check every item in §11 and confirm explicitly, category by category (Functional, Code Quality,
Architecture, Testing, Security, Performance, Documentation, Production Readiness). If a
category has an item you could not verify, say so rather than marking it done. State separately
which checks were *run* and which were *clicked through*.

### Step 5 — Report back

1. What was implemented, mapped to the sections above.
2. Any deviations and why.
3. Any new conventions discovered or introduced, for the handbook.
4. Any acceptance criteria that could not be fully verified, and why.
