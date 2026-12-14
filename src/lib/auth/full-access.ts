// ============================================================
// Full Access (the `all` wildcard) — pure guards, no I/O.
//
// A role carrying `permissions.all === true` bypasses every permission check,
// and it is what `account_role` is derived from: a member holding one resolves
// to 'admin' (see lib/auth/display-role.ts and the employee APIs), everyone
// else to 'agent'. A signup seeds exactly one — "Admin" — and assigns it to the
// creator (api/provision-account).
//
// Two things were missing, both found on tenant 001317 (2026-12-14):
//
//   1. Deleting it was allowed. `profiles.employee_role_id` is ON DELETE SET
//      NULL (migration 054), so the delete silently unhooked the owner and left
//      the account with no full-access role. Nothing looked broken — the signup
//      trigger pins the creator to account_role 'owner', which bypasses
//      hasPermission anyway — so nobody noticed for eleven days.
//   2. There was no way back. The editor's only full-access control REMOVES the
//      wildcard ("Switch to granular"); nothing adds it. Once the seeded role is
//      gone, the tenant can never make another admin, on any screen.
//
// Granting full access is an escalation, so it is NOT something a granular role
// holding "Create / Edit Roles & Permissions" may do — that role would mint
// itself a wildcard. Owner, an existing full-access admin, or a superadmin.
// ============================================================

import type { AccountRole } from "./roles";
import { hasMinRole } from "./roles";

/** The shape these guards need — an employee_roles row, or a draft of one. */
export interface FullAccessRoleLike {
  id: string;
  name: string;
  permissions?: { all?: boolean } | Record<string, unknown> | null;
}

/** True when the role carries the `all` wildcard. The NAME means nothing: a
 *  tenant may rename "Admin" or create "Manager" with full access.
 *
 *  Accepts the boolean AND the string "true", because that is exactly what
 *  grants the role full access everywhere else: rbac.ts's isTrue() takes both,
 *  and the SQL side reads `permissions ->> 'all' = 'true'`, which renders a
 *  JSON boolean and a JSON string identically. A stricter test here would have
 *  left a role that the app treats as full access unprotected by the guard. */
export function isFullAccessRole(role: FullAccessRoleLike | null | undefined): boolean {
  const all = (role?.permissions as { all?: unknown } | null | undefined)?.all;
  return all === true || all === "true";
}

export type DeleteRoleVerdict = { ok: true } | { ok: false; reason: string };

/**
 * May this role be deleted? Everything is deletable except the last role that
 * carries full access — removing that one leaves the account unable to appoint
 * another admin.
 *
 * `allRoles` is the account's current role list. A target that is not in it is
 * refused rather than counted around: a stale list (a second tab, another admin
 * mid-edit) must not be what decides this.
 */
export function canDeleteEmployeeRole(
  target: FullAccessRoleLike,
  allRoles: readonly FullAccessRoleLike[],
): DeleteRoleVerdict {
  if (!isFullAccessRole(target)) return { ok: true };

  const present = allRoles.some((r) => r.id === target.id);
  if (!present) {
    return {
      ok: false,
      reason:
        "This role list is out of date. Reload the page and try again.",
    };
  }

  const fullAccessCount = allRoles.filter(isFullAccessRole).length;
  if (fullAccessCount <= 1) {
    return {
      ok: false,
      reason:
        `"${target.name}" is the only role with Full Access. Deleting it would leave nobody able to ` +
        "appoint an admin. Give another role Full Access first, then delete this one.",
    };
  }
  return { ok: true };
}

/**
 * May this user mark a role Full Access? Owner, an existing full-access admin
 * (account_role 'admin' IS the wildcard, derived), or a superadmin on support.
 * Deliberately NOT a permission key — manage_roles must not escalate itself.
 */
export function canGrantFullAccess(
  accountRole: AccountRole | null,
  isSuperadmin: boolean,
): boolean {
  if (isSuperadmin) return true;
  if (!accountRole) return false;
  return hasMinRole(accountRole, "admin");
}
