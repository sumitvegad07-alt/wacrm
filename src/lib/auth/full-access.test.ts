// ============================================================
// 2026-12-14, tenant 001317: the account's only Full Access role ("Admin",
// seeded at signup) had been deleted from Team → Roles. Nothing stopped it,
// and `profiles.employee_role_id` is ON DELETE SET NULL (migration 054), so the
// owner's role silently became NULL. Nothing LOOKED broken, because
// `account_role = 'owner'` is pinned by the signup trigger and useAuth's
// hasPermission returns true for owner/admin — but the tenant could never
// create a full-access role again: the editor's only full-access control
// REMOVES the wildcard ("Switch to granular") and nothing puts it back.
//
// So: the last Full Access role cannot be deleted, and an owner can mark a role
// Full Access. Granting it is an escalation, so a granular role that merely
// holds "Create / Edit Roles & Permissions" must not be able to.
// ============================================================

import { describe, it, expect } from "vitest";
import {
  isFullAccessRole,
  canDeleteEmployeeRole,
  canGrantFullAccess,
} from "./full-access";

const admin = { id: "r1", name: "Admin", permissions: { all: true } };
const rep = { id: "r2", name: "Sales Executive", permissions: { view_contacts: true } };
const second = { id: "r3", name: "Co-Admin", permissions: { all: true } };

describe("isFullAccessRole", () => {
  it("is the `all` wildcard, not the name", () => {
    expect(isFullAccessRole(admin)).toBe(true);
    expect(isFullAccessRole({ id: "x", name: "Admin", permissions: {} })).toBe(false);
    expect(isFullAccessRole({ id: "x", name: "Rep", permissions: null })).toBe(false);
    expect(isFullAccessRole(rep)).toBe(false);
  });

  it("reads the wildcard the way the rest of the product does", () => {
    // rbac.ts isTrue() accepts the string, and SQL's `permissions ->> 'all'`
    // cannot tell a JSON boolean from a JSON string — both render as 'true'.
    // A stricter test here would leave a role the app treats as full access
    // unprotected by the delete guard.
    expect(isFullAccessRole({ id: "x", name: "Admin", permissions: { all: "true" } })).toBe(true);
    expect(isFullAccessRole({ id: "x", name: "Admin", permissions: { all: false } })).toBe(false);
    expect(isFullAccessRole({ id: "x", name: "Admin", permissions: { all: "false" } })).toBe(false);
  });

  it("counts a string wildcard when guarding the last role", () => {
    const stringy = { id: "r9", name: "Admin", permissions: { all: "true" } };
    expect(canDeleteEmployeeRole(stringy, [stringy, rep]).ok).toBe(false);
  });
});

describe("canDeleteEmployeeRole", () => {
  it("refuses the last Full Access role", () => {
    const result = canDeleteEmployeeRole(admin, [admin, rep]);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toMatch(/full access/i);
  });

  it("allows it once a second Full Access role exists", () => {
    expect(canDeleteEmployeeRole(admin, [admin, second, rep]).ok).toBe(true);
  });

  it("never blocks an ordinary role", () => {
    expect(canDeleteEmployeeRole(rep, [admin, rep]).ok).toBe(true);
    expect(canDeleteEmployeeRole(rep, [rep]).ok).toBe(true);
  });

  it("refuses a role that is not in the list rather than miscounting", () => {
    // A stale list (another admin deleted a role in a second tab) must not let
    // the last wildcard through on a bad count.
    expect(canDeleteEmployeeRole(admin, [rep]).ok).toBe(false);
  });
});

describe("canGrantFullAccess", () => {
  it("lets an owner or an existing full-access admin grant it", () => {
    expect(canGrantFullAccess("owner", false)).toBe(true);
    expect(canGrantFullAccess("admin", false)).toBe(true);
  });

  it("lets a superadmin grant it on a support call", () => {
    expect(canGrantFullAccess(null, true)).toBe(true);
    expect(canGrantFullAccess("agent", true)).toBe(true);
  });

  it("refuses a granular role that can only manage roles", () => {
    // This is the escalation the guard exists for: manage_roles alone resolves
    // to account_role 'agent', and must not be able to mint a wildcard.
    expect(canGrantFullAccess("agent", false)).toBe(false);
    expect(canGrantFullAccess("viewer", false)).toBe(false);
    expect(canGrantFullAccess(null, false)).toBe(false);
  });
});
