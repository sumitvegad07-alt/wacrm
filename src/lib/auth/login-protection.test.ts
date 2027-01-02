import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { mayResetPassword, takesOverOwner } from "./login-protection";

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
