import { describe, expect, it } from "vitest";
import { buildSignupMetadata } from "./signup-metadata";

describe("buildSignupMetadata", () => {
  it("keeps the five fields the form collects", () => {
    expect(
      buildSignupMetadata({
        full_name: "Asha Patel",
        company_name: "Acme Corp",
        sales_users: "5",
        phone: "+91 97220 74310",
        plan: "CRM_SFA",
      }),
    ).toEqual({
      full_name: "Asha Patel",
      company_name: "Acme Corp",
      sales_users: 5,
      phone: "+91 97220 74310",
      plan: "CRM_SFA",
    });
  });

  // THE REASON THIS FILE EXISTS. handle_new_user() reads raw_user_meta_data and
  // treats these two keys as instructions: member_of_account puts the new login
  // inside an existing tenant (with a profiles row in it), skip_account_provision
  // makes no account at all. A public sign-up must not be able to say either.
  it("drops metadata that would re-point the handle_new_user trigger", () => {
    const meta = buildSignupMetadata({
      full_name: "Attacker",
      member_of_account: "11111111-1111-1111-1111-111111111111",
      skip_account_provision: "true",
      is_superadmin: true,
    } as Record<string, unknown>);

    expect(meta).not.toHaveProperty("member_of_account");
    expect(meta).not.toHaveProperty("skip_account_provision");
    expect(meta).not.toHaveProperty("is_superadmin");
  });

  it("omits the plan unless it is a known plan code, so the trigger defaults to CRM", () => {
    expect(buildSignupMetadata({ plan: "ENTERPRISE_FREE" })).not.toHaveProperty(
      "plan",
    );
    expect(buildSignupMetadata({})).not.toHaveProperty("plan");
  });

  it("accepts a plan in any case", () => {
    expect(buildSignupMetadata({ plan: "sfa" }).plan).toBe("SFA");
  });

  it("trims the text fields and never leaves them undefined", () => {
    expect(buildSignupMetadata({ full_name: "  Asha  ", phone: 9722074310 })).toMatchObject(
      { full_name: "Asha", company_name: "", phone: "" },
    );
  });

  it("reads the seat count as a positive whole number, else null", () => {
    expect(buildSignupMetadata({ sales_users: 12 }).sales_users).toBe(12);
    expect(buildSignupMetadata({ sales_users: "7.9" }).sales_users).toBe(7);
    expect(buildSignupMetadata({ sales_users: "" }).sales_users).toBeNull();
    expect(buildSignupMetadata({ sales_users: "0" }).sales_users).toBeNull();
    expect(buildSignupMetadata({ sales_users: "lots" }).sales_users).toBeNull();
    expect(buildSignupMetadata({}).sales_users).toBeNull();
  });
});
