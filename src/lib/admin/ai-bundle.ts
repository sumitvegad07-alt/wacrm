// ============================================================
// AI Bundle, Super Admin side: the rules, with no database and no clock of
// their own. Used by the /api/admin/ai-bundle routes and by the form on
// /admin/ai-bundle, so what the screen refuses and what the server refuses
// cannot drift apart.
// ============================================================

import { todayInIndia } from "@/lib/proposals/today";

/** One row of ai_bundle_accounts, without who and when. */
export interface BundleSettings {
  enabled: boolean;
  entries_per_user: number;
  /** null = every paid user of the company. */
  seats: number | null;
  max_voice_seconds: number;
  strong_percent: number;
  /** YYYY-MM-DD, the last day it works. null = no end. */
  ends_on: string | null;
  note: string | null;
}

/** As read back: with its version, the exact text PostgREST sent. */
export type StoredBundleSettings = BundleSettings & { updated_at: string };

export interface BundlePack {
  id: string;
  account_id: string;
  month: string;
  entries: number;
  note: string | null;
  created_at: string;
}

/** One company's month, from ai_bundle_admin_usage(). */
export interface BundleUsage {
  seats: number;
  entry_limit: number;
  used: number;
  photo: number;
  voice: number;
  failed: number;
  strong: number;
  cost_paise: number;
  last_used_at: string | null;
}

export interface BundleCompany {
  id: string;
  customer_id: string | null;
  name: string | null;
  settings: StoredBundleSettings | null;
  usage: BundleUsage | null;
  /** null = could not be loaded, which is not the same as none. */
  packs: BundlePack[] | null;
}

export interface BundleOverview {
  month: string;
  databaseMissing: boolean;
  /** Parts that failed to load while the settings did load. */
  problems: string[];
  ready: { photo: boolean; voice: boolean };
  companies: BundleCompany[];
}

export const AI_BUNDLE_DEFAULTS: BundleSettings = {
  enabled: false,
  entries_per_user: 150,
  seats: null,
  max_voice_seconds: 60,
  strong_percent: 30,
  ends_on: null,
  note: null,
};

/** The migration the founder has to run; named on screen while it is missing. */
export const AI_BUNDLE_MIGRATION = "20261227120000_ai_bundle.sql";
export const AI_BUNDLE_MISSING_MESSAGE = `The database part of the AI Bundle is not installed yet. Run ${AI_BUNDLE_MIGRATION} in the Supabase SQL Editor, then try again.`;

export const SETTINGS_CHANGED_MESSAGE = "These settings changed. Open them again.";

const MAX_NOTE = 500;
const MAX_SEATS = 100_000;
/** A typing guard, not a business rule: the column only asks for more than 0. */
const MAX_PACK_ENTRIES = 1_000_000;

// ---- months ------------------------------------------------

/** The month the bundle was built. There is nothing to look at before it. */
const FIRST_MONTH = "2026-12";

/** This calendar month in India, as YYYY-MM. */
export function currentMonth(now: Date = new Date()): string {
  return todayInIndia(now).slice(0, 7);
}

export function nextMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

/** YYYY-MM with a real month in it, or null. */
export function parseMonth(raw: unknown): string | null {
  return typeof raw === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw : null;
}

/** Newest first: next month (packs can be bought ahead), this one, the past. */
export function monthOptions(now: Date = new Date()): string[] {
  const last = nextMonth(currentMonth(now));
  const out: string[] = [];
  for (let m = FIRST_MONTH; m <= last; m = nextMonth(m)) out.unshift(m);
  return out;
}

export function monthLabel(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-IN", {
    timeZone: "UTC",
    month: "long",
    year: "numeric",
  });
}

// ---- reading input -----------------------------------------

/**
 * A whole number, zero or more, or null when it is anything else.
 *
 * Number("") and Number(null) are both 0, which would store "no entries at
 * all" for a box somebody merely left empty. So a blank is never a number here.
 */
export function parseWholeNumber(raw: unknown): number | null {
  if (typeof raw === "string") {
    const text = raw.trim();
    return /^\d{1,9}$/.test(text) ? Number(text) : null;
  }
  return typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 0 ? raw : null;
}

const isBlank = (raw: unknown) =>
  raw === null || (typeof raw === "string" && raw.trim() === "");

function isRealDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const t = Date.parse(`${text}T00:00:00Z`);
  // "2027-02-30" either fails to parse or rolls into March; both are refused.
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === text;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(raw: unknown): raw is string {
  return typeof raw === "string" && UUID_RE.test(raw);
}

export type FieldErrors = Record<string, string>;
export type Validated<T> = { ok: true; value: T } | { ok: false; errors: FieldErrors };

function asObject(body: unknown): Record<string, unknown> | null {
  return typeof body === "object" && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : null;
}

function readNote(raw: unknown, errors: FieldErrors): string | null {
  if (isBlank(raw)) return null;
  if (typeof raw !== "string") {
    errors.note = "Send the note as text, or blank for none.";
    return null;
  }
  const text = raw.trim();
  if (text.length > MAX_NOTE) errors.note = `Keep the note under ${MAX_NOTE} letters.`;
  return text;
}

/**
 * The whole settings form. Every field must be present: a request that leaves
 * one out is refused, because "missing" and "blank on purpose" mean different
 * things for users covered, the end date and the note.
 */
export function validateBundleSettings(
  body: unknown,
  now: Date = new Date(),
): Validated<BundleSettings> {
  const b = asObject(body);
  if (!b) return { ok: false, errors: { form: "Send the AI Bundle settings." } };
  const errors: FieldErrors = {};

  const whole = (key: string, label: string, min: number, max: number): number => {
    const n = parseWholeNumber(b[key]);
    if (n === null || n < min || n > max) {
      errors[key] = `${label} must be a whole number from ${min} to ${max}.`;
      return min;
    }
    return n;
  };

  if (typeof b.enabled !== "boolean") errors.enabled = "Say whether the bundle is on or off.";

  const entries_per_user = whole("entriesPerUser", "Entries per user", 0, 10_000);
  const max_voice_seconds = whole("maxVoiceSeconds", "Longest voice note", 5, 120);
  const strong_percent = whole("strongPercent", "Strong share", 0, 100);
  const seats = isBlank(b.seats) ? null : whole("seats", "Users covered", 1, MAX_SEATS);

  let ends_on: string | null = null;
  if (!isBlank(b.endsOn)) {
    if (typeof b.endsOn !== "string" || !isRealDate(b.endsOn.trim())) {
      errors.endsOn = "Choose a real date, or leave it blank for no end.";
    } else {
      ends_on = b.endsOn.trim();
      if (b.enabled === true && ends_on < todayInIndia(now)) {
        errors.endsOn = "This date has passed. Choose a later date, or turn the bundle off.";
      }
    }
  }

  const note = readNote(b.note, errors);

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      enabled: b.enabled === true,
      entries_per_user,
      seats,
      max_voice_seconds,
      strong_percent,
      ends_on,
      note,
    },
  };
}

/**
 * Which version of the settings the form was opened on: the stored updated_at,
 * null for "there was no row", undefined when it was not sent.
 *
 * Kept as text on purpose. A JS Date holds milliseconds and PostgreSQL holds
 * microseconds, so a round trip through Date would never match again.
 */
export function readSettingsVersion(body: unknown): string | null | undefined {
  const version = asObject(body)?.updatedAt;
  return version === null || (typeof version === "string" && version !== "") ? version : undefined;
}

export function validateBundlePack(
  body: unknown,
  now: Date = new Date(),
): Validated<{ id: string; month: string; entries: number; note: string | null }> {
  const b = asObject(body);
  if (!b) return { ok: false, errors: { form: "Send the pack." } };
  const errors: FieldErrors = {};

  // Made by the browser, so that sending the same pack twice adds it once.
  const id = isUuid(b.id) ? b.id.toLowerCase() : null;
  if (id === null) errors.form = "Send an id for the pack.";

  const entries = parseWholeNumber(b.entries);
  if (entries === null || entries < 1 || entries > MAX_PACK_ENTRIES) {
    errors.entries = `Entries must be a whole number from 1 to ${MAX_PACK_ENTRIES}.`;
  }

  const month = parseMonth(b.month);
  const thisMonth = currentMonth(now);
  if (month === null || (month !== thisMonth && month !== nextMonth(thisMonth))) {
    errors.month = "A pack can be added for this month or the next month only.";
  }

  const note = b.note === undefined ? null : readNote(b.note, errors);

  if (id === null || entries === null || month === null || Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, value: { id, month: `${month}-01`, entries, note } };
}

// ---- what changed, for the audit log ------------------------

export function changedSettings(
  before: BundleSettings | null,
  after: BundleSettings,
): { before: Partial<BundleSettings> | null; after: Partial<BundleSettings> } | null {
  if (!before) return { before: null, after };
  const keys = (Object.keys(after) as (keyof BundleSettings)[]).filter(
    (k) => before[k] !== after[k],
  );
  if (keys.length === 0) return null;
  const pick = (row: BundleSettings): Partial<BundleSettings> =>
    Object.fromEntries(keys.map((k) => [k, row[k]]));
  return { before: pick(before), after: pick(after) };
}

// ---- reading the list ----------------------------------------

type StateInput = Pick<BundleSettings, "enabled" | "ends_on">;

/** "ended" is switched on with a last day that has gone by: it does not work. */
export function bundleState(
  settings: StateInput | null,
  now: Date = new Date(),
): "on" | "ended" | "off" {
  if (!settings?.enabled) return "off";
  return settings.ends_on !== null && settings.ends_on < todayInIndia(now) ? "ended" : "on";
}

/** On first, then companies that had it, then everyone else; by name in each. */
export function sortBundleCompanies<T extends { name: string | null; settings: StateInput | null }>(
  rows: T[],
  now: Date = new Date(),
): T[] {
  const rank = (r: T) => (bundleState(r.settings, now) === "on" ? 0 : r.settings ? 1 : 2);
  return [...rows].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.name ?? "").localeCompare(b.name ?? "", "en", { sensitivity: "base" }),
  );
}

/**
 * The migration has not been run: the settings table itself is not there.
 * Narrow on purpose. Any other failure, a missing column included, must show as
 * a failure, because "not installed, no company is affected" would be untrue.
 * Works from the message alone because fetchAllRows() hands on only that.
 */
export function isAiBundleMissing(
  err: { message?: string | null } | null | undefined,
): boolean {
  const message = err?.message ?? "";
  return (
    !/\bcolumn\b/i.test(message) &&
    (/relation "(public\.)?ai_bundle_accounts" does not exist/.test(message) ||
      /table 'public\.ai_bundle_accounts' in the schema cache/.test(message))
  );
}
