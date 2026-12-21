import { describe, expect, it } from "vitest";
import {
  companyContactDetails,
  locationLine,
  pickMainAdmin,
  whatsappNumber,
} from "./company-contact";

const members = [
  { user_id: "u-staff", full_name: "Staff Person", email: "staff@acme.in", phone: "9999999999", account_role: "agent" },
  { user_id: "u-owner", full_name: "Asha Patel", email: "asha@acme.in", phone: "9876543210", account_role: "owner" },
];

describe("pickMainAdmin", () => {
  it("uses accounts.owner_user_id, not the row order", () => {
    expect(pickMainAdmin(members, "u-owner")?.full_name).toBe("Asha Patel");
  });

  it("falls back to the owner flag when owner_user_id is empty", () => {
    // Old accounts created before the column was populated.
    expect(pickMainAdmin(members, null)?.full_name).toBe("Asha Patel");
  });

  it("falls back to the first profile so there is always someone to ring", () => {
    const noFlag = [{ user_id: "u1", full_name: "Only Person", email: "o@x.in" }];
    expect(pickMainAdmin(noFlag, null)?.full_name).toBe("Only Person");
  });

  it("returns null for a company with no profiles at all", () => {
    expect(pickMainAdmin([], "u-owner")).toBeNull();
    expect(pickMainAdmin(null, null)).toBeNull();
  });
});

describe("companyContactDetails", () => {
  it("finds the sign-up contact on a brand-new account with no company profile", () => {
    // The case the founder reported: a sign-up came in and there was nothing on
    // screen to contact them with. Only the sign-up form has been filled.
    const details = companyContactDetails(
      { owner_user_id: "u-owner", settings: null },
      members,
    );
    expect(details.signup).toEqual({
      name: "Asha Patel",
      email: "asha@acme.in",
      phone: "9876543210",
    });
    expect(details.registered.email).toBeNull();
    expect(details.isEmpty).toBe(false);
  });

  it("reads the registered company details when the admin has filled them in", () => {
    const details = companyContactDetails(
      {
        owner_user_id: "u-owner",
        settings: {
          company_profile: {
            contact_person_name: "Ravi Desk",
            registered_email: "office@acme.in",
            registered_contact_no: "02212345678",
            address: "12 MG Road",
            pincode: "400001",
            state: "Maharashtra",
            website: "acme.in",
            gst_number: "27AAAAA0000A1Z5",
          },
        },
      },
      members,
    );
    expect(details.registered.contactPerson).toBe("Ravi Desk");
    expect(details.registered.phone).toBe("02212345678");
    expect(details.registered.gstNumber).toBe("27AAAAA0000A1Z5");
    // Both sources survive — the office line never replaces the sign-up mobile.
    expect(details.signup.phone).toBe("9876543210");
  });

  it("turns blanks and whitespace into nulls, so the screen can say Not provided", () => {
    const details = companyContactDetails(
      {
        owner_user_id: "u1",
        settings: { company_profile: { registered_email: "   ", address: "" } },
      },
      [{ user_id: "u1", full_name: "  ", email: "", phone: null }],
    );
    expect(details.signup.name).toBeNull();
    expect(details.signup.email).toBeNull();
    expect(details.registered.email).toBeNull();
    expect(details.isEmpty).toBe(true);
  });

  it("falls back to the HR mobile column when the sign-up phone is missing", () => {
    const details = companyContactDetails({ owner_user_id: "u1" }, [
      { user_id: "u1", full_name: "No Phone", email: "n@x.in", phone: null, mobile: "9000000000" },
    ]);
    expect(details.signup.phone).toBe("9000000000");
  });

  it("survives a missing account and missing members", () => {
    const details = companyContactDetails(null, null);
    expect(details.isEmpty).toBe(true);
    expect(details.signup.phone).toBeNull();
  });
});

describe("locationLine", () => {
  const blank = {
    contactPerson: null, email: null, phone: null, address: null,
    pincode: null, city: null, state: null, country: null, website: null, gstNumber: null,
  };

  it("joins only what is there", () => {
    expect(locationLine({ ...blank, city: "Mumbai", state: "Maharashtra", pincode: "400001" }))
      .toBe("Mumbai, Maharashtra, 400001");
  });

  it("is null when nothing is there, rather than a string of commas", () => {
    expect(locationLine(blank)).toBeNull();
  });
});

describe("whatsappNumber", () => {
  it("prefixes 91 on a bare 10-digit number when no country is set", () => {
    expect(whatsappNumber("9876543210")).toBe("919876543210");
    expect(whatsappNumber("98765 43210", "India")).toBe("919876543210");
  });

  it("uses a number that already carries a country code as it stands", () => {
    expect(whatsappNumber("+91 98765 43210")).toBe("919876543210");
    expect(whatsappNumber("+971 50 123 4567")).toBe("971501234567");
  });

  it("refuses to guess for a 10-digit number outside India", () => {
    // A wrong WhatsApp link is worse than no button; the number is still shown.
    expect(whatsappNumber("5551234567", "United States")).toBeNull();
  });

  it("refuses landlines, extensions and junk", () => {
    expect(whatsappNumber("022-2345")).toBeNull();
    expect(whatsappNumber("")).toBeNull();
    expect(whatsappNumber(null)).toBeNull();
    expect(whatsappNumber("not a number")).toBeNull();
  });
});
