// Answers shared by the AI Bundle admin routes. Not a route file, so Next.js
// serves nothing here.

import { NextResponse } from "next/server";
import type { serviceClient } from "@/lib/auth/superadmin";
import {
  AI_BUNDLE_MISSING_MESSAGE,
  SETTINGS_CHANGED_MESSAGE,
  isAiBundleMissing,
  isUuid,
  type FieldErrors,
} from "@/lib/admin/ai-bundle";

/** The answer to send when there is no such live company; null when there is. */
export async function findLiveAccount(
  admin: ReturnType<typeof serviceClient>,
  accountId: string,
): Promise<NextResponse | null> {
  const notFound = () => NextResponse.json({ error: "Company not found" }, { status: 404 });
  // PostgreSQL answers a malformed uuid with an error, not with "no rows".
  if (!isUuid(accountId)) return notFound();

  const { data, error } = await admin
    .from("accounts")
    .select("id")
    .eq("id", accountId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return data ? null : notFound();
}

export function invalid(fields: FieldErrors): NextResponse {
  return NextResponse.json({ error: Object.values(fields).join(" "), fields }, { status: 400 });
}

/** Somebody saved these settings after the form was opened. */
export function settingsChanged(): NextResponse {
  return NextResponse.json({ error: SETTINGS_CHANGED_MESSAGE }, { status: 409 });
}

/** PostgreSQL's unique_violation. */
export const DUPLICATE_KEY = "23505";

export function bundleDbError(error: { message: string }): NextResponse {
  return NextResponse.json(
    { error: isAiBundleMissing(error) ? AI_BUNDLE_MISSING_MESSAGE : error.message },
    { status: 400 },
  );
}
