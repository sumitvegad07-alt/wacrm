# OZZO Social Automation — Phase 3 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An approved post actually goes out — to the OZZO Facebook Page automatically, and to the founder's LinkedIn profile automatically — with the OZZO company page handled by a Copy-caption button.

**Architecture:** Publishing runs inline in the existing approve route. `POST /api/social/decide` marks the row approved, then calls a publisher per platform and records the per-platform result on columns Phase 2 already shipped. Facebook uses a never-expiring Page token held in Vercel. LinkedIn uses an OAuth token held in `social_tokens`, refreshed by a Reconnect button, because LinkedIn's token dies every 60 days.

**Tech Stack:** Next.js App Router (ozzo-partner), Supabase (Mumbai `ltigfpywdbfilsagtpyd`), Facebook Graph API v27.0, LinkedIn Versioned REST API, vitest 4.

**Spec:** `docs/superpowers/specs/2026-12-21-ozzo-social-automation-design.md`
**Phase 2 plan:** `docs/superpowers/plans/2026-12-23-ozzo-social-phase-2.md`

---

## Global Constraints

- **NO NEW SQL.** Migration `20261224120000_social_automation.sql` already ships
  `fb_status`, `li_status`, `ig_status`, `fb_permalink`, `li_permalink`,
  `ig_permalink`, `last_error`, `published_at`, and `social_tokens`. Phase 3
  must not need a second paste. If a task thinks it needs a column, stop and
  re-read the migration — it is probably there.
- `social_posts` and `social_tokens` have **RLS on with zero policies**. Every
  read goes through a route behind `requireFounder()`, and `requireFounder()`
  is called **before** `serviceClient()` in every route. `app/api/social/route-shape.test.ts` pins that order — do not reorder it.
- Secrets come from `process.env` and are **never** logged, never returned in a
  JSON body, and never written into `last_error`. `last_error` is shown on a
  web page.
- Status vocabulary is fixed by CHECK constraints: `status` is one of
  pending/approved/skipped/published/failed; the three per-platform columns are
  pending/sent/failed/off. Writing anything else fails loudly, by design.
- `ig_status` stays `'off'`. OZZO has no Instagram account.
- Environment variables, all Production scope on the `ozzo-partner` Vercel
  project, all already set as of 2026-12-23:
  `FACEBOOK_PAGE_ID`, `FACEBOOK_PAGE_TOKEN`, `LINKEDIN_CLIENT_ID`,
  `LINKEDIN_CLIENT_SECRET`, `META_APP_ID`, `META_APP_SECRET`.
- Founder rules in force: push directly to `main`, no branches, no PRs; report
  the commit hash; nothing is "done" until pushed and deployed; every bug gets
  a test seen to FAIL first; there is no non-production database.

---

## File Structure

| File | Responsibility |
|---|---|
| `lib/social/facebook.ts` | Build and send the Graph API photo call. Pure except for an injected `fetch`. |
| `lib/social/facebook.test.ts` | Request shape, error mapping, no-token case. |
| `lib/social/linkedin.ts` | The three-step image post, and the member-URN lookup. Injected `fetch`. |
| `lib/social/linkedin.test.ts` | Each step's request, the async-image caveat, error mapping. |
| `lib/social/linkedin-auth.ts` | Authorize URL, state check, token-exchange body. Pure. |
| `lib/social/linkedin-auth.test.ts` | Scope list, state round-trip, expiry maths. |
| `lib/social/publish.ts` | Orchestrates: signed URL, Facebook, LinkedIn, status roll-up. |
| `lib/social/publish.test.ts` | Roll-up rules — the part most likely to be got wrong. |
| `app/api/social/decide/route.ts` | MODIFY: publish after approving. |
| `app/api/social/retry/route.ts` | Retry one failed platform on one post. |
| `app/api/social/connect/linkedin/route.ts` | Redirect to LinkedIn's consent screen. |
| `app/api/social/connect/linkedin/callback/route.ts` | Exchange the code, store the token. |
| `app/(portal)/social/page.tsx` | MODIFY: read connection state, pass it down. |
| `app/(portal)/social/social-review.tsx` | MODIFY: Connect/Reconnect, Copy caption, Download, Retry, per-platform badges. |

---

## Task 1: Facebook publisher

A post that reaches the OZZO Page is the whole point of the project. Build it first, alone, and prove it on the real Page before touching LinkedIn.

**Files:**
- Create: `lib/social/facebook.ts`
- Test: `lib/social/facebook.test.ts`

**Interfaces:**
- Produces: `publishToFacebook(args: { imageUrl: string; message: string; env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch }): Promise<FacebookResult>` where `type FacebookResult = { ok: true; permalink: string } | { ok: false; error: string }`.

**Why a `url` and not the bytes.** Graph's `/{page-id}/photos` takes a `url`
parameter and fetches the image itself. The image lives in a PRIVATE Supabase
bucket, so the caller passes a short-lived signed URL. That keeps the binary out
of this process entirely — no multipart, no buffering a 170 KB JPEG through a
serverless function.

**Why `message` and not `caption`.** Meta's Photo reference marks `caption` as
deprecated. `message` is the field that renders as the post's text. Step 6
checks this on the real Page, because the docs are ambiguous and a wrong guess
here means a picture with no words under it.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it, vi } from "vitest";
import { publishToFacebook } from "./facebook";

const ENV = {
  FACEBOOK_PAGE_ID: "122214029660899018",
  FACEBOOK_PAGE_TOKEN: "test-token-not-real",
} as unknown as NodeJS.ProcessEnv;

describe("publishToFacebook", () => {
  it("posts the image and the words to the page's photos edge", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: "111", post_id: "122_999" }),
    });

    const result = await publishToFacebook({
      imageUrl: "https://signed.example/a.jpg",
      message: "Hello from OZZO",
      env: ENV,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result).toEqual({
      ok: true,
      permalink: "https://www.facebook.com/122_999",
    });

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      "https://graph.facebook.com/v27.0/122214029660899018/photos",
    );
    expect(init.method).toBe("POST");

    const sent = init.body as URLSearchParams;
    expect(sent.get("url")).toBe("https://signed.example/a.jpg");
    expect(sent.get("message")).toBe("Hello from OZZO");
    expect(sent.get("access_token")).toBe("test-token-not-real");
  });

  it("says plainly when the page token is missing", async () => {
    const fetchImpl = vi.fn();
    const result = await publishToFacebook({
      imageUrl: "https://signed.example/a.jpg",
      message: "x",
      env: {} as NodeJS.ProcessEnv,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result).toEqual({
      ok: false,
      error: "Facebook is not set up: FACEBOOK_PAGE_ID or FACEBOOK_PAGE_TOKEN is missing.",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("carries Meta's own message back, without the token", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({
        error: { message: "Invalid OAuth 2.0 Access Token", code: 190 },
      }),
    });

    const result = await publishToFacebook({
      imageUrl: "https://signed.example/a.jpg",
      message: "x",
      env: ENV,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("Invalid OAuth 2.0 Access Token");
      expect(result.error).toContain("190");
      expect(result.error).not.toContain("test-token-not-real");
    }
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd C:\Wacrm\ozzo-partner && npx vitest run lib/social/facebook.test.ts`
Expected: FAIL — `Failed to resolve import "./facebook"`.

- [ ] **Step 3: Write `lib/social/facebook.ts`**

```ts
// ============================================================
// Post one picture, with its words, to the OZZO Facebook Page.
//
// There is no OAuth here on purpose. Facebook Login for Business demands
// Advanced access to public_profile, and Meta grants that only after business
// verification — company documents, reviewed over days or weeks. The app
// instead stays in Development mode and posts to a Page its own admin owns,
// using a Page token minted by hand that does not expire.
// See docs/CONNECT-SOCIAL-ACCOUNTS.md, Part 3.
// ============================================================

const GRAPH_VERSION = "v27.0";

export type FacebookResult =
  | { ok: true; permalink: string }
  | { ok: false; error: string };

export async function publishToFacebook(args: {
  imageUrl: string;
  message: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}): Promise<FacebookResult> {
  const env = args.env ?? process.env;
  const send = args.fetchImpl ?? fetch;

  const pageId = env.FACEBOOK_PAGE_ID;
  const token = env.FACEBOOK_PAGE_TOKEN;

  if (!pageId || !token) {
    return {
      ok: false,
      error:
        "Facebook is not set up: FACEBOOK_PAGE_ID or FACEBOOK_PAGE_TOKEN is missing.",
    };
  }

  // URLSearchParams, not a query string: the caption carries newlines, emoji
  // and hashtags, and a hand-built URL would mangle all three.
  const body = new URLSearchParams();
  body.set("url", args.imageUrl);
  body.set("message", args.message);
  body.set("access_token", token);

  let response: Response;
  try {
    response = await send(
      `https://graph.facebook.com/${GRAPH_VERSION}/${pageId}/photos`,
      { method: "POST", body },
    );
  } catch (cause) {
    return { ok: false, error: `Could not reach Facebook: ${String(cause)}` };
  }

  const payload = (await response.json().catch(() => ({}))) as {
    id?: string;
    post_id?: string;
    error?: { message?: string; code?: number };
  };

  if (!response.ok || payload.error) {
    const message = payload.error?.message ?? `HTTP ${response.status}`;
    const code = payload.error?.code;
    // The token is never interpolated here. last_error is shown on a web page.
    return {
      ok: false,
      error: code ? `Facebook refused it (${code}): ${message}` : `Facebook refused it: ${message}`,
    };
  }

  // post_id is the story; id is only the photo. A permalink built from the
  // photo id opens the image viewer, not the post.
  const postId = payload.post_id ?? payload.id;
  if (!postId) {
    return { ok: false, error: "Facebook accepted it but returned no post id." };
  }

  return { ok: true, permalink: `https://www.facebook.com/${postId}` };
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run lib/social/facebook.test.ts`
Expected: 3 passed.

- [ ] **Step 5: Typecheck**

Run: `npx tsc --noEmit`
Expected: exit 0.

- [ ] **Step 6: Commit**

```bash
cd /c/Wacrm/ozzo-partner
git add lib/social/facebook.ts lib/social/facebook.test.ts
git commit -m "feat(social): publish a post to the OZZO Facebook Page"
git push origin main
```

---

## Task 2: The publish orchestrator

**Files:**
- Create: `lib/social/publish.ts`, `lib/social/publish.test.ts`

**Interfaces:**
- Consumes: `publishToFacebook` from Task 1.
- Produces: `rollUp(parts: { fb: PlatformOutcome; li: PlatformOutcome }): { status: "published" | "failed"; fb_status: string; li_status: string; last_error: string | null }` and `publishPost(postId, deps)`.

**The rule that is easy to get wrong.** The overall `status` is `published` if
**at least one** platform sent, and `failed` only if **none** did. A day where
Facebook went out and LinkedIn did not is a published day with a retryable
LinkedIn — not a failure, and not something to re-post.

- [ ] **Step 1: Write the failing test for the roll-up**

```ts
import { describe, expect, it } from "vitest";
import { rollUp } from "./publish";

describe("rollUp", () => {
  it("is published when both went out", () => {
    expect(
      rollUp({ fb: { ok: true }, li: { ok: true } }),
    ).toEqual({
      status: "published",
      fb_status: "sent",
      li_status: "sent",
      last_error: null,
    });
  });

  it("is still published when only Facebook went out", () => {
    expect(
      rollUp({ fb: { ok: true }, li: { ok: false, error: "token expired" } }),
    ).toEqual({
      status: "published",
      fb_status: "sent",
      li_status: "failed",
      last_error: "LinkedIn: token expired",
    });
  });

  it("is failed only when nothing went out", () => {
    const result = rollUp({
      fb: { ok: false, error: "code 190" },
      li: { ok: false, error: "not connected" },
    });
    expect(result.status).toBe("failed");
    expect(result.last_error).toBe("Facebook: code 190 | LinkedIn: not connected");
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/social/publish.test.ts`
Expected: FAIL — no such module.

- [ ] **Step 3: Write `rollUp` and `publishPost`**

`publishPost(postId, admin)` does, in order:

1. Read the row: `id, image_path, caption_fb, caption_li, fb_status, li_status`.
2. Ask Supabase Storage for a signed URL on `image_path`, bucket `social-posts`,
   **3600 seconds**. Facebook fetches the image server-side within seconds, but
   an hour costs nothing and survives a retry.
3. Call `publishToFacebook` — **only if `fb_status !== "sent"`**. A retry must
   never double-post a platform that already went out.
4. Call `publishToLinkedIn` — same guard on `li_status`. Until Task 4 exists,
   this returns `{ ok: false, error: "LinkedIn is not connected yet." }`.
5. `rollUp` the two outcomes.
6. Update the row: status, fb_status, li_status, permalinks, `last_error`,
   and `published_at = now()` when status is `published`.

- [ ] **Step 4: Run the tests** — `npx vitest run lib/social/publish.test.ts`

- [ ] **Step 5: Wire it into the approve route**

In `app/api/social/decide/route.ts`, after the update that sets `approved`
succeeds and only when `decision === "approve"`, call `publishPost`. Return
`{ ok: true, published: true | false, error?: string }` so the screen can say
what happened. Update the header comment: it currently says publishing "is
Phase 3, and until then approving marks the row and stops."

**Approving must not 500 because Facebook was down.** Wrap the publish call so a
thrown error becomes `failed` with `last_error`, not an unhandled rejection. The
decision is already saved by then; losing it to a network blip would be worse
than a failed post.

- [ ] **Step 6: Extend `route-shape.test.ts`** with: approve calls publish; skip
      does not; a publish that throws still returns 200 with `published: false`.

- [ ] **Step 7: Full suite + typecheck + build**

```bash
npx vitest run && npx tsc --noEmit && npm run build
```

- [ ] **Step 8: Commit and push**

---

## Task 3: Prove Facebook on the real Page

No new code. This is the gate: everything after it assumes Facebook works.

- [ ] **Step 1:** Deploy is automatic on push. Wait for the Vercel deployment to
      finish before testing.
- [ ] **Step 2:** Open `https://partner.ozzo.co.in/social`, approve the day's
      post.
- [ ] **Step 3:** Open the OZZO Facebook Page in a browser. Confirm: the picture
      is there, the words are under it, and the words are the full caption
      including hashtags.
- [ ] **Step 4:** If the picture posted with NO text, `message` was wrong —
      switch to `caption`, update the test, and repeat. Record which one won in
      `lib/social/facebook.ts`'s header comment.
- [ ] **Step 5:** Confirm the row: `status = 'published'`, `fb_status = 'sent'`,
      `fb_permalink` opens the post.
- [ ] **Step 6:** Report the permalink to the founder. This is the first OZZO
      post that a machine made.

---

## Task 4: LinkedIn — connect

**Files:**
- Create: `lib/social/linkedin-auth.ts`, `lib/social/linkedin-auth.test.ts`
- Create: `app/api/social/connect/linkedin/route.ts`
- Create: `app/api/social/connect/linkedin/callback/route.ts`

**Facts fixed on 2026-12-23** against the live app:
- Redirect URL registered: `https://partner.ozzo.co.in/api/social/connect/linkedin/callback`
- Products active: Share on LinkedIn, Sign In with LinkedIn using OpenID Connect
- Access token TTL: **2 months (5184000 s)** — read off the Auth tab
- Scopes to request: `openid profile w_member_social`

- [ ] **Step 1: Write the failing test** for `authorizeUrl({ clientId, state })`
      — asserts host `www.linkedin.com`, path `/oauth/v2/authorization`,
      `response_type=code`, the exact redirect URL, and the three scopes in that
      order; and for `expiresAt(issuedAt, expiresIn)`.
- [ ] **Step 2:** Run it; watch it fail.
- [ ] **Step 3:** Write `linkedin-auth.ts`.
- [ ] **Step 4:** Run it; green.
- [ ] **Step 5: Write the two routes.**

`GET /api/social/connect/linkedin` — `requireFounder()`, mint a random `state`,
set it in an **httpOnly, secure, sameSite=lax** cookie that expires in 10
minutes, redirect to `authorizeUrl`.

`GET /api/social/connect/linkedin/callback` — `requireFounder()`, compare the
`state` query parameter with the cookie and **refuse on mismatch**, exchange the
code at `https://www.linkedin.com/oauth/v2/accessToken`, then call
`https://api.linkedin.com/v2/userinfo` and take `sub` as the member id. Upsert
`social_tokens` on `platform = 'linkedin'` with `access_token`, `expires_at`,
and `account_id = "urn:li:person:" + sub`. Redirect back to `/social`.

**The member URN is not optional.** Every LinkedIn write needs an owner, and
`/v2/userinfo` is the only way to learn it with these scopes. Fetch it during
the callback, while the token is certainly fresh.

- [ ] **Step 6: Connect button on the Social screen.** `page.tsx` reads
      `social_tokens` for `linkedin` and passes `{ connected, expiresAt }`.
      The button reads **Connect LinkedIn** when absent, **Reconnect LinkedIn**
      when present, and the screen shows "LinkedIn expires in N days" — turning
      to a warning under 7 days. That number is why this button exists.
- [ ] **Step 7:** Tests, typecheck, build, commit, push.
- [ ] **Step 8:** Click it on production. Confirm a `social_tokens` row appears
      with a `urn:li:person:` account id and an `expires_at` about 60 days out.

---

## Task 5: LinkedIn — publish

**Files:**
- Create: `lib/social/linkedin.ts`, `lib/social/linkedin.test.ts`
- Modify: `lib/social/publish.ts` to call it

**The three steps**, all with headers
`LinkedIn-Version: 202609` and `X-Restli-Protocol-Version: 2.0.0`:

1. `POST https://api.linkedin.com/rest/images?action=initializeUpload`
   body `{ "initializeUploadRequest": { "owner": "<person urn>" } }`
   → returns `value.uploadUrl` and `value.image` (the image URN).
2. `PUT <uploadUrl>` with the JPEG bytes and the bearer token.
3. `POST https://api.linkedin.com/rest/posts` with `author`, `commentary`
   (the caption), `visibility: "PUBLIC"`, `distribution`, and
   `content: { media: { id: "<image urn>", altText } }`.
   → **201**, and the post URN is in the **`x-restli-id` response header**, not
   the body. Permalink: `https://www.linkedin.com/feed/update/<urn>`.

**Two traps, both from the API's own docs:**
- Image processing is **asynchronous**. A post created immediately after the PUT
  can fail. Poll `GET /rest/images/{urn}` until status is `AVAILABLE`, max 10
  tries, 1 second apart, then give up with a retryable error.
- Unlike Facebook, LinkedIn needs the **bytes**, not a URL. Download the JPEG
  from the signed Supabase URL into a Buffer first. It is ~170 KB.

- [ ] **Step 1:** Write failing tests for all three steps, the polling loop, and
      the `x-restli-id` permalink.
- [ ] **Step 2:** Run; watch them fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run; green.
- [ ] **Step 5:** Replace the stub in `publish.ts`. Load the token from
      `social_tokens`; if the row is absent or `expires_at` has passed, return
      `{ ok: false, error: "LinkedIn needs reconnecting." }` — do not attempt the
      call. An expired token wastes a round trip and buries the real cause.
- [ ] **Step 6:** Full suite, typecheck, build, commit, push.
- [ ] **Step 7:** Approve a post on production and confirm it appears on the
      founder's LinkedIn feed.

---

## Task 6: The screen catches up

**Files:** `app/(portal)/social/page.tsx`, `app/(portal)/social/social-review.tsx`

- [ ] **Step 1:** Per-platform badges on a published post — Facebook sent /
      failed, LinkedIn sent / failed — each linking to its permalink.
- [ ] **Step 2: Retry.** `POST /api/social/retry` with `{ id, platform }`,
      behind `requireFounder()`. Re-runs only that platform, only when its
      status is `failed`. Shown only when something failed.
- [ ] **Step 3: Copy caption + Download picture.** Clipboard-writes `caption_li`
      and downloads the JPEG, so the OZZO **company page** can be posted by hand
      in about twenty seconds. This is the agreed answer to LinkedIn's
      Community Management API being closed — not a workaround to apologise for.
- [ ] **Step 4:** `last_error` shown in plain words when something failed.
- [ ] **Step 5:** Tests, typecheck, build, commit, push.
- [ ] **Step 6:** Click every one of them on production.

---

## Self-review notes

- **Spec coverage.** Spec §7 (per-platform retry) is Tasks 2 and 6. §8 (the
  company-page copy button) is Task 6. §5 (tokens, Reconnect) is Task 4.
  Instagram stays out, as the spec says, until an account exists.
- **Deliberately not built:** a scheduled publisher. Posting happens when the
  founder approves. A second cron would need to decide what to do about a day he
  never looked at, and the answer — nothing — needs no code.
- **The one thing that could still block us.** Sources disagree on whether
  `w_member_social` alone can post to a member profile, or whether LinkedIn now
  routes that through the Community Management API. The app holds the Share on
  LinkedIn product, which grants it. Task 5 Step 7 is where we find out. If it
  is closed, LinkedIn joins the company page behind the Copy-caption button and
  Facebook carries the automation alone — which is still the project working.
