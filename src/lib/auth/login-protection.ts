/**
 * Whose login another admin may not touch.
 *
 * Both rules sit in routes that use the service-role key, where the database
 * asks nothing, so they are kept here where they can be tested.
 */

type OwnerTarget = {
  user_id: string | null;
  account_role: string | null;
  status: string | null;
  employee_role_id: string | null;
  email?: string | null;
};

/**
 * True when this update would take over, demote or switch off the account
 * owner's login and the caller is not that owner. The employee form sends every
 * field on each save, so an unchanged value is allowed through.
 */
export function takesOverOwner(
  target: OwnerTarget,
  updates: Record<string, unknown>,
  callerUserId: string,
): boolean {
  if (target.account_role !== "owner" || target.user_id === callerUserId) return false;
  const changed = (key: "status" | "account_role" | "employee_role_id") =>
    key in updates && (updates[key] || null) !== (target[key] || null);
  return (
    Boolean(updates.password) ||
    changesEmail(target, updates) ||
    changed("status") ||
    changed("account_role") ||
    changed("employee_role_id") ||
    updates.web_access === false ||
    updates.mobile_access === false
  );
}

/** The employee form sends the email on every save; only a different one counts. */
function changesEmail(target: OwnerTarget, updates: Record<string, unknown>): boolean {
  const next = String(updates.email ?? "").trim().toLowerCase();
  return next !== "" && next !== (target.email ?? "").toLowerCase();
}

/**
 * What a person with Manage Employees, who is not an admin, may not do. Returns
 * the reason, or null when the change is allowed. Without these limits the right
 * to edit staff would be the right to become an admin.
 */
export function staffEditRefusal(
  target: OwnerTarget,
  updates: Record<string, unknown>,
  callerUserId: string,
  newRoleIsFullAccess: boolean,
): string | null {
  if (target.account_role === "owner" || target.account_role === "admin") {
    return "Only an admin can change a person with Full Access";
  }
  if (newRoleIsFullAccess || (updates.account_role ?? target.account_role) !== target.account_role) {
    return "Only an admin can give Full Access";
  }
  if (updates.password || changesEmail(target, updates)) {
    return "Only an admin can change a login email or password";
  }
  if (
    target.user_id === callerUserId &&
    "employee_role_id" in updates &&
    (updates.employee_role_id || null) !== target.employee_role_id
  ) {
    return "You cannot change your own role";
  }
  return null;
}

/** A superadmin's login opens every tenant: only they or the founder reset it. */
export function mayResetPassword(
  target: { user_id: string; is_superadmin: boolean | null },
  caller: { userId: string; isFounder: boolean },
): boolean {
  return !target.is_superadmin || target.user_id === caller.userId || caller.isFounder;
}
