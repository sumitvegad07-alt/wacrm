import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { serviceRoleKey } from "@/lib/supabase/service-role-key";
import { buildSignupMetadata } from "@/lib/auth/signup-metadata";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";

// ============================================================
// POST /api/auth/signup — create an account that is ready to use.
//
// There is no e-mail verification in this product (29 Nov 2026). The sign-up
// form used to call `supabase.auth.signUp()` from the browser, which obeys the
// project's "Confirm email" switch: that switch is ON, so GoTrue returned a
// user with NO session, e-mailed a confirmation link, and refused every
// sign-in attempt until the link was clicked. One dead link — a full inbox, a
// spam folder, a typo in the address — and the customer was locked out of an
// account they had just paid attention to.
//
// So the user is created here instead, with the admin API and
// `email_confirm: true`: the address is marked confirmed at birth, no mail is
// sent, and the browser can sign in with the password it already has. This
// also means the behaviour no longer depends on a dashboard switch nobody can
// see from the code.
//
// What this route is NOT allowed to be: a way to write arbitrary
// raw_user_meta_data. `handle_new_user()` treats `member_of_account` and
// `skip_account_provision` as commands, so the body goes through
// buildSignupMetadata's whitelist and nothing else reaches Auth.
//
// Creating a login is the one thing here that needs the service-role key, and
// the key never leaves the server.
// ============================================================

export const dynamic = "force-dynamic";

/** Best-effort client IP — leftmost x-forwarded-for entry, as elsewhere. */
function getClientIp(request: Request): string {
  const xff = request.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  const xri = request.headers.get("x-real-ip");
  if (xri) return xri.trim();
  return "unknown";
}

/** Deliberately loose: GoTrue is the real judge of an address. */
function looksLikeEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

const MIN_PASSWORD_LENGTH = 6;

export async function POST(request: Request) {
  // Per-IP ceiling. GoTrue rate-limits its own /signup endpoint; this route
  // bypasses it, so the ceiling has to be re-stated here or one script could
  // fill the accounts table.
  const ip = getClientIp(request);
  const limit = checkRateLimit(`signup:${ip}`, RATE_LIMITS.publicSignup);
  if (!limit.success) return rateLimitResponse(limit);

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const email = typeof body.email === "string" ? body.email.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const metadata = buildSignupMetadata(body);

  if (!looksLikeEmail(email)) {
    return NextResponse.json(
      { error: "Enter a valid email address." },
      { status: 400 },
    );
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return NextResponse.json(
      { error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.` },
      { status: 400 },
    );
  }
  if (!metadata.full_name) {
    return NextResponse.json({ error: "Enter your name." }, { status: 400 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = serviceRoleKey();
  if (!supabaseUrl || !key) {
    // Same wording as the team-member route: a missing key is a server
    // misconfiguration, and "supabaseKey is required" tells nobody anything.
    return NextResponse.json(
      {
        error:
          "Server is missing SUPABASE_SERVICE_ROLE_KEY. Add it to the environment (Supabase → Project Settings → API → service_role key) and redeploy.",
      },
      { status: 500 },
    );
  }

  const supabaseAdmin = createClient(supabaseUrl, key);

  const { error } = await supabaseAdmin.auth.admin.createUser({
    email,
    password,
    // The whole point of this route.
    email_confirm: true,
    user_metadata: metadata,
  });

  if (error) {
    // GoTrue words the duplicate case for developers and answers 422. The
    // person on the form needs to be told to sign in instead.
    const already =
      error.status === 422 ||
      /already (been )?registered|already exists/i.test(error.message);
    if (already) {
      return NextResponse.json(
        {
          error:
            "An account with this email already exists. Sign in instead, or use “Forgot password?”.",
        },
        { status: 409 },
      );
    }
    console.error("[signup] createUser failed:", error.message);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  // Nothing about the new user is returned: the browser's next step is to sign
  // in with the password it already holds, and that is what mints the session.
  return NextResponse.json({ ok: true });
}
