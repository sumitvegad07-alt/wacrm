-- ============================================================
-- 20261214120000_protect_last_full_access_role.sql
--
-- The last role carrying permissions {"all": true} cannot be deleted.
--
-- WHY. Customer 001317 (Greensew Infratech) deleted its seeded "Admin" role —
-- the account's only Full Access role. Two things made that unrecoverable:
--   * profiles.employee_role_id is ON DELETE SET NULL (migration 054), so the
--     delete silently unhooked the account owner as well, and
--   * the Roles editor could only ever REMOVE the wildcard ("Switch to
--     granular"); nothing put it back. The tenant was left permanently unable
--     to appoint an admin.
-- Nothing looked broken, because handle_new_user pins the signup user to
-- account_role 'owner' and useAuth's hasPermission bypasses everything for an
-- owner. It surfaced eleven days later, as "where did our Admin role go?".
--
-- The web app now refuses the delete (src/lib/auth/full-access.ts) and offers a
-- "Give Full Access" button. This trigger is the real ceiling: the app is one
-- client of this table, and a direct API call, a script or a SQL console is
-- not bound by it.
--
-- ── The five questions ───────────────────────────────────────────────────────
--
-- 1. A SECOND foreign key between these tables? No. This migration adds no
--    column and no foreign key — one function and one trigger.
--
-- 2. Does a touched column appear in a .select() string in either repo? No
--    column changes. `employee_roles(id, name, permissions)` embeds in
--    use-auth.tsx and the employees page keep working unchanged; PostgREST
--    resolves them exactly as before, since no relationship is added.
--
-- 3. A new trigger on a written table — so it needs scenarios. It has seven:
--    supabase/tests/93_full_access_role_guard.sql, G1–G7, including G5, which
--    exists because this trigger could so easily have broken tenant deletion.
--
-- 4. Can an EXISTING row fail the new rule? No. The rule is evaluated only when
--    somebody deletes a row; it never runs on INSERT or UPDATE, so no stored
--    row becomes invalid and no existing write path starts failing. Switching a
--    role from Full Access to granular is still allowed — the role itself stays,
--    and an owner can switch it back, so nothing becomes unrecoverable that way.
--
-- 5. What happens to a tenant who has not configured this? Nothing. A tenant
--    with no Full Access role at all (001317 until its repair script runs) is
--    unaffected: there is nothing for the guard to protect, and ordinary roles
--    delete exactly as before.
--
-- ── The trap this had to avoid ───────────────────────────────────────────────
--
-- employee_roles.account_id is ON DELETE CASCADE. A guard that fires inside
-- that cascade makes it impossible to delete an ACCOUNT ever again — tenant
-- purges, and the DB suite's own fixture, which clears its tenants by deleting
-- the account row. So the guard stands down when the parent account is already
-- gone: by the time a cascade deletes the children, the parent row has been
-- deleted earlier in the same transaction and is no longer visible here.
--
-- Note also that PostgreSQL does not fire ordinary triggers while
-- session_replication_role = 'replica', which is how the Singapore → Mumbai
-- restore was run, so a future --data-only restore is not affected either.
-- ============================================================

CREATE OR REPLACE FUNCTION public.protect_last_full_access_role()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  remaining integer;
BEGIN
  -- Only the wildcard is protected. Every ordinary role deletes as before.
  -- The role's NAME is irrelevant: a tenant may rename "Admin", or hold full
  -- access on a role called something else entirely.
  IF coalesce(OLD.permissions ->> 'all', '') <> 'true' THEN
    RETURN OLD;
  END IF;

  -- Documented escape hatch for support work that really must remove a
  -- tenant's roles directly:
  --   SET LOCAL app.allow_full_access_role_delete = 'on';
  -- Nothing in the app sets it, and PostgREST cannot: it only forwards
  -- request.* settings, not app.*.
  IF coalesce(current_setting('app.allow_full_access_role_delete', true), '') = 'on' THEN
    RETURN OLD;
  END IF;

  -- The account itself is being deleted and this row is the ON DELETE CASCADE
  -- that follows. The parent has already gone in this transaction, so there is
  -- no account left to protect — stand down, or no tenant could ever be
  -- deleted again (scenario G5).
  IF NOT EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = OLD.account_id) THEN
    RETURN OLD;
  END IF;

  -- Per ACCOUNT, never globally (scenario G6), and regardless of status: a
  -- switched-off Full Access role still counts, because switching it back on
  -- is the one move left to a tenant that has no other (scenario G7).
  SELECT count(*) INTO remaining
  FROM public.employee_roles r
  WHERE r.account_id = OLD.account_id
    AND r.id <> OLD.id
    AND r.permissions ->> 'all' = 'true';

  IF remaining = 0 THEN
    RAISE EXCEPTION
      'Cannot delete "%": it is the only role with Full Access. Give another role Full Access first.',
      OLD.name
      USING ERRCODE = 'restrict_violation',
            HINT = 'Team > Roles > pick another role > Give Full Access, then delete this one.';
  END IF;

  -- BEFORE DELETE returns OLD to let the delete proceed. Never RETURN NULL
  -- here: that would silently cancel the delete and report success.
  RETURN OLD;
END;
$$;

COMMENT ON FUNCTION public.protect_last_full_access_role() IS
  'Refuses deletion of an account''s only employee_roles row carrying permissions->>''all'' = ''true''. Stands down inside the accounts ON DELETE CASCADE. Added 2026-12-14 after customer 001317 deleted its Admin role and could not create another.';

DROP TRIGGER IF EXISTS employee_roles_protect_last_full_access ON public.employee_roles;
CREATE TRIGGER employee_roles_protect_last_full_access
  BEFORE DELETE ON public.employee_roles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_last_full_access_role();
