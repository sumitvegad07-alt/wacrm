// ============================================================
// What to call a customer or a lead on screen.
//
// The founder's rule, 2026-11-29, after reports named the wrong party:
//
//   "migration pharm is customer and kantilal mahiwal is the contact person,
//    then all the reports must show migration pharm, not kantilal mahiwal."
//
// A customer is a BUSINESS. `contacts.company` holds the business, and
// `contacts.name` holds the person who answers the phone there — which is
// genuinely useful, and is not the customer's name. The same split exists on
// leads: `leads.company`/`leads.name` is the business, `leads.contact_person`
// is the person.
//
// Scattering `c.company || c.name` across forty screens is how half of them
// end up saying the person: each one is one `||` away from being wrong, and
// nothing fails when it is. So the rule lives here and the screens ask.
// ============================================================

/** The shape every caller has: a row with some of these columns selected. */
export interface PartyLike {
  company?: string | null;
  name?: string | null;
}

/** A lead's own shape. `name` is the business; `contact_person` is the human. */
export interface LeadLike extends PartyLike {
  contact_person?: string | null;
}

/**
 * The business name of a customer.
 *
 * `fallback` is what to show when neither column holds anything — a dash on a
 * table cell, "Unnamed Customer" in a heading. Deliberately required at the
 * call site rather than defaulted: the right empty text is different in a
 * column, a title and an export, and a silent default is how "Unknown" ends up
 * in a printed invoice.
 *
 * NOTE: a row that selected `name` but not `company` will quietly read as the
 * person — the SELECT has to ask for `company` too. That is the one way to get
 * this wrong from here, and it is why `partyName` exists rather than each
 * screen writing the `||` itself: one place to grep.
 */
export function customerName(party: PartyLike | null | undefined, fallback: string): string {
  return clean(party?.company) ?? clean(party?.name) ?? fallback;
}

/**
 * The business name of a lead.
 *
 * Same rule, and `contact_person` is never the answer here — it is the person
 * at that business, offered as its own field on the lead screens.
 */
export function leadName(lead: LeadLike | null | undefined, fallback: string): string {
  return clean(lead?.company) ?? clean(lead?.name) ?? fallback;
}

/**
 * Whichever of the two this record belongs to.
 *
 * Orders, quotations, visits and tasks can each hang off a customer OR a lead,
 * and every one of them was writing the same three-term `||` chain.
 */
export function partyName(
  party: { contact?: PartyLike | null; lead?: LeadLike | null },
  fallback: string,
): string {
  return (
    clean(party.contact?.company) ??
    clean(party.contact?.name) ??
    clean(party.lead?.company) ??
    clean(party.lead?.name) ??
    fallback
  );
}

/** Blank, whitespace and the string "null" are all "nothing here". */
function clean(v: string | null | undefined): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t === "" || t.toLowerCase() === "null" ? null : t;
}
