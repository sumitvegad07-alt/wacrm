-- ============================================================================
-- 20261224120000_leave_visibility_own_only.sql
--
-- SECURITY FIX — every employee could read every other employee's leave.
--
-- ROOT CAUSE. `leaves_select` and `leave_days_select` read `view_leaves` as an
-- ACCOUNT-WIDE visibility grant:
--
--     OR has_permission(auth.uid(), account_id, 'view_leaves')
--
-- But `view_leaves` is the MODULE-ACCESS right — "may open the Leaves screen"
-- — and `provision-account` seeds it `true` on the default "Sales Executive"
-- role at every signup. On 2026-12-24, 27 of the 29 non-wildcard active roles
-- across 23 accounts carried it. So on almost every tenant, every field rep
-- who could open Leaves at all read the whole company's requests. Nobody had
-- to tick anything wrong; the default role was enough.
--
-- Reported for 001317 Greensew Infratech Pvt Ltd, where two agents could each
-- read the other's requests. Their phones listed all 8 of the account's leave
-- rows, belonging to 6 different employees.
--
-- This is the same shape as the Activity Management leak fixed on 2026-11-09:
-- a right to reach a SCREEN was being read as a right to see everything on it.
--
-- THE RULE NOW (founder, 2026-12-24):
--
--   `view_leaves`                → may open Leaves and see THEIR OWN leave.
--                                  Nothing more. This is the fix.
--   `approve_leaves`             → may see the account's leave and decide on
--                                  it. UNCHANGED and deliberately so: "if they
--                                  can't see they can't approve", so this right
--                                  has to carry visibility with it. It is NOT
--                                  seeded on any default role — only an admin
--                                  who ticks it hands it out, which is how a
--                                  manager is given their team's requests.
--   reporting manager            → their downline at any depth, and anyone
--                                  whose designated approver they are
--                                  (profiles.default_approver_id). The leave
--                                  spec put the approver at "reporting manager
--                                  at any depth" from the start.
--   owner / admin / {all:true}   → every leave in the account.
--   everyone else                → their own leave, and nothing else.
--
-- WHAT THIS DOES NOT FIX, because it is a setting and not a bug: an account
-- that ticks `approve_leaves` on an ordinary role gives that role the company's
-- leave, by design. 001317 has it on STP Operator, Site Engineer and Field
-- Sales — all three of its field roles — which is why its reps still see each
-- other after this migration until those ticks come off. That is a change to
-- their roles, not to the product.
--
-- UPDATE IS NARROWED THE SAME WAY. An UPDATE policy is evaluated independently
-- of the SELECT policy, so scoping reads alone would leave the hole open to a
-- raw `PATCH /rest/v1/leaves?id=eq.<uuid>`: `manage_leaves` — seeded on every
-- default role, and meaning "may apply on someone's behalf", an INSERT power —
-- granted account-wide UPDATE here, so any rep could cancel, edit or re-status
-- any colleague's request without ever being able to read it. `manage_leaves`
-- keeps its real job in `leaves_insert` and inside `create_leave_request`.
--
-- `update_leave_status` needs no change: it is SECURITY INVOKER, so its own
-- `SELECT … INTO v_leave` and its UPDATE both run through the policies below,
-- and every caller it still accepts — admin, approve_leaves, reporting manager,
-- self-while-Pending — passes them.
-- ============================================================================

-- ── helper: may the caller act as p_employee's leave approver? ──────────────
-- Reporting manager at any depth, or their explicitly designated approver.
-- Never true for the employee themselves — the "own leave" branch covers that
-- case and carries its own status guard on UPDATE, which must not be bypassed.
--
-- SECURITY DEFINER so the profiles lookup is not itself subject to RLS, exactly
-- like is_in_downline / get_approver / data_scope_allows. STABLE so the planner
-- may hoist it. auth.uid() is wrapped in a scalar subquery for the initplan
-- optimisation applied to every policy in
-- 20260913120000_perf_rls_initplan_optimization.sql.
CREATE OR REPLACE FUNCTION public.is_leave_approver_for(
  p_employee_id UUID,
  p_account_id  UUID
)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM profiles me
     WHERE me.user_id    = (SELECT auth.uid())
       AND me.account_id = p_account_id
       AND me.id IS DISTINCT FROM p_employee_id
       AND (
         is_in_downline(me.id, p_employee_id)
         OR get_approver(p_employee_id) = me.id
       )
  );
$$;

REVOKE ALL ON FUNCTION public.is_leave_approver_for(UUID, UUID) FROM public;
GRANT EXECUTE ON FUNCTION public.is_leave_approver_for(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_leave_approver_for(UUID, UUID) TO service_role;

COMMENT ON FUNCTION public.is_leave_approver_for(UUID, UUID) IS
  'TRUE when the signed-in user is p_employee_id''s reporting manager (any depth) or their designated approver. Never TRUE for the employee themselves. Used by the leaves / leave_days RLS policies.';


-- ── leaves: who may READ a request ─────────────────────────────────────────
-- `view_leaves` is gone from this list. That is the whole fix.
DROP POLICY IF EXISTS leaves_select ON public.leaves;
CREATE POLICY leaves_select ON public.leaves
  FOR SELECT USING (
    is_account_member(account_id)
    AND (
      is_account_member(account_id, 'admin'::account_role_enum)
      OR employee_id IN (
           SELECT profiles.id FROM profiles
            WHERE profiles.user_id = (SELECT auth.uid())
         )
      OR has_permission((SELECT auth.uid()), account_id, 'approve_leaves'::text)
      OR is_leave_approver_for(employee_id, account_id)
    )
  );


-- ── leave_days: the per-day rows, same rule ────────────────────────────────
-- These carry employee_id and account_id of their own precisely so the policy
-- needs no join back into `leaves`; keep the two rules identical or the parent
-- and its days disagree and the detail screen half-renders.
DROP POLICY IF EXISTS leave_days_select ON public.leave_days;
CREATE POLICY leave_days_select ON public.leave_days
  FOR SELECT USING (
    is_account_member(account_id)
    AND (
      is_account_member(account_id, 'admin'::account_role_enum)
      OR employee_id IN (
           SELECT profiles.id FROM profiles
            WHERE profiles.user_id = (SELECT auth.uid())
         )
      OR has_permission((SELECT auth.uid()), account_id, 'approve_leaves'::text)
      OR is_leave_approver_for(employee_id, account_id)
    )
  );


-- ── leaves: who may WRITE to a request ─────────────────────────────────────
-- `manage_leaves` is gone from this policy; see the header. The self branch
-- keeps its status guard: an employee may touch their own request only while it
-- is Pending, and the WITH CHECK repeats that so a raw REST call cannot
-- self-approve by writing the column directly.
DROP POLICY IF EXISTS leaves_update ON public.leaves;
CREATE POLICY leaves_update ON public.leaves
  FOR UPDATE USING (
    is_account_member(account_id)
    AND (
      is_account_member(account_id, 'admin'::account_role_enum)
      OR has_permission((SELECT auth.uid()), account_id, 'approve_leaves'::text)
      OR is_leave_approver_for(employee_id, account_id)
      OR (
        employee_id IN (
          SELECT profiles.id FROM profiles
           WHERE profiles.user_id = (SELECT auth.uid())
        )
        AND status = 'Pending'
      )
    )
  )
  WITH CHECK (
    is_account_member(account_id)
    AND (
      is_account_member(account_id, 'admin'::account_role_enum)
      OR has_permission((SELECT auth.uid()), account_id, 'approve_leaves'::text)
      OR is_leave_approver_for(employee_id, account_id)
      OR (
        employee_id IN (
          SELECT profiles.id FROM profiles
           WHERE profiles.user_id = (SELECT auth.uid())
        )
        AND status IN ('Pending', 'Cancelled')
      )
    )
  );
