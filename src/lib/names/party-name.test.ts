import { describe, expect, test } from "vitest";
import { customerName, leadName, partyName } from "./party-name";

describe("customerName", () => {
  // The founder's own example, which is the test this file exists for.
  test("the business, not the person who answers the phone", () => {
    expect(customerName({ company: "Migration Pharm", name: "Kantilal Mahiwal" }, "-")).toBe(
      "Migration Pharm",
    );
  });

  test("a customer entered with no company falls back to the person", () => {
    expect(customerName({ company: null, name: "Kantilal Mahiwal" }, "-")).toBe("Kantilal Mahiwal");
  });

  test("blank and whitespace company are not a name", () => {
    expect(customerName({ company: "   ", name: "Kantilal" }, "-")).toBe("Kantilal");
    expect(customerName({ company: "", name: "Kantilal" }, "-")).toBe("Kantilal");
  });

  test("nothing at all gives the caller's own empty text", () => {
    expect(customerName({}, "-")).toBe("-");
    expect(customerName(null, "Unnamed Customer")).toBe("Unnamed Customer");
  });
});

describe("leadName", () => {
  test("the business, never the contact person", () => {
    expect(
      leadName({ company: "Surya Park", name: "Surya Park", contact_person: "Geeta Chokshi" }, "-"),
    ).toBe("Surya Park");
  });

  test("contact_person is not a fallback — it is a different field", () => {
    expect(leadName({ company: null, name: null, contact_person: "Geeta Chokshi" }, "-")).toBe("-");
  });
});

describe("partyName", () => {
  test("a record on a customer reads the customer", () => {
    expect(
      partyName({ contact: { company: "Migration Pharm", name: "Kantilal" }, lead: null }, "-"),
    ).toBe("Migration Pharm");
  });

  test("a record on a lead reads the lead", () => {
    expect(partyName({ contact: null, lead: { company: "Surya Park" } }, "-")).toBe("Surya Park");
  });

  test("neither gives the fallback", () => {
    expect(partyName({}, "Unknown customer")).toBe("Unknown customer");
  });
});
