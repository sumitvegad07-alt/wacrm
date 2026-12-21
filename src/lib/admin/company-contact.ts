/**
 * How to reach a company, assembled for the superadmin company screen.
 *
 * 2026-12-21, the founder:
 *
 * > "In superadmin portal when I open Companies I can see the table but am
 * > unable to see its company data. For example I did see a new sign up but I
 * > cannot contact them, because that does not have an option to see their
 * > contact number, email address or anything like that."
 *
 * The details were always in the database — they were simply never put on a
 * screen. There are two separate sources and they fill up at different times,
 * which is the whole reason this module exists:
 *
 *  1. **The person who signed up** — `profiles` row for `accounts.owner_user_id`:
 *     name, email and `phone`, captured on the sign-up form itself. This is
 *     present for every account from the minute it is created, so it is the one
 *     that matters for a brand-new sign-up nobody has spoken to yet.
 *  2. **The registered company details** — `accounts.settings.company_profile`,
 *     which the customer's own admin fills in later under Company Profile:
 *     contact person, registered e-mail and phone, address, pincode, state,
 *     website, GST number.
 *
 * Both are returned, never merged into one "contact": a sales call wants to
 * know whether a number is the founder's own mobile from the sign-up form or an
 * office line typed in afterwards, and silently preferring one would hide the
 * other. Blank strings become null so the screen can print "Not provided"
 * rather than an empty line that looks like a bug.
 */

import { normalizePhone } from "@/lib/whatsapp/phone-utils";

/** Trim, and treat blank / non-string as missing. */
function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export interface SignupContact {
  /** The person who created the account. */
  name: string | null;
  email: string | null;
  phone: string | null;
}

export interface RegisteredContact {
  contactPerson: string | null;
  email: string | null;
  phone: string | null;
  /** Street address exactly as typed; the locality parts are separate below. */
  address: string | null;
  pincode: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  website: string | null;
  gstNumber: string | null;
}

export interface CompanyContactDetails {
  signup: SignupContact;
  registered: RegisteredContact;
  /** True when there is not one thing to call, mail or write to. */
  isEmpty: boolean;
}

/** A profile row as the superadmin users route returns it. */
export interface ContactProfileRow {
  user_id?: string | null;
  full_name?: string | null;
  email?: string | null;
  phone?: string | null;
  mobile?: string | null;
  account_role?: string | null;
}

/**
 * Pick the person who signed the company up.
 *
 * `accounts.owner_user_id` is the authority — the `handle_new_user` trigger
 * sets it to the sign-up user. `account_role === 'owner'` is only a fallback
 * for old rows where that column is empty, and it is read here as a flag, never
 * printed: "owner" is not a role in this product (lib/auth/display-role.ts).
 * Last resort is simply the first profile, so a company is never left with no
 * one to ring.
 */
export function pickMainAdmin<T extends ContactProfileRow>(
  members: readonly T[] | null | undefined,
  ownerUserId: string | null | undefined,
): T | null {
  const rows = members ?? [];
  if (rows.length === 0) return null;
  if (ownerUserId) {
    const byOwnerColumn = rows.find((m) => m.user_id === ownerUserId);
    if (byOwnerColumn) return byOwnerColumn;
  }
  return rows.find((m) => m.account_role === "owner") ?? rows[0];
}

/** An `accounts` row, as far as this module cares. */
export interface ContactAccountRow {
  owner_user_id?: string | null;
  settings?: { company_profile?: Record<string, unknown> | null } | null;
}

/** Everything the screen needs to contact one company. */
export function companyContactDetails(
  account: ContactAccountRow | null | undefined,
  members: readonly ContactProfileRow[] | null | undefined,
): CompanyContactDetails {
  const cp = account?.settings?.company_profile ?? {};
  const admin = pickMainAdmin(members, account?.owner_user_id);

  const signup: SignupContact = {
    name: text(admin?.full_name),
    email: text(admin?.email),
    // `phone` is the sign-up field; `mobile` is the separate HR column on the
    // employee record, used only if phone was never captured.
    phone: text(admin?.phone) ?? text(admin?.mobile),
  };

  const registered: RegisteredContact = {
    contactPerson: text(cp.contact_person_name),
    email: text(cp.registered_email),
    phone: text(cp.registered_contact_no),
    address: text(cp.address),
    pincode: text(cp.pincode),
    city: text(cp.city),
    state: text(cp.state),
    country: text(cp.country),
    website: text(cp.website),
    gstNumber: text(cp.gst_number),
  };

  const isEmpty =
    !signup.email &&
    !signup.phone &&
    !registered.email &&
    !registered.phone &&
    !registered.address;

  return { signup, registered, isEmpty };
}

/** City / state / pincode / country on one line, skipping what is missing. */
export function locationLine(r: RegisteredContact): string | null {
  const parts = [r.city, r.state, r.pincode, r.country].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

/**
 * A `https://wa.me/…` number, or null when it cannot be formed honestly.
 *
 * WhatsApp needs a country code and the sign-up form does not ask for one, so a
 * bare 10-digit Indian mobile — what almost every row holds — has to be given
 * one or the link opens on nothing. The rule, deliberately narrow:
 *
 *  - 10 digits and the company has named no country, or named India → prefix 91.
 *  - already 11-15 digits → assume the country code is in there, use as is.
 *  - anything else (a landline, an extension, a typo, a 10-digit number for a
 *    company that says it is elsewhere) → no link. A wrong number is worse than
 *    a missing button, and the number itself is still shown and dialable.
 */
export function whatsappNumber(
  phone: string | null | undefined,
  country?: string | null,
): string | null {
  const digits = normalizePhone(phone ?? "");
  if (!digits) return null;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  if (digits.length === 10) {
    const c = (country ?? "").trim().toLowerCase();
    const indian = c === "" || c === "india" || c === "in" || c === "bharat";
    return indian ? `91${digits}` : null;
  }
  return null;
}
