# Rollback — Multiple Shifts (`20261218120000_shift_management.sql`)

**Written before the migration shipped**, per WORKING-AGREEMENT.md.

## Do you actually need this?

Probably not. The feature ships **inert**: `module_settings.multi_shift` is absent on every
existing account, which reads `false`, and `resolve_shift_for` then returns that account's
existing `tracking_settings` for everybody — exactly what the attendance pages computed before.

So the first thing to try is **not** a rollback:

```sql
-- Switch the feature off for one account. Keeps every shift and assignment,
-- so switching back on restores the previous behaviour untouched.
UPDATE accounts
   SET module_settings = module_settings - 'multi_shift'
 WHERE id = '<account-id>';
```

That returns every screen to the single company shift immediately, with no data loss. Reach for
the SQL below only if the tables or the function themselves are the problem.

## Full rollback

Run in this order. Dropping the tables first would leave the function referring to relations
that no longer exist, which `CREATE OR REPLACE` on a later re-apply would not fix.

```sql
BEGIN;

-- 1. The resolution function.
DROP FUNCTION IF EXISTS public.resolve_shift_for(uuid, uuid, date);

-- 2. Policies. Dropping the tables takes these with them, but they are listed
--    so a policy-only rollback is possible without losing the data.
DROP POLICY IF EXISTS employee_shift_assignments_select on public.employee_shift_assignments;
DROP POLICY IF EXISTS employee_shift_assignments_insert on public.employee_shift_assignments;
DROP POLICY IF EXISTS employee_shift_assignments_update on public.employee_shift_assignments;
DROP POLICY IF EXISTS employee_shift_assignments_delete on public.employee_shift_assignments;
DROP POLICY IF EXISTS shifts_select on public.shifts;
DROP POLICY IF EXISTS shifts_insert on public.shifts;
DROP POLICY IF EXISTS shifts_update on public.shifts;
DROP POLICY IF EXISTS shifts_delete on public.shifts;

-- 3. The assignment table first — it holds the composite FK into shifts.
DROP TABLE IF EXISTS public.employee_shift_assignments;
DROP TABLE IF EXISTS public.shifts;

COMMIT;
```

### What is deliberately NOT undone

- **`btree_gist` stays installed.** Dropping it is pointless (it costs nothing) and actively
  risky: any later work that adds an exclusion constraint would break, and the extension may
  already be in use elsewhere by the time this is read.
- **`accounts.settings.tracking_settings.max_extra_minutes_per_day`** stays. It is an extra key
  inside JSONB that already existed; nothing reads it once the function is gone, and removing it
  would mean rewriting a JSONB column on every account for no benefit.
- **`accounts.module_settings.multi_shift`** stays, for the same reason. With the code gone it
  gates nothing. To clear it anyway:
  `UPDATE accounts SET module_settings = module_settings - 'multi_shift';`
- **Application code.** This file only covers the database. The TypeScript side degrades safely
  on its own: `resolveShiftFor` returns the company shift whenever `multiShiftEnabled` is false
  or no assignment covers the date, and `computeAttendanceDay` accepts a bare `TrackingSettings`.
  An account with the module key removed therefore behaves correctly even with the new code
  still deployed.

### Data loss warning

Dropping the tables destroys every shift definition and every assignment history row, including
the `effective_from` dates that tell the attendance engine which shift judged which month. Past
attendance **figures** are not stored — they are computed from punches each time a screen loads —
so after a rollback, previously reported months will be recomputed against the single company
shift and will read differently from what an admin saw before.

If that matters, export first:

```sql
\copy (SELECT * FROM public.shifts) TO 'shifts-backup.csv' CSV HEADER
\copy (SELECT * FROM public.employee_shift_assignments) TO 'shift-assignments-backup.csv' CSV HEADER
```
