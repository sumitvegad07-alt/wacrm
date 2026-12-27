# Smart Selling Stage 1 Implementation Plan

> **For agentic workers:** executed inline with superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** the Smart Selling setting, and the stored buying pattern for each customer.

**Architecture:** one summary row per customer, written only by a scheduled job. Nothing is
attached to `orders`, so this feature cannot stop an order from saving. Phones read the
summary through RLS that follows the customer's own visibility.

**Tech Stack:** PostgreSQL (Supabase, pg_cron), Next.js/React, vitest, `scripts/run-db-tests.sh`.

**Spec:** `docs/superpowers/specs/2026-12-26-smart-selling-design.md` (sections 3, 11 to 14, 17, 18)

## Global constraints

- Free for every SFA company. Setting `accounts.settings.extra_settings.smart_selling_enabled`; missing is off.
- Totals and products only. No salesman name, user id or order id is stored.
- No trigger on `orders`, `order_items` or `site_visits`.
- History is 12 months. A frequency needs 3 different days. A usual quantity needs 2 orders.
- Cancelled and rejected orders and scheme goods never count.
- Database work is proven on a local throwaway PostgreSQL. Production is not touched in this stage.
- No new screens. The setting row stays hidden until launch, except where it is already on.

## Decisions made while planning

| Decision | Why |
|---|---|
| Timezone from `accounts.settings.timezone`, default `Asia/Kolkata` | `app_account_tz()` is not in the repo migrations, so a rebuild from the repo would fail |
| Store `unit` name beside `unit_id` | Order lines can have an empty `entered_unit_id` |
| Usual quantity uses `percentile_disc` | Always a quantity really ordered, never 10.5 boxes |
| Policy calls one helper once per query | Checking rights per row would slow a 1,000 customer list |
| Setting row shows if launched **or** already on | A demo company can be switched on in the database without naming it in code |
| Trend is 30 days against the previous 30, and needs `first_order_on` at least 60 days ago (phone, Stage 2) | A newer customer has a half-empty earlier period and would look like growth |
| `segment_best_sellers` waits for Stage 4 | Nothing reads it before then |

### Task 1: Calculations

**Files**
- Create `supabase/migrations/20261227120000_smart_selling_summary.sql`
- Create `supabase/migrations/ROLLBACK-smart-selling.md`
- Test `supabase/tests/99_smart_selling.sql`; add it to the list in `scripts/run-db-tests.sh`

**Produces**
- `smart_selling_enabled(p_account_id uuid) → boolean`
- `smart_selling_reader_account() → uuid`: the caller's account when they may read, else null
- `smart_selling_compute(p_account_id uuid, p_contact_ids uuid[] default null, p_today date default null) → integer`
- `smart_selling_tick() → integer` and `smart_selling_nightly() → integer`
- table `customer_selling_summary`, table `smart_selling_runs`

- [x] Write the scenarios and run them against a database without the migration. They must fail.
- [x] Write the migration. Run the scenario file until it passes.
- [x] Break one rule on purpose and check that a scenario fails, then restore it.

### Task 2: Setting

**Files**
- Create `src/lib/selling/settings.ts`, test `src/lib/selling/settings.test.ts`
- Modify `src/components/settings/module-settings.tsx`

**Produces:** `isSmartSellingEnabled(settings: unknown): boolean`,
`showSmartSellingSetting(settings: unknown): boolean`, `SMART_SELLING_LAUNCHED: boolean`

- [x] Write the test, see it fail, write the file, see it pass.
- [x] Add state, load, save, Discard, the save dependency and the `FeatureRow` inside `hasSFA`.
- [x] `module-settings.deps.test.ts` passes, and fails if the dependency is removed.

### Task 3: Gates

- [x] `npx tsc --noEmit`, `npx vitest run`, `npm run lint:ui`, full `scripts/run-db-tests.sh`.
- [x] Compare the migration error count and scenario total with the baseline run.
