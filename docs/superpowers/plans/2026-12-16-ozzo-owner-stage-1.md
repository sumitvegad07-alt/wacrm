# OZZO Owner — Stage 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put a private Android app on the founder's phone showing one "Today" screen of his business, fed by the portals' existing server routes, with phone alerts for leads, money and trouble.

**Architecture:** The app signs in to Supabase, keeps the token in the phone's secure storage, and calls the **existing** `/api/admin/*` and `/api/*` routes with `Authorization: Bearer <token>`. Those routes already check who you are before reading with the service-role key, so no business rule is reimplemented on the phone and no master key ships in the APK. Three new read-only routes are added where a Stage 1 card has no route yet. Alerts reuse the `notifications` / `push_tokens` / `send_pending_push()` pipeline that already runs every minute, separated per app by one new column.

**Tech Stack:** Expo SDK 57 / React Native 0.86 / expo-router (matching `wacrm-mobile`), `@supabase/supabase-js`, `expo-secure-store`, `expo-local-authentication`, `expo-notifications`, `expo-updates`. Servers: Next.js 16 + `@supabase/ssr`, Vitest, PostgreSQL with `pg_cron` + `pg_net`.

**Spec:** `docs/superpowers/specs/2026-12-16-ozzo-owner-app-design.md`

## Global Constraints

- **Android only.** No iOS build, no Apple account. `app.json` declares `android` only.
- **One user.** No sign-up screen, no second account, no store listing.
- **Never weaken an existing path.** A browser cookie always wins over a bearer token. Every existing website screen must behave exactly as before.
- **Guard before service client, in every handler.** `requirePartnerRight()` / `requireFounder()` / `requireSuperadmin()` is called *before* `serviceClient()` is built. `route-shape.test.ts` pins this per handler in `ozzo-partner`; new routes join those tests.
- **Service-role key never reaches the phone.** The APK carries only the Supabase URL and the anon key, exactly as `wacrm-mobile/lib/supabase.ts` already does.
- **PostgREST silently caps results at 1,000 rows.** Every list read that feeds a total uses `.range(0, 4999)`, as `app/api/renewals/route.ts` does.
- **Dates are India dates.** Use `todayInIndia()` from `@/lib/proposals/today`; Vercel runs in UTC and a same-day figure would be wrong for half of every day.
- **Recipient ids are `profiles.id`.** `partner_employees.id` is a different id space; matching the wrong one silently matches nothing.
- **Five gates before anything reaches the founder:** `npx tsc --noEmit`, `npx vitest run`, `npm run lint:ui` (wacrm-web only), `bash scripts/run-db-tests.sh`, and clicking it through. State separately what was tested and what was only opened.
- **Every bug fixed during this build gets a test seen to fail first.**
- **Commit to `main` directly** in each repo, no branches, no PRs.
- Stage 1 **reads** only, apart from ticking a follow-up. No offline write queue.
- **Stage 2 does not start until there is a practice database.** Spec section 9:
  `.env.local` points at production Mumbai, so there is nowhere safe to click.
  Stage 1 is safe because it reads; a phone that writes to live customer data
  is not. The founder owes that decision — Docker locally, or a second paid
  Supabase project — and it is not needed to finish Stage 1.

---

# Part A — Server groundwork

Part A ships and is verified **before** any app code is written. It is useful on its own: at the end of Part A, `curl` with the founder's token can read every Today-screen figure, and nothing on either website has changed.

---

### Task 1: `chooseAuthMode` in wacrm-web

The one decision — cookie, bearer, or neither — as a pure function, because both repos test in a `node` environment with no network.

**Files:**
- Create: `wacrm-web/src/lib/auth/auth-mode.ts`
- Test: `wacrm-web/src/lib/auth/auth-mode.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  ```ts
  export type AuthMode =
    | { mode: "cookie" }
    | { mode: "bearer"; token: string }
    | { mode: "none" };
  export function chooseAuthMode(
    cookieNames: string[],
    authorizationHeader: string | null,
  ): AuthMode;
  ```

- [ ] **Step 1: Write the failing test**

Create `wacrm-web/src/lib/auth/auth-mode.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { chooseAuthMode } from "./auth-mode";

const SB = "sb-ltigfpywdbfilsagtpyd-auth-token";

describe("chooseAuthMode", () => {
  it("picks the cookie when a Supabase auth cookie is present", () => {
    expect(chooseAuthMode([SB], null)).toEqual({ mode: "cookie" });
  });

  it("picks the cookie even when a bearer token is also sent", () => {
    // THE test. A browser request must never be re-identified by a header,
    // or every existing website screen is at the mercy of whatever a proxy
    // decides to attach.
    expect(chooseAuthMode([SB], "Bearer abc.def.ghi")).toEqual({ mode: "cookie" });
  });

  it("recognises a chunked auth cookie", () => {
    expect(chooseAuthMode([`${SB}.0`, `${SB}.1`], null)).toEqual({ mode: "cookie" });
  });

  it("ignores cookies that merely start with sb-", () => {
    expect(chooseAuthMode(["sb-something-else"], null)).toEqual({ mode: "none" });
  });

  it("picks bearer when there is no cookie", () => {
    expect(chooseAuthMode([], "Bearer abc.def.ghi")).toEqual({
      mode: "bearer",
      token: "abc.def.ghi",
    });
  });

  it("accepts a lowercase scheme, because header casing is not ours to control", () => {
    expect(chooseAuthMode([], "bearer abc.def.ghi")).toEqual({
      mode: "bearer",
      token: "abc.def.ghi",
    });
  });

  it("refuses a bearer with no token", () => {
    expect(chooseAuthMode([], "Bearer ")).toEqual({ mode: "none" });
    expect(chooseAuthMode([], "Bearer")).toEqual({ mode: "none" });
  });

  it("refuses a scheme that is not bearer", () => {
    expect(chooseAuthMode([], "Basic YWJjOmRlZg==")).toEqual({ mode: "none" });
  });

  it("is none when nothing is offered", () => {
    expect(chooseAuthMode([], null)).toEqual({ mode: "none" });
  });

  it("trims surrounding whitespace from the token", () => {
    expect(chooseAuthMode([], "Bearer   abc.def.ghi  ")).toEqual({
      mode: "bearer",
      token: "abc.def.ghi",
    });
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd wacrm-web && npx vitest run src/lib/auth/auth-mode.test.ts`
Expected: FAIL — `Failed to resolve import "./auth-mode"`.

- [ ] **Step 3: Write the implementation**

Create `wacrm-web/src/lib/auth/auth-mode.ts`:

```ts
// ============================================================
// Which credential identifies this request: a browser cookie, or a phone's
// bearer token.
//
// A pure function over two arrays of strings so it can be tested at all: this
// repo's vitest runs in a `node` environment with no Supabase service to ask.
//
// The cookie ALWAYS wins. The owner app is a new caller on routes the websites
// already use, and no header a proxy or an extension attaches may be allowed to
// change who a browser request is from.
// ============================================================

export type AuthMode =
  | { mode: "cookie" }
  | { mode: "bearer"; token: string }
  | { mode: "none" };

/**
 * Supabase SSR writes `sb-<project-ref>-auth-token`, and splits it into
 * `…-auth-token.0` / `.1` when it outgrows one cookie. Matching the suffix
 * rather than the prefix means an unrelated `sb-` cookie is not mistaken for a
 * session.
 */
function hasAuthCookie(cookieNames: string[]): boolean {
  return cookieNames.some(
    (name) => name.startsWith("sb-") && /-auth-token(\.\d+)?$/.test(name),
  );
}

export function chooseAuthMode(
  cookieNames: string[],
  authorizationHeader: string | null,
): AuthMode {
  if (hasAuthCookie(cookieNames)) return { mode: "cookie" };

  const header = (authorizationHeader ?? "").trim();
  const match = /^Bearer\s+(\S.*)$/i.exec(header);
  if (!match) return { mode: "none" };

  const token = match[1].trim();
  return token ? { mode: "bearer", token } : { mode: "none" };
}
```

- [ ] **Step 4: Run it and watch it pass**

Run: `cd wacrm-web && npx vitest run src/lib/auth/auth-mode.test.ts`
Expected: PASS, 10 tests.

- [ ] **Step 5: Commit**

```bash
cd wacrm-web
git add src/lib/auth/auth-mode.ts src/lib/auth/auth-mode.test.ts
git commit -m "feat(auth): decide cookie vs bearer for a request, cookie always wins

Groundwork for the private owner app, which calls the admin routes with a
Supabase access token instead of a browser cookie. Pure function so it is
testable in a node environment with no Supabase service.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 2: Teach wacrm-web's server client and superadmin guard to accept a token

**Files:**
- Modify: `wacrm-web/src/lib/supabase/server.ts`
- Modify: `wacrm-web/src/lib/auth/superadmin.ts:47-67` (the body of `requireSuperadmin`)
- Test: `wacrm-web/src/lib/auth/superadmin-bearer.test.ts`

**Interfaces:**
- Consumes: `chooseAuthMode` from Task 1.
- Produces:
  ```ts
  // src/lib/supabase/server.ts
  export async function requestAuthMode(): Promise<AuthMode>;
  export async function createClient(): Promise<SupabaseClient>;
  ```
  `requireSuperadmin()` and `requireFounder()` keep their exact current signatures, so none of the 33 routes under `src/app/api/admin/` is edited.

- [ ] **Step 1: Write the failing test**

Create `wacrm-web/src/lib/auth/superadmin-bearer.test.ts`:

```ts
import { describe, expect, it, vi, beforeEach } from "vitest";

// next/headers is not available in a node test environment, so both sources of
// truth are faked and the question asked is only: which one did the code use?
const cookieNames = vi.hoisted(() => ({ value: [] as string[] }));
const authHeader = vi.hoisted(() => ({ value: null as string | null }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => cookieNames.value.map((name) => ({ name, value: "x" })),
    set: () => {},
  }),
  headers: async () => ({
    get: (key: string) =>
      key.toLowerCase() === "authorization" ? authHeader.value : null,
  }),
}));

const getUser = vi.hoisted(() => vi.fn());
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({ auth: { getUser }, from: () => ({}) }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: { getUser }, from: () => ({}) }),
}));

beforeEach(() => {
  cookieNames.value = [];
  authHeader.value = null;
  getUser.mockReset();
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
});

describe("requestAuthMode", () => {
  it("reports bearer for a phone request", async () => {
    authHeader.value = "Bearer phone.token.here";
    const { requestAuthMode } = await import("@/lib/supabase/server");
    expect(await requestAuthMode()).toEqual({
      mode: "bearer",
      token: "phone.token.here",
    });
  });

  it("reports cookie when the browser sent a session, even with a header", async () => {
    cookieNames.value = ["sb-abc-auth-token"];
    authHeader.value = "Bearer phone.token.here";
    const { requestAuthMode } = await import("@/lib/supabase/server");
    expect(await requestAuthMode()).toEqual({ mode: "cookie" });
  });
});

describe("requireSuperadmin", () => {
  it("hands the bearer token to getUser, because getUser() alone reads cookies", async () => {
    authHeader.value = "Bearer phone.token.here";
    getUser.mockResolvedValue({ data: { user: null } });
    const { requireSuperadmin } = await import("@/lib/auth/superadmin");
    await expect(requireSuperadmin()).rejects.toThrow("Not signed in");
    expect(getUser).toHaveBeenCalledWith("phone.token.here");
  });

  it("calls getUser with no argument for a browser request", async () => {
    cookieNames.value = ["sb-abc-auth-token"];
    getUser.mockResolvedValue({ data: { user: null } });
    const { requireSuperadmin } = await import("@/lib/auth/superadmin");
    await expect(requireSuperadmin()).rejects.toThrow("Not signed in");
    expect(getUser).toHaveBeenCalledWith(undefined);
  });

  it("refuses a request with neither cookie nor token", async () => {
    getUser.mockResolvedValue({ data: { user: null } });
    const { requireSuperadmin } = await import("@/lib/auth/superadmin");
    await expect(requireSuperadmin()).rejects.toThrow("Not signed in");
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd wacrm-web && npx vitest run src/lib/auth/superadmin-bearer.test.ts`
Expected: FAIL — `requestAuthMode` is not exported, and `getUser` is called with no argument in the bearer case.

- [ ] **Step 3: Add the bearer branch to the server client**

Replace the whole of `wacrm-web/src/lib/supabase/server.ts` with:

```ts
import { createServerClient } from '@supabase/ssr'
import { createClient as createTokenClient } from '@supabase/supabase-js'
import type { SupabaseClient } from '@supabase/supabase-js'
import { cookies, headers } from 'next/headers'
import { chooseAuthMode, type AuthMode } from '@/lib/auth/auth-mode'

/**
 * Which credential identifies this request.
 *
 * Exported so a guard can hand the same token to `auth.getUser(token)`:
 * `getUser()` with no argument reads the session out of cookie storage, which a
 * phone request does not have.
 */
export async function requestAuthMode(): Promise<AuthMode> {
  const [cookieStore, headerList] = await Promise.all([cookies(), headers()])
  return chooseAuthMode(
    cookieStore.getAll().map((c) => c.name),
    headerList.get('authorization'),
  )
}

export async function createClient(): Promise<SupabaseClient> {
  const mode = await requestAuthMode()

  // The private owner app (Android) calls these same routes with a Supabase
  // access token. RLS still applies: the token is the user's own, and the
  // service-role key is never involved here.
  if (mode.mode === 'bearer') {
    return createTokenClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        global: { headers: { Authorization: `Bearer ${mode.token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      },
    )
  }

  const cookieStore = await cookies()

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            )
          } catch {
            // The `setAll` method was called from a Server Component.
            // This can be ignored if you have middleware refreshing sessions.
          }
        },
      },
    }
  )
}
```

- [ ] **Step 4: Hand the token to `getUser` in the guard**

In `wacrm-web/src/lib/auth/superadmin.ts`, change the import line

```ts
import { createClient } from "@/lib/supabase/server";
```

to

```ts
import { createClient, requestAuthMode } from "@/lib/supabase/server";
```

and replace the first five lines of the `requireSuperadmin` body:

```ts
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
```

with:

```ts
  const supabase = await createClient();
  const mode = await requestAuthMode();

  // `getUser()` with no argument reads the session out of cookie storage;
  // only `getUser(jwt)` validates a token against /auth/v1/user. The owner
  // app has a token and no cookies, so the token must be passed explicitly.
  const {
    data: { user },
  } = await supabase.auth.getUser(
    mode.mode === "bearer" ? mode.token : undefined,
  );
```

Leave the rest of the function exactly as it is: the profile read still goes
through the caller's own client, so `profiles_select` is still what decides
whether it can answer "are you a superadmin".

- [ ] **Step 5: Run it and watch it pass**

Run: `cd wacrm-web && npx vitest run src/lib/auth/superadmin-bearer.test.ts`
Expected: PASS, 5 tests.

- [ ] **Step 6: Run everything, because this file is on every admin request**

Run: `cd wacrm-web && npx tsc --noEmit && npx vitest run && npm run lint:ui`
Expected: all pass. If any pre-existing failure appears, note it and do not
attribute it to this change without checking `git stash` first.

- [ ] **Step 7: Commit**

```bash
cd wacrm-web
git add src/lib/supabase/server.ts src/lib/auth/superadmin.ts src/lib/auth/superadmin-bearer.test.ts
git commit -m "feat(auth): accept a Supabase bearer token on admin routes

The private owner app calls the existing /api/admin routes with an access
token instead of a browser cookie. A cookie still wins whenever one is
present, so every website screen behaves exactly as before, and all 33 admin
routes serve the phone with no edit.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 3: `chooseAuthMode` in ozzo-partner

A deliberate copy, not a shared package: the two repos deploy separately and a
shared auth package between them is a way for one's bug to become both's.

**Files:**
- Create: `ozzo-partner/lib/auth/auth-mode.ts`
- Test: `ozzo-partner/lib/auth/auth-mode.test.ts`

**Interfaces:**
- Produces: the same `AuthMode` type and `chooseAuthMode` function as Task 1.

- [ ] **Step 1: Copy the test, then the implementation**

Copy `wacrm-web/src/lib/auth/auth-mode.test.ts` to
`ozzo-partner/lib/auth/auth-mode.test.ts` unchanged — the import `./auth-mode`
resolves the same way.

- [ ] **Step 2: Run it and watch it fail**

Run: `cd ozzo-partner && npx vitest run lib/auth/auth-mode.test.ts`
Expected: FAIL — cannot resolve `./auth-mode`.

- [ ] **Step 3: Copy the implementation and mark its origin**

Copy `wacrm-web/src/lib/auth/auth-mode.ts` to `ozzo-partner/lib/auth/auth-mode.ts`
and add this line at the very top, above the existing comment block:

```ts
// Copied from wacrm-web/src/lib/auth/auth-mode.ts on 2026-12-16. Kept as a copy
// on purpose: the two apps deploy separately. Change both or neither.
```

Add the mirror of that line to the top of `wacrm-web/src/lib/auth/auth-mode.ts`:

```ts
// A copy of this file lives at ozzo-partner/lib/auth/auth-mode.ts. Change both
// or neither.
```

- [ ] **Step 4: Run it and watch it pass**

Run: `cd ozzo-partner && npx vitest run lib/auth/auth-mode.test.ts`
Expected: PASS, 10 tests.

- [ ] **Step 5: Commit both repos**

```bash
cd ozzo-partner
git add lib/auth/auth-mode.ts lib/auth/auth-mode.test.ts
git commit -m "feat(auth): decide cookie vs bearer for a request, cookie always wins

Copy of wacrm-web's auth-mode. Groundwork for the private owner app.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"

cd ../wacrm-web
git add src/lib/auth/auth-mode.ts
git commit -m "docs(auth): note that ozzo-partner carries a copy of auth-mode

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 4: Teach ozzo-partner's server client and `getPartnerMe` to accept a token

**Files:**
- Modify: `ozzo-partner/lib/supabase/server.ts`
- Modify: `ozzo-partner/lib/auth/partner.ts` (the body of `getPartnerMe`)
- Test: `ozzo-partner/lib/auth/partner-bearer.test.ts`

**Interfaces:**
- Consumes: `chooseAuthMode` from Task 3.
- Produces:
  ```ts
  // lib/supabase/server.ts
  export async function requestAuthMode(): Promise<AuthMode>;
  export async function createServerSupabase(): Promise<SupabaseClient>;
  ```
  `getPartnerMe()`, `requirePartner()`, `requirePartnerRight(key)` and
  `requireFounder()` keep their exact signatures.

- [ ] **Step 1: Write the failing test**

Create `ozzo-partner/lib/auth/partner-bearer.test.ts`:

```ts
import { describe, expect, it, vi, beforeEach } from "vitest";

const cookieNames = vi.hoisted(() => ({ value: [] as string[] }));
const authHeader = vi.hoisted(() => ({ value: null as string | null }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => cookieNames.value.map((name) => ({ name, value: "x" })),
    set: () => {},
  }),
  headers: async () => ({
    get: (key: string) =>
      key.toLowerCase() === "authorization" ? authHeader.value : null,
  }),
}));

const getUser = vi.hoisted(() => vi.fn());
const from = vi.hoisted(() => vi.fn());
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({ auth: { getUser }, from }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: { getUser }, from }),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

beforeEach(() => {
  cookieNames.value = [];
  authHeader.value = null;
  getUser.mockReset();
  from.mockReset();
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
});

describe("getPartnerMe", () => {
  it("hands the bearer token to getUser", async () => {
    authHeader.value = "Bearer phone.token.here";
    getUser.mockResolvedValue({ data: { user: null } });
    const { getPartnerMe } = await import("@/lib/auth/partner");
    expect(await getPartnerMe()).toBeNull();
    expect(getUser).toHaveBeenCalledWith("phone.token.here");
  });

  it("calls getUser with no argument for a browser request", async () => {
    cookieNames.value = ["sb-abc-auth-token"];
    getUser.mockResolvedValue({ data: { user: null } });
    const { getPartnerMe } = await import("@/lib/auth/partner");
    expect(await getPartnerMe()).toBeNull();
    expect(getUser).toHaveBeenCalledWith(undefined);
  });

  it("prefers the cookie when both are sent", async () => {
    cookieNames.value = ["sb-abc-auth-token"];
    authHeader.value = "Bearer phone.token.here";
    getUser.mockResolvedValue({ data: { user: null } });
    const { getPartnerMe } = await import("@/lib/auth/partner");
    await getPartnerMe();
    expect(getUser).toHaveBeenCalledWith(undefined);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd ozzo-partner && npx vitest run lib/auth/partner-bearer.test.ts`
Expected: FAIL — `getUser` is called with no argument in the bearer case.

- [ ] **Step 3: Add the bearer branch**

Replace the whole of `ozzo-partner/lib/supabase/server.ts` with:

```ts
import { createServerClient } from "@supabase/ssr";
import { createClient as createTokenClient } from "@supabase/supabase-js";
import { cookies, headers } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { chooseAuthMode, type AuthMode } from "@/lib/auth/auth-mode";

/**
 * Which credential identifies this request. Exported so `getPartnerMe()` can
 * hand the same token to `auth.getUser(token)` — `getUser()` with no argument
 * reads cookie storage, which a phone request does not have.
 */
export async function requestAuthMode(): Promise<AuthMode> {
  const [store, headerList] = await Promise.all([cookies(), headers()]);
  return chooseAuthMode(
    store.getAll().map((c) => c.name),
    headerList.get("authorization"),
  );
}

export async function createServerSupabase(): Promise<SupabaseClient> {
  const mode = await requestAuthMode();

  // The private owner app (Android) calls these same routes with a Supabase
  // access token. The service-role key is not involved here, so the partner
  // RLS policies still decide every row.
  if (mode.mode === "bearer") {
    return createTokenClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        global: { headers: { Authorization: `Bearer ${mode.token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      },
    );
  }

  const store = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return store.getAll();
        },
        setAll(toSet) {
          try {
            toSet.forEach(({ name, value, options }) => store.set(name, value, options));
          } catch {
            // Called from a server component, where cookies are read-only.
            // The middleware refreshes the session, so this is safe to ignore.
          }
        },
      },
    },
  );
}
```

- [ ] **Step 4: Hand the token to `getUser` in `getPartnerMe`**

In `ozzo-partner/lib/auth/partner.ts`, change

```ts
import { createServerSupabase } from "@/lib/supabase/server";
```

to

```ts
import { createServerSupabase, requestAuthMode } from "@/lib/supabase/server";
```

and inside `getPartnerMe`, replace

```ts
  const supabase = await createServerSupabase();

  const {
    data: { user },
  } = await supabase.auth.getUser();
```

with

```ts
  const supabase = await createServerSupabase();
  const mode = await requestAuthMode();

  // The owner app sends a token and no cookies; `getUser()` with no argument
  // would look in cookie storage and find nothing.
  const {
    data: { user },
  } = await supabase.auth.getUser(mode.mode === "bearer" ? mode.token : undefined);
```

`getPartnerMe` is wrapped in React's `cache()`, which dedupes per request, so
the extra `requestAuthMode()` call costs one header read, not a round trip.

- [ ] **Step 5: Run it and watch it pass**

Run: `cd ozzo-partner && npx vitest run lib/auth/partner-bearer.test.ts`
Expected: PASS, 3 tests.

- [ ] **Step 6: Run everything**

Run: `cd ozzo-partner && npx tsc --noEmit && npx vitest run`
Expected: all pass, including `lib/supabase/key-containment.test.ts`, which
fails the build if the service-role key is named outside its two allowed
places — this change names only the anon key.

- [ ] **Step 7: Commit**

```bash
cd ozzo-partner
git add lib/supabase/server.ts lib/auth/partner.ts lib/auth/partner-bearer.test.ts
git commit -m "feat(auth): accept a Supabase bearer token on partner routes

The private owner app calls the existing partner routes with an access token
instead of a browser cookie. A cookie still wins whenever one is present.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 5: `GET /api/leads/summary` — the New leads card

The leads list is read inside the page, so there is no GET to reuse.

**Why this route reads through the caller's own session and not the service
client:** `lib/auth/visible-row.ts` spells out the trap — a right says "may
edit leads", not "may see THAT lead", and the portal already shipped that
bug once. Asking through the caller's own RLS-scoped session means the
`partner_leads` policies do the scoping and there is no second copy of the rule
in TypeScript to drift out of step with the SQL. For the founder the policies
return everything, so the figure is complete.

**Files:**
- Create: `ozzo-partner/lib/leads/untouched.ts`
- Create: `ozzo-partner/app/api/leads/summary/route.ts`
- Modify: `ozzo-partner/app/api/leads/route-shape.test.ts` (add the new file to `FILES`)
- Test: `ozzo-partner/lib/leads/untouched.test.ts`

**Why the pure function does not live in `route.ts`:** Next.js type-checks the
exports of a route handler at build time and rejects any export that is not a
verb or a known config key. `npx tsc --noEmit` does not see it; only
`next build` does. So `untouchedCount` lives in `lib/`, as every other pure
helper in this repo does.

**Interfaces:**
- Consumes: `requirePartnerRight` (`lib/auth/partner.ts`), `createServerSupabase`
  (`lib/supabase/server.ts`), `todayInIndia` (`lib/proposals/today.ts`).
- Produces: `GET /api/leads/summary` →
  ```ts
  {
    today: string;            // "2026-12-16"
    arrivedToday: number;
    untouched: number;        // active leads with no activity ever logged
    recent: {
      id: string; name: string; phone: string | null;
      status: string | null; created_at: string;
    }[];                      // newest 5
  }
  ```
- Produces: `lib/leads/untouched.ts` →
  `export function untouchedCount(leadIds: string[], taskLeadIds: (string | null)[]): number`
  — the set difference, so it can be tested without a database.

- [ ] **Step 1: Write the failing test for the pure part**

Create `ozzo-partner/lib/leads/untouched.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { untouchedCount } from "./untouched";

describe("untouchedCount", () => {
  it("counts leads that appear in no activity", () => {
    expect(untouchedCount(["a", "b", "c"], ["b"])).toBe(2);
  });

  it("ignores nulls in the activity list", () => {
    // An activity attached to a customer rather than a lead has lead_id null.
    expect(untouchedCount(["a", "b"], [null, null])).toBe(2);
  });

  it("counts a lead once however many activities it has", () => {
    expect(untouchedCount(["a", "b"], ["a", "a", "a"])).toBe(1);
  });

  it("is zero when every lead has been touched", () => {
    expect(untouchedCount(["a"], ["a"])).toBe(0);
  });

  it("is zero when there are no leads at all", () => {
    expect(untouchedCount([], ["a"])).toBe(0);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd ozzo-partner && npx vitest run lib/leads/untouched.test.ts`
Expected: FAIL — cannot resolve `./untouched`.

- [ ] **Step 3: Write the helper, then the route**

First `ozzo-partner/lib/leads/untouched.ts`:

```ts
/**
 * Active leads that appear in no activity.
 *
 * "Untouched" deliberately does NOT mean "no owner" — `partner_leads.owner_id`
 * is NOT NULL — and does NOT mean a status named "New": lead statuses are a
 * master list the user edits (`partner_lead_statuses`), so no status name may
 * be hard-coded. It means no activity has ever been logged against the lead.
 */
export function untouchedCount(
  leadIds: string[],
  taskLeadIds: (string | null)[],
): number {
  const touched = new Set(taskLeadIds.filter((id): id is string => Boolean(id)));
  return leadIds.filter((id) => !touched.has(id)).length;
}
```

Then the route

Create `ozzo-partner/app/api/leads/summary/route.ts`:

```ts
import { NextResponse } from "next/server";

import { requirePartnerRight } from "@/lib/auth/partner";
import { createServerSupabase } from "@/lib/supabase/server";
import { todayInIndia } from "@/lib/proposals/today";
import { untouchedCount } from "@/lib/leads/untouched";

// ============================================================
// The owner app's "New leads" card: what arrived today, and what nobody has
// touched yet.
//
// Read through the CALLER'S OWN session, not the service client. A right is
// not a row — see lib/auth/visible-row.ts — and asking this way means the
// partner_leads policies do the scoping, with no copy of the rule in
// TypeScript to drift away from the SQL. For the founder they return
// everything, so the count is complete.
//
// What "untouched" means, and why, is documented on untouchedCount itself.
// ============================================================

export async function GET() {
  await requirePartnerRight("view_leads");

  const supabase = await createServerSupabase();
  const today = todayInIndia();

  // The day starts in India, not in UTC. Vercel runs in UTC and a lead added
  // at 9am IST would otherwise be counted as yesterday's for half of each day.
  const dayStart = `${today}T00:00:00+05:30`;

  // Bounded explicitly: PostgREST caps a result at 1,000 rows without saying
  // so, and both counts below are computed over EVERY row.
  const [arrived, activeIds, taskLeads, recent] = await Promise.all([
    supabase
      .from("partner_leads")
      .select("id", { count: "exact", head: true })
      .eq("record_status", "active")
      .gte("created_at", dayStart),
    supabase
      .from("partner_leads")
      .select("id")
      .eq("record_status", "active")
      .range(0, 4999),
    supabase
      .from("partner_tasks")
      .select("lead_id")
      .not("lead_id", "is", null)
      .range(0, 4999),
    supabase
      .from("partner_leads")
      .select("id, name, phone, status, created_at")
      .eq("record_status", "active")
      .order("created_at", { ascending: false })
      .range(0, 4),
  ]);

  const error = arrived.error ?? activeIds.error ?? taskLeads.error ?? recent.error;
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  return NextResponse.json({
    today,
    arrivedToday: arrived.count ?? 0,
    untouched: untouchedCount(
      (activeIds.data ?? []).map((r) => r.id as string),
      (taskLeads.data ?? []).map((r) => r.lead_id as string | null),
    ),
    recent: recent.data ?? [],
  });
}
```

- [ ] **Step 4: Run it and watch it pass**

Run: `cd ozzo-partner && npx vitest run lib/leads/untouched.test.ts`
Expected: PASS, 5 tests.

- [ ] **Step 5: Add the new file to the leads route-shape test**

In `ozzo-partner/app/api/leads/route-shape.test.ts`, add the new route to the
`FILES` array so the existing ordering checks cover it too. Read the file first
and match its exact array shape — it names routes the same way
`app/api/accounting/route-shape.test.ts` does.

Run: `cd ozzo-partner && npx vitest run app/api/leads/route-shape.test.ts`
Expected: PASS. This route builds no service client, so any
"guard before serviceClient" assertion passes with nothing to compare, and the
"has every file this test thinks it has" assertion now covers the new path.

- [ ] **Step 6: Commit**

```bash
cd ozzo-partner
git add lib/leads/untouched.ts lib/leads/untouched.test.ts app/api/leads/summary app/api/leads/route-shape.test.ts
git commit -m "feat(api): GET /api/leads/summary for the owner app's Today screen

Arrived today, untouched, and the five newest. Read through the caller's own
session so the partner_leads policies do the scoping.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 6: `GET /api/activity/today` — the Today's follow-ups card

**Files:**
- Create: `ozzo-partner/app/api/activity/today/route.ts`
- Modify: `ozzo-partner/app/api/activity/route-shape.test.ts` (add to `FILES`)

**Interfaces:**
- Consumes: `requirePartnerRight`, `createServerSupabase`, `todayInIndia`,
  `ACTIVITY_SELECT` (`lib/activity/select.ts`).
- Produces: `GET /api/activity/today` →
  ```ts
  { today: string; activities: unknown[] }  // ACTIVITY_SELECT shape, due today, not Completed
  ```

- [ ] **Step 1: Write the route**

There is no pure function to test here — the whole route is one scoped query,
and the scoping is the database's job. Its guarantees are pinned by the
route-shape test in step 2 and by clicking it through in step 4.

Create `ozzo-partner/app/api/activity/today/route.ts`:

```ts
import { NextResponse } from "next/server";

import { requirePartnerRight } from "@/lib/auth/partner";
import { createServerSupabase } from "@/lib/supabase/server";
import { todayInIndia } from "@/lib/proposals/today";
import { ACTIVITY_SELECT } from "@/lib/activity/select";

// ============================================================
// The owner app's "Today's follow-ups" card.
//
// Read through the CALLER'S OWN session. The three-armed partner_tasks_select
// policy is what decides whose activities these are — mine, my team's, or the
// ones I am a collaborator on. Reimplementing that in TypeScript is exactly
// the mistake lib/auth/visible-row.ts was written to stop, and it would need
// `view_team_activities` to be read twice and kept in step by hand.
//
// Completed activities are left out: this card exists to be emptied.
// ============================================================

export async function GET() {
  await requirePartnerRight("view_activities");

  const supabase = await createServerSupabase();
  const today = todayInIndia();

  const { data, error } = await supabase
    .from("partner_tasks")
    .select(ACTIVITY_SELECT)
    .eq("due_date", today)
    .neq("status", "Completed")
    .order("due_time", { ascending: true, nullsFirst: false })
    .range(0, 199);

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  return NextResponse.json({ today, activities: data ?? [] });
}
```

- [ ] **Step 2: Add it to the activity route-shape test, and watch that fail first**

In `ozzo-partner/app/api/activity/route-shape.test.ts`, add
`["today", join(ROOT, "today", "route.ts")]` to the `FILES` array **before**
creating the route file if you are working strictly test-first; otherwise add it
now and confirm it passes.

Run: `cd ozzo-partner && npx vitest run app/api/activity/route-shape.test.ts`
Expected: PASS with the file present; FAIL on "has every file this test thinks
it has" if the path is wrong.

- [ ] **Step 3: Typecheck**

Run: `cd ozzo-partner && npx tsc --noEmit`
Expected: PASS. If `ACTIVITY_SELECT` upsets the supabase-js type parser, cast
through `unknown` exactly as `app/api/renewals/route.ts` does and say why in a
comment — do not loosen the type of the response.

- [ ] **Step 4: Click it through**

Run the portal (`cd ozzo-partner && npm run dev`, port 3300), sign in as the
founder, and open `http://localhost:3300/api/activity/today` in the same
browser. Expected: JSON with `today` set to the India date and `activities`
matching what `/activity` shows as due today.

- [ ] **Step 5: Commit**

```bash
cd ozzo-partner
git add app/api/activity/today app/api/activity/route-shape.test.ts
git commit -m "feat(api): GET /api/activity/today for the owner app's Today screen

Due today and not completed, scoped by partner_tasks_select rather than by a
second copy of the rule in TypeScript.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 7: `GET /api/accounting/outstanding` — the Money cards

**This one must use the service client.** `platform_invoices`,
`platform_payments` and `platform_credit_notes` have RLS enabled with **no
policies at all**, by design, so that nothing but a server can read them. The
caller's own session would correctly see nothing. The gate is therefore
`requireFounder()`, matching every other accounting route, and the ordering is
pinned by the existing test.

**Files:**
- Create: `ozzo-partner/lib/accounting/paid.ts`
- Create: `ozzo-partner/app/api/accounting/outstanding/route.ts`
- Modify: `ozzo-partner/app/api/accounting/route-shape.test.ts` (add to `FILES`)
- Test: `ozzo-partner/lib/accounting/paid.test.ts`

**The pure function lives in `lib/`, not in `route.ts`,** for the reason given
in Task 5: Next.js rejects unknown exports from a route handler at build time,
and `tsc` does not catch it.

**Interfaces:**
- Consumes: `requireFounder` (`lib/auth/founder.ts`), `serviceClient`
  (`lib/auth/partner-service.ts`), `todayInIndia`, and from
  `lib/accounting/ageing.ts`: `outstandingInvoices`, `bucketTotals`,
  `outstandingByParty`, `type OutstandingInvoice`, `type BucketTotals`.
- Produces: `GET /api/accounting/outstanding` →
  ```ts
  {
    today: string;
    totalOutstanding: number;
    buckets: BucketTotals;          // { current, d31_60, d61_90, d90_plus }
    oldest: { name: string; total: number; oldestDays: number } | null;
    paidToday: number;
    paidThisMonth: number;
    topParties: { key: string; name: string; total: number; oldestDays: number }[]; // newest 5 by amount
  }
  ```
- Produces: `lib/accounting/paid.ts` →
  `export function sumPaid(payments: { payment_date: string; amount: number }[], from: string, to: string): number`
  — inclusive date range on the India date.

- [ ] **Step 1: Write the failing test**

Create `ozzo-partner/lib/accounting/paid.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { sumPaid } from "./paid";

const p = (payment_date: string, amount: number) => ({ payment_date, amount });

describe("sumPaid", () => {
  it("adds payments inside the range, both ends included", () => {
    const rows = [p("2026-12-01", 100), p("2026-12-16", 50), p("2026-12-31", 7)];
    expect(sumPaid(rows, "2026-12-01", "2026-12-31")).toBe(157);
  });

  it("excludes payments outside the range", () => {
    const rows = [p("2026-11-30", 100), p("2026-12-16", 50)];
    expect(sumPaid(rows, "2026-12-01", "2026-12-31")).toBe(50);
  });

  it("handles a single day", () => {
    const rows = [p("2026-12-16", 50), p("2026-12-15", 999)];
    expect(sumPaid(rows, "2026-12-16", "2026-12-16")).toBe(50);
  });

  it("is zero with no payments", () => {
    expect(sumPaid([], "2026-12-01", "2026-12-31")).toBe(0);
  });

  it("treats a numeric string amount as a number", () => {
    // PostgREST returns Postgres numerics as strings; the admin health route
    // has the same guard for the same reason.
    const rows = [{ payment_date: "2026-12-16", amount: "50" as unknown as number }];
    expect(sumPaid(rows, "2026-12-16", "2026-12-16")).toBe(50);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd ozzo-partner && npx vitest run lib/accounting/paid.test.ts`
Expected: FAIL — cannot resolve `./paid`.

- [ ] **Step 3: Write the helper, then the route**

First `ozzo-partner/lib/accounting/paid.ts`:

```ts
/** Payments between two India dates, both ends included. */
export function sumPaid(
  payments: { payment_date: string; amount: number }[],
  from: string,
  to: string,
): number {
  return payments
    .filter((row) => row.payment_date >= from && row.payment_date <= to)
    // Postgres numerics arrive as strings through PostgREST — the admin health
    // route carries the same guard for the same reason.
    .reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
}
```

Then the route

Create `ozzo-partner/app/api/accounting/outstanding/route.ts`:

```ts
import { NextResponse } from "next/server";

import { requireFounder } from "@/lib/auth/founder";
import { serviceClient } from "@/lib/auth/partner-service";
import { todayInIndia } from "@/lib/proposals/today";
import {
  bucketTotals,
  outstandingByParty,
  outstandingInvoices,
} from "@/lib/accounting/ageing";
import type { CreditNoteRow, PaymentRow } from "@/lib/accounting/types";
import type { InvoiceRow } from "@/lib/invoices/types";
import { sumPaid } from "@/lib/accounting/paid";

// ============================================================
// The owner app's two money cards: what came in, and what is still out there.
//
// requireFounder() BEFORE serviceClient(), with no exception. These tables
// have RLS enabled and NO policies, so the service client sees everything
// regardless of who asked and the ORDER of the gate IS the access control.
// app/api/accounting/route-shape.test.ts pins it.
//
// The ageing maths is NOT reimplemented here: outstandingInvoices(),
// bucketTotals() and outstandingByParty() are the same pure functions the
// Outstanding screen uses, so the phone and the laptop can never disagree
// about what a customer owes.
// ============================================================

export async function GET() {
  await requireFounder();
  const admin = serviceClient();

  const [invoices, payments, creditNotes] = await Promise.all([
    admin
      .from("platform_invoices")
      .select("*")
      .order("invoice_date", { ascending: true })
      .order("seq", { ascending: true })
      .range(0, 4999),
    admin
      .from("platform_payments")
      .select("*")
      .order("payment_date", { ascending: true })
      .range(0, 4999),
    admin
      .from("platform_credit_notes")
      .select("*")
      .order("note_date", { ascending: true })
      .range(0, 4999),
  ]);

  const error = invoices.error ?? payments.error ?? creditNotes.error;
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  const today = todayInIndia();
  const monthStart = `${today.slice(0, 7)}-01`;

  const paymentRows = (payments.data ?? []) as PaymentRow[];

  const rows = outstandingInvoices({
    invoices: (invoices.data ?? []) as InvoiceRow[],
    payments: paymentRows,
    creditNotes: (creditNotes.data ?? []) as CreditNoteRow[],
    today,
  });

  const parties = outstandingByParty(rows); // already sorted, biggest first

  return NextResponse.json({
    today,
    totalOutstanding: rows.reduce((sum, row) => sum + row.outstanding, 0),
    buckets: bucketTotals(rows),
    oldest:
      parties.length === 0
        ? null
        : [...parties].sort((a, b) => b.oldestDays - a.oldestDays)[0],
    paidToday: sumPaid(paymentRows, today, today),
    paidThisMonth: sumPaid(paymentRows, monthStart, today),
    topParties: parties.slice(0, 5),
  });
}
```

- [ ] **Step 4: Run it and watch it pass**

Run: `cd ozzo-partner && npx vitest run lib/accounting/paid.test.ts`
Expected: PASS, 5 tests.

- [ ] **Step 5: Add it to the accounting route-shape test**

In `ozzo-partner/app/api/accounting/route-shape.test.ts`, add to `FILES`:

```ts
  ["outstanding", join(ROOT, "outstanding", "route.ts")],
```

Run: `cd ozzo-partner && npx vitest run app/api/accounting/route-shape.test.ts`
Expected: PASS — the founder gate is present and precedes `serviceClient(`.

To see it fail first, temporarily move the `requireFounder()` line below
`serviceClient()`, run the test, watch "builds the service client first" fail,
then put it back. **Do this.** A guard that has never failed is not a guard.

- [ ] **Step 6: Commit**

```bash
cd ozzo-partner
git add lib/accounting/paid.ts lib/accounting/paid.test.ts app/api/accounting/outstanding app/api/accounting/route-shape.test.ts
git commit -m "feat(api): GET /api/accounting/outstanding for the owner app

Totals, ageing buckets, oldest debtor and money in, reusing the same ageing
functions the Outstanding screen uses so the phone and laptop cannot disagree.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 8: Separate the two apps' push tokens

Without this, the owner app and the OZZO app receive each other's alerts:
`send_pending_push()` joins `push_tokens` to `notifications` on `user_id`
alone, and the founder is one `user_id` with a phone that will hold both apps.

**Files:**
- Create: `wacrm-web/supabase/migrations/20261216180000_owner_app_push_separation.sql`
- Create: `wacrm-web/supabase/tests/97_owner_app_push.sql`
- Modify: `wacrm-web/scripts/run-db-tests.sh` only if it lists test files by
  name; read it first — if it globs `supabase/tests/*.sql`, change nothing.

**Interfaces:**
- Produces: `push_tokens.app` and `notifications.app`, both
  `text NOT NULL DEFAULT 'ozzo-crm'`, constrained to `'ozzo-crm' | 'ozzo-owner'`.
- Produces: `send_pending_push()` matching on app as well as person.
- Consumed by: Task 15 (the app registers as `'ozzo-owner'`) and Task 16 (the
  five rules insert with `app = 'ozzo-owner'`).

- [ ] **Step 1: Grep both repos and wacrm-mobile before touching the table**

Run, and paste the output into the migration's own comment block:

```bash
cd /c/Wacrm
grep -rn "push_tokens" --include=*.ts --include=*.tsx --include=*.sql \
  wacrm-web/src wacrm-web/supabase ozzo-partner/lib ozzo-partner/app \
  wacrm-mobile/lib wacrm-mobile/src | grep -v node_modules
grep -rn "from('notifications')\|from(\"notifications\")" --include=*.ts --include=*.tsx \
  wacrm-web/src ozzo-partner/lib ozzo-partner/app wacrm-mobile/lib wacrm-mobile/src \
  | grep -v node_modules
```

This is question 2 of the five. A new column cannot break a `.select()` that
does not name it, and this proves none does. If any `select("*")` on either
table is found, list it and confirm it tolerates an extra field.

- [ ] **Step 2: Write the database test, and watch it fail**

Create `wacrm-web/supabase/tests/97_owner_app_push.sql`:

```sql
-- ============================================================
-- 2026-12-16 — the owner app and the CRM app shared one push mailbox
-- (migration 20261216180000_owner_app_push_separation.sql)
--
-- send_pending_push() joined push_tokens to notifications on user_id alone.
-- The founder is ONE user_id who will carry both apps, so every OZZO alert
-- would also have rung in the owner app and every owner alert inside OZZO.
--
-- Pinned here:
--   * an owner notification reaches ONLY an ozzo-owner token.
--   * a CRM notification reaches ONLY an ozzo-crm token.
--   * a token registered before this migration still counts as ozzo-crm, so
--     no phone in the field changes behaviour.
--   * pushed_at is still stamped on every unpushed row, so a notification
--     with no matching device is not retried for ever.
-- ============================================================
\set ON_ERROR_STOP on

\set ACCT '''a9970000-0000-0000-0000-000000000001'''
\set USER '''a9971111-0000-0000-0000-000000000001'''
\set UID  '''99710000-0000-0000-0000-000000000001'''

DELETE FROM notifications WHERE account_id = :ACCT;
DELETE FROM push_tokens   WHERE account_id = :ACCT;
DELETE FROM profiles      WHERE id = :USER;
DELETE FROM accounts      WHERE id = :ACCT;

INSERT INTO accounts (id, name) VALUES (:ACCT, 'Owner app push test');
INSERT INTO profiles (id, user_id, account_id, full_name, email)
VALUES (:USER, :UID, :ACCT, 'Founder', 'founder-97@example.test');

-- An existing phone, registered the way every phone in the field was.
INSERT INTO push_tokens (account_id, user_id, expo_token, platform)
VALUES (:ACCT, :USER, 'ExponentPushToken[crm-97]', 'android');

-- The new owner phone.
INSERT INTO push_tokens (account_id, user_id, expo_token, platform, app)
VALUES (:ACCT, :USER, 'ExponentPushToken[owner-97]', 'android', 'ozzo-owner');

DO $$
DECLARE v int;
BEGIN
  -- 1. the old row defaulted to the CRM app, so nothing in the field moved.
  SELECT count(*) INTO v FROM push_tokens
   WHERE expo_token = 'ExponentPushToken[crm-97]' AND app = 'ozzo-crm';
  IF v <> 1 THEN RAISE EXCEPTION '97.1 existing token did not default to ozzo-crm'; END IF;

  -- 2. the constraint refuses an app nobody ships.
  BEGIN
    INSERT INTO push_tokens (account_id, user_id, expo_token, platform, app)
    VALUES ('a9970000-0000-0000-0000-000000000001',
            'a9971111-0000-0000-0000-000000000001',
            'ExponentPushToken[bogus-97]', 'android', 'something-else');
    RAISE EXCEPTION '97.2 an unknown app was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

-- 3. an owner notification must pair with the owner token and nothing else.
INSERT INTO notifications (account_id, recipient_user_id, title, body, app)
VALUES (:ACCT, :USER, 'New lead', 'Someone filled the form', 'ozzo-owner');

DO $$
DECLARE v int;
BEGIN
  SELECT count(*) INTO v
    FROM notifications n
    JOIN push_tokens t
      ON t.user_id = n.recipient_user_id AND t.app = n.app
   WHERE n.account_id = 'a9970000-0000-0000-0000-000000000001'
     AND n.pushed_at IS NULL;
  IF v <> 1 THEN
    RAISE EXCEPTION '97.3 owner notification paired with % devices, expected 1', v;
  END IF;

  SELECT count(*) INTO v
    FROM notifications n
    JOIN push_tokens t
      ON t.user_id = n.recipient_user_id AND t.app = n.app
   WHERE n.account_id = 'a9970000-0000-0000-0000-000000000001'
     AND t.expo_token = 'ExponentPushToken[crm-97]';
  IF v <> 0 THEN RAISE EXCEPTION '97.4 owner notification reached the CRM app'; END IF;
END $$;

-- 4. send_pending_push() still stamps everything, matched or not.
INSERT INTO notifications (account_id, recipient_user_id, title, body, app)
VALUES (:ACCT, :USER, 'Nobody listening', 'no device for this app', 'ozzo-crm');

DO $$
DECLARE v int;
BEGIN
  PERFORM send_pending_push();
  SELECT count(*) INTO v FROM notifications
   WHERE account_id = 'a9970000-0000-0000-0000-000000000001'
     AND pushed_at IS NULL;
  IF v <> 0 THEN RAISE EXCEPTION '97.5 % rows left unpushed, they will retry for ever', v; END IF;
END $$;

DELETE FROM notifications WHERE account_id = :ACCT;
DELETE FROM push_tokens   WHERE account_id = :ACCT;
DELETE FROM profiles      WHERE id = :USER;
DELETE FROM accounts      WHERE id = :ACCT;

\echo '97 owner app push separation OK'
```

Run: `cd wacrm-web && bash scripts/run-db-tests.sh`
Expected: FAIL at `97.1` or earlier with `column "app" does not exist`. **Watch
this fail before writing the migration.**

- [ ] **Step 3: Write the migration**

Create `wacrm-web/supabase/migrations/20261216180000_owner_app_push_separation.sql`:

```sql
-- ============================================================
-- Which app a notification is for.
--
-- WHY: send_pending_push() joined push_tokens to notifications on user_id
-- alone. The founder is one user_id about to carry two apps — the OZZO CRM and
-- the private owner app — so every alert would have rung in both.
--
-- ── The five questions ──
--
-- 1. Second foreign key between these tables? No. Two columns added, no FK.
--
-- 2. Does a touched column appear in a .select() string? `app` is new, so no
--    existing select names it. Grepped across wacrm-web/src, wacrm-web/supabase,
--    ozzo-partner and wacrm-mobile before writing this — findings pasted below.
--    Paste the step 1 grep output on the lines below, so the next reader can
--    see what was checked rather than taking it on trust.
--
-- 3. New trigger, policy or constraint on a written table? One CHECK per new
--    column. Both columns have defaults, so every existing INSERT that does not
--    name them still passes. The push_tokens RLS policy is untouched: it checks
--    who owns the row, not which app it is for.
--
-- 4. Can an existing row fail the new rule? No. Every existing row takes
--    'ozzo-crm', which satisfies the CHECK. Verified by scenario 97.1.
--
-- 5. What happens to a tenant who has not configured this? Nothing. Every OZZO
--    phone in the field keeps its token, its app value and its alerts.
-- ============================================================

ALTER TABLE push_tokens
  ADD COLUMN IF NOT EXISTS app text NOT NULL DEFAULT 'ozzo-crm';

ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS app text NOT NULL DEFAULT 'ozzo-crm';

DO $$ BEGIN
  ALTER TABLE push_tokens
    ADD CONSTRAINT push_tokens_app_chk CHECK (app IN ('ozzo-crm', 'ozzo-owner'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE notifications
    ADD CONSTRAINT notifications_app_chk CHECK (app IN ('ozzo-crm', 'ozzo-owner'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- The index that the send join uses. user_id alone is already indexed; this
-- replaces the lookup the join now does.
CREATE INDEX IF NOT EXISTS push_tokens_user_app_idx ON push_tokens (user_id, app);

-- Same function as 20260918200000, with ONE change: the join also matches the
-- app. Rewritten in full rather than patched, because this is the only copy.
CREATE OR REPLACE FUNCTION send_pending_push()
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, net AS $$
DECLARE
  v_msgs  jsonb;
  v_count int := 0;
BEGIN
  SELECT jsonb_agg(jsonb_build_object(
           'to', t.expo_token,
           'title', n.title,
           'body', COALESCE(n.body, ''),
           'sound', 'default',
           'channelId', CASE WHEN n.app = 'ozzo-owner'
                             THEN 'ozzo-owner-alerts-v1'
                             ELSE 'ozzo-alerts-v1' END,
           'priority', 'high',
           'data', n.data
         )),
         count(*)
    INTO v_msgs, v_count
  FROM notifications n
  JOIN push_tokens t
    ON t.user_id = n.recipient_user_id
   AND t.app     = n.app          -- <<< the fix
  WHERE n.pushed_at IS NULL;

  IF v_msgs IS NOT NULL THEN
    PERFORM net.http_post(
      url     := 'https://exp.host/--/api/v2/push/send',
      headers := jsonb_build_object('Content-Type', 'application/json'),
      body    := v_msgs
    );
  END IF;

  UPDATE notifications SET pushed_at = now() WHERE pushed_at IS NULL;
  RETURN COALESCE(v_count, 0);
END $$;
```

**Before writing this, read `20261216120000_punch_notifications_and_loud_push.sql`
in full** and carry across any change it made to `send_pending_push()` that is
not shown above. That migration is from the same day and touched this function;
the version above is based on `20260918200000`. If the two disagree, the newest
wins and this migration must be rewritten on top of it, not over it.

- [ ] **Step 4: Run the database tests and watch them pass**

Run: `cd wacrm-web && bash scripts/run-db-tests.sh`
Expected: `97 owner app push separation OK`, and every earlier scenario still
passing — particularly `96_punch_notifications.sql`, which exercises the same
function.

- [ ] **Step 5: Give the founder the SQL to run on production**

The Supabase MCP cannot reach the live Mumbai project, so DDL is pasted by
hand. Write the founder a short numbered note: open Supabase → SQL Editor →
paste `20261216180000_owner_app_push_separation.sql` → Run → it should say
`Success`. Tell him what it changes and that no phone in the field is affected.

- [ ] **Step 6: Commit**

```bash
cd wacrm-web
git add supabase/migrations/20261216180000_owner_app_push_separation.sql supabase/tests/97_owner_app_push.sql
git commit -m "feat(push): separate the owner app's alerts from the CRM app's

send_pending_push() joined on user_id alone, so one person carrying both apps
would get every alert twice, in the wrong app. Adds push_tokens.app and
notifications.app, both defaulting to ozzo-crm so nothing in the field moves.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

## Part A gate

Do not start Part B until all of this is true, and say which of these you
verified and which you only read:

- [ ] `cd wacrm-web && npx tsc --noEmit && npx vitest run && npm run lint:ui` — pass
- [ ] `cd ozzo-partner && npx tsc --noEmit && npx vitest run` — pass
- [ ] `cd wacrm-web && bash scripts/run-db-tests.sh` — pass, including 97
- [ ] The migration has been run on production and `push_tokens.app` exists
- [ ] Signed in on `app.ozzo.co.in` in a browser, opened three admin screens, and
      they behave exactly as before
- [ ] Signed in on `partner.ozzo.co.in`, opened Leads, Activity and Outstanding,
      and they behave exactly as before
- [ ] With the founder's access token, these all return 200 and sane figures:
      `/api/admin/companies`, `/api/admin/users?count=1`, `/api/admin/health`,
      `/api/leads/summary`, `/api/activity/today`, `/api/accounting/outstanding`,
      `/api/renewals`

---

# Part B — The app

### One login, settled

**The founder confirmed on 2026-12-16: the same login holds partner access,
admin access and the main superadmin account.** So one access token opens both
portals, and the app needs one sign-in.

This had to be asked rather than worked out. The CRM admin side needs a
`profiles` row with `is_superadmin`; the partner side needs a
`partner_employees` row whose role is the wildcard `{"all": true}`; and the
partner portal's README says a partner employee **cannot** sign into
`app.ozzo.co.in`. `ozzo-partner/lib/auth/is-founder.ts` matches on the partner
**role**, not on an email, so the code cannot answer whether one auth user
carries both rows.

**Task 10b is therefore skipped.** Task 10 step 6 still runs: his answer settles
the design, and the probe proves the plumbing. If the probe disagrees with this
paragraph, trust the probe and stop — it would mean the bearer change is not
live on one of the two hosts, which is a Part A problem, not an app one.

---

### Task 9: Scaffold the app

**Files:**
- Create: `ozzo-owner/` (new git repository)
- Create: `ozzo-owner/package.json`, `app.json`, `eas.json`, `tsconfig.json`,
  `babel.config.js`, `.gitignore`
- Create: `ozzo-owner/app/_layout.tsx`, `ozzo-owner/app/index.tsx`

**Interfaces:**
- Produces: an installable debug app that opens to a screen saying "OZZO Owner".

- [ ] **Step 1: Create the project**

```bash
cd /c/Wacrm
npx create-expo-app@latest ozzo-owner --template blank-typescript
cd ozzo-owner
git init
```

- [ ] **Step 2: Pin the same versions as wacrm-mobile, so one app's lesson is the other's**

```bash
cd /c/Wacrm/ozzo-owner
npx expo install expo-router expo-secure-store expo-local-authentication \
  expo-notifications expo-device expo-constants expo-updates \
  react-native-safe-area-context react-native-screens \
  @supabase/supabase-js @react-native-async-storage/async-storage
```

Then set `"main": "expo-router/entry"` in `package.json`, matching
`wacrm-mobile/package.json`.

- [ ] **Step 3: Write `app.json`**

```json
{
  "expo": {
    "name": "OZZO Owner",
    "slug": "ozzo-owner",
    "version": "1.0.0",
    "orientation": "portrait",
    "scheme": "ozzoowner",
    "userInterfaceStyle": "automatic",
    "android": {
      "package": "in.co.ozzo.owner",
      "versionCode": 1,
      "permissions": ["USE_BIOMETRIC", "USE_FINGERPRINT", "POST_NOTIFICATIONS"]
    },
    "plugins": ["expo-router", "expo-secure-store", "expo-local-authentication"],
    "updates": { "enabled": true, "fallbackToCacheTimeout": 0 }
  }
}
```

There is deliberately no `ios` block: Android only, per the spec.

- [ ] **Step 4: Create its own EAS project**

```bash
cd /c/Wacrm/ozzo-owner
npx eas-cli@latest init
```

This writes `extra.eas.projectId` into `app.json`. **It must not be
`c34252dc-4d3c-4384-90c8-2053ed9ec527`** — that is `wacrm-mobile`'s, and push
tokens are issued per project, so sharing it would undo Task 8 entirely. Check
the written value differs before moving on.

If the command asks to log in, do not hand the founder a terminal prompt. Get an
Expo access token from `expo.dev` → Account settings → Access tokens as a value
he copies from the web page, and set `EXPO_TOKEN` yourself.

- [ ] **Step 5: Minimal shell, so there is something to install**

`ozzo-owner/app/_layout.tsx`:

```tsx
import { Stack } from "expo-router";
import { SafeAreaProvider } from "react-native-safe-area-context";

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <Stack screenOptions={{ headerShown: false }} />
    </SafeAreaProvider>
  );
}
```

`ozzo-owner/app/index.tsx`:

```tsx
import { Text, View } from "react-native";

export default function Home() {
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
      <Text style={{ fontSize: 20, fontWeight: "600" }}>OZZO Owner</Text>
    </View>
  );
}
```

- [ ] **Step 6: Prove it builds and runs**

Run: `cd /c/Wacrm/ozzo-owner && npx tsc --noEmit && npx expo start --android`
Expected: the phone or emulator shows "OZZO Owner".

- [ ] **Step 7: Commit**

```bash
cd /c/Wacrm/ozzo-owner
git add -A
git commit -m "feat: scaffold the private owner app (Android only)

Expo + expo-router, versions matched to wacrm-mobile, its own EAS project so
push tokens stay separate from the OZZO CRM app.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 10: Sign in, keep the token safely, and find out which portals answer

**Files:**
- Create: `ozzo-owner/lib/config.ts`
- Create: `ozzo-owner/lib/supabase.ts`
- Create: `ozzo-owner/lib/session.tsx`
- Create: `ozzo-owner/app/sign-in.tsx`
- Modify: `ozzo-owner/app/_layout.tsx`

**Interfaces:**
- Produces:
  ```ts
  // lib/config.ts
  export const SUPABASE_URL: string;
  export const SUPABASE_ANON_KEY: string;
  export const ADMIN_BASE: string;    // https://app.ozzo.co.in
  export const PARTNER_BASE: string;  // https://partner.ozzo.co.in

  // lib/supabase.ts
  export const supabase: SupabaseClient;
  export async function accessToken(): Promise<string | null>;

  // lib/session.tsx
  export function SessionProvider(props: { children: React.ReactNode }): JSX.Element;
  export function useSession(): {
    status: "loading" | "signed-out" | "signed-in";
    email: string | null;
    signIn(email: string, password: string): Promise<string | null>; // error message or null
    signOut(): Promise<void>;
  };
  ```

- [ ] **Step 1: Config**

`ozzo-owner/lib/config.ts`:

```ts
// The Supabase URL and anon key are public by design: they identify the
// project and nothing more. Every row this app can reach is decided by
// row-level security and by the portals' own owner checks, not by hiding
// these strings — they ship inside the APK and anyone can unzip it.
// Same reasoning, same values, as wacrm-mobile/lib/supabase.ts.
//
// The SERVICE-ROLE key is NOT here and must never be. If you find yourself
// wanting it, the answer is a server route, not a key in an app.
export const SUPABASE_URL = "https://ltigfpywdbfilsagtpyd.supabase.co";
export const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx0aWdmcHl3ZGJmaWxzYWd0cHlkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTA1MDE5OTUsImV4cCI6MjEwNjA3Nzk5NX0.vYUpBLBlF9YF3bvbUvEuEQSVWkRmkEDZJYhQS7x3m6E";

export const ADMIN_BASE = "https://app.ozzo.co.in";
export const PARTNER_BASE = "https://partner.ozzo.co.in";
```

- [ ] **Step 2: The client, with the session in secure storage**

`ozzo-owner/lib/supabase.ts`:

```ts
import { createClient } from "@supabase/supabase-js";
import * as SecureStore from "expo-secure-store";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./config";

// SecureStore, not AsyncStorage. wacrm-mobile uses AsyncStorage because a
// rep's session reaches one tenant's own rows; this session reaches every
// customer's data through the admin routes, so it belongs behind the
// Android keystore.
//
// SecureStore refuses keys with characters outside [A-Za-z0-9._-], and
// refuses values over 2048 bytes. A Supabase session is comfortably under
// that; if it ever is not, the get below returns null and the app asks for a
// sign-in again rather than crashing.
const store = {
  getItem: (key: string) => SecureStore.getItemAsync(key),
  setItem: (key: string, value: string) => SecureStore.setItemAsync(key, value),
  removeItem: (key: string) => SecureStore.deleteItemAsync(key),
};

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    storage: store,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

/** The current access token, refreshed if it is close to expiring. */
export async function accessToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}
```

- [ ] **Step 3: The session provider**

`ozzo-owner/lib/session.tsx`:

```tsx
import React, { createContext, useContext, useEffect, useState } from "react";
import { supabase } from "./supabase";

type Status = "loading" | "signed-out" | "signed-in";

type Session = {
  status: Status;
  email: string | null;
  signIn(email: string, password: string): Promise<string | null>;
  signOut(): Promise<void>;
};

const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [email, setEmail] = useState<string | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setEmail(data.session?.user.email ?? null);
      setStatus(data.session ? "signed-in" : "signed-out");
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setEmail(session?.user.email ?? null);
      setStatus(session ? "signed-in" : "signed-out");
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  const value: Session = {
    status,
    email,
    async signIn(e, password) {
      const { error } = await supabase.auth.signInWithPassword({
        email: e.trim(),
        password,
      });
      // The message is shown to one person who knows his own password, so it
      // can be plain: there is nobody to enumerate accounts here.
      return error ? error.message : null;
    },
    async signOut() {
      await supabase.auth.signOut();
    },
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useSession used outside SessionProvider");
  return ctx;
}
```

- [ ] **Step 4: The sign-in screen**

`ozzo-owner/app/sign-in.tsx`:

```tsx
import { useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { useSession } from "../lib/session";

export default function SignIn() {
  const { signIn } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError(await signIn(email, password));
    setBusy(false);
  }

  return (
    <View style={{ flex: 1, justifyContent: "center", padding: 24, gap: 12 }}>
      <Text style={{ fontSize: 24, fontWeight: "700", marginBottom: 12 }}>OZZO Owner</Text>
      <TextInput
        placeholder="Email"
        autoCapitalize="none"
        keyboardType="email-address"
        value={email}
        onChangeText={setEmail}
        style={{ borderWidth: 1, borderColor: "#ccc", borderRadius: 8, padding: 12 }}
      />
      <TextInput
        placeholder="Password"
        secureTextEntry
        value={password}
        onChangeText={setPassword}
        style={{ borderWidth: 1, borderColor: "#ccc", borderRadius: 8, padding: 12 }}
      />
      {error ? <Text style={{ color: "#b00020" }}>{error}</Text> : null}
      <Pressable
        onPress={submit}
        disabled={busy}
        style={{ backgroundColor: "#111", borderRadius: 8, padding: 14, alignItems: "center" }}
      >
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={{ color: "#fff", fontWeight: "600" }}>Sign in</Text>}
      </Pressable>
    </View>
  );
}
```

- [ ] **Step 5: Gate the app on the session**

Replace `ozzo-owner/app/_layout.tsx` with:

```tsx
import { Stack } from "expo-router";
import { ActivityIndicator, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { SessionProvider, useSession } from "../lib/session";
import SignIn from "./sign-in";

function Gate() {
  const { status } = useSession();
  if (status === "loading") {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
        <ActivityIndicator />
      </View>
    );
  }
  if (status === "signed-out") return <SignIn />;
  return <Stack screenOptions={{ headerShown: false }} />;
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <Gate />
      </SessionProvider>
    </SafeAreaProvider>
  );
}
```

- [ ] **Step 6: Settle the two-identity question — do this before Task 13**

Temporarily replace the body of `app/index.tsx` with a probe that signs the
real token against both portals and prints what came back:

```tsx
import { useEffect, useState } from "react";
import { ScrollView, Text } from "react-native";
import { accessToken } from "../lib/supabase";
import { ADMIN_BASE, PARTNER_BASE } from "../lib/config";

const CHECKS: [string, string][] = [
  ["admin: companies", `${ADMIN_BASE}/api/admin/companies`],
  ["admin: user count", `${ADMIN_BASE}/api/admin/users?count=1`],
  ["admin: health", `${ADMIN_BASE}/api/admin/health`],
  ["partner: leads", `${PARTNER_BASE}/api/leads/summary`],
  ["partner: activity", `${PARTNER_BASE}/api/activity/today`],
  ["partner: outstanding", `${PARTNER_BASE}/api/accounting/outstanding`],
  ["partner: renewals", `${PARTNER_BASE}/api/renewals`],
];

export default function Probe() {
  const [lines, setLines] = useState<string[]>([]);
  useEffect(() => {
    (async () => {
      const token = await accessToken();
      const out: string[] = [];
      for (const [label, url] of CHECKS) {
        try {
          const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
          out.push(`${label}: ${r.status}`);
        } catch (e) {
          out.push(`${label}: network error ${String(e)}`);
        }
      }
      setLines(out);
    })();
  }, []);
  return (
    <ScrollView contentContainerStyle={{ padding: 24, paddingTop: 64, gap: 8 }}>
      {lines.map((l) => (
        <Text key={l} style={{ fontFamily: "monospace" }}>{l}</Text>
      ))}
    </ScrollView>
  );
}
```

Run the app, sign in as the founder, and read the seven lines.

- **All seven say 200** → one login opens both portals. Skip Task 10b. Write
  down in the plan that this was confirmed, and on what date.
- **The three admin lines say 200 and the four partner lines say 404** → the
  founder's auth user has a `profiles` row but no active `partner_employees`
  row. `requirePartner()` returns 404 by design, so 404 here means "not portal
  staff", not "route missing". **Do Task 10b.**
- **The reverse** → he is portal staff but not a superadmin. Also Task 10b.
- **Any 401** → the bearer change is not live on that host. Go back to Part A
  and check the deployment, not the app.

Keep this probe. Move it to `app/diagnostics.tsx` rather than deleting it: it
is the fastest way to tell "the app is broken" from "the server is broken" for
the rest of the app's life.

- [ ] **Step 7: Commit**

```bash
cd /c/Wacrm/ozzo-owner
git add -A
git commit -m "feat: sign in, keep the session in SecureStore, and probe both portals

SecureStore rather than AsyncStorage because this session reaches every
customer's data through the admin routes.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 10b: A second sign-in — SKIPPED

**Not needed.** The founder confirmed on 2026-12-16 that one login holds
partner, admin and superadmin access. This task is kept, unticked, only so that
a future reader can see it was considered and why it was dropped. Do not
implement it. If Task 10's probe ever shows otherwise, read this task then.

**Files:**
- Create: `ozzo-owner/lib/partner-session.ts`
- Modify: `ozzo-owner/lib/config.ts` (add `HAS_SEPARATE_PARTNER_LOGIN`)
- Modify: `ozzo-owner/app/sign-in.tsx`
- Modify: `ozzo-owner/lib/api.ts` (Task 12) to pick the right token per base URL

**Interfaces:**
- Produces:
  ```ts
  export async function partnerAccessToken(): Promise<string | null>;
  export async function signInPartner(email: string, password: string): Promise<string | null>;
  export async function signOutPartner(): Promise<void>;
  ```

- [ ] **Step 1: A second Supabase client with its own storage key**

`ozzo-owner/lib/partner-session.ts`:

```ts
import { createClient } from "@supabase/supabase-js";
import * as SecureStore from "expo-secure-store";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./config";

// A SECOND session, used only if the founder's partner-portal login is a
// different auth user from his CRM superadmin login. Same Supabase project,
// different user, so it needs its own storage key or the two sessions
// overwrite each other.
const store = {
  getItem: (key: string) => SecureStore.getItemAsync(key),
  setItem: (key: string, value: string) => SecureStore.setItemAsync(key, value),
  removeItem: (key: string) => SecureStore.deleteItemAsync(key),
};

const partner = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    storage: store,
    storageKey: "ozzo-owner-partner-auth",
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

export async function partnerAccessToken(): Promise<string | null> {
  const { data } = await partner.auth.getSession();
  return data.session?.access_token ?? null;
}

export async function signInPartner(email: string, password: string): Promise<string | null> {
  const { error } = await partner.auth.signInWithPassword({ email: email.trim(), password });
  return error ? error.message : null;
}

export async function signOutPartner(): Promise<void> {
  await partner.auth.signOut();
}
```

- [ ] **Step 2: Offer the second sign-in where it is needed, not up front**

Do **not** put two password boxes on the first screen. Keep the single sign-in,
and when a partner-base request returns 404 and there is no partner session,
show one line on the Today screen — "Partner portal: sign in" — that opens a
second sign-in sheet reusing the same form component.

- [ ] **Step 3: Teach `apiGet` which token to send**

In `lib/api.ts` (Task 12), choose the token by base URL:

```ts
const token = url.startsWith(PARTNER_BASE) && HAS_SEPARATE_PARTNER_LOGIN
  ? await partnerAccessToken()
  : await accessToken();
```

with `HAS_SEPARATE_PARTNER_LOGIN` a single exported boolean in `lib/config.ts`,
set from what Task 10 step 6 actually found and commented with the date it was
checked.

- [ ] **Step 4: Commit**

```bash
cd /c/Wacrm/ozzo-owner
git add -A
git commit -m "feat: support a separate partner-portal login

The founder's partner identity is a different auth user from his CRM
superadmin identity, confirmed by the Task 10 probe.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 11: The fingerprint lock

**Files:**
- Create: `ozzo-owner/lib/lock.tsx`
- Modify: `ozzo-owner/app/_layout.tsx`

**Interfaces:**
- Produces:
  ```ts
  export function LockGate(props: { children: React.ReactNode }): JSX.Element;
  export const BACKGROUND_GRACE_MS: number;   // 2 * 60 * 1000
  export const MAX_IDLE_MS: number;           // 30 * 24 * 60 * 60 * 1000
  export function shouldRelock(leftAt: number | null, now: number): boolean;
  export function shouldSignOut(lastOpenedAt: number | null, now: number): boolean;
  ```

- [ ] **Step 1: Write the failing test for the only part with a rule in it**

Create `ozzo-owner/lib/lock.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { shouldRelock, BACKGROUND_GRACE_MS } from "./lock";

describe("shouldRelock", () => {
  it("does not relock an app that never went to the background", () => {
    expect(shouldRelock(null, 1_000_000)).toBe(false);
  });

  it("does not relock within the grace period", () => {
    const left = 1_000_000;
    expect(shouldRelock(left, left + BACKGROUND_GRACE_MS - 1)).toBe(false);
  });

  it("relocks once the grace period is passed", () => {
    const left = 1_000_000;
    expect(shouldRelock(left, left + BACKGROUND_GRACE_MS)).toBe(true);
  });

  it("relocks when the clock appears to have gone backwards", () => {
    // A phone whose clock was changed must not be a way to stay unlocked.
    expect(shouldRelock(1_000_000, 999_000)).toBe(true);
  });
});
```

First give the app a test runner, since `create-expo-app` ships none:

```bash
cd /c/Wacrm/ozzo-owner
npm install -D vitest
```

and create `ozzo-owner/vitest.config.ts`:

```ts
import { defineConfig } from "vitest/config";

// `node`, not `jsdom`: everything tested here is a pure rule. Nothing in this
// app's tests renders a component or touches a device API — those are checked
// by hand on a real phone, and each task says so explicitly.
export default defineConfig({
  test: { environment: "node", include: ["lib/**/*.test.ts"] },
});
```

Add `"test": "vitest run"` to `package.json` scripts.

- [ ] **Step 2: Run it and watch it fail**

Run: `cd /c/Wacrm/ozzo-owner && npx vitest run lib/lock.test.ts`
Expected: FAIL — cannot resolve `./lock`.

- [ ] **Step 3: Write the lock**

`ozzo-owner/lib/lock.tsx`:

```tsx
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Pressable, Text, View } from "react-native";
import * as LocalAuthentication from "expo-local-authentication";

/** How long the app may sit in the background before asking again. */
export const BACKGROUND_GRACE_MS = 2 * 60 * 1000;

/**
 * Pure, so the rule is testable. A clock that appears to have gone backwards
 * relocks: a phone whose time was changed must not be a way to stay in.
 */
export function shouldRelock(leftAt: number | null, now: number): boolean {
  if (leftAt === null) return false;
  if (now < leftAt) return true;
  return now - leftAt >= BACKGROUND_GRACE_MS;
}

export function LockGate({ children }: { children: React.ReactNode }) {
  const [unlocked, setUnlocked] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const leftAt = useRef<number | null>(null);

  const unlock = useCallback(async () => {
    const hasHardware = await LocalAuthentication.hasHardwareAsync();
    const enrolled = await LocalAuthentication.isEnrolledAsync();

    // No fingerprint set up on the phone is not a reason to let anyone in:
    // Android falls back to the device PIN or pattern, which is still a lock.
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: "Unlock OZZO Owner",
      disableDeviceFallback: false,
      cancelLabel: "Cancel",
    });

    if (result.success) {
      setUnlocked(true);
      setMessage(null);
      return;
    }
    setUnlocked(false);
    setMessage(
      !hasHardware || !enrolled
        ? "Set a screen lock on this phone to use OZZO Owner."
        : "Locked. Tap to unlock.",
    );
  }, []);

  useEffect(() => {
    void unlock();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "background" || state === "inactive") {
        leftAt.current = Date.now();
        return;
      }
      if (state === "active" && shouldRelock(leftAt.current, Date.now())) {
        leftAt.current = null;
        setUnlocked(false);
        void unlock();
      }
    });
    return () => sub.remove();
  }, [unlock]);

  if (unlocked) return <>{children}</>;

  return (
    <Pressable
      onPress={unlock}
      style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 12 }}
    >
      <Text style={{ fontSize: 20, fontWeight: "600" }}>OZZO Owner</Text>
      <Text style={{ color: "#666", textAlign: "center" }}>{message ?? "Unlocking…"}</Text>
    </Pressable>
  );
}
```

- [ ] **Step 4: Run it and watch it pass**

Run: `cd /c/Wacrm/ozzo-owner && npx vitest run lib/lock.test.ts`
Expected: PASS, 4 tests.

- [ ] **Step 5: The thirty-day sign-out the spec promises**

The lock covers a phone picked up off a desk. It does not cover a phone left in
a drawer for a year with a valid refresh token in it. The spec's answer is a
full sign-out after thirty days without opening the app.

Add to `lib/lock.tsx`, and test it alongside `shouldRelock`:

```ts
export const MAX_IDLE_MS = 30 * 24 * 60 * 60 * 1000;

/** True when the session has been untouched long enough to be dropped. */
export function shouldSignOut(lastOpenedAt: number | null, now: number): boolean {
  if (lastOpenedAt === null) return false;
  if (now < lastOpenedAt) return true; // clock moved backwards: do not trust it
  return now - lastOpenedAt >= MAX_IDLE_MS;
}
```

Tests to write first, and watch fail:

```ts
import { shouldSignOut, MAX_IDLE_MS } from "./lock";

it("keeps a session that was opened today", () => {
  expect(shouldSignOut(1_000_000_000, 1_000_000_000 + 1000)).toBe(false);
});

it("keeps a session one minute short of thirty days", () => {
  const t = 1_000_000_000;
  expect(shouldSignOut(t, t + MAX_IDLE_MS - 60_000)).toBe(false);
});

it("drops a session at thirty days", () => {
  const t = 1_000_000_000;
  expect(shouldSignOut(t, t + MAX_IDLE_MS)).toBe(true);
});

it("drops a session when the clock has gone backwards", () => {
  expect(shouldSignOut(1_000_000_000, 999_000_000)).toBe(true);
});

it("does nothing on a first ever launch", () => {
  expect(shouldSignOut(null, 1_000_000_000)).toBe(false);
});
```

Store `lastOpenedAt` in `AsyncStorage` under `lastOpenedAt`, write it on every
successful unlock, and in `LockGate`'s mount effect call `signOut()` before
`unlock()` when `shouldSignOut` is true.

- [ ] **Step 6: Put the lock outside the session, not inside it**

In `app/_layout.tsx`, wrap `SessionProvider` in `LockGate`, so the phone is
unlocked before the app even decides whether it is signed in:

```tsx
  <SafeAreaProvider>
    <LockGate>
      <SessionProvider>
        <Gate />
      </SessionProvider>
    </LockGate>
  </SafeAreaProvider>
```

- [ ] **Step 7: Click it through on a real phone**

Open the app → fingerprint prompt. Switch to another app for 10 seconds, come
back → no prompt. Switch away for 3 minutes, come back → prompt. Fail the
fingerprint three times → the screen stays locked and offers "Tap to unlock".

Expo Go cannot do biometrics properly; test this on a development build, not in
Expo Go.

- [ ] **Step 8: Commit**

```bash
cd /c/Wacrm/ozzo-owner
git add -A
git commit -m "feat: fingerprint lock, two-minute relock, thirty-day sign-out

Outside the session provider, so a lost phone does not even reveal who is
signed in.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 12: One way of asking the servers, with an honest "as of"

**Files:**
- Create: `ozzo-owner/lib/api.ts`
- Test: `ozzo-owner/lib/api.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export async function apiGet<T>(url: string): Promise<T>;        // throws ApiError
  export async function apiPost<T>(url: string, body: unknown): Promise<T>;
  export class ApiError extends Error { status: number }
  export function describeStatus(status: number): string;
  export function asOfLabel(asOf: number, now: number): string;    // "9:42 am" / "yesterday 6:10 pm"
  export async function cacheRead<T>(url: string): Promise<{ data: T; asOf: number } | null>;
  export async function cacheWrite<T>(url: string, data: T): Promise<void>;
  export async function cacheClear(): Promise<void>;
  ```

- [ ] **Step 1: Write the failing test**

Create `ozzo-owner/lib/api.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { describeStatus, asOfLabel } from "./api";

describe("describeStatus", () => {
  it("explains 401 as a sign-in problem", () => {
    expect(describeStatus(401)).toMatch(/sign in/i);
  });

  it("explains 404 as not allowed, because the portals 404 on purpose", () => {
    // requirePartnerRight() and requirePartner() return 404, never 403, so a
    // Sales Executive learns nothing about what exists. On the phone that must
    // not read as "broken".
    expect(describeStatus(404)).toMatch(/not allowed|nothing here/i);
  });

  it("explains 500 as a server problem, not the phone's fault", () => {
    expect(describeStatus(500)).toMatch(/server/i);
  });
});

describe("asOfLabel", () => {
  const t = (iso: string) => new Date(iso).getTime();

  it("shows a clock time for something read today", () => {
    expect(asOfLabel(t("2026-12-16T09:42:00+05:30"), t("2026-12-16T11:00:00+05:30")))
      .toMatch(/9:42/);
  });

  it("says yesterday for something read yesterday", () => {
    expect(asOfLabel(t("2026-12-15T18:10:00+05:30"), t("2026-12-16T09:00:00+05:30")))
      .toMatch(/yesterday/i);
  });

  it("gives a date for anything older", () => {
    expect(asOfLabel(t("2026-12-01T10:00:00+05:30"), t("2026-12-16T09:00:00+05:30")))
      .toMatch(/Dec/);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd /c/Wacrm/ozzo-owner && npx vitest run lib/api.test.ts`
Expected: FAIL — cannot resolve `./api`.

- [ ] **Step 3: Write it**

`ozzo-owner/lib/api.ts`:

```ts
import AsyncStorage from "@react-native-async-storage/async-storage";
import { accessToken } from "./supabase";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "ApiError";
  }
}

/**
 * The portals answer 404, never 403, when you are not allowed something — a
 * deliberate choice so a probe learns nothing about what exists. On a phone
 * that must not be shown as "not found", or the founder will think the app is
 * broken when it is behaving exactly as designed.
 */
export function describeStatus(status: number): string {
  if (status === 401) return "Please sign in again.";
  if (status === 404) return "Not allowed, or nothing here.";
  if (status === 403) return "Not allowed.";
  if (status >= 500) return "The server had a problem. Try again shortly.";
  return `Could not load (${status}).`;
}

export function asOfLabel(asOf: number, now: number): string {
  const a = new Date(asOf);
  const n = new Date(now);
  const time = a.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

  const sameDate = (x: Date, y: Date) =>
    x.getFullYear() === y.getFullYear() &&
    x.getMonth() === y.getMonth() &&
    x.getDate() === y.getDate();

  if (sameDate(a, n)) return time;

  const yesterday = new Date(n);
  yesterday.setDate(n.getDate() - 1);
  if (sameDate(a, yesterday)) return `yesterday ${time}`;

  return a.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

async function authHeaders(): Promise<Record<string, string>> {
  const token = await accessToken();
  if (!token) throw new ApiError(401, describeStatus(401));
  return { Authorization: `Bearer ${token}` };
}

export async function apiGet<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: await authHeaders() });
  if (!res.ok) throw new ApiError(res.status, describeStatus(res.status));
  return (await res.json()) as T;
}

export async function apiPost<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { ...(await authHeaders()), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new ApiError(res.status, describeStatus(res.status));
  return (await res.json()) as T;
}

// ── the read cache ──────────────────────────────────────────
//
// Reads are cached so a bad signal still shows something. Writes are NOT
// queued — see the spec. AsyncStorage rather than SecureStore, because these
// are figures the founder already sees on his own screens, and SecureStore
// refuses a value over 2048 bytes, which a company list passes immediately.

const KEY = (url: string) => `cache:${url}`;

export async function cacheRead<T>(url: string): Promise<{ data: T; asOf: number } | null> {
  const raw = await AsyncStorage.getItem(KEY(url));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as { data: T; asOf: number };
  } catch {
    return null;
  }
}

export async function cacheWrite<T>(url: string, data: T): Promise<void> {
  await AsyncStorage.setItem(KEY(url), JSON.stringify({ data, asOf: Date.now() }));
}

/** Clears every cached read, so a stale figure cannot outlive the session. */
export async function cacheClear(): Promise<void> {
  const keys = await AsyncStorage.getAllKeys();
  await AsyncStorage.multiRemove(keys.filter((k) => k.startsWith("cache:")));
}
```

- [ ] **Step 4: Run it and watch it pass**

Run: `cd /c/Wacrm/ozzo-owner && npx vitest run lib/api.test.ts`
Expected: PASS, 6 tests.

- [ ] **Step 5: Clear the cache on sign-out**

In `lib/session.tsx`, import `cacheClear` from `./api` and change `signOut` to:

```ts
    async signOut() {
      await cacheClear();
      await supabase.auth.signOut();
    },
```

A cached figure that outlived the session would show a stranger the business on
a signed-out phone.

- [ ] **Step 6: Commit**

```bash
cd /c/Wacrm/ozzo-owner
git add -A
git commit -m "feat: one way of calling the portals, with a cached last-known read

404 is translated as 'not allowed', because the portals 404 by design rather
than 403. Cached reads carry an 'as of' time so a stale figure can never pass
for a live one, and are cleared on sign-out.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 13: The Today screen

**Files:**
- Create: `ozzo-owner/components/Card.tsx`
- Create: `ozzo-owner/lib/today.ts`
- Create: `ozzo-owner/app/index.tsx` (replacing the probe)
- Create: `ozzo-owner/app/diagnostics.tsx` (the probe, moved here, not deleted)
- Test: `ozzo-owner/lib/today.test.ts`

**Interfaces:**
- Consumes: `apiGet`, `cacheRead`, `cacheWrite`, `asOfLabel`, `describeStatus`
  (Task 12); `ADMIN_BASE`, `PARTNER_BASE` (Task 10).
- Produces:
  ```ts
  export type TodayData = {
    companies: { active: number; trialing: number; suspended: number; total: number };
    users: number | null;
    trouble: string[];
    money: {
      paidToday: number; paidThisMonth: number; totalOutstanding: number;
      oldest: { name: string; total: number; oldestDays: number } | null;
    } | null;
    renewals: { within15: number } | null;
    leads: { arrivedToday: number; untouched: number } | null;
    followUps: { id: string; title: string; dueTime: string | null }[] | null;
  };
  export function summariseCompanies(rows: { subscription_status: string }[]): TodayData["companies"];
  export function countRenewalsWithin(rows: { end_date: string | null }[], today: string, days: number): number;
  export function troubleLines(
    health: { summary?: Record<string, number> } | null,
    digest: { alerts?: { severity: string; kind: string }[] } | null,
  ): string[];
  export async function loadToday(): Promise<{
    data: TodayData; asOf: number; stale: boolean; problems: Record<string, string>;
  }>;
  ```

  **Every figure is nullable on purpose.** `null` means "could not be read",
  which is not the same as `0`, and the screen must never render one as the
  other.

- [ ] **Step 1: Write the failing tests for the three rules**

Create `ozzo-owner/lib/today.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { summariseCompanies, countRenewalsWithin, troubleLines } from "./today";

describe("summariseCompanies", () => {
  it("counts each status and the total", () => {
    const rows = [
      { subscription_status: "active" },
      { subscription_status: "active" },
      { subscription_status: "trialing" },
      { subscription_status: "suspended" },
    ];
    expect(summariseCompanies(rows)).toEqual({
      active: 2, trialing: 1, suspended: 1, total: 4,
    });
  });

  it("still counts a status it has never seen in the total", () => {
    expect(summariseCompanies([{ subscription_status: "something_new" }])).toEqual({
      active: 0, trialing: 0, suspended: 0, total: 1,
    });
  });

  it("is all zeros for no companies", () => {
    expect(summariseCompanies([])).toEqual({
      active: 0, trialing: 0, suspended: 0, total: 0,
    });
  });
});

describe("countRenewalsWithin", () => {
  const today = "2026-12-16";

  it("counts a renewal inside the window, both ends included", () => {
    expect(countRenewalsWithin(
      [{ end_date: "2026-12-16" }, { end_date: "2026-12-31" }], today, 15,
    )).toBe(2);
  });

  it("excludes one past the window", () => {
    expect(countRenewalsWithin([{ end_date: "2027-01-01" }], today, 15)).toBe(0);
  });

  it("counts one that has already expired, because that is worse not better", () => {
    expect(countRenewalsWithin([{ end_date: "2026-12-01" }], today, 15)).toBe(1);
  });

  it("ignores a subscription with no end date", () => {
    expect(countRenewalsWithin([{ end_date: null }], today, 15)).toBe(0);
  });
});

describe("troubleLines", () => {
  it("says nothing when nothing is wrong", () => {
    expect(troubleLines({ summary: {} }, { alerts: [] })).toEqual([]);
  });

  it("reports a critical audit alert in words", () => {
    const lines = troubleLines(null, {
      alerts: [{ severity: "critical", kind: "cross_tenant_sweep" }],
    });
    expect(lines).toHaveLength(1);
    expect(lines[0].toLowerCase()).toContain("cross");
  });

  it("leaves out an info-level alert, which is not trouble", () => {
    expect(troubleLines(null, { alerts: [{ severity: "info", kind: "bulk_read" }] })).toEqual([]);
  });

  it("survives both sources being missing", () => {
    // A failed request must leave the card empty, not crash the screen.
    expect(troubleLines(null, null)).toEqual([]);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd /c/Wacrm/ozzo-owner && npx vitest run lib/today.test.ts`
Expected: FAIL — cannot resolve `./today`.

- [ ] **Step 3: Write the three pure functions**

In `ozzo-owner/lib/today.ts`:

```ts
export function summariseCompanies(rows: { subscription_status: string }[]) {
  const out = { active: 0, trialing: 0, suspended: 0, total: rows.length };
  for (const row of rows) {
    if (row.subscription_status === "active") out.active += 1;
    else if (row.subscription_status === "trialing") out.trialing += 1;
    else if (row.subscription_status === "suspended") out.suspended += 1;
    // An unknown status still counts in the total and in nothing else: a new
    // status added later must not silently vanish from the headline figure.
  }
  return out;
}

/** Days between two YYYY-MM-DD dates, b − a. */
function daysBetween(a: string, b: string): number {
  const ms = Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

export function countRenewalsWithin(
  rows: { end_date: string | null }[],
  today: string,
  days: number,
): number {
  return rows.filter((row) => {
    if (!row.end_date) return false;
    // Already expired counts: it is worse than "about to", not better.
    return daysBetween(today, row.end_date) <= days;
  }).length;
}

const ALERT_WORDS: Record<string, string> = {
  cross_tenant_sweep: "A cross-company read of customer data",
  bulk_read: "A very large read of customer data",
};

export function troubleLines(
  health: { summary?: Record<string, number> } | null,
  digest: { alerts?: { severity: string; kind: string }[] } | null,
): string[] {
  const lines: string[] = [];

  for (const alert of digest?.alerts ?? []) {
    if (alert.severity === "info") continue;
    lines.push(ALERT_WORDS[alert.kind] ?? `Audit alert: ${alert.kind}`);
  }

  const critical = health?.summary?.critical ?? 0;
  if (critical > 0) {
    lines.push(`${critical} compan${critical === 1 ? "y" : "ies"} in a bad state`);
  }

  return lines;
}
```

`health.summary`'s exact keys come from `wacrm-web/src/lib/admin/health.ts`
(`summarise`). **Read that function and use its real key names** before
finishing this step; `critical` above is the expected one, and if it is named
differently the test and the code both change to match it.

- [ ] **Step 4: Run it and watch it pass**

Run: `cd /c/Wacrm/ozzo-owner && npx vitest run lib/today.test.ts`
Expected: PASS, 11 tests.

- [ ] **Step 5: Write `loadToday()`**

It fetches all seven endpoints with `Promise.allSettled`, writes each success to
the cache, falls back to `cacheRead` for each failure, and returns `problems`
keyed by card name with a line from `describeStatus`. `stale` is true when any
value came from the cache.

`Promise.allSettled`, not `Promise.all`: one dead endpoint must not blank the
whole screen. That is the difference between one card saying "could not load"
and an app that looks broken.

The seven endpoints are exactly the ones in the Task 10 probe.

- [ ] **Step 6: Write `components/Card.tsx` and the screen**

`Card` takes `title`, an optional `tone` of `"normal" | "warn" | "bad"`, and
children. `app/index.tsx` renders, top to bottom: **Anything wrong**,
**Money in**, **Money out there**, **Renewals**, **New leads**, **Today's
follow-ups**, **Companies**. Pull-to-refresh with `RefreshControl`. Under the
heading, one small grey line: `Showing figures as of <asOfLabel(asOf, Date.now())>`,
amber when `stale`.

A card whose endpoint failed shows its line from `problems` instead of a number.
**Never show `0` for a figure that could not be read.** A real zero and an
unknown look identical, and one of them means "stop worrying".

Move the Task 10 probe to `app/diagnostics.tsx` and link it from Settings. It is
the fastest way to tell "the app is broken" from "the server is broken", for the
rest of this app's life.

- [ ] **Step 7: Click it through**

Open the app. Check each figure against the laptop: `/admin` for companies and
users, `/accounting/outstanding` for the money, `/renewals`, `/leads`,
`/activity`. They must match.

Then turn flight mode on and pull to refresh: every card keeps its last value
and the "as of" line turns amber. Turn it off and refresh: it goes grey.

- [ ] **Step 8: Commit**

```bash
cd /c/Wacrm/ozzo-owner
git add -A
git commit -m "feat: the Today screen

Seven cards over Promise.allSettled, so one dead endpoint cannot blank the
screen, and a figure that could not be read is never shown as zero.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 14: Tick a follow-up — the only write in Stage 1

**Files:**
- Create: `ozzo-owner/lib/follow-ups.ts`
- Modify: `ozzo-owner/app/index.tsx`

**Interfaces:**
- Consumes: `apiPost`; `POST {PARTNER_BASE}/api/activity/complete`.
- Produces: `export async function completeFollowUp(id: string): Promise<void>;`

- [ ] **Step 1: Read what the route expects before calling it**

Read `ozzo-partner/app/api/activity/complete/route.ts` in full. Write its exact
accepted body and its response into the comment at the top of
`lib/follow-ups.ts`. Do not infer the body from the screen that calls it.

Note also that `ozzo-partner/lib/auth/visible-row.ts` records this route as one
that was once gated on a right as weak as `view_activities` while accepting any
id. Confirm what it checks **today**. If it still takes an id it does not verify
against the caller's own session, **stop and report it** rather than shipping a
phone button that can tick anybody's activity.

- [ ] **Step 2: Write it**

```ts
import { apiPost } from "./api";
import { PARTNER_BASE } from "./config";

// Body and response taken from ozzo-partner/app/api/activity/complete/route.ts.
// Record here the date it was read and the exact shape it accepts, so a later
// change to that route shows up as a disagreement with this comment.
export async function completeFollowUp(id: string): Promise<void> {
  await apiPost(`${PARTNER_BASE}/api/activity/complete`, { id });
}
```

Adjust the body to whatever step 1 actually found.

- [ ] **Step 3: Wire the tick, and be honest when it fails**

Each follow-up row gets a round tick button. On tap: disable the row, call
`completeFollowUp`, and on success remove it. On failure, put the row back and
show the message under it.

**Do not remove the row optimistically.** Stage 1 has no write queue, so a row
that vanished without saving is exactly the lie this design was chosen to avoid.

- [ ] **Step 4: Click it through**

Tick one on the phone, then refresh the portal's Activity screen on the laptop —
it must show Completed. Turn flight mode on and tick another: the row must come
back with a message, and must still be there after a refresh.

- [ ] **Step 5: Commit**

```bash
cd /c/Wacrm/ozzo-owner
git add -A
git commit -m "feat: tick a follow-up from the phone

No optimistic removal: without a write queue, a row that disappeared without
saving would be a lie.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 15: Register this phone for owner alerts

> **Trap found while building Task 8 (2026-12-16).** `push_tokens.expo_token` is
> globally UNIQUE, and the CRM app upserts on that column
> (`wacrm-mobile/lib/notifications.ts:113`, `onConflict: 'expo_token'`). Expo
> issues a token per EAS PROJECT, so the owner app only gets a token of its own
> if it has its own project id. If it ever reused the CRM's
> `c34252dc-4d3c-4384-90c8-2053ed9ec527`, both apps on one phone would produce
> the SAME token, the upsert would land on one row, and whichever app registered
> last would silently decide which `app` that row claims to be — the per-app
> separation would be defeated with nothing failing. So: this task MUST register
> with the owner app's OWN EAS project id, MUST name `app: 'ozzo-owner'`
> explicitly rather than relying on a default, and its test MUST assert the two
> project ids differ.


**Files:**
- Create: `ozzo-owner/lib/push.ts`
- Modify: `ozzo-owner/lib/session.tsx`

**Interfaces:**
- Consumes: `push_tokens.app` from Task 8.
- Produces:
  ```ts
  export const OWNER_APP: "ozzo-owner";
  export async function registerForOwnerAlerts(profileId: string, accountId: string): Promise<void>;
  export async function unregisterThisDevice(): Promise<void>;
  ```

- [ ] **Step 1: Write it, following wacrm-mobile's shape but with the app set**

`ozzo-owner/lib/push.ts`:

```ts
import * as Notifications from "expo-notifications";
import * as Device from "expo-device";
import { Platform } from "react-native";
import { supabase } from "./supabase";

export const OWNER_APP = "ozzo-owner" as const;

// This app's OWN EAS project id, copied from app.json after `eas init`. It MUST
// differ from wacrm-mobile's c34252dc-4d3c-4384-90c8-2053ed9ec527: Expo issues
// push tokens per project, and sharing one would undo the separation migration
// completely.
// Copy the literal value of extra.eas.projectId from app.json, written by
// `eas init` in Task 9 step 4. It is not readable from app.json at runtime
// here, so it is written out once and checked against app.json by eye.
const EAS_PROJECT_ID = "paste extra.eas.projectId from app.json";

const CHANNEL = "ozzo-owner-alerts-v1";

export async function registerForOwnerAlerts(profileId: string, accountId: string) {
  try {
    if (!Device.isDevice) return;

    if (Platform.OS === "android") {
      // Android freezes a channel's importance and sound the first time that
      // channel id is seen on a device, and silently ignores every later edit —
      // which is why the id carries a version suffix. Same lesson as
      // wacrm-mobile's ozzo-alerts-v1.
      await Notifications.setNotificationChannelAsync(CHANNEL, {
        name: "OZZO Owner alerts",
        importance: Notifications.AndroidImportance.HIGH,
        sound: "default",
      });
    }

    const existing = await Notifications.getPermissionsAsync();
    const granted =
      existing.granted || (await Notifications.requestPermissionsAsync()).granted;
    if (!granted) return;

    const { data: token } = await Notifications.getExpoPushTokenAsync({
      projectId: EAS_PROJECT_ID,
    });
    if (!token) return;

    await supabase.from("push_tokens").upsert(
      {
        account_id: accountId,
        user_id: profileId,
        expo_token: token,
        platform: "android",
        app: OWNER_APP,
        last_seen: new Date().toISOString(),
      },
      { onConflict: "expo_token" },
    );
  } catch {
    // A notifications failure must NEVER stop the app opening. Same rule as
    // wacrm-mobile, and the same reason: an alert is not worth a locked-out
    // phone.
  }
}

/** Must run BEFORE signOut: the push_tokens policy checks the caller owns the row. */
export async function unregisterThisDevice() {
  try {
    const { data: token } = await Notifications.getExpoPushTokenAsync({
      projectId: EAS_PROJECT_ID,
    });
    if (token) await supabase.from("push_tokens").delete().eq("expo_token", token);
  } catch {
    // ignore
  }
}
```

- [ ] **Step 2: Call it in the right order**

In `lib/session.tsx`, after a successful sign-in, read the founder's own profile
(`.from("profiles").select("id, account_id").eq("user_id", user.id).single()` —
`profiles_select` always lets a user read their own row) and call
`registerForOwnerAlerts(profile.id, profile.account_id)`.

In `signOut`, call `unregisterThisDevice()` **before** `supabase.auth.signOut()`.
After it, the RLS policy refuses the delete and the token is orphaned — the exact
ordering bug `wacrm-mobile/lib/notifications.ts:130` warns about.

- [ ] **Step 3: Check the row landed with the right app**

Confirm `push_tokens` holds two rows for the founder — one `ozzo-crm` (his OZZO
app, if installed) and one `ozzo-owner` — with different `expo_token` values.

- [ ] **Step 4: Commit**

```bash
cd /c/Wacrm/ozzo-owner
git add -A
git commit -m "feat: register this phone for owner alerts only

Its own EAS project, its own channel, and app='ozzo-owner' so CRM alerts never
ring here and owner alerts never ring in the OZZO app.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 16: The five alert rules

**Files:**
- Create: `wacrm-web/supabase/migrations/20261217100000_owner_alert_rules.sql`
- Create: `wacrm-web/supabase/tests/98_owner_alert_rules.sql`

**Interfaces:**
- Consumes: `notifications.app` from Task 8.
- Produces: triggers `owner_alert_new_lead` on `partner_leads` and
  `owner_alert_payment` on `platform_payments`; function `owner_daily_alerts()`
  scheduled by `pg_cron` at `30 3 * * *` (09:00 IST).

- [ ] **Step 1: Read before writing, and paste the findings into the migration**

Read and record all four:

1. `process_notification_outbox()` in full. These rules deliberately do **not**
   go through the outbox, and the migration comment must say why: the outbox is
   per-tenant and rights-gated, while these five are one person's alerts about
   OZZO's own business. Putting owner branches in the generator would place
   owner logic on the path every tenant's notifications take.
2. Whether `notifications.category` carries a CHECK constraint. The column is
   `text NOT NULL` with the known values listed only in a comment
   (`20260918120000_notifications_foundation.sql:79`). If a CHECK exists, this
   migration must extend it; if it does not, say so in the comment.
3. That `partner_leads`, `platform_payments`, `platform_invoices` and
   `platform_subscriptions` are in the same database as `notifications`. They
   are all in the same Supabase project, so they are — confirm it, because a
   trigger cannot reach across projects and the whole task rests on it.
4. The founder's `profiles.id` and `account_id`. Do **not** hard-code a uuid:
   look them up by `email = 'sumitvegad07@gmail.com'` inside the functions, so a
   rebuilt profile row does not silently kill every alert.

- [ ] **Step 2: Write the test first, and watch it fail**

`wacrm-web/supabase/tests/98_owner_alert_rules.sql`, in the idiom of
`96_punch_notifications.sql`: `\set ON_ERROR_STOP on`, `\set` ids in the `98…`
range, a clean-slate block at the top, `DO $$ … RAISE EXCEPTION '98.n …'`
assertions, and the same clean-up at the bottom so the file re-runs.

It must pin:

- `98.1` inserting a `partner_leads` row creates exactly one notification, with
  `app = 'ozzo-owner'` and the founder as recipient.
- `98.2` inserting a `platform_payments` row creates exactly one, and the body
  carries the amount.
- `98.3` `owner_daily_alerts()` run **twice on the same day** creates the
  overdue and renewal alerts once, not twice. Dedupe is by `data->>'key'` within
  the last 7 days.
- `98.4` `owner_daily_alerts()` creates nothing when there is nothing overdue,
  nothing renewing within 15 days, and no health failure.
- `98.5` a lead inserted while the founder's profile row is **missing** raises no
  exception and still inserts the lead. An alert that cannot be addressed must
  never block a lead from being saved.

Run: `cd wacrm-web && bash scripts/run-db-tests.sh`
Expected: FAIL at `98.1` — the trigger does not exist. **Watch this fail.**

- [ ] **Step 3: Write the migration**

Two `AFTER INSERT` triggers and one daily function. Required properties, each
checked by a scenario above:

- Every insert sets `app = 'ozzo-owner'` and `category` one of
  `'owner_lead' | 'owner_money' | 'owner_alert'`.
- Recipient and `account_id` come from the email lookup. If it finds nothing the
  function returns without raising.
- Each trigger body is wrapped `BEGIN … EXCEPTION WHEN OTHERS THEN RETURN NEW; END`
  — the same defence `run_notifications_tick()` already puts around
  `send_pending_push()`. A broken alert must never fail a business write.
- `owner_daily_alerts()` writes `data->>'key'` as a stable string per thing —
  `overdue:<invoice_id>`, `renewal:<subscription_id>:<end_date>`,
  `health:<account_id>:<yyyy-mm-dd>` — and skips any key already present in the
  last 7 days.
- "Something wrong" reads the same `admin_tenant_health` RPC the health route
  reads, so the phone and the Health screen cannot disagree.
- `SECURITY DEFINER` and `SET search_path = public` on every function, matching
  the existing notification functions.
- The cron job unschedules any earlier job of the same name first, exactly as
  `20260918200000` does:

```sql
DO $$ BEGIN PERFORM cron.unschedule('owner-daily-alerts');
EXCEPTION WHEN OTHERS THEN NULL; END $$;
SELECT cron.schedule('owner-daily-alerts', '30 3 * * *',
                     $$ SELECT public.owner_daily_alerts(); $$);
```

- [ ] **Step 4: Run the database tests and watch them pass**

Run: `cd wacrm-web && bash scripts/run-db-tests.sh`
Expected: `98 owner alert rules OK`, with 96 and 97 still passing.

- [ ] **Step 5: Prove one alert end to end on a real phone**

With the migration live, add a test lead in the partner portal and wait up to 60
seconds for the cron tick. Expected: the phone buzzes once, on the owner app
only, and the OZZO app stays silent. Then delete the test lead.

If nothing arrives, check in this order: the `notifications` row exists →
`pushed_at` was stamped → `push_tokens` has an `ozzo-owner` row for the founder →
the EAS project id in `push.ts` matches `app.json`.

- [ ] **Step 6: Commit, and give the founder the SQL to paste**

```bash
cd wacrm-web
git add supabase/migrations/20261217100000_owner_alert_rules.sql supabase/tests/98_owner_alert_rules.sql
git commit -m "feat(alerts): five owner alert rules for the private owner app

New lead, payment received, invoice overdue, renewal near, something wrong.
Deliberately outside the per-tenant outbox: these are one person's alerts
about OZZO's own business, and the generator every tenant depends on is not
the place for them.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 17: Settings — switch alerts off, and remove this phone

**Files:**
- Create: `ozzo-owner/lib/alert-prefs.ts`
- Create: `ozzo-owner/app/settings.tsx`
- Modify: `ozzo-owner/app/index.tsx` (a gear in the header)

**Interfaces:**
- Produces:
  ```ts
  export type AlertKind = "lead" | "money" | "trouble";
  export async function getAlertPrefs(): Promise<Record<AlertKind, boolean>>;
  export async function setAlertPref(kind: AlertKind, on: boolean): Promise<void>;
  ```

- [ ] **Step 1: Keep the switches on the phone, not in the database**

Store the three switches in `AsyncStorage`, defaulting to on. The
`expo-notifications` handler filters on `data.kind`, so a switched-off kind
arrives in the database and the bell but does not ring the phone.

This is deliberately the simple version. Filtering in the database would mean a
preferences table and a join inside `owner_daily_alerts()`, for one user and
three switches. If a second device ever needs different settings, that is the
moment to move it server-side — the kinds are already named, so the move is
mechanical.

- [ ] **Step 2: The screen**

Three switches — **New leads**, **Money**, **Something wrong** — then the
account block: the signed-in email, a link to **Diagnostics**, a **Sign out**
button, and a **Remove this phone** button that calls `unregisterThisDevice()`
then `signOut()`, behind a confirmation naming exactly what it does: "This phone
will stop receiving alerts and will be signed out. You can sign in again."

- [ ] **Step 3: Click it through**

Switch **New leads** off, add a test lead, confirm the phone stays quiet while
the notification row still appears in the database. Switch it back on. Then tap
**Remove this phone**, confirm the `push_tokens` row is gone and the app is back
at the sign-in screen.

- [ ] **Step 4: Commit**

```bash
cd /c/Wacrm/ozzo-owner
git add -A
git commit -m "feat: alert switches, diagnostics link and 'remove this phone'

Switches live on the device: one user and three switches is no reason for a
preferences table.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 18: Put it on the phone

**Files:**
- Modify: `ozzo-owner/eas.json`

- [ ] **Step 1: An APK profile, not an app-bundle one**

`ozzo-owner/eas.json`:

```json
{
  "cli": { "version": ">= 12.0.0" },
  "build": {
    "owner": {
      "android": { "buildType": "apk" },
      "channel": "owner",
      "distribution": "internal"
    }
  }
}
```

`distribution: internal` gives a download link instead of a store submission.
An `.aab` cannot be installed by tapping a link, and tapping a link is the whole
delivery plan, so the build type matters.

- [ ] **Step 2: Build**

```bash
cd /c/Wacrm/ozzo-owner
npx eas-cli@latest build --platform android --profile owner
```

Expected: a URL ending in `.apk`.

- [ ] **Step 3: Send the founder three sentences, and no terminal**

> 1. Open this link on your phone: `<url>`
> 2. Tap the file when it finishes downloading, then tap **Install**. Android
>    will ask once whether to allow installing from Chrome — tap **Allow**.
> 3. Open **OZZO Owner**, use your fingerprint, and sign in with your normal
>    email and password.
>
> After this, updates arrive on their own. You will not have to install a file
> again unless I tell you.

- [ ] **Step 4: Confirm updates work before claiming they do**

Change one visible string first — a card title — so there is something to see,
then:

```bash
cd /c/Wacrm/ozzo-owner
npx eas-cli@latest update --branch owner --message "test: confirm over-the-air updates reach the phone"
```

Ask the founder to close and reopen the app. **Do not tell him updates arrive by
themselves until you have watched one arrive.** Then change the string back and
ship another update.

- [ ] **Step 5: Commit**

```bash
cd /c/Wacrm/ozzo-owner
git add -A
git commit -m "chore: APK build profile for internal distribution

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

## Stage 1 definition of done

- [ ] `cd wacrm-web && npx tsc --noEmit && npx vitest run && npm run lint:ui` — pass
- [ ] `cd ozzo-partner && npx tsc --noEmit && npx vitest run` — pass
- [ ] `cd ozzo-owner && npx tsc --noEmit && npx vitest run` — pass
- [ ] `cd wacrm-web && bash scripts/run-db-tests.sh` — pass, including 96, 97, 98
- [ ] Both websites behave exactly as before, checked by hand on at least three
      admin screens and three partner screens
- [ ] Every figure on the Today screen matches the same figure on the laptop
- [ ] Flight mode shows last-known figures with an amber "as of" line, and never
      a zero in place of an unknown
- [ ] One alert has been seen to arrive on the phone, in the owner app only
- [ ] The OZZO CRM app, if installed on the same phone, still receives its own
      alerts and none of the owner's
- [ ] The founder has it installed and has used it
- [ ] An over-the-air update has been seen to reach the phone
- [ ] Written down: what was tested, and what was only opened and looked at

## What Stage 1 does NOT do

Said plainly, so none of these is reported later as a bug: no offline writes, no
tab bar (it arrives in Stage 2 with the second screen), no creating anything, no
editing a company, no invoices, no iPhone. Ticking a follow-up is the only write
in the whole app.
