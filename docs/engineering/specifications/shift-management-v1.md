# Feature Specification: Shift Management (Multiple Configurable Shifts)

**Status:** Confirmed
**Module:** Field Force / Team Management (attendance)
**Date:** 2026-12-18

---

## 1. Feature Overview

- **Problem:** Every employee in an account is judged against **one** company-wide shift,
  stored as four fields on `accounts.settings.tracking_settings` (`start_time`, `end_time`,
  `grace_minutes`, `working_days`). A company that runs a night dispatch team and a day sales
  team has to pick one set of timings, so one of the two teams is misreported every single
  day — the night team reads as Late Start and Short Present for ever. There is also no record
  anywhere of someone coming in **early** or staying **late**: the attendance engine measures
  `lateByMinutes` and `leftEarlyByMinutes` (the two bad directions) and nothing measures the
  two good ones.
- **Business justification:** Multiple shifts is table stakes in any HRMS and is asked for in
  SFA demos the moment a prospect has a warehouse, a dispatch team, or any non-office roster.
  The extra-hours figure is the part customers actually pay attention to, because it is the
  input to overtime and bonus decisions they are currently making on WhatsApp.
- **Target use case / industries:** FMCG distributors with a night dispatch or loading shift
  running alongside a day sales team; service companies with staggered technician starts; any
  tenant whose field staff and office staff keep different weeks.

---

## 2. Scope

**In scope**

- A **shift** as a complete, named work pattern: name, start/end time, unpaid break minutes,
  grace, weekly off days, holiday list, and a per-day extra-hours cap.
- Assigning a shift to an employee **with an effective-from date**, so history never moves.
- **Early punch-in** and **late punch-out** measured per day, capped, and rolled up per month
  as *Extra Hours* — reported alongside, never netted against, late/short time.
- An org-level switch, `module_settings.multi_shift`, **off by default**. Off, or on with no
  shift assigned, behaves exactly as today.
- Admin screens: shift list, shift editor, assignment (single and bulk).
- Mobile: the rep sees which shift they are on and its timings; extra time is shown after
  punch-out.
- Attendance day view, monthly view and the attendance report gain Extra Hours columns.

**Out of scope** (deliberately — see §10 for the reasoning given to the founder)

- **Punched breaks** ("On Break" / Lunch / Tea buttons). Needs a break-punch table, a mobile
  screen, offline queueing of break punches, and paid/unpaid payroll rules. Phase 2.
- **Split shifts** (two duty sessions in one day). greytHR, the closest comparable, caps this
  at two sessions with a mandatory two-hour gap — which means a one-hour lunch is modelled as
  a *break*, not a split shift. The founder's own example (10–1, lunch, 2–6) is served
  completely by `break_minutes`. Phase 2.
- Shift **rotation** / auto-rotating rosters. Phase 2.
- Overtime **pay** calculation. Extra Hours is a measured number; converting it to money is
  the Incentive module's job, not this one.
- Changing what gates location tracking. Punched in means tracked, at every hour. This is a
  standing rule in `tracking-window.ts` and this feature does not touch it.

---

## 3. User Roles & Permissions

| Role | Can see | Can do | RLS / tenant implications |
|---|---|---|---|
| Owner / Admin | All shifts, all assignments, all extra hours | Create, edit, archive shifts; assign to any employee; set the extra-hours cap | Full access within `account_id` |
| Manager (`reporting_hierarchy` on) | Shifts of employees under them; their extra hours | Nothing — read only in v1 | Scoped by the existing hierarchy helper |
| Agent / field user | Their own shift and its timings; their own extra hours | Nothing | `employee_shift_assignments` readable only for own `profile_id` |
| Viewer | Nothing new | Nothing | — |

New permission keys, registered in `lib/auth/permissions-registry.ts`:
`view_shifts`, `manage_shifts`, `view_own_shift` (granted to every field role by default —
a rep must be able to see their own timings), `view_team_shifts`.

---

## 4. Data Model

```sql
-- ── A shift: one complete work pattern ────────────────────────────────────
create table if not exists public.shifts (
  id            uuid primary key default gen_random_uuid(),
  account_id    uuid not null references accounts(id) on delete cascade,
  name          text not null,
  -- 24h "HH:MM", same string format the web form and the mobile app already
  -- share. end_time earlier than start_time means the shift crosses midnight;
  -- shiftBoundsFor() already handles that and must keep handling it.
  start_time    text not null check (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  end_time      text not null check (end_time   ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  -- Unpaid break inside a continuous shift. 10:00-19:00 with 60 here is an
  -- 8-hour working day. This is what replaces split shifts in v1.
  break_minutes integer not null default 0 check (break_minutes between 0 and 480),
  grace_minutes integer not null default 15 check (grace_minutes between 0 and 240),
  -- Weekly offs for THIS shift, as JS day numbers (0 = Sunday). NULL means
  -- "use the account's working_days" so an existing tenant changes nothing.
  working_days  smallint[] null check (
    working_days is null or (
      array_length(working_days, 1) between 1 and 7
      and working_days <@ array[0,1,2,3,4,5,6]::smallint[]
    )
  ),
  -- Holiday list for this shift. NULL falls back to profiles.holiday_list_id,
  -- which is how every existing employee is already configured.
  holiday_list_id uuid null references holiday_lists(id) on delete set null,
  -- Most extra minutes that may be credited in one day. Guards the monthly
  -- figure against a forgotten punch-out. NULL means "use the account default".
  max_extra_minutes_per_day integer null check (max_extra_minutes_per_day between 0 and 1440),
  is_active     boolean not null default true,
  created_by    uuid references profiles(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (account_id, name)
);

-- ── Who is on which shift, from when ──────────────────────────────────────
-- Date-effective on purpose. Stamping the shift onto a punch record is not
-- enough: an ABSENT day has no punch to stamp, and an absent day still has to
-- know whether the employee was expected at all. Asking "which shift was this
-- person on, on 12 Nov?" must have exactly one answer for any date, punch or no
-- punch — that is what freezes history when an admin re-assigns someone.
create table if not exists public.employee_shift_assignments (
  id             uuid primary key default gen_random_uuid(),
  account_id     uuid not null references accounts(id) on delete cascade,
  profile_id     uuid not null references profiles(id) on delete cascade,
  shift_id       uuid not null references shifts(id)   on delete cascade,
  effective_from date not null,
  -- Closed when a later assignment supersedes this one. NULL = current.
  effective_to   date null,
  created_by     uuid references profiles(id),
  created_at     timestamptz not null default now(),
  check (effective_to is null or effective_to >= effective_from)
);

-- One shift per person per day. A partial unique index on the open row keeps
-- "current" unambiguous; the daterange exclusion stops overlapping history.
create unique index if not exists employee_shift_current_idx
  on public.employee_shift_assignments (profile_id)
  where effective_to is null;

alter table public.employee_shift_assignments
  add constraint employee_shift_no_overlap
  exclude using gist (
    profile_id with =,
    daterange(effective_from, coalesce(effective_to, 'infinity'::date), '[]') with &&
  );

create index if not exists employee_shift_lookup_idx
  on public.employee_shift_assignments (account_id, profile_id, effective_from desc);
```

`btree_gist` is required for the exclusion constraint on a `uuid` + `daterange` pair. The
migration must `create extension if not exists btree_gist;` first, and the five-questions
block in the migration comment must note it.

**Account-level defaults**, added to `accounts.settings.tracking_settings` (same JSONB that
already holds the company shift, so no new column):

| Key | Default | Meaning |
|---|---|---|
| `max_extra_minutes_per_day` | `240` | Account-wide cap, used when a shift leaves it NULL |
| `count_extra_on_non_working_days` | `true` | Whether a weekly off / holiday worked counts wholly as extra |

**Migration notes — the five questions, answered**

1. *Second FK between these tables?* No. `employee_shift_assignments` has one FK to
   `profiles` and one to `shifts`; `shifts` has one to `accounts` and one to `holiday_lists`.
   No table gains a second FK to a table it already references, so no PostgREST embed becomes
   ambiguous. (This is the exact failure mode from `orders.parent_contact_id`.)
2. *Does a touched column appear in a `.select()` string?* No existing column is altered.
   `accounts.settings` is JSONB and already selected wholesale. Grep both repos for
   `tracking_settings` before merging anyway.
3. *New trigger/policy/constraint on a written table?* Three constraints on a **new** table
   only. No trigger. The exclusion constraint needs a scenario test (§11).
4. *Can an existing row fail the new rule?* No — both tables are new and start empty.
5. *What happens to a tenant who has not configured the feature?* **Nothing.**
   `module_settings.multi_shift` is absent → reads false → `resolveShiftFor()` returns the
   account's existing `tracking_settings` for everyone, which is today's behaviour exactly.

**RLS** — both tables follow the standard account-scoped pattern already used by
`attendance_locations`:

- `SELECT`: `account_id = current_account_id()` **and** (`manage_shifts` right, or the row is
  the caller's own `profile_id`, or the caller is above them in the hierarchy).
- `INSERT` / `UPDATE` / `DELETE`: `account_id = current_account_id()` and the caller holds
  `manage_shifts`.
- Policies are written with the `(select auth.uid())` initplan form established by
  `20260913120000_perf_rls_initplan_optimization.sql`. Do not write a bare `auth.uid()`.

---

## 5. API Contract

No new REST endpoints. Shift CRUD goes through PostgREST under RLS, like every other
settings table. Two pieces of new server-side logic:

### 5.1 `resolve_shift_for(p_account_id uuid, p_profile_id uuid, p_date date)`

`SECURITY INVOKER`, `STABLE`. Returns one row — the rules in force for that person on that
date. This is the single resolution point; nothing else may re-derive it.

```
returns table (
  shift_id        uuid,     -- null when falling back to the account shift
  shift_name      text,     -- 'Company Shift' when falling back
  start_time      text,
  end_time        text,
  break_minutes   integer,
  grace_minutes   integer,
  working_days    smallint[],
  holiday_list_id uuid,
  max_extra_minutes_per_day integer
)
```

Resolution order, highest first:

1. Multi-shift off → the account's `tracking_settings`, `holiday_list_id` from the profile.
2. On, and an assignment covers `p_date` → that shift, with each NULL field falling back to
   the account value (`working_days`) or the profile value (`holiday_list_id`).
3. On, no assignment covers `p_date` → the account's `tracking_settings`. **Not an error.**

### 5.2 `shift_extra_hours(p_account_id uuid, p_from date, p_to date, p_profile_ids uuid[])`

`SECURITY INVOKER`, aggregating in SQL (never a JS sum over a `.select()` — the 1,000-row
cap has already produced wrong money totals in this app). Returns per employee:

```
returns table (
  profile_id        uuid,
  early_in_minutes  bigint,
  late_out_minutes  bigint,
  extra_minutes     bigint,   -- capped sum, the headline figure
  uncapped_minutes  bigint,   -- what it would have been, for the review flag
  flagged_days      integer   -- days that hit the cap
)
```

**Errors:** both RPCs return an empty set rather than raising when the account has no
configuration, so a caller never has to special-case a fresh tenant.

---

## 6. Mobile Behavior

- **Read-only.** A rep never edits a shift. The only new reads are their own shift name and
  timings, resolved once per app focus and cached in `AsyncStorage` alongside the existing
  tracking settings.
- **Offline:** no new writes, so **no SyncEngine work is required** for this feature. The
  shift is reference data; a stale cached shift is acceptable for a day and is refreshed on
  the next successful focus. This is stated explicitly because the handbook warns that
  offline support is never automatic — here it is genuinely not needed.
- **Background service:** unchanged. `interval_minutes` stays the only field the background
  task reads, and shift times still do **not** gate pings. `evaluateShiftTracking()` in
  `src/lib/permissions/location-readiness.ts` must be fed the resolved shift instead of the
  account shift, so a night-shift rep stops being told their shift has not started.
- **Battery/permissions:** no change.

---

## 7. UI States

**Web — Settings → Shift Management** (new tab in the existing settings layout; follows
`settings-layout-system` and `PAGE_PATTERNS.md`)

| State | Behaviour |
|---|---|
| Multi-shift off | The tab renders a single explanatory card with the switch and the current company shift, read-only. No shift list. |
| Loading | Skeleton rows, per the existing table loading boundary — no dead first click. |
| Empty (on, no shifts) | "No shifts yet" with a primary *Create shift* action and one line explaining the fallback: everyone stays on the company shift until assigned. |
| Populated | Table: Name · Timings · Working hours · Weekly off · Employees · Status. Filter row, per the table filter-row programme. |
| Saving | Button busy state; optimistic row update. |
| Validation error | Inline on the offending field. Crossing midnight is **valid** and must not be flagged. |
| Partial error | Shift saved but assignment failed → shift row appears with a retry affordance on the assignment cell. |
| Permission denied | Tab hidden without `view_shifts`; read-only without `manage_shifts`. |
| Offline / fetch error | Error card with retry; never a blank page. |

**Shift editor** shows derived working hours live (`end − start − break`) so the admin can
never enter contradictory hours. Assignment picker shows each employee's current shift and
warns when reassigning someone mid-month, naming the effective-from date.

**Web — Attendance (day + monthly)**: two new columns, *Extra Hours* and *Late/Short*, side
by side, plus a *Shift* column so the admin can see which pattern a row was judged against.
A capped day carries a review marker with the uncapped figure in its tooltip.

**Mobile — Home / Punch**: the punch card gains one line, "Night Dispatch · 12:00 AM – 6:00 AM".
After punch-out, if extra time was earned, a single line: "20 min extra today".

---

## 8. Edge Cases & Failure Scenarios

| Scenario | Expected behaviour | Severity |
|---|---|---|
| Multi-shift switched on, nobody assigned | Everyone stays on the company shift. No visible change on any attendance screen. | Blocker |
| Multi-shift switched **off** after shifts existed | Shifts and assignments are kept, not deleted. Every screen reads the company shift again. Switching back on restores the previous behaviour. | Blocker |
| Shift reassigned mid-month | Days before `effective_from` keep the old shift; days from it use the new one. One month can legitimately show two shifts. | Blocker |
| Admin edits a shift's **times** (not the assignment) | Past days **do** change, because the shift itself was corrected. This is the documented difference from reassignment: editing fixes a mistake, reassigning records a change. The editor warns, naming how many past days are affected. | Warning |
| Shift crosses midnight (00:00–06:00) | Grouped by start date, one row, as `shiftBoundsFor` already does. Punch at 23:58 for a 00:00 shift is 2 min **early**, not 23h 58m late. | Blocker |
| Rep punches in 6 h early by mistake | Extra credited up to the cap; the remainder is shown as a flagged day for review, never silently added. | Blocker |
| No punch-out (auto-closed at midnight) | Contributes **zero** extra minutes. The existing `missing_punch_out` flag already says the end time was not chosen by anyone. | Blocker |
| Multiple sessions in a day (lunch punch-out) | Earliest punch-in judges early-in; latest real punch-out judges late-out. Middle sessions do not each earn extra. | Blocker |
| Worked on a weekly off or holiday | No shift applies, so no late/early judgement. Whole duration counts as extra when `count_extra_on_non_working_days` is true. Matches today's "present, and that is the whole story" rule. | Warning |
| Approved half-day leave plus early arrival | Extra measured against the **leave-adjusted** start, so a first-half-leave rep arriving at 13:25 for a 13:30 effective start is 5 min early, not 3 h 25 m. | Warning |
| Shift deleted while assigned | Blocked. Archive (`is_active = false`) instead; archived shifts keep judging past days. | Blocker |
| Two assignments overlapping | Rejected by the exclusion constraint. UI closes the previous row instead of inserting a second. | Blocker |
| Employee has shift holiday list **and** `profiles.holiday_list_id` | Shift's list wins when set; otherwise the profile's. Never both. | Warning |
| Tenant in a non-IST timezone | Every boundary goes through `zonedDayKey(when, timezone)`. Never `toISOString().split('T')[0]`. | Blocker |

---

## 9. Reuse Check

Extend, do not rebuild. **Antigravity must search for and read these before writing code:**

- `wacrm-web/src/lib/location/tracking-window.ts` — `TrackingSettings`, `DEFAULT_TRACKING`,
  `normalizeTrackingSettings`, `shiftBoundsFor`, `hhmmToMinutes`, `formatHHMM`. The new shift
  shape must be a **superset** of `TrackingSettings` so every existing caller keeps working.
- `wacrm-web/src/lib/location/attendance-status.ts` — `computeAttendanceDay`. Add
  `earlyInMinutes` / `lateOutMinutes` / `cappedExtraMinutes` to `AttendanceDay`; do **not**
  fork this function.
- `wacrm-web/src/lib/location/attendance-rollup.ts` — `RollupEmployee` already carries
  per-employee `workingDays` and `holidays`. Add the resolved shift there, and make
  `buildAttendanceMatrix` read the employee's shift instead of the single `settings`.
- `wacrm-web/src/lib/location/attendance-roster.ts`, `attendance-status.test.ts`,
  `attendance-rollup.test.ts` — the existing tests are the regression net.
- `wacrm-web/src/components/settings/attendance-locations-settings.tsx` — the pattern for an
  account-scoped settings CRUD table with an assignment sub-table
  (`attendance_location_users`). Shift assignment is the same shape.
- `wacrm-web/src/lib/plans/catalog.ts` — `ModuleKey`, `MODULE_KEYS`, `MODULE_LINE`,
  `DEFAULT_OFF`. Add `multi_shift` to all four. Do not invent a second gating location; the
  gating-leak audit consolidated these deliberately.
- `wacrm-mobile/src/lib/permissions/location-readiness.ts` — `evaluateShiftTracking`.
- `wacrm-mobile/src/lib/location/attendance-status.ts` — the mobile twin; keep in step.

---

## 10. Open Questions

None blocking. Decisions confirmed with the founder on 2026-12-18:

- History **freezes** on reassignment (date-effective assignments).
- Extra hours and late/short time are reported **separately, never netted**.
- Extra hours are **capped per day**, cap set by the admin.
- A shift carries its **own weekly offs and holiday list**, falling back when blank.
- Working hours are **derived** (`end − start − break`), never typed, so they cannot contradict.
- Punched breaks and split shifts are **Phase 2**, on the research finding that greytHR caps
  split shifts at two sessions with a two-hour minimum gap, which makes a one-hour lunch a
  break rather than a split shift.

---

## 11. Acceptance Criteria

**Functional**

- [ ] With `multi_shift` off, every attendance screen renders byte-identically to before the
      change, verified by the existing `attendance-realdata.test.ts` fixtures passing unchanged.
- [ ] Admin can create a shift named "Night Dispatch", 00:00–06:00, 0 break, Monday off, and
      assign it to one employee from a given date.
- [ ] A punch-in at 23:58 against a 00:00 shift reads **2 minutes early**, not late.
- [ ] A punch-out at 06:20 against a 06:00 end reads **20 minutes late out**.
- [ ] That day's extra total reads **22 minutes**; the month totals those days.
- [ ] Reassigning the employee in December leaves November judged against the November shift.
- [ ] A day with no punch-out contributes 0 extra minutes and is flagged.
- [ ] A 6-hour early punch-in is capped at the configured cap and flagged for review.
- [ ] A rep sees their own shift name and timings on mobile; a rep with no shift sees the
      company timings.

**Code Quality** — `npx tsc --noEmit` clean; no `any`; `npm run lint:ui` clean; every new
function carries a comment saying *why*, matching the density of `attendance-status.ts`.

**Architecture** — one resolution point (`resolve_shift_for`); `computeAttendanceDay` extended
not forked; `multi_shift` registered only in `plans/catalog.ts`.

**Testing** — unit tests seen to **FAIL first** for: midnight-crossing early-in, cap applied,
auto-midnight excluded, leave-adjusted early-in, reassignment mid-month, overlap constraint
rejected. Plus `bash scripts/run-db-tests.sh` green, including a scenario test for the
exclusion constraint and one for a fresh tenant with no configuration.

**Security** — RLS proven by a cross-tenant test: account A cannot read account B's shifts or
assignments. A non-admin cannot write either table. Policies use the `(select auth.uid())` form.

**Performance** — the attendance month view issues **no additional query per employee**; shifts
and assignments are fetched once for the range and resolved in memory. Verified by counting
queries on a 50-employee month.

**Documentation** — this spec committed; `engineering-handbook.md` module inventory updated
with both tables; migration carries the five-questions comment block.

**Production Readiness** — `ROLLBACK-shift-management.md` written before the migration ships;
feature ships **off**; the SQL is handed to the founder to paste (there is no DDL route to
Mumbai from here).

---

## 12. Antigravity Implementation Contract

You are implementing the feature described above. Follow this process in order. Do not skip
steps, and do not proceed past a "STOP AND ASK" trigger without getting an answer first.

### Step 1 — Read before writing anything

1. Read `docs/engineering/WORKING-AGREEMENT.md` and the Engineering Handbook for the current
   stack, architecture principles and code standards.
2. Read this entire specification, including Open Questions.
3. Search the existing codebase before writing new code. Specifically read every file listed
   in §9 "Reuse Check" above — `tracking-window.ts`, `attendance-status.ts`,
   `attendance-rollup.ts`, `attendance-roster.ts`, `attendance-locations-settings.tsx`,
   `plans/catalog.ts`, and the mobile `location-readiness.ts`.
4. Identify the real naming conventions by inspecting those files — do not assume.
5. **Do not assume offline support exists.** For this feature none is needed: it adds no
   mobile writes (§6). Confirm that is still true against the live repo before coding; if you
   find yourself adding a mobile write, that is a STOP AND ASK.

### Step 2 — STOP AND ASK triggers

- Anything in §10 is relevant to code you are about to write.
- You find existing code that conflicts with this spec — in particular, any *other* place
  that re-derives shift bounds from `accounts.settings` instead of calling the single
  resolution point.
- The spec does not specify behaviour for a case you hit while implementing.
- You are about to add a library, dependency or pattern not already used in the repo
  (`btree_gist` is the one exception, and it is already authorised in §4).
- You are about to change a shared component/service/table in a way that could affect other
  features — `computeAttendanceDay` and `TrackingSettings` are both shared; changing their
  **shape** is fine, changing their **existing behaviour** is a STOP AND ASK.

Ask a specific, answerable question, not "should I proceed?"

### Step 3 — Implementation rules

- TypeScript strict: zero errors, no `any` without a comment justifying why a real type is
  impossible.
- Reuse Before Create / Extend Before Replace. If you wrote new code where existing code could
  have been extended, undo it and extend instead.
- Match §4 and §5 exactly. Deviating is a STOP AND ASK, not a judgment call.
- Respect multi-tenant isolation on every new table and query. Never rely on application-level
  filtering.
- Preserve offline-first behaviour on mobile.
- **Never reintroduce shift-gated tracking.** `tracking-window.ts` documents an incident where
  the shift window suppressed pings and silently killed tracking for a rep who punched in at
  01:26. Shift times are for classification only.
- Every period boundary goes through `zonedDayKey(when, timezone)`. Never
  `toISOString().split('T')[0]`.
- Aggregate in SQL. Never sum money or minutes in JS over a PostgREST `.select()` — it caps
  silently at 1,000 rows.

### Step 4 — Self-verification before declaring done

Check every item in §11 and confirm explicitly, category by category (Functional, Code
Quality, Architecture, Testing, Security, Performance, Documentation, Production Readiness).
If a category has an item you could not verify, say so rather than marking it done. State
separately which checks were *run* and which were *clicked through*.

### Step 5 — Report back

1. What was implemented, mapped to the sections above.
2. Any deviations and why.
3. Any new conventions discovered or introduced, for the handbook.
4. Any acceptance criteria that could not be fully verified, and why.
