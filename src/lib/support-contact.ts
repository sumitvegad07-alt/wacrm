// ============================================================
// How a customer reaches OZZO.
//
// There was no such constant before 2026-12-24 — support details lived only
// per onboarding template (`support_whatsapp_url`), and every phone number
// written into this codebase is a placeholder like +919876543210. That was
// fine while nothing printed a number; the expired screen prints one.
//
// These are OZZO's PUBLISHED business details, the same ones on ozzo.co.in
// (ozzo-site/src/lib/site.ts → `contact`). Deliberately not the founder's
// personal address: this goes on a screen every locked-out customer reads.
//
// If the business number or mailbox changes, change it here AND in
// ozzo-site/src/lib/site.ts. Two repositories, no shared package — so the
// comment is the only thing keeping them together.
// ============================================================

/** Shown to a person. */
export const SUPPORT_PHONE_DISPLAY = "+91 92271 26301";

/** For a `tel:` link — no spaces, country code, leading +. */
export const SUPPORT_PHONE_E164 = "+919227126301";

/** For a `wa.me` link — digits only, country code first. */
export const SUPPORT_WHATSAPP = "919227126301";

/** The shared mailbox. Sales and support are the same inbox today. */
export const SUPPORT_EMAIL = "hello@ozzo.co.in";
