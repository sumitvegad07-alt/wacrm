import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { mayResetPassword, staffEditRefusal, takesOverOwner } from "./login-protection";

const owner = { user_id: "owner", account_role: "owner", status: "active", employee_role_id: "r1" };

describe("the owner's login", () => {
  it("cannot be taken over or switched off by another admin", () => {
    for (const u of [
      { password: "secret1" },
      { status: "inactive" },
      { account_role: "agent" },
      { employee_role_id: "r2" },
      { web_access: false },
      { mobile_access: false },
    ]) {
      expect(takesOverOwner(owner, u, "admin"), JSON.stringify(u)).toBe(true);
    }
  });

  it("lets another admin save the form with nothing protected changed", () => {
    const form = { full_name: "New", status: "active", account_role: "owner", employee_role_id: "r1", web_access: true };
    expect(takesOverOwner(owner, form, "admin")).toBe(false);
    expect(takesOverOwner({ ...owner, employee_role_id: null }, { employee_role_id: "" }, "admin")).toBe(false);
  });

  it("is the owner's own to change, and other people are not affected", () => {
    expect(takesOverOwner(owner, { password: "secret1" }, "owner")).toBe(false);
    expect(takesOverOwner({ ...owner, account_role: "agent" }, { password: "secret1" }, "admin")).toBe(false);
  });
});

describe("a person with Manage Employees who is not an admin", () => {
  const rep = { user_id: "rep", account_role: "agent", status: "active", employee_role_id: "r2", email: "rep@x.in" };
  const refuse = (u: Record<string, unknown>, target = rep, caller = "hr", full = false) => staffEditRefusal(target, u, caller, full);

  it("edits ordinary staff", () => {
    expect(refuse({ full_name: "New", email: "REP@x.in", employee_role_id: "r3" })).toBeNull();
  });
  it("cannot make or change an admin, or take over a login", () => {
    expect(refuse({ full_name: "x" }, { ...rep, account_role: "admin" })).toBeTruthy();
    expect(refuse({ account_role: "admin" })).toBeTruthy();
    expect(refuse({ employee_role_id: "r9" }, rep, "hr", true)).toBeTruthy();
    expect(refuse({ password: "secret1" })).toBeTruthy();
    expect(refuse({ email: "mine@x.in" })).toBeTruthy();
  });
  it("cannot raise their own role", () => {
    expect(refuse({ employee_role_id: "r3" }, rep, "rep")).toBeTruthy();
  });
});

describe("a superadmin's password", () => {
  const sa = { user_id: "sa", is_superadmin: true };
  it("is reset only by them or the founder", () => {
    expect(mayResetPassword(sa, { userId: "other", isFounder: false })).toBe(false);
    expect(mayResetPassword(sa, { userId: "sa", isFounder: false })).toBe(true);
    expect(mayResetPassword(sa, { userId: "f", isFounder: true })).toBe(true);
    expect(mayResetPassword({ ...sa, is_superadmin: false }, { userId: "other", isFounder: false })).toBe(true);
  });
});

it("both routes ask before they write", () => {
  const read = (...p: string[]) => readFileSync(join(process.cwd(), "src", "app", "api", ...p, "route.ts"), "utf8");
  const team = read("team", "employees");
  expect(team.indexOf("takesOverOwner(target")).toBeGreaterThan(-1);
  expect(team.indexOf("takesOverOwner(target")).toBeLessThan(team.indexOf("updateUserById"));
  const reset = read("admin", "users", "password");
  expect(reset.indexOf("!mayResetPassword(")).toBeGreaterThan(-1);
  expect(reset.indexOf("!mayResetPassword(")).toBeLessThan(reset.indexOf("updateUserById"));
});
