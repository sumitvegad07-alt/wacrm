## STATUS — Phase 1 COMPLETE, 2026-12-21

All nine tasks done and pushed to `ozzo-website` main (`685f5a9`). Every box
below is ticked, but **Tasks 6-8 were not built as written** — see the note
further down. What exists now:

- 34 topics, all six templates, all five product lines.
- `npm run social:check` — validates the bank. `npm run social:sheet` — renders
  every post and writes the founder's contact sheet.
- 103 tests, typecheck clean. One test runs the real bank through the real
  rotation for a month.

**Not built yet, and not planned in detail:** the daily GitHub Actions job, the
`social_posts` / `social_tokens` tables, the Partner Portal review page, and
the OAuth connect flows. Those are Phases 2-4 and need their own plan.

# OZZO Daily Social Automation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Render one branded OZZO post image + caption per day from a curated topic bank, with zero paid API calls, ready for a one-tap founder review.

**Architecture:** A typed topic bank in `ozzo-site/src/lib/social-topics.ts` feeds pure functions that assemble per-platform captions and pick the next topic. A Playwright renderer turns an HTML template into an exact 1080×1350 JPEG, refusing to write a file whose picture contradicts its own numbers. A validator (`--check`) gates the whole bank before anything renders.

**Tech Stack:** TypeScript, Next.js 15 (`ozzo-site`), zod (already a dependency), Playwright (new dev dependency), vitest (new dev dependency, matching `wacrm-web`), tsx (already present).

**Spec:** `docs/superpowers/specs/2026-12-21-ozzo-social-automation-design.md`

## STATUS — read before Task 6

**Tasks 6 and 7 as written below are SUPERSEDED.** They specified the cream
"document" frame, which the founder rejected on 2026-12-21. The templates were
rebuilt on a light page with an illustrated cast, a map, and a CTA band carrying
92271 26301 with call and WhatsApp icons only. The approved design is in **§3.3
of the spec**; read that, not Task 6/7, for what the templates look like.

**Task 8's topic entries must match the NEW data shape** each template reads.
`scripts/social/_smoke.ts` holds one worked example per template — copy its
`data` and `expect` blocks rather than the ones written in Task 8 below.

**The review page moved to the Partner Portal** (`ozzo-partner`), not superadmin
in `wacrm-web` — founder's decision, 2026-12-21. See spec §3.4 for the
`isFounder()` gate and why a right would be wrong here.

## Global Constraints

Copied verbatim from the spec. Every task's requirements implicitly include these.

- **No LLM call, anywhere.** "The moment one is added this stops being free." No `ANTHROPIC_API_KEY`, no OpenAI, no hosted image model.
- **Output is exactly 1080×1350 JPEG, quality 92.** JPEG, never PNG — "Instagram's publishing API rejects PNG, WebP and GIF".
- **Image law, from the 2026-10-12 rejection:** show a product surface, redrawn rather than screenshotted; put a **named person with a drawn face** in it; carry the signature strip; invent no numbers; never show another line's screen on a line's post.
- **The first sentence of every caption carries the keywords, never the shock.** The image carries the hook.
- **Alt text is always written.** Never empty.
- **Per platform:** LinkedIn longer and plain, 3–5 hashtags. Facebook medium, 5–8. Instagram a short hook, hashtags in the first comment.
- **Buyer's vocabulary:** field sales app, salesman tracking app, sales force automation, SFA, **beat plan**, **outlet coverage**, order punching, van sales, DMS, GST billing.
- **Every CTA link is tagged** `?utm_source=<platform>&utm_medium=social&utm_campaign=daily` and must resolve to a route that exists: `/products/crm`, `/products/sfa`, `/products/dms`, `/plans`, `/whatsapp-crm`, `/salesman-location-tracking-software`, `/contact`.
- **WFA and FSM have no public product page** — those posts link to `/plans` or `/contact`.
- **Brand hexes:** navy `#171923`, ink `#0B0C16`, cream `#FBFAF6`, violet `#7935E8` / `#A556ED`, electric blue `#1E57FC`, cyan `#00CFFD`, magenta `#BD0EFD`. Logo masters are raster only, from `wacrm-web/public/brand/`.
- **A failed assertion throws.** No file written, no database row, nothing reaches the review queue.
- **Repo:** all Phase 1 work is in `ozzo-site` (GitHub `sumitvegad07-alt/ozzo-website`), pushed directly to `main`.

---

## Scope note — why this plan stops at Phase 1

The spec's §9 names step 1 as a hard gate: *"Render all 30 and show the founder a contact sheet. He judges tone and look before anything touches a platform. This is the gate — nothing downstream is built until he passes it."*

Writing step-by-step tasks for the database, the review page and the posting jobs now would be inventing detail for work whose shape depends on his reaction to the contact sheet — if he dislikes a template, its data shape changes, and the row columns with it. So:

- **Phase 1 (Tasks 1–9) is planned in full below.** It produces working, testable software on its own: a command that renders 30 brand-correct images and prints every caption, with no account connected to anything.
- **Phases 2–4 are listed at the end as named deliverables, not fabricated steps.** They get their own plan once the gate is passed.

## File Structure

| File | Responsibility |
| --- | --- |
| `src/lib/social-topics.ts` | The bank: `SocialTopic` type + the 30 entries. Editorial content only, no logic. |
| `src/lib/social-schema.ts` | The zod schema for one topic. Shape rules only. |
| `src/lib/social-caption.ts` | Pure: assemble a platform caption from a topic. No I/O. |
| `src/lib/social-rotation.ts` | Pure: pick the next topic given the bank and what has been used. No I/O. |
| `scripts/social/check.ts` | `--check`: validates the whole bank against disk and the route list. |
| `scripts/social/render.ts` | Playwright renderer + assertion gates. Writes the JPEG. |
| `scripts/social/templates/_base.css` | The cream page and the dark signature strip. |
| `scripts/social/templates/_strip.html` | The signature strip partial, included by every template. |
| `scripts/social/templates/<name>.html` | One file per template, six in all. |
| `scripts/social/contact-sheet.ts` | Renders all 30 and builds one reviewable HTML sheet. |
| `tests/social/*.test.ts` | vitest unit tests for the pure modules and the validator. |

---

### Task 1: Tooling — vitest, Playwright, and the `social:*` scripts

`ozzo-site` has **no test runner and no Playwright**. The old renderer at `docs/marketing/social/render-social.js` borrowed Playwright from `wacrm-web/node_modules`, which does not exist in this repo's CI. Both must become real dev dependencies here. `wacrm-web` already uses vitest, so vitest is the house standard.

**Files:**
- Modify: `ozzo-site/package.json`
- Create: `ozzo-site/vitest.config.ts`
- Create: `ozzo-site/tests/social/smoke.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `npm test` (vitest run), `npm run social:check`, `npm run social:render`, `npm run social:sheet`. All later tasks run their tests with `npx vitest run tests/social/<file> -v`.

- [x] **Step 1: Write the failing test**

Create `ozzo-site/tests/social/smoke.test.ts`:

```ts
import { describe, expect, it } from "vitest";

describe("social tooling", () => {
  it("runs vitest in this repo", () => {
    expect(1 + 1).toBe(2);
  });
});
```

- [x] **Step 2: Run it to verify it fails**

Run: `cd ozzo-site && npx vitest run tests/social/smoke.test.ts`
Expected: FAIL — `vitest: command not found` / `Cannot find package 'vitest'`.

- [x] **Step 3: Install the two dev dependencies**

```bash
cd ozzo-site
npm install --save-dev vitest@^2 playwright@^1.49
npx playwright install chromium
```

- [x] **Step 4: Add the vitest config**

Create `ozzo-site/vitest.config.ts`:

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Node only. Nothing under tests/social touches the DOM — the renderer's
    // visual assertions run inside a real Chromium page, not in jsdom.
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
```

- [x] **Step 5: Add the scripts**

In `ozzo-site/package.json`, add to `"scripts"` (keep every existing entry):

```json
"test": "vitest run",
"test:watch": "vitest",
"social:check": "tsx scripts/social/check.ts",
"social:sheet": "tsx scripts/social/contact-sheet.ts"
```

There is deliberately **no `social:render` script in Phase 1**. `render.ts` exports
functions and has no CLI of its own; the contact sheet is Phase 1's only way to
run it, and it *is* the spec's `--dry-run` — it renders every image and prints
every caption while calling no platform API. A single-topic CLI arrives in
Phase 2, when there is a date and a database row for it to mean anything.

- [x] **Step 6: Run the test to verify it passes**

Run: `cd ozzo-site && npm test`
Expected: PASS — 1 test.

- [x] **Step 7: Commit**

```bash
cd ozzo-site
git add package.json package-lock.json vitest.config.ts tests/social/smoke.test.ts
git commit -m "chore: add vitest and playwright for social automation

ozzo-site had neither. The old social renderer resolved playwright out of
wacrm-web/node_modules, which does not exist in this repo's CI, so it becomes
a real dev dependency here. vitest matches wacrm-web's existing test setup.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 2: The `SocialTopic` type and its zod schema

**Files:**
- Create: `ozzo-site/src/lib/social-schema.ts`
- Create: `ozzo-site/tests/social/schema.test.ts`

**Interfaces:**
- Consumes: `zod` (already a dependency).
- Produces:
  - `type SocialTopic` — the shape every bank entry has.
  - `type ProductLine = 'CRM' | 'SFA' | 'DMS' | 'WFA' | 'FSM'`
  - `type TemplateName = 'product-surface' | 'live-beat' | 'day-report' | 'before-after' | 'question-card' | 'switch-on'`
  - `const socialTopicSchema: z.ZodType<SocialTopic>`
  - `const TEMPLATE_NAMES: readonly TemplateName[]`
  - `const VALID_CTA_ROUTES: readonly string[]`
  - `const LINE_WITHOUT_PRODUCT_PAGE: readonly ProductLine[]` — `['WFA','FSM']`

- [x] **Step 1: Write the failing test**

Create `ozzo-site/tests/social/schema.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { socialTopicSchema, type SocialTopic } from "../../src/lib/social-schema";

const valid: SocialTopic = {
  id: "sfa-beat-coverage",
  line: "SFA",
  template: "live-beat",
  sourceScript: "C6-plan-a-beat",
  headline: "Nine stops planned. Four done by lunch.",
  subhead: "Rajesh Patel, Rajkot beat",
  data: { stops: 9, done: 4 },
  expect: { stops: 9, done: 4 },
  caption: {
    lead: "A beat plan in a field sales app shows outlet coverage as it happens.",
    body: "Rajesh had nine outlets on today's beat plan.",
    cta: "See how beat plans work",
    link: "/products/sfa",
  },
  hashtags: {
    linkedin: ["#FieldSales", "#SFA", "#BeatPlan"],
    facebook: ["#FieldSales", "#SFA", "#BeatPlan", "#SalesmanTracking", "#OutletCoverage"],
    instagram: ["#FieldSales", "#SFA", "#BeatPlan"],
  },
  altText: "A map of nine shop stops on a salesman's beat, four marked done.",
};

describe("socialTopicSchema", () => {
  it("accepts a complete topic", () => {
    expect(socialTopicSchema.parse(valid)).toEqual(valid);
  });

  it("rejects an empty alt text, because alt text is free indexed text", () => {
    const bad = { ...valid, altText: "" };
    expect(() => socialTopicSchema.parse(bad)).toThrow(/altText/);
  });

  it("rejects an unknown template", () => {
    const bad = { ...valid, template: "fancy-new-thing" };
    expect(() => socialTopicSchema.parse(bad)).toThrow();
  });

  it("rejects an id that is not kebab-case, because it is used as a filename", () => {
    const bad = { ...valid, id: "SFA Beat Coverage" };
    expect(() => socialTopicSchema.parse(bad)).toThrow(/id/);
  });

  it("rejects a link that is not site-relative", () => {
    const bad = { ...valid, caption: { ...valid.caption, link: "https://example.com" } };
    expect(() => socialTopicSchema.parse(bad)).toThrow(/link/);
  });
});
```

- [x] **Step 2: Run it to verify it fails**

Run: `cd ozzo-site && npx vitest run tests/social/schema.test.ts`
Expected: FAIL — `Cannot find module '../../src/lib/social-schema'`.

- [x] **Step 3: Write the schema**

Create `ozzo-site/src/lib/social-schema.ts`:

```ts
import { z } from "zod";

/**
 * The shape of one entry in the social topic bank.
 *
 * Same safety model as blog-topics.ts: a fixed, human-written queue means every
 * post still traces back to a decision someone made. Nothing here is generated.
 */

export const PRODUCT_LINES = ["CRM", "SFA", "DMS", "WFA", "FSM"] as const;
export type ProductLine = (typeof PRODUCT_LINES)[number];

export const TEMPLATE_NAMES = [
  "product-surface",
  "live-beat",
  "day-report",
  "before-after",
  "question-card",
  "switch-on",
] as const;
export type TemplateName = (typeof TEMPLATE_NAMES)[number];

/** Routes that exist on ozzo.co.in. A CTA may point nowhere else. */
export const VALID_CTA_ROUTES = [
  "/products/crm",
  "/products/sfa",
  "/products/dms",
  "/plans",
  "/whatsapp-crm",
  "/salesman-location-tracking-software",
  "/contact",
] as const;

/** These lines have no product page, so their posts link to /plans or /contact. */
export const LINE_WITHOUT_PRODUCT_PAGE = ["WFA", "FSM"] as const;

const kebab = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export const socialTopicSchema = z.object({
  id: z.string().regex(kebab, "id must be kebab-case: it becomes a filename"),
  line: z.enum(PRODUCT_LINES),
  template: z.enum(TEMPLATE_NAMES),
  sourceScript: z.string().min(1),
  headline: z.string().min(1),
  subhead: z.string().min(1),
  data: z.record(z.unknown()),
  expect: z.record(z.number()),
  caption: z.object({
    lead: z.string().min(1),
    body: z.string().min(1),
    cta: z.string().min(1),
    link: z
      .string()
      .startsWith("/", "link must be site-relative, so --check can verify it exists"),
  }),
  hashtags: z.object({
    linkedin: z.array(z.string().startsWith("#")),
    facebook: z.array(z.string().startsWith("#")),
    instagram: z.array(z.string().startsWith("#")),
  }),
  altText: z.string().min(1, "altText is free indexed text — never leave it empty"),
});

export type SocialTopic = z.infer<typeof socialTopicSchema>;
```

- [x] **Step 4: Run the test to verify it passes**

Run: `cd ozzo-site && npx vitest run tests/social/schema.test.ts`
Expected: PASS — 5 tests.

- [x] **Step 5: Commit**

```bash
cd ozzo-site
git add src/lib/social-schema.ts tests/social/schema.test.ts
git commit -m "feat: social topic schema

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 3: Caption assembly, per platform

The three platforms reward opposite things, so one topic produces three captions. This is a pure function with no I/O — the most valuable thing in the system to have tests around, because a wrong caption is the failure that reaches real people.

**Files:**
- Create: `ozzo-site/src/lib/social-caption.ts`
- Create: `ozzo-site/tests/social/caption.test.ts`

**Interfaces:**
- Consumes: `SocialTopic`, `ProductLine` from `src/lib/social-schema.ts`.
- Produces:
  - `type Platform = 'linkedin' | 'facebook' | 'instagram'`
  - `function buildCaption(topic: SocialTopic, platform: Platform): string`
  - `function buildLink(topic: SocialTopic, platform: Platform): string`
  - `const HASHTAG_RANGE: Record<Platform, { min: number; max: number }>`
  - `const CAPTION_MAX: Record<Platform, number>`

- [x] **Step 1: Write the failing test**

Create `ozzo-site/tests/social/caption.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { buildCaption, buildLink } from "../../src/lib/social-caption";
import type { SocialTopic } from "../../src/lib/social-schema";

const topic: SocialTopic = {
  id: "sfa-beat-coverage",
  line: "SFA",
  template: "live-beat",
  sourceScript: "C6-plan-a-beat",
  headline: "Nine stops planned. Four done by lunch.",
  subhead: "Rajesh Patel, Rajkot beat",
  data: { stops: 9, done: 4 },
  expect: { stops: 9, done: 4 },
  caption: {
    lead: "A beat plan in a field sales app shows outlet coverage as it happens.",
    body: "Rajesh had nine outlets on today's beat plan. By lunch, four were done.",
    cta: "See how beat plans work",
    link: "/products/sfa",
  },
  hashtags: {
    linkedin: ["#FieldSales", "#SFA", "#BeatPlan"],
    facebook: ["#FieldSales", "#SFA", "#BeatPlan", "#SalesmanTracking", "#OutletCoverage"],
    instagram: ["#FieldSales", "#SFA", "#BeatPlan"],
  },
  altText: "A map of nine shop stops on a salesman's beat, four marked done.",
};

describe("buildLink", () => {
  it("tags the link with the platform so GA4 can attribute it", () => {
    expect(buildLink(topic, "linkedin")).toBe(
      "https://ozzo.co.in/products/sfa?utm_source=linkedin&utm_medium=social&utm_campaign=daily",
    );
  });
});

describe("buildCaption", () => {
  it("opens with the keyword lead, never the hook", () => {
    // Google often takes the first sentence as the search-result title.
    for (const p of ["linkedin", "facebook", "instagram"] as const) {
      expect(buildCaption(topic, p).startsWith(topic.caption.lead)).toBe(true);
    }
  });

  it("puts facebook hashtags in the caption body", () => {
    expect(buildCaption(topic, "facebook")).toContain("#OutletCoverage");
  });

  it("keeps instagram hashtags OUT of the caption, for the first comment", () => {
    const ig = buildCaption(topic, "instagram");
    expect(ig).not.toContain("#BeatPlan");
  });

  it("includes the cta and the tagged link on every platform", () => {
    for (const p of ["linkedin", "facebook", "instagram"] as const) {
      const text = buildCaption(topic, p);
      expect(text).toContain(topic.caption.cta);
      expect(text).toContain(`utm_source=${p}`);
    }
  });

  it("gives instagram a shorter caption than linkedin", () => {
    expect(buildCaption(topic, "instagram").length).toBeLessThan(
      buildCaption(topic, "linkedin").length,
    );
  });
});
```

- [x] **Step 2: Run it to verify it fails**

Run: `cd ozzo-site && npx vitest run tests/social/caption.test.ts`
Expected: FAIL — `Cannot find module '../../src/lib/social-caption'`.

- [x] **Step 3: Write the implementation**

Create `ozzo-site/src/lib/social-caption.ts`:

```ts
import type { SocialTopic } from "./social-schema";

export type Platform = "linkedin" | "facebook" | "instagram";

/**
 * Hashtag counts per platform. LinkedIn punishes hashtag stuffing; Facebook
 * tolerates more; Instagram's go in the first comment, so the caption itself
 * carries none.
 */
export const HASHTAG_RANGE: Record<Platform, { min: number; max: number }> = {
  linkedin: { min: 3, max: 5 },
  facebook: { min: 5, max: 8 },
  instagram: { min: 3, max: 20 },
};

/** Practical caption ceilings, well inside each platform's hard limit. */
export const CAPTION_MAX: Record<Platform, number> = {
  linkedin: 2800,
  facebook: 2000,
  instagram: 1500,
};

const SITE = "https://ozzo.co.in";

export function buildLink(topic: SocialTopic, platform: Platform): string {
  return `${SITE}${topic.caption.link}?utm_source=${platform}&utm_medium=social&utm_campaign=daily`;
}

/**
 * The first sentence is always `caption.lead` — the keywords, not the shock.
 * Since 10 July 2025 Google indexes public posts from professional accounts and
 * often takes the first sentence as the result title. The IMAGE carries the
 * hook: on a phone it loads above the caption and stops the scroll by itself.
 */
export function buildCaption(topic: SocialTopic, platform: Platform): string {
  const { lead, body, cta } = topic.caption;
  const link = buildLink(topic, platform);

  if (platform === "instagram") {
    // Short hook. Hashtags are posted as the first comment, not here.
    return `${lead}\n\n${cta} → ${link}`;
  }

  const tags = topic.hashtags[platform].join(" ");
  return `${lead}\n\n${body}\n\n${cta} → ${link}\n\n${tags}`;
}
```

- [x] **Step 4: Run the test to verify it passes**

Run: `cd ozzo-site && npx vitest run tests/social/caption.test.ts`
Expected: PASS — 6 tests.

- [x] **Step 5: Commit**

```bash
cd ozzo-site
git add src/lib/social-caption.ts tests/social/caption.test.ts
git commit -m "feat: per-platform caption assembly

Keyword lead first on every platform; instagram hashtags held back for the
first comment.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 4: Rotation — picking the next topic

The spec's rules: no product line on more than two consecutive days, an `A`-series "what OZZO is" post at least every fourteen days, and a topic never repeats once published.

**Files:**
- Create: `ozzo-site/src/lib/social-rotation.ts`
- Create: `ozzo-site/tests/social/rotation.test.ts`

**Interfaces:**
- Consumes: `SocialTopic`, `ProductLine` from `src/lib/social-schema.ts`.
- Produces:
  - `type PublishedRecord = { topicId: string; line: ProductLine; sourceScript: string; date: string }`
  - `function pickNext(bank: SocialTopic[], history: PublishedRecord[]): SocialTopic | null` — `null` means the bank is exhausted.
  - `function nextForLine(bank: SocialTopic[], history: PublishedRecord[], line: ProductLine): SocialTopic | null` — backs the "Show me another" button.

- [x] **Step 1: Write the failing test**

Create `ozzo-site/tests/social/rotation.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { pickNext, nextForLine, type PublishedRecord } from "../../src/lib/social-rotation";
import type { ProductLine, SocialTopic } from "../../src/lib/social-schema";

function topic(id: string, line: ProductLine, sourceScript = "C1-take-an-order"): SocialTopic {
  return {
    id,
    line,
    template: "product-surface",
    sourceScript,
    headline: "h",
    subhead: "s",
    data: {},
    expect: {},
    caption: { lead: "l", body: "b", cta: "c", link: "/plans" },
    hashtags: { linkedin: [], facebook: [], instagram: [] },
    altText: "a",
  };
}

function published(topicId: string, line: ProductLine, date: string, sourceScript = "C1-take-an-order"): PublishedRecord {
  return { topicId, line, sourceScript, date };
}

describe("pickNext", () => {
  it("returns null when every topic has been published", () => {
    const bank = [topic("a", "CRM")];
    expect(pickNext(bank, [published("a", "CRM", "2026-12-20")])).toBeNull();
  });

  it("never returns a topic already published", () => {
    const bank = [topic("a", "CRM"), topic("b", "SFA")];
    const next = pickNext(bank, [published("a", "CRM", "2026-12-20")]);
    expect(next?.id).toBe("b");
  });

  it("refuses a third consecutive day of the same line", () => {
    const bank = [topic("c3", "CRM"), topic("s1", "SFA")];
    const history = [
      published("c1", "CRM", "2026-12-19"),
      published("c2", "CRM", "2026-12-20"),
    ];
    expect(pickNext(bank, history)?.line).toBe("SFA");
  });

  it("forces an A-series post when none has run in fourteen days", () => {
    const bank = [topic("c9", "CRM"), topic("a1", "CRM", "A1-what-ozzo-is")];
    const history = Array.from({ length: 14 }, (_, i) =>
      published(`x${i}`, "SFA", `2026-12-${String(i + 1).padStart(2, "0")}`, "C1-take-an-order"),
    );
    expect(pickNext(bank, history)?.sourceScript).toBe("A1-what-ozzo-is");
  });

  it("falls back to any unused topic rather than returning null when a rule cannot be met", () => {
    // Only CRM topics are left and CRM ran twice. Posting beats not posting.
    const bank = [topic("c3", "CRM")];
    const history = [
      published("c1", "CRM", "2026-12-19"),
      published("c2", "CRM", "2026-12-20"),
    ];
    expect(pickNext(bank, history)?.id).toBe("c3");
  });
});

describe("nextForLine", () => {
  it("returns the next unused topic of that line only", () => {
    const bank = [topic("a", "CRM"), topic("b", "SFA"), topic("c", "SFA")];
    const next = nextForLine(bank, [published("b", "SFA", "2026-12-20")], "SFA");
    expect(next?.id).toBe("c");
  });

  it("returns null when that line has nothing left, rather than another line's post", () => {
    const bank = [topic("a", "CRM"), topic("b", "SFA")];
    expect(nextForLine(bank, [published("b", "SFA", "2026-12-20")], "SFA")).toBeNull();
  });
});
```

- [x] **Step 2: Run it to verify it fails**

Run: `cd ozzo-site && npx vitest run tests/social/rotation.test.ts`
Expected: FAIL — `Cannot find module '../../src/lib/social-rotation'`.

- [x] **Step 3: Write the implementation**

Create `ozzo-site/src/lib/social-rotation.ts`:

```ts
import type { ProductLine, SocialTopic } from "./social-schema";

export type PublishedRecord = {
  topicId: string;
  line: ProductLine;
  sourceScript: string;
  date: string; // YYYY-MM-DD
};

/** An "A" script is a positioning post — what OZZO is, for strangers. */
const isAseries = (sourceScript: string) => /^A\d/.test(sourceScript);

const A_SERIES_EVERY_DAYS = 14;
const MAX_CONSECUTIVE_SAME_LINE = 2;

function byDateDesc(history: PublishedRecord[]): PublishedRecord[] {
  return [...history].sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * The next topic to draw, or null when the bank is spent.
 *
 * Rules, in priority order:
 *   1. Never repeat a published topic.
 *   2. If no A-series post has run in 14 days, force one.
 *   3. Don't run the same product line a third day running.
 *   4. Otherwise take the first unused entry — bank order IS the editorial order.
 *
 * Rules 2 and 3 are preferences, not laws. If honouring them would mean posting
 * nothing, we post anyway: an imperfect rotation beats a silent day.
 */
export function pickNext(
  bank: SocialTopic[],
  history: PublishedRecord[],
): SocialTopic | null {
  const used = new Set(history.map((h) => h.topicId));
  const unused = bank.filter((t) => !used.has(t.id));
  if (unused.length === 0) return null;

  const recent = byDateDesc(history);

  const lastA = recent.find((h) => isAseries(h.sourceScript));
  const daysSinceA = lastA
    ? Math.round((Date.now() - Date.parse(lastA.date)) / 86_400_000)
    : Number.POSITIVE_INFINITY;
  if (daysSinceA >= A_SERIES_EVERY_DAYS) {
    const a = unused.find((t) => isAseries(t.sourceScript));
    if (a) return a;
  }

  const lastTwo = recent.slice(0, MAX_CONSECUTIVE_SAME_LINE);
  const blockedLine =
    lastTwo.length === MAX_CONSECUTIVE_SAME_LINE &&
    lastTwo.every((h) => h.line === lastTwo[0].line)
      ? lastTwo[0].line
      : null;

  return unused.find((t) => t.line !== blockedLine) ?? unused[0];
}

/** Backs the "Show me another" button: same line, or nothing. */
export function nextForLine(
  bank: SocialTopic[],
  history: PublishedRecord[],
  line: ProductLine,
): SocialTopic | null {
  const used = new Set(history.map((h) => h.topicId));
  return bank.find((t) => t.line === line && !used.has(t.id)) ?? null;
}
```

- [x] **Step 4: Run the test to verify it passes**

Run: `cd ozzo-site && npx vitest run tests/social/rotation.test.ts`
Expected: PASS — 7 tests.

- [x] **Step 5: Commit**

```bash
cd ozzo-site
git add src/lib/social-rotation.ts tests/social/rotation.test.ts
git commit -m "feat: topic rotation

No line three days running, an A-series post at least fortnightly, and a
deliberate fallback: an imperfect rotation beats a silent day.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 5: `--check` — the validator that gates everything

Mirrors `write-weekly-post.ts --check`, which the blog workflow runs *before* spending anything: "Catches a topic pointing at a page that no longer exists."

**Files:**
- Create: `ozzo-site/scripts/social/check.ts`
- Create: `ozzo-site/tests/social/check.test.ts`

**Interfaces:**
- Consumes: `socialTopicSchema`, `VALID_CTA_ROUTES`, `LINE_WITHOUT_PRODUCT_PAGE`, `SocialTopic` (Task 2); `buildCaption`, `HASHTAG_RANGE`, `CAPTION_MAX`, `Platform` (Task 3). Template-name validity is already covered by the schema's enum, so `check.ts` does not re-check it.
- Runtime note: `ozzo-site` has no `"type": "module"`, so `__dirname` and `require.main === module` are valid here under `tsx`. Verified, not assumed.
- Produces: `function checkBank(bank: unknown[], opts: { templateDir: string; scriptDir: string }): string[]` — a list of human-readable problems, empty when the bank is sound. The CLI prints them and exits 1.

- [x] **Step 1: Write the failing test**

Create `ozzo-site/tests/social/check.test.ts`:

```ts
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { checkBank } from "../../scripts/social/check";
import type { SocialTopic } from "../../src/lib/social-schema";

let templateDir: string;
let scriptDir: string;

beforeAll(() => {
  const root = mkdtempSync(join(tmpdir(), "social-check-"));
  templateDir = join(root, "templates");
  scriptDir = join(root, "video");
  mkdirSync(templateDir);
  mkdirSync(join(scriptDir, "C6-plan-a-beat"), { recursive: true });
  writeFileSync(join(templateDir, "live-beat.html"), "<html></html>");
});

function base(): SocialTopic {
  return {
    id: "sfa-beat-coverage",
    line: "SFA",
    template: "live-beat",
    sourceScript: "C6-plan-a-beat",
    headline: "Nine stops planned. Four done by lunch.",
    subhead: "Rajesh Patel, Rajkot beat",
    data: { stops: 9, done: 4 },
    expect: { stops: 9, done: 4 },
    caption: {
      lead: "A beat plan in a field sales app shows outlet coverage as it happens.",
      body: "Rajesh had nine outlets on today's beat plan.",
      cta: "See how beat plans work",
      link: "/products/sfa",
    },
    hashtags: {
      linkedin: ["#FieldSales", "#SFA", "#BeatPlan"],
      facebook: ["#A", "#B", "#C", "#D", "#E"],
      instagram: ["#A", "#B", "#C"],
    },
    altText: "A map of nine shop stops, four marked done.",
  };
}

const opts = () => ({ templateDir, scriptDir });

describe("checkBank", () => {
  it("passes a sound bank", () => {
    expect(checkBank([base()], opts())).toEqual([]);
  });

  it("catches a duplicate id", () => {
    const problems = checkBank([base(), base()], opts());
    expect(problems.join()).toMatch(/duplicate id/i);
  });

  it("catches a CTA route that does not exist on the site", () => {
    const t = base();
    t.caption.link = "/products/wfa";
    expect(checkBank([t], opts()).join()).toMatch(/not a route/i);
  });

  it("forces WFA posts to /plans or /contact, since WFA has no product page", () => {
    const t = base();
    t.line = "WFA";
    t.caption.link = "/products/sfa";
    expect(checkBank([t], opts()).join()).toMatch(/WFA/);
  });

  it("catches a missing template file", () => {
    const t = base();
    t.template = "day-report";
    expect(checkBank([t], opts()).join()).toMatch(/template file/i);
  });

  it("catches a sourceScript folder that is not there", () => {
    const t = base();
    t.sourceScript = "C99-does-not-exist";
    expect(checkBank([t], opts()).join()).toMatch(/sourceScript/i);
  });

  it("catches too few facebook hashtags", () => {
    const t = base();
    t.hashtags.facebook = ["#A", "#B"];
    expect(checkBank([t], opts()).join()).toMatch(/facebook hashtags/i);
  });

  it("catches an expect key that the data does not mention", () => {
    const t = base();
    t.expect = { stops: 9, invented: 42 };
    expect(checkBank([t], opts()).join()).toMatch(/invented/);
  });

  it("catches a caption longer than the platform ceiling", () => {
    const t = base();
    t.caption.body = "x".repeat(3000);
    expect(checkBank([t], opts()).join()).toMatch(/too long/i);
  });

  it("catches a lead that does not end as a sentence", () => {
    const t = base();
    t.caption.lead = "A beat plan in a field sales app";
    expect(checkBank([t], opts()).join()).toMatch(/lead/i);
  });
});
```

- [x] **Step 2: Run it to verify it fails**

Run: `cd ozzo-site && npx vitest run tests/social/check.test.ts`
Expected: FAIL — `Cannot find module '../../scripts/social/check'`.

- [x] **Step 3: Write the validator**

Create `ozzo-site/scripts/social/check.ts`:

```ts
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  CAPTION_MAX,
  HASHTAG_RANGE,
  buildCaption,
  type Platform,
} from "../../src/lib/social-caption";
import {
  LINE_WITHOUT_PRODUCT_PAGE,
  VALID_CTA_ROUTES,
  socialTopicSchema,
  type SocialTopic,
} from "../../src/lib/social-schema";

const PLATFORMS: Platform[] = ["linkedin", "facebook", "instagram"];

/**
 * Validate the whole bank. Returns human-readable problems; empty means sound.
 *
 * Runs before anything renders, for the same reason the blog job checks its
 * queue first: catching a topic that points at a page which no longer exists is
 * cheaper than discovering it after the fact.
 */
export function checkBank(
  bank: unknown[],
  opts: { templateDir: string; scriptDir: string },
): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();

  bank.forEach((raw, i) => {
    const parsed = socialTopicSchema.safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        problems.push(`entry ${i}: ${issue.path.join(".")} — ${issue.message}`);
      }
      return;
    }
    const t: SocialTopic = parsed.data;
    const at = `${t.id}`;

    if (seen.has(t.id)) problems.push(`${at}: duplicate id`);
    seen.add(t.id);

    if (!VALID_CTA_ROUTES.includes(t.caption.link as (typeof VALID_CTA_ROUTES)[number])) {
      problems.push(`${at}: ${t.caption.link} is not a route on ozzo.co.in`);
    }

    if ((LINE_WITHOUT_PRODUCT_PAGE as readonly string[]).includes(t.line)) {
      if (t.caption.link !== "/plans" && t.caption.link !== "/contact") {
        problems.push(
          `${at}: ${t.line} has no product page, so the link must be /plans or /contact`,
        );
      }
    }

    if (!existsSync(join(opts.templateDir, `${t.template}.html`))) {
      problems.push(`${at}: template file ${t.template}.html is missing`);
    }

    if (!existsSync(join(opts.scriptDir, t.sourceScript))) {
      problems.push(`${at}: sourceScript ${t.sourceScript} is not a script folder`);
    }

    // Every asserted number must correspond to something the data actually has,
    // so a headline can never claim a figure the picture never drew.
    for (const key of Object.keys(t.expect)) {
      if (!(key in t.data)) {
        problems.push(`${at}: expect.${key} has no matching key in data`);
      }
    }

    for (const p of PLATFORMS) {
      const tags = t.hashtags[p].length;
      const { min, max } = HASHTAG_RANGE[p];
      if (tags < min || tags > max) {
        problems.push(`${at}: ${tags} ${p} hashtags, wanted ${min}-${max}`);
      }
      const caption = buildCaption(t, p);
      if (caption.length > CAPTION_MAX[p]) {
        problems.push(
          `${at}: ${p} caption is too long — ${caption.length} of ${CAPTION_MAX[p]}`,
        );
      }
    }

    if (!/[.!?]$/.test(t.caption.lead.trim())) {
      problems.push(
        `${at}: caption lead must be a complete sentence — Google may use it as the result title`,
      );
    }
  });

  return problems;
}

/** CLI. Exits 1 on any problem so CI stops before rendering. */
async function main() {
  const { socialTopics } = await import("../../src/lib/social-topics");
  const problems = checkBank(socialTopics, {
    templateDir: join(__dirname, "templates"),
    scriptDir: join(__dirname, "..", "..", "..", "docs", "marketing", "video"),
  });

  if (problems.length > 0) {
    console.error(`${problems.length} problem(s) in the social topic bank:\n`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`Social topic bank is sound: ${socialTopics.length} topics.`);
}

if (require.main === module) void main();
```

- [x] **Step 4: Run the test to verify it passes**

Run: `cd ozzo-site && npx vitest run tests/social/check.test.ts`
Expected: PASS — 10 tests.

- [x] **Step 5: Commit**

```bash
cd ozzo-site
git add scripts/social/check.ts tests/social/check.test.ts
git commit -m "feat: social bank validator

Runs before anything renders: routes, template files, script provenance,
hashtag counts, caption ceilings, and that no asserted number is invented.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 6: The page frame and the first template

One template proves the whole rendering path before the other five are written. `product-surface` is the right first one: it is the design the founder actually *kept* from the October set.

**Files:**
- Create: `ozzo-site/scripts/social/templates/_base.css`
- Create: `ozzo-site/scripts/social/templates/_strip.html`
- Create: `ozzo-site/scripts/social/templates/product-surface.html`
- Create: `ozzo-site/scripts/social/render.ts`
- Create: `ozzo-site/tests/social/render.test.ts`
- Reference (do not modify): `docs/marketing/social/social.css`, `post-order.html`

**Interfaces:**
- Consumes: `SocialTopic` (Task 2), `buildCaption` (Task 3).
- Produces:
  - `function outputName(topic: SocialTopic, date: string): string` — `2026-12-22-sfa-beat-coverage.jpg`
  - `async function renderTopic(topic: SocialTopic, opts: { date: string; outDir: string; templateDir: string }): Promise<string>` — resolves to the written path, throws on any assertion failure.
  - `const WIDTH = 1080`, `const HEIGHT = 1350`, `const JPEG_QUALITY = 92`

- [x] **Step 1: Write the failing test**

Create `ozzo-site/tests/social/render.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { HEIGHT, JPEG_QUALITY, WIDTH, outputName } from "../../scripts/social/render";
import type { SocialTopic } from "../../src/lib/social-schema";

const topic = { id: "sfa-beat-coverage" } as SocialTopic;

describe("render constants", () => {
  it("is exactly 1080x1350 — the widest Facebook serves, in the tallest feed shape", () => {
    expect([WIDTH, HEIGHT]).toEqual([1080, 1350]);
  });

  it("writes JPEG quality 92, because Instagram rejects PNG", () => {
    expect(JPEG_QUALITY).toBe(92);
  });
});

describe("outputName", () => {
  it("is dated and slugged, and always .jpg", () => {
    expect(outputName(topic, "2026-12-22")).toBe("2026-12-22-sfa-beat-coverage.jpg");
  });
});
```

- [x] **Step 2: Run it to verify it fails**

Run: `cd ozzo-site && npx vitest run tests/social/render.test.ts`
Expected: FAIL — `Cannot find module '../../scripts/social/render'`.

- [x] **Step 3: Write the stylesheet**

Create `ozzo-site/scripts/social/templates/_base.css`, carried forward from `docs/marketing/social/social.css`:

```css
/*
  The OZZO post frame: a cream "document" page with one dark signature strip at
  the bottom. The strip is the part a cold visitor reads — it is the only place
  that says what OZZO is, so it is on every template without exception.

  Brand hexes are fixed by docs: navy #171923, ink #0B0C16, cream #FBFAF6,
  violet #7935E8 / #A556ED, electric blue #1E57FC, cyan #00CFFD.
*/
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:1080px;height:1350px}
body{
  background:#FBFAF6;color:#0B0C16;
  font-family:Inter,"Segoe UI",system-ui,sans-serif;
  display:flex;flex-direction:column;
}
.page{flex:1;padding:72px 72px 48px;display:flex;flex-direction:column;overflow:hidden}
.headline{font-size:68px;line-height:1.04;font-weight:800;letter-spacing:-.025em}
.subhead{margin-top:20px;font-size:30px;font-weight:600;color:#5A6072}
.body{flex:1;margin-top:48px;min-height:0}

/* ---- the signature strip ---- */
.strip{
  background:#171923;color:#fff;padding:28px 72px;
  display:flex;align-items:center;gap:28px;flex:none;
}
.strip img{height:46px;width:auto;display:block}
.strip .rule{width:1px;height:62px;background:rgba(255,255,255,.2);flex:none}
.strip .t1{font-size:26px;font-weight:800;letter-spacing:-.01em}
.strip .t2{margin-top:6px;font-size:22px;font-weight:600;color:#A4AAbd}
```

- [x] **Step 4: Write the strip partial**

Create `ozzo-site/scripts/social/templates/_strip.html`:

```html
<!-- Included verbatim by every template. A stranger must never have to guess
     what OZZO is, so this is not optional and not configurable. -->
<div class="strip">
  <img src="BRAND/logo-dark.png" alt="OZZO" />
  <div class="rule"></div>
  <div>
    <div class="t1">Field sales app for distributors</div>
    <div class="t2">Track visits · Take orders · Collect payments</div>
  </div>
</div>
```

- [x] **Step 5: Write the first template**

Create `ozzo-site/scripts/social/templates/product-surface.html`.

**How a template gets its data — the one mechanism, used by all six.** The renderer
replaces exactly three things: `{{headline}}`, `{{subhead}}` and `{{dataJson}}`.
Everything else — rows, stops, faces, list items — is **built by the template's own
script from that JSON**. No other placeholder exists. This matters: anything the
renderer does not replace would be drawn into the image as literal `{{text}}`, and
building the DOM in the page is also what makes `window.__counts` a genuine
measurement rather than a restatement.

```html
<!doctype html>
<html>
<head><meta charset="utf-8" /><link rel="stylesheet" href="_base.css" /></head>
<body>
  <div class="page">
    <div class="headline">{{headline}}</div>
    <div class="subhead">{{subhead}}</div>
    <div class="body">
      <!-- A REDRAWN app surface, never a screenshot, and a named person with a
           drawn face. Both are required by the 2026-10-12 ruling. -->
      <div class="phone" id="surface">
        <div class="phone-top" id="shop"></div>
        <ul class="lines" id="lines"></ul>
        <div class="total">Total ₹<span id="total"></span></div>
      </div>
      <figure class="rep">
        <svg viewBox="0 0 96 96" class="face" aria-hidden="true">
          <circle cx="48" cy="34" r="17" fill="#A4AAbd" />
          <path d="M14 92a34 34 0 0 1 68 0z" fill="#A4AAbd" />
        </svg>
        <figcaption id="rep"></figcaption>
      </figure>
    </div>
  </div>
  <!--STRIP-->
  <script type="application/json" id="data">{{dataJson}}</script>
  <script>
    const d = JSON.parse(document.getElementById("data").textContent);

    document.getElementById("shop").textContent = d.shopName;
    document.getElementById("rep").textContent = d.repName;
    document.getElementById("lines").innerHTML = d.items
      .map((it) => `<li><span>${it.name} × ${it.qty}</span><span>₹${it.amount}</span></li>`)
      .join("");

    // The total is SUMMED from the lines, never read from d.total — even though
    // the topic also states d.total. That duplication is deliberate: the topic
    // CLAIMS a figure, the page COMPUTES it, and the renderer's gate compares
    // the two. A figure that disagrees with the rows it sits under is the bug
    // worth automating against, so the page is never allowed to state one.
    const total = d.items.reduce((s, it) => s + it.amount, 0);
    document.getElementById("total").textContent = String(total);

    // Read by the renderer's assertion gate: measured from the DOM.
    window.__counts = {
      items: document.querySelectorAll("#lines li").length,
      total,
    };
  </script>
</body>
</html>
```

- [x] **Step 6: Write the renderer**

Create `ozzo-site/scripts/social/render.ts`:

```ts
import { readFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import type { SocialTopic } from "../../src/lib/social-schema";

export const WIDTH = 1080;
export const HEIGHT = 1350;
/** JPEG, never PNG: Instagram's publishing API rejects PNG, WebP and GIF. */
export const JPEG_QUALITY = 92;

export function outputName(topic: SocialTopic, date: string): string {
  return `${date}-${topic.id}.jpg`;
}

/** Brand masters live in the CRM repo; there is no vector source anywhere. */
const BRAND_DIR = resolve(__dirname, "..", "..", "..", "wacrm-web", "public", "brand");

function fill(template: string, topic: SocialTopic): string {
  const strip = readFileSync(join(__dirname, "templates", "_strip.html"), "utf8");
  let html = template.replace("<!--STRIP-->", strip);

  // Exactly three substitutions, plus the brand path. Templates build their own
  // DOM from dataJson — see the note in Task 6. `</` is escaped so a stray tag
  // in the data cannot close the script element early.
  html = html
    .replace(/\{\{headline\}\}/g, topic.headline)
    .replace(/\{\{subhead\}\}/g, topic.subhead)
    .replace(/\{\{dataJson\}\}/g, JSON.stringify(topic.data).replace(/</g, "\\u003c"))
    .replace(/BRAND\//g, `file://${BRAND_DIR.replace(/\\/g, "/")}/`);

  // Nothing may reach Chromium with a placeholder still in it: it would be drawn
  // into the image as literal text.
  const leftover = html.match(/\{\{[^}]+\}\}/g);
  if (leftover) {
    throw new Error(`${topic.id}: unfilled placeholder(s) ${leftover.join(", ")}`);
  }
  return html;
}

/**
 * Render one topic to a JPEG. Throws rather than writing a flawed image —
 * a marketing image that contradicts its own number is the failure worth
 * automating against.
 */
export async function renderTopic(
  topic: SocialTopic,
  opts: { date: string; outDir: string; templateDir: string },
): Promise<string> {
  const templatePath = join(opts.templateDir, `${topic.template}.html`);
  const html = fill(readFileSync(templatePath, "utf8"), topic);

  mkdirSync(opts.outDir, { recursive: true });
  const outPath = join(opts.outDir, outputName(topic, opts.date));

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
    await page.setContent(html, { waitUntil: "networkidle" });

    const flaws: string[] = await page.evaluate(
      ({ w, h }) => {
        const out: string[] = [];

        for (const img of Array.from(document.images)) {
          if (!img.complete || img.naturalWidth === 0) out.push(`missing image: ${img.src}`);
        }

        for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
          if (el.scrollHeight > el.clientHeight + 1 && getComputedStyle(el).overflow !== "visible") {
            out.push(`text overflows its box: ${el.className || el.tagName}`);
          }
          const r = el.getBoundingClientRect();
          if (r.width > 0 && (r.right > w + 1 || r.bottom > h + 1 || r.left < -1 || r.top < -1)) {
            out.push(`outside the frame: ${el.className || el.tagName}`);
          }
        }
        return out;
      },
      { w: WIDTH, h: HEIGHT },
    );

    const counts = await page.evaluate(() => (window as unknown as { __counts?: Record<string, number> }).__counts ?? {});
    for (const [key, want] of Object.entries(topic.expect)) {
      if (counts[key] !== want) {
        flaws.push(`picture contradicts headline: ${key} is ${counts[key]}, headline claims ${want}`);
      }
    }

    if (flaws.length > 0) {
      throw new Error(`${topic.id} failed ${flaws.length} check(s):\n  - ${flaws.join("\n  - ")}`);
    }

    await page.screenshot({ path: outPath, type: "jpeg", quality: JPEG_QUALITY });
    return outPath;
  } finally {
    await browser.close();
  }
}
```

- [x] **Step 7: Run the test to verify it passes**

Run: `cd ozzo-site && npx vitest run tests/social/render.test.ts`
Expected: PASS — 3 tests.

- [x] **Step 8: Commit**

```bash
cd ozzo-site
git add scripts/social/templates scripts/social/render.ts tests/social/render.test.ts
git commit -m "feat: post frame, product-surface template, and the renderer

1080x1350 JPEG with the assertion gates carried over from render-social.js:
no missing images, no overflow, nothing outside the frame, and the measured
DOM must match the topic's expect block.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 7: The remaining five templates

**Files:**
- Create: `ozzo-site/scripts/social/templates/live-beat.html`
- Create: `ozzo-site/scripts/social/templates/day-report.html`
- Create: `ozzo-site/scripts/social/templates/before-after.html`
- Create: `ozzo-site/scripts/social/templates/question-card.html`
- Create: `ozzo-site/scripts/social/templates/switch-on.html`
- Modify: `ozzo-site/scripts/social/templates/_base.css` (add each template's own classes)
- Create: `ozzo-site/tests/social/templates.test.ts`

**Interfaces:**
- Consumes: `TEMPLATE_NAMES` (Task 2), `renderTopic` (Task 6).
- Produces: one HTML file per name in `TEMPLATE_NAMES`, each ending in `<!--STRIP-->` and setting `window.__counts`.

- [x] **Step 1: Write the failing test**

Create `ozzo-site/tests/social/templates.test.ts`:

```ts
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TEMPLATE_NAMES } from "../../src/lib/social-schema";

const dir = join(__dirname, "..", "..", "scripts", "social", "templates");

describe.each(TEMPLATE_NAMES)("template %s", (name) => {
  it("exists", () => {
    expect(existsSync(join(dir, `${name}.html`))).toBe(true);
  });

  it("carries the signature strip, so a stranger never has to guess", () => {
    expect(readFileSync(join(dir, `${name}.html`), "utf8")).toContain("<!--STRIP-->");
  });

  it("reports counts so the picture can be checked against the headline", () => {
    expect(readFileSync(join(dir, `${name}.html`), "utf8")).toContain("window.__counts");
  });
});
```

- [x] **Step 2: Run it to verify it fails**

Run: `cd ozzo-site && npx vitest run tests/social/templates.test.ts`
Expected: FAIL — five of the six names have no file; only `product-surface` passes.

- [x] **Step 3: Write `live-beat.html`**

Carried from the accepted `post-track.html`. Stops rendered from `data.stops`, the first `data.done` marked complete.

```html
<!doctype html>
<html>
<head><meta charset="utf-8" /><link rel="stylesheet" href="_base.css" /></head>
<body>
  <div class="page">
    <div class="headline">{{headline}}</div>
    <div class="subhead">{{subhead}}</div>
    <div class="body">
      <div class="beat" id="beat"></div>
      <figure class="rep">
        <svg viewBox="0 0 96 96" class="face" aria-hidden="true">
          <circle cx="48" cy="34" r="17" fill="#A4AAbd" />
          <path d="M14 92a34 34 0 0 1 68 0z" fill="#A4AAbd" />
        </svg>
        <figcaption id="rep"></figcaption>
      </figure>
    </div>
  </div>
  <!--STRIP-->
  <script type="application/json" id="data">{{dataJson}}</script>
  <script>
    const d = JSON.parse(document.getElementById("data").textContent);
    document.getElementById("rep").textContent = d.repName;

    // stopNames drives the picture; `done` marks how many are complete.
    document.getElementById("beat").innerHTML = d.stopNames
      .map((name, i) => `<div class="stop${i < d.done ? " done" : ""}">${name}</div>`)
      .join("");

    window.__counts = {
      stops: document.querySelectorAll("#beat .stop").length,
      done: document.querySelectorAll("#beat .stop.done").length,
    };
  </script>
</body>
</html>
```

- [x] **Step 4: Write `day-report.html`**

Named reps with visits, orders and rupees collected. Every figure comes from `data.rows`; the totals are summed in the page so they cannot be stated wrongly.

```html
<!doctype html>
<html>
<head><meta charset="utf-8" /><link rel="stylesheet" href="_base.css" /></head>
<body>
  <div class="page">
    <div class="headline">{{headline}}</div>
    <div class="subhead">{{subhead}}</div>
    <div class="body">
      <table class="report" id="report">
        <thead><tr><th>Salesman</th><th>Visits</th><th>Orders</th><th>Collected</th></tr></thead>
        <tbody id="rows"></tbody>
      </table>
    </div>
  </div>
  <!--STRIP-->
  <script type="application/json" id="data">{{dataJson}}</script>
  <script>
    const d = JSON.parse(document.getElementById("data").textContent);
    document.getElementById("rows").innerHTML = d.rows
      .map(
        (r) =>
          `<tr><td>${r.name}</td><td>${r.visits}</td><td>${r.orders}</td><td>₹${r.collected}</td></tr>`,
      )
      .join("");

    const rows = Array.from(document.querySelectorAll("#report tbody tr"));
    const num = (tr, i) => Number(tr.children[i].textContent.replace(/[^0-9.]/g, ""));
    window.__counts = {
      reps: rows.length,
      visits: rows.reduce((s, tr) => s + num(tr, 1), 0),
      orders: rows.reduce((s, tr) => s + num(tr, 2), 0),
      collected: rows.reduce((s, tr) => s + num(tr, 3), 0),
    };
  </script>
</body>
</html>
```

- [x] **Step 5: Write `before-after.html`**

From `A6-whatsapp-and-excel`. Two columns whose headings must line up — the CSS bug that broke the October set was an override placed *before* the rule it overrode, so the gate measures both headings' `top`.

```html
<!doctype html>
<html>
<head><meta charset="utf-8" /><link rel="stylesheet" href="_base.css" /></head>
<body>
  <div class="page">
    <div class="headline">{{headline}}</div>
    <div class="subhead">{{subhead}}</div>
    <div class="body two-col">
      <section class="col"><h3 class="col-h" id="bt"></h3><ul id="before"></ul></section>
      <section class="col"><h3 class="col-h" id="at"></h3><ul id="after"></ul></section>
    </div>
  </div>
  <!--STRIP-->
  <script type="application/json" id="data">{{dataJson}}</script>
  <script>
    const d = JSON.parse(document.getElementById("data").textContent);
    document.getElementById("bt").textContent = d.beforeTitle;
    document.getElementById("at").textContent = d.afterTitle;
    const li = (xs) => xs.map((x) => `<li>${x}</li>`).join("");
    document.getElementById("before").innerHTML = li(d.before);
    document.getElementById("after").innerHTML = li(d.after);

    const [a, b] = Array.from(document.querySelectorAll(".col-h"));
    window.__counts = {
      beforePoints: document.querySelectorAll(".col:first-child li").length,
      afterPoints: document.querySelectorAll(".col:last-child li").length,
      // 1 when the two column headings sit on the same line, 0 when they drift.
      headingsAligned: Math.abs(a.getBoundingClientRect().top - b.getBoundingClientRect().top) < 2 ? 1 : 0,
    };
  </script>
</body>
</html>
```

- [x] **Step 6: Write `question-card.html`**

From the `C` series. The buyer's question big, the answer shown as a product surface beneath it.

```html
<!doctype html>
<html>
<head><meta charset="utf-8" /><link rel="stylesheet" href="_base.css" /></head>
<body>
  <div class="page">
    <div class="question" id="q"></div>
    <div class="headline answer">{{headline}}</div>
    <div class="subhead">{{subhead}}</div>
    <div class="body"><div class="phone" id="surface"></div></div>
  </div>
  <!--STRIP-->
  <script type="application/json" id="data">{{dataJson}}</script>
  <script>
    const d = JSON.parse(document.getElementById("data").textContent);
    document.getElementById("q").textContent = `“${d.question}”`;
    document.getElementById("surface").innerHTML = d.answerPoints
      .map((p) => `<div class="point">${p}</div>`)
      .join("");

    // Counted key is named *Count so it never collides with the array in `data`
    // that it was counted from — see the double-entry table in Task 8.
    window.__counts = {
      answerPointsCount: document.querySelectorAll("#surface .point").length,
    };
  </script>
</body>
</html>
```

- [x] **Step 7: Write `switch-on.html`**

From `B9-switch-on-what-you-paid-for`. Plan features as visible toggles.

```html
<!doctype html>
<html>
<head><meta charset="utf-8" /><link rel="stylesheet" href="_base.css" /></head>
<body>
  <div class="page">
    <div class="headline">{{headline}}</div>
    <div class="subhead">{{subhead}}</div>
    <div class="body"><ul class="toggles" id="toggles"></ul></div>
  </div>
  <!--STRIP-->
  <script type="application/json" id="data">{{dataJson}}</script>
  <script>
    const d = JSON.parse(document.getElementById("data").textContent);
    document.getElementById("toggles").innerHTML = d.features
      .map((f) => `<li class="${f.on ? "on" : "off"}"><span>${f.name}</span><span>${f.on ? "On" : "Off"}</span></li>`)
      .join("");

    window.__counts = {
      featureCount: document.querySelectorAll("#toggles li").length,
      on: document.querySelectorAll("#toggles li.on").length,
    };
  </script>
</body>
</html>
```

- [x] **Step 8: Add the new classes to `_base.css`**

Append to `ozzo-site/scripts/social/templates/_base.css`. **Order matters** — no override may sit above the rule it overrides, which is exactly how the October layout broke:

```css
/* ---- live-beat ---- */
.beat{display:flex;flex-direction:column;gap:18px}
.stop{display:flex;align-items:center;gap:18px;font-size:30px;font-weight:600}
.stop::before{content:"";width:22px;height:22px;border-radius:50%;background:#C7CBD6;flex:none}
.stop.done::before{background:#1E57FC}

/* ---- day-report ---- */
.report{width:100%;border-collapse:collapse;font-size:28px}
.report th{text-align:left;font-size:22px;text-transform:uppercase;letter-spacing:.06em;color:#5A6072;padding-bottom:16px}
.report td{padding:14px 0;border-top:1px solid #E4E2DA;font-weight:600}

/* ---- before-after ---- */
.two-col{display:grid;grid-template-columns:1fr 1fr;gap:44px}
.col{display:flex;flex-direction:column;min-width:0}
.col-h{font-size:28px;font-weight:800;margin-bottom:22px}
.col li{font-size:26px;line-height:1.45;margin-bottom:14px;list-style:none}

/* ---- question-card ---- */
.question{font-size:38px;font-weight:700;color:#7935E8;margin-bottom:24px}
.answer{font-size:58px}

/* ---- switch-on ---- */
.toggles li{display:flex;align-items:center;justify-content:space-between;font-size:30px;font-weight:600;padding:20px 0;border-top:1px solid #E4E2DA;list-style:none}
.toggles li.on{color:#0B0C16}
.toggles li:not(.on){color:#9AA0AE}

/* ---- shared: the rep's face ---- */
.rep{margin-top:36px;display:flex;align-items:center;gap:20px}
.rep .face{width:96px;height:96px;border-radius:50%;background:#EDEAE1;flex:none}
.rep figcaption{font-size:28px;font-weight:700}

/* ---- shared: redrawn phone surface ---- */
.phone{background:#fff;border:1px solid #E4E2DA;border-radius:28px;padding:32px;box-shadow:0 18px 44px rgba(11,12,22,.08)}
.phone-top{font-size:30px;font-weight:800;margin-bottom:20px}
.phone .lines li{display:flex;justify-content:space-between;font-size:26px;padding:12px 0;list-style:none}
.phone .total{margin-top:20px;padding-top:20px;border-top:2px solid #0B0C16;font-size:34px;font-weight:800;text-align:right}
```

- [x] **Step 9: Run the test to verify it passes**

Run: `cd ozzo-site && npx vitest run tests/social/templates.test.ts`
Expected: PASS — 18 tests (3 per template × 6).

- [x] **Step 10: Commit**

```bash
cd ozzo-site
git add scripts/social/templates
git commit -m "feat: the remaining five post templates

Each carries the signature strip and reports window.__counts. before-after
measures both column headings' top, because an override placed above the rule
it overrode is what broke the October layout.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 8: The 30 topics

This is the editorial task. Each entry is written, not generated — adding a topic **is** the editorial act, exactly as `blog-topics.ts` says.

**Files:**
- Create: `ozzo-site/src/lib/social-topics.ts`
- Create: `ozzo-site/tests/social/bank.test.ts`
- Reference: `docs/marketing/video/A1…C18` (the 37 scripts), `docs/marketing/screenshots/INDEX.md`

**Interfaces:**
- Consumes: `SocialTopic` (Task 2); `checkBank` (Task 5).
- Produces: `const socialTopics: SocialTopic[]` — 30 entries.

**Coverage required**, so the month is balanced rather than accidental:

| Line | Entries | Primary CTA |
| --- | --- | --- |
| SFA | 9 | `/products/sfa` |
| CRM | 7 | `/products/crm` or `/whatsapp-crm` |
| DMS | 6 | `/products/dms` |
| WFA | 4 | `/plans` or `/contact` |
| FSM | 4 | `/plans` or `/contact` |

At least 4 entries must be `A`-series (positioning), and every template must be used at least three times.

- [x] **Step 1: Write the failing test**

Create `ozzo-site/tests/social/bank.test.ts`:

```ts
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkBank } from "../../scripts/social/check";
import { socialTopics } from "../../src/lib/social-topics";
import { PRODUCT_LINES, TEMPLATE_NAMES } from "../../src/lib/social-schema";

const opts = {
  templateDir: join(__dirname, "..", "..", "scripts", "social", "templates"),
  scriptDir: join(__dirname, "..", "..", "..", "docs", "marketing", "video"),
};

describe("the shipped bank", () => {
  it("has 30 topics — one month", () => {
    expect(socialTopics).toHaveLength(30);
  });

  it("passes every validator rule", () => {
    expect(checkBank(socialTopics, opts)).toEqual([]);
  });

  it("covers every product line", () => {
    for (const line of PRODUCT_LINES) {
      expect(socialTopics.some((t) => t.line === line)).toBe(true);
    }
  });

  it("uses every template at least three times", () => {
    for (const name of TEMPLATE_NAMES) {
      expect(socialTopics.filter((t) => t.template === name).length).toBeGreaterThanOrEqual(3);
    }
  });

  it("includes at least four positioning posts for strangers", () => {
    expect(socialTopics.filter((t) => /^A\d/.test(t.sourceScript)).length).toBeGreaterThanOrEqual(4);
  });
});
```

- [x] **Step 2: Run it to verify it fails**

Run: `cd ozzo-site && npx vitest run tests/social/bank.test.ts`
Expected: FAIL — `Cannot find module '../../src/lib/social-topics'`.

- [x] **Step 3: Write the bank's header and first entry**

Create `ozzo-site/src/lib/social-topics.ts`. Write the file header and entry 1 exactly as below, then continue to Step 4 for the rest.

```ts
import type { SocialTopic } from "./social-schema";

/**
 * The approved topic bank for the daily social post.
 *
 * `scripts/social/render.ts` draws ONE post a day from here, in order, skipping
 * anything already published. It cannot invent a subject: when this list runs
 * out the job stops and opens a GitHub issue rather than producing filler.
 *
 * That restriction is the whole safety model, and it is the same one
 * blog-topics.ts uses. A fixed queue that a person wrote means every post still
 * traces back to a decision someone made. Adding a topic here IS the editorial
 * act.
 *
 * Every entry obeys the rules the founder set on 2026-10-12, after rejecting a
 * set of images that were charts about problems:
 *   - show a product surface, REDRAWN, never a live screenshot
 *   - put a named person with a drawn face in it
 *   - invent no numbers: `expect` is measured from the page, not asserted by hand
 *   - never show another line's screen on a line's post
 *
 * `caption.lead` is the FIRST sentence and carries the keywords, not the shock.
 * Google indexes public posts from professional accounts and often takes that
 * sentence as the result title. The image carries the hook instead.
 *
 * To add a topic: append. To retire one: delete it — published posts are
 * unaffected, because they live in the database, not here.
 */
export const socialTopics: SocialTopic[] = [
  {
    id: "sfa-beat-coverage",
    line: "SFA",
    template: "live-beat",
    sourceScript: "C6-plan-a-beat",
    headline: "Nine stops planned. Four done by lunch.",
    subhead: "Rajesh Patel · Rajkot beat · Tuesday",
    data: {
      repName: "Rajesh Patel",
      stops: 9,
      done: 4,
      stopNames: [
        "Gujarat Hardware Centre", "Shreeji Provision", "Nilkanth Agency",
        "Patel Trading Co", "Krishna Super Mart", "Ambica Stores",
        "Jalaram Enterprise", "Shiv Shakti Traders", "New India Agency",
      ],
    },
    expect: { stops: 9, done: 4 },
    caption: {
      lead: "A beat plan in a field sales app shows outlet coverage while the day is still running.",
      body:
        "Rajesh had nine outlets on today's beat. By lunch four were done, and his manager " +
        "could see which five were left without ringing him once.\n\n" +
        "That is the whole point of a beat plan: not watching a man, but knowing which shops " +
        "still have no one walking into them today.",
      cta: "See how beat plans work",
      link: "/products/sfa",
    },
    hashtags: {
      linkedin: ["#FieldSales", "#SalesForceAutomation", "#BeatPlan"],
      facebook: ["#FieldSales", "#SFA", "#BeatPlan", "#OutletCoverage", "#SalesmanTrackingApp"],
      instagram: ["#FieldSales", "#SFA", "#BeatPlan"],
    },
    altText:
      "A salesman's beat plan for Rajkot showing nine shop stops, four of them marked done by lunch.",
  },
  // ... entries 2-30 follow, written in Step 4
];
```

- [x] **Step 4: Write entries 2–30**

Work through the table below in order. **Write each entry in the same full shape as entry 1** — every field, real shop and rep names in Gujarati/Indian style, real-looking figures that the template will measure, a keyword-first `lead`, and alt text. Take the substance of each from the named script folder under `docs/marketing/video/`; read that folder's script before writing the entry.

**Double entry — the rule that trips people.** `--check` requires **every key in
`expect` to also exist in `data`**, and the templates compute those same numbers
from the DOM. So a topic states a figure twice on purpose: once as a claim in
`data`, once as the assertion in `expect`. The page computes the truth and the
gate compares all three. What each template measures, and therefore what its
`data` and `expect` must both carry:

| Template | `data` must contain | `expect` keys |
| --- | --- | --- |
| `product-surface` | `shopName`, `repName`, `items[{name,qty,amount}]`, `total` | `items`, `total` |
| `live-beat` | `repName`, `stopNames[]`, `stops`, `done` | `stops`, `done` |
| `day-report` | `rows[{name,visits,orders,collected}]`, `reps`, `visits`, `orders`, `collected` | `reps`, `visits`, `orders`, `collected` |
| `before-after` | `beforeTitle`, `afterTitle`, `before[]`, `after[]`, `beforePoints`, `afterPoints`, `headingsAligned: 1` | `beforePoints`, `afterPoints`, `headingsAligned` |
| `question-card` | `question`, `answerPoints[]`, `answerPointsCount` | `answerPointsCount` |
| `switch-on` | `features[{name,on}]`, `featureCount`, `on` | `featureCount`, `on` |

The counted keys are named `*Count` so a number never collides with the array it
was counted from. Task 7's templates already emit those names.

| # | id | line | template | sourceScript |
| --- | --- | --- | --- | --- |
| 2 | `sfa-order-at-the-counter` | SFA | product-surface | `C1-take-an-order` |
| 3 | `sfa-day-report` | SFA | day-report | `C10-build-the-report` |
| 4 | `crm-whatsapp-and-excel` | CRM | before-after | `A6-whatsapp-and-excel` |
| 5 | `ozzo-what-it-is` | CRM | question-card | `A1-what-ozzo-is` |
| 6 | `sfa-visit-start-to-finish` | SFA | product-surface | `C7-a-visit-start-to-finish` |
| 7 | `dms-part-delivery` | DMS | product-surface | `C2-part-delivery` |
| 8 | `wfa-punch-in-from-the-gate` | WFA | product-surface | `B8-attendance-shifts-punch-locations` |
| 9 | `crm-quote-and-revise` | CRM | product-surface | `C8-quote-and-revise` |
| 10 | `sfa-record-a-payment` | SFA | product-surface | `C3-record-a-payment` |
| 11 | `ozzo-on-the-phone` | CRM | before-after | `A8-ozzo-on-the-phone` |
| 12 | `dms-van-sales-round` | DMS | live-beat | `C2-part-delivery` |
| 13 | `fsm-expense-claim` | FSM | product-surface | `C4-expense-claim-and-approval` |
| 14 | `sfa-why-cant-my-rep-see-this` | SFA | question-card | `C13-why-cant-my-rep-see-this` |
| 15 | `crm-bring-customers-in` | CRM | switch-on | `B7-bring-customers-in` |
| 16 | `dms-gst-billing` | DMS | product-surface | `B5-products-units-tax` |
| 17 | `wfa-leave-apply-approve` | WFA | product-surface | `C5-leave-apply-and-approve` |
| 18 | `sfa-the-sales-line` | SFA | question-card | `A4-sales-line` |
| 19 | `dms-price-lists` | DMS | switch-on | `B6-price-lists-and-discounts` |
| 20 | `crm-is-our-data-safe` | CRM | question-card | `A7-is-our-data-safe` |
| 21 | `sfa-app-isnt-tracking-him` | SFA | question-card | `C16-app-isnt-tracking-him` |
| 22 | `fsm-first-order-end-to-end` | FSM | day-report | `B10-first-order-end-to-end` |
| 23 | `wfa-the-workforce-line` | WFA | before-after | `A3-workforce-line` |
| 24 | `dms-import-without-breaking` | DMS | before-after | `C9-import-without-breaking` |
| 25 | `crm-the-crm-line` | CRM | switch-on | `A2-crm-line` |
| 26 | `sfa-rep-cant-give-that-discount` | SFA | question-card | `C18-rep-cant-give-that-discount` |
| 27 | `fsm-reading-your-dashboard` | FSM | day-report | `B11-reading-your-dashboard` |
| 28 | `wfa-roles-web-and-app` | WFA | switch-on | `B3-roles-web-and-app-access` |
| 29 | `crm-your-first-hour` | CRM | live-beat | `B1-your-first-hour` |
| 30 | `fsm-territories` | FSM | live-beat | `B2-territories` |

- [x] **Step 5: Run `--check` against the real bank**

Run: `cd ozzo-site && npm run social:check`
Expected: `Social topic bank is sound: 30 topics.` Fix every reported problem before moving on — this command is the gate CI will run.

- [x] **Step 6: Run the test to verify it passes**

Run: `cd ozzo-site && npx vitest run tests/social/bank.test.ts`
Expected: PASS — 5 tests.

- [x] **Step 7: Commit**

```bash
cd ozzo-site
git add src/lib/social-topics.ts tests/social/bank.test.ts
git commit -m "feat: the first 30 social topics

One month, written from the 37 video scripts. Nine SFA, seven CRM, six DMS,
four WFA, four FSM; every template used at least three times; four positioning
posts for strangers. Adding a topic here is the editorial act.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 9: The contact sheet — the founder's gate

The deliverable the whole phase exists for: all 30 images and all 90 captions on one page, so the founder can judge tone and look before anything is connected to any account.

**Files:**
- Create: `ozzo-site/scripts/social/contact-sheet.ts`
- Create: `ozzo-site/tests/social/contact-sheet.test.ts`
- Output (gitignored): `ozzo-site/.social-preview/`

**Interfaces:**
- Consumes: `socialTopics` (Task 8), `renderTopic` + `outputName` (Task 6), `buildCaption` (Task 3).
- Produces: `function buildSheetHtml(items: SheetItem[]): string` where `type SheetItem = { topic: SocialTopic; imageFile: string }`; and a CLI writing `.social-preview/index.html` plus the 30 JPEGs.

- [x] **Step 1: Write the failing test**

Create `ozzo-site/tests/social/contact-sheet.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { buildSheetHtml } from "../../scripts/social/contact-sheet";
import type { SocialTopic } from "../../src/lib/social-schema";

const topic = {
  id: "sfa-beat-coverage",
  line: "SFA",
  template: "live-beat",
  sourceScript: "C6-plan-a-beat",
  headline: "Nine stops planned.",
  subhead: "Rajesh Patel",
  data: {},
  expect: {},
  caption: {
    lead: "A beat plan shows outlet coverage as it happens.",
    body: "Body text.",
    cta: "See how beat plans work",
    link: "/products/sfa",
  },
  hashtags: { linkedin: ["#A"], facebook: ["#B"], instagram: ["#C"] },
  altText: "Alt text here.",
} as SocialTopic;

describe("buildSheetHtml", () => {
  const html = buildSheetHtml([{ topic, imageFile: "2026-12-22-sfa-beat-coverage.jpg" }]);

  it("shows the image", () => {
    expect(html).toContain("2026-12-22-sfa-beat-coverage.jpg");
  });

  it("shows all three platform captions, so he can judge each one", () => {
    expect(html).toContain("LinkedIn");
    expect(html).toContain("Facebook");
    expect(html).toContain("Instagram");
  });

  it("shows the alt text, which is normally invisible", () => {
    expect(html).toContain("Alt text here.");
  });

  it("escapes markup in copy rather than rendering it", () => {
    const risky = { ...topic, headline: "<script>x</script>" } as SocialTopic;
    expect(buildSheetHtml([{ topic: risky, imageFile: "a.jpg" }])).not.toContain("<script>x");
  });
});
```

- [x] **Step 2: Run it to verify it fails**

Run: `cd ozzo-site && npx vitest run tests/social/contact-sheet.test.ts`
Expected: FAIL — `Cannot find module '../../scripts/social/contact-sheet'`.

- [x] **Step 3: Write the contact sheet**

Create `ozzo-site/scripts/social/contact-sheet.ts`:

```ts
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildCaption, type Platform } from "../../src/lib/social-caption";
import type { SocialTopic } from "../../src/lib/social-schema";
import { outputName, renderTopic } from "./render";

export type SheetItem = { topic: SocialTopic; imageFile: string };

const PLATFORMS: Platform[] = ["linkedin", "facebook", "instagram"];
const LABEL: Record<Platform, string> = {
  linkedin: "LinkedIn",
  facebook: "Facebook",
  instagram: "Instagram",
};

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** One page holding every image and every caption, for the founder's gate. */
export function buildSheetHtml(items: SheetItem[]): string {
  const cards = items
    .map(({ topic, imageFile }, i) => {
      const captions = PLATFORMS.map(
        (p) =>
          `<h4>${LABEL[p]}</h4><pre>${esc(buildCaption(topic, p))}</pre>`,
      ).join("");
      return `
<article class="card">
  <header><span class="n">${i + 1}</span>
    <code>${esc(topic.id)}</code>
    <span class="tag">${esc(topic.line)}</span>
    <span class="tag">${esc(topic.template)}</span>
    <span class="tag">${esc(topic.sourceScript)}</span>
  </header>
  <div class="split">
    <img src="${esc(imageFile)}" width="540" alt="${esc(topic.altText)}" />
    <div class="copy">${captions}<h4>Alt text</h4><pre>${esc(topic.altText)}</pre></div>
  </div>
</article>`;
    })
    .join("");

  return `<!doctype html>
<html><head><meta charset="utf-8" /><title>OZZO daily posts — first 30</title>
<style>
  body{font:16px/1.5 Inter,system-ui,sans-serif;background:#FBFAF6;color:#0B0C16;margin:0;padding:40px}
  h1{font-size:34px;margin:0 0 8px}
  .lede{color:#5A6072;margin:0 0 36px;max-width:60ch}
  .card{background:#fff;border:1px solid #E4E2DA;border-radius:18px;padding:24px;margin-bottom:28px}
  header{display:flex;align-items:center;gap:12px;margin-bottom:18px;flex-wrap:wrap}
  .n{background:#171923;color:#fff;width:34px;height:34px;border-radius:50%;display:grid;place-items:center;font-weight:800}
  .tag{background:#F1EFE8;border-radius:999px;padding:4px 12px;font-size:13px;font-weight:600}
  .split{display:grid;grid-template-columns:540px 1fr;gap:28px;align-items:start}
  img{border:1px solid #E4E2DA;border-radius:12px;display:block}
  h4{margin:18px 0 6px;font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:#5A6072}
  pre{white-space:pre-wrap;font:14px/1.6 Inter,system-ui,sans-serif;background:#FBFAF6;border:1px solid #EDEAE1;border-radius:10px;padding:12px;margin:0}
</style></head>
<body>
  <h1>OZZO daily posts — the first 30</h1>
  <p class="lede">Nothing here is connected to Facebook, LinkedIn or Instagram. These are
  renders only. Say which ones are wrong and what is wrong about them.</p>
  ${cards}
</body></html>`;
}

async function main() {
  const { socialTopics } = await import("../../src/lib/social-topics");
  const outDir = join(__dirname, "..", "..", ".social-preview");
  mkdirSync(outDir, { recursive: true });

  const items: SheetItem[] = [];
  for (const [i, topic] of socialTopics.entries()) {
    // Dates are only for the filenames here; the real schedule comes later.
    const date = `2026-12-${String((i % 28) + 1).padStart(2, "0")}`;
    await renderTopic(topic, { date, outDir, templateDir: join(__dirname, "templates") });
    items.push({ topic, imageFile: outputName(topic, date) });
    console.log(`rendered ${i + 1}/${socialTopics.length}: ${topic.id}`);
  }

  writeFileSync(join(outDir, "index.html"), buildSheetHtml(items), "utf8");
  console.log(`\nOpen ${join(outDir, "index.html")}`);
}

if (require.main === module) void main();
```

- [x] **Step 4: Ignore the preview output**

Append to `ozzo-site/.gitignore`:

```
# Local-only render preview for the founder's review gate.
.social-preview/
```

- [x] **Step 5: Run the test to verify it passes**

Run: `cd ozzo-site && npx vitest run tests/social/contact-sheet.test.ts`
Expected: PASS — 4 tests.

- [x] **Step 6: Render all 30 for real**

Run: `cd ozzo-site && npm run social:check && npm run social:sheet`
Expected: `Social topic bank is sound: 30 topics.`, then 30 `rendered n/30` lines, then the path to `index.html`. Any assertion failure stops the run and names the topic — fix the topic or the template, never the assertion.

- [x] **Step 7: Run the whole suite and the typecheck**

Run: `cd ozzo-site && npm test && npm run typecheck`
Expected: PASS — all suites; no type errors.

- [x] **Step 8: Commit**

```bash
cd ozzo-site
git add scripts/social/contact-sheet.ts tests/social/contact-sheet.test.ts .gitignore
git commit -m "feat: contact sheet for the founder's review gate

Renders all 30 and lays every image beside its three captions and its alt text.
Nothing is connected to any account at this point by design.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

- [x] **Step 9: Push, and stop**

```bash
cd ozzo-site
git push origin HEAD:main
```

**Then stop and show the founder `.social-preview/index.html`.** Phase 2 does not begin until he has passed or failed this gate. If he rejects templates or copy, the fixes land here — before any schema, any token, or any account.

---

## Phases 2–4 — deliverables, not yet steps

Planned in detail only after the gate, because his reaction changes their shape. Named here so nothing is lost:

**Phase 2 — review loop (no publishing).** `social_posts` and `social_tokens` tables with deny-by-default RLS verified by an anonymous-key read returning zero rows; the superadmin Social page at `app.ozzo.co.in` with Approve / Skip / Show me another; `social-daily.yml` rendering at 08:00 IST, committing the JPEG and inserting a `pending` row.

**Phase 3 — connect.** Meta and LinkedIn OAuth callbacks in `wacrm-web` writing tokens to `social_tokens`; Connect and Reconnect buttons; `docs/marketing/social-automation/SETUP.md` in plain English for the four founder-only steps.

**Phase 4 — publish.** `social-publish.yml` at 10:00 / 14:00 / 19:00 IST with `schedule` commented out on arrival, exactly as `weekly-blog.yml` ships; per-platform status so a Facebook success is never retried when LinkedIn fails; token-expiry detection raising the red banner and a GitHub issue; the company-page copy pack. Facebook on first, LinkedIn after several clean days, Instagram only once the account exists.
