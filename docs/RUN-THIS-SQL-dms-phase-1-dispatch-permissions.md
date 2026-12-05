# Run this SQL — two new Dispatch permissions for your own team

> **This is block 3 of 3.** It does not depend on the other two, but run it
> last so the three stay in order: `RUN-THIS-SQL-dms-phase-1-rights.md`, then
> `RUN-THIS-SQL-dms-phase-1-gates.md`, then this one.

One short block. Copy everything inside the box at the bottom, paste it into
Supabase → **SQL Editor** → **Run**.

## What it gives you

**Team → Roles → Dispatch** gains two new entries:

- **Mark Dispatch In Transit**
- **Mark Dispatch Delivered**

Every role that could already create dispatches is given both, so nobody has to
go round ticking boxes. Roles that could not create dispatches get neither.

You can now set up a **Delivery Boy** role that holds *Mark Dispatch Delivered*
and *View Dispatches* and nothing else.

## The one thing to know

**Nothing uses these two yet.** The buttons that read them arrive in the next
phase. They are registered now so you can build the roles in advance.

## Order of work

Paste all three blocks first, then deploy the two apps. See the end of
`RUN-THIS-SQL-dms-phase-1-rights.md`, "Paste first, deploy second".

## What to check afterwards

Do these checks **once both apps are live**. The two new entries are on the new
admin app's Roles screen; before it is deployed they are not listed, and that
does not mean the SQL failed.

Pasting this block again breaks nothing and adds no duplicates, **but it ticks
both keys again on every role that can create dispatches.** If you have since
unticked Mark Dispatch In Transit or Mark Dispatch Delivered on a role by hand,
a re-paste switches it back on. Do not re-paste after customising roles.

1. Open **Team → Roles → Dispatch**. The two new entries are listed.
2. Open a role that creates dispatches. Both are ticked.
3. Open a role that does not. Neither is ticked.

```sql
-- ============================================================
-- Two role permissions for delivery: In Transit and Delivered.
--
-- Spec 4.6. They sit in the DISPATCH family because delivery is a property of
-- the LOAD, not of the order - spec 4.1.
--
-- has_permission needs no edit at all: it already answers any key found in
-- employee_roles.permissions, so a key exists the moment the Roles screen can
-- tick it. This file is only the backfill.
--
-- WHY A BACKFILL FOR A FEATURE THAT DOES NOT EXIST YET. Nobody loses an ability
-- here - nothing reads these keys until Phase 2. It is so that an admin whose
-- team already dispatches does not have to go round every role ticking two new
-- boxes on the day the buttons appear.
--
-- THE FIVE QUESTIONS
--   1. Second FK between these tables?  No - no FK is added.
--   2. Does a touched column appear in a .select() string?  Only
--      employee_roles.permissions, and a merge leaves every existing key as it
--      was, so no read can change shape.
--   3. New trigger/policy/constraint on a written table?  None.
--   4. Can an existing row fail the new rule?  There is no new rule; no row can
--      fail anything.
--   5. A tenant who has not configured the feature?  Nothing happens: a role
--      without create_dispatch is untouched, and a tenant with no roles has no
--      rows to touch. Owners and admins are unaffected either way, because
--      has_permission short-circuits on account_role IN ('owner','admin').
--
-- MERGE, NOT REPLACE. `permissions || '{...}'` adds the two keys and leaves
-- every existing one alone (scenario X42 measures exactly that: `=` instead of
-- `||` would strip every dispatching role bare, and nothing else watches the
-- column). IDEMPOTENT: re-running sets the same two keys to the same value.
--
-- ONE ROW PER ROLE, and no FROM clause. The Route-rights backfill
-- (20261105130000 section 3) used UPDATE ... FROM with a source that matched
-- one role twice, and PostgreSQL applied only one of the matches - a right
-- silently lost by the migration written to preserve rights. There is nothing
-- to double-match here.
-- ============================================================

begin;

UPDATE public.employee_roles
   SET permissions = permissions || jsonb_build_object(
         'mark_dispatch_in_transit', true,
         'mark_dispatch_delivered',  true)
 WHERE coalesce((permissions ->> 'create_dispatch')::boolean, false);

commit;
```
