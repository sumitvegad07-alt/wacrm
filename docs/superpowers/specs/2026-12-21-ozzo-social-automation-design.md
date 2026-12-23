# OZZO daily social automation — design

**Date:** 2026-12-21
**Status:** approved in brainstorming, awaiting founder review of this spec
**Scope:** one branded image + caption per day, reviewed by the founder in one tap,
published free to the OZZO Facebook Page and the founder's personal LinkedIn,
with Instagram built and switched off until the account exists.

---

## 1. Why this shape

The founder asked for "an image generation tool" that posts daily, "fully free",
with marketing-style copy, hashtags, a CTA and OZZO branding.

Four facts decided the design, and each one overrides the obvious reading of that
request:

1. **AI art cannot carry this brand.** On 2026-10-12 the founder rejected a set of
   Facebook images that were charts about problems. His words: *"when a new user
   comes on our profile and sees these images, what will he understand? None of
   them convey anything."* A generative image model cannot draw the OZZO logo, a
   real app screen, or legible Gujarati/English UI text. The image is therefore
   **rendered from HTML templates**, and "generation" means the topic, data and
   copy changing daily — not the art style.
2. **"Fully free" rules out an LLM API.** `.github/workflows/weekly-blog.yml` in
   `ozzo-website` is switched off for exactly this reason — it needed
   `ANTHROPIC_API_KEY` at roughly ₹2.50 a post and the founder would not pay it.
   Captions therefore come from a **curated bank written once**, not from a model
   called daily.
3. **LinkedIn company pages are closed.** Posting to a company Page needs the
   Community Management API: a registered legal entity, an access form, and a
   screencast of the OAuth flow for review. At least one source reports LinkedIn
   is *"not accepting access requests at this time due to resource constraints."*
   Posting to a **personal profile** via `w_member_social` is self-serve and needs
   no review. So the personal profile is automated and the company Page gets a
   paste-ready pack.
4. **The founder cannot use a terminal and his PC is not always on.** Every
   scheduled job runs in GitHub Actions; every human action is a tap on a web page.
   No step of normal operation may require a command line, and no step may require
   pasting a long token into anything.

## 2. What is already here and gets reused

| Asset | Path | Reused as |
| --- | --- | --- |
| Playwright HTML→PNG renderer with assertions | `docs/marketing/social/render-social.js` | the renderer's design and its assertion gates |
| ~~Proven post frame — cream page, dark signature strip~~ | ~~`docs/marketing/social/social.css`~~ | **Not reused. See §3.3.** |
| ~~Three accepted post designs~~ | ~~`post-track.html` and siblings~~ | **Not reused. See §3.3.** |
| 37 scripted topics | `docs/marketing/video/A1…C18` | the topic bank's source material |
| 50 product screenshots + `INDEX.md` | `docs/marketing/screenshots/` | reference for redrawing screens |
| Logo masters and hexes | `ozzo-site/public/brand/` | branding; see §6. **This repo's own copy** — a sibling repo's folder does not exist in `ozzo-site`'s CI. |
| Scheduled-job pattern: queue file, `--check`, issue-on-empty, build gate | `.github/workflows/weekly-blog.yml` | the daily job's structure |

`C:\Wacrm` itself is **not** a git repository. `ozzo-site` and `ozzo-partner` are,
and both push directly to `main`. This spec file lives in the non-repo root, so it is
not committed anywhere; that is expected, not an oversight.

## 3. Architecture

Four units, each independently testable.

```
                     GitHub Actions (ozzo-website repo)
   ┌──────────────────────────────┐        ┌──────────────────────────────┐
   │ social-daily.yml  08:00 IST  │        │ social-publish.yml           │
   │                              │        │ 10:00 / 14:00 / 19:00 IST    │
   │ 1 pick next topic from bank  │        │                              │
   │ 2 render 1080x1350 JPEG      │        │ 1 read approved + due rows   │
   │ 3 commit to public/social/   │        │ 2 POST Facebook Page         │
   │ 4 insert row: status=pending │        │ 3 POST LinkedIn member       │
   └───────────────┬──────────────┘        │ 4 write back permalinks      │
                   │                       └───────────────┬──────────────┘
                   v                                       ^
          ┌────────────────────────── Supabase (Mumbai) ────┴───────────┐
          │  social_posts        one row per day, per-platform status   │
          │  social_tokens       FB + LinkedIn tokens, founder-only RLS │
          └─────────────────────────────┬───────────────────────────────┘
                                        │
                      ┌─────────────────┴──────────────────┐
                      │ Partner Portal → Social (founder)   │
                      │ Approve · Skip · Show me another    │
                      │ Reconnect Facebook · Reconnect LI   │
                      │ Copy pack for the company Page      │
                      └────────────────────────────────────┘
```

### 3.1 Unit A — the topic bank

**File:** `ozzo-site/src/lib/social-topics.ts`, mirroring the existing
`blog-topics.ts` convention.

A typed array. Each entry is one post and is complete on its own:

```ts
type SocialTopic = {
  id: string;            // "sfa-beat-coverage" — stable, used for the dedupe key
  line: 'CRM' | 'SFA' | 'DMS' | 'WFA' | 'FSM';
  template: TemplateName;
  sourceScript: string;  // "C6-plan-a-beat" — provenance, checked to exist
  headline: string;      // drawn on the image
  subhead: string;
  data: Record<string, unknown>;  // every number the template draws
  expect: Record<string, number>; // what the renderer must find on the page
  caption: {
    lead: string;        // FIRST SENTENCE. Keywords, not shock. See §6.
    body: string;
    cta: string;
    link: string;        // a real route on ozzo.co.in, verified by --check
  };
  hashtags: { linkedin: string[]; facebook: string[]; instagram: string[] };
  altText: string;       // never empty
};
```

The bank ships with **30 entries** — one month. The founder judges tone on the
contact sheet before the remaining 60 are written. Rotation is a planned order,
not random: no product line appears on more than two consecutive days, and an
`A`-series "what OZZO is" post recurs at least every fourteen days because the
audience keeps growing.

**CTA targets per line.** CRM, SFA and DMS posts link to their own product page.
**WFA and FSM have no public product page on ozzo.co.in** — those posts link to
`/plans` or `/contact` instead. `--check` enforces this rather than letting a post
point at a page that does not exist, which is the failure the blog job's `--check`
already guards against.

### 3.2 Unit B — the renderer

**File:** `ozzo-site/scripts/social/render.ts`, adapted from `render-social.js`.

- Output is exactly **1080×1350 JPEG, quality 92**. 4:5 occupies the most vertical
  space in a phone feed; 1080 is the widest Facebook serves, so nothing is
  resampled. JPEG rather than PNG because Instagram's publishing API rejects PNG,
  WebP and GIF, and Facebook and LinkedIn both accept JPEG.
- Writes to `ozzo-site/public/social/<YYYY-MM-DD>-<id>.jpg`, which Vercel serves at
  `https://ozzo.co.in/social/<file>` — the public URL Instagram will require.
- **Assertion gates, inherited from the existing renderer and non-negotiable:**
  no missing images; no text overflowing its box; no text outside the frame; and
  `window.__counts` must match the topic's `expect` block, so the picture cannot
  contradict its own headline.
- A failed assertion **throws**. No file is written, no database row is created,
  and nothing reaches the review queue.
- Resolves Playwright out of `ozzo-site/node_modules`; CI installs Chromium with
  `npx playwright install --with-deps chromium`.

### 3.3 Unit C — templates

**Files:** `ozzo-site/scripts/social/templates/` — `_base.css`, `_cta.html`,
`_people.html`, and one file per template.

**The first version of this section was wrong, and the founder rejected what it
produced on 2026-12-21:** *"Not happy with the images at all. These level of
images will not work in social media nowadays."* It specified the cream page and
dark signature strip carried over from the October image posts. That frame makes
a **document**, not social creative: no background colour, no people, nothing to
look at but a headline.

The October rules it was taken from govern **content** — show a product surface,
show a named person, invent no numbers. They never governed the **look**.

**The approved design:**

- **Light page**, `#F4F4FA`, with soft violet/cyan/magenta radial glows. Chosen
  over a near-black variant when the founder was shown both as real renders.
- **An illustrated cast** — a field salesman and a shop owner — drawn in SVG, on
  a baseline at the right. Photo-real AI people were explored and dropped: see
  §6. The cast stands in FRONT of the cards on purpose; that is what gives the
  picture depth, and the overlap gate excludes it for that reason.
- **White cards** for content, and a **map card** with route, done/to-go pins and
  street names. The founder asked for the map by name.
- A **gradient CTA band on every template**: a call icon, the WhatsApp icon, and
  **92271 26301**, then FREE DEMO. **Icons only** — he asked for the marks
  without the words "Call or WhatsApp".
- The **OZZO logo**, top right, from `logo-light.png`.

| Name | Shows | Origin |
| --- | --- | --- |
| `product-surface` | order card, shop name, a total summed from its own lines | the surviving order post |
| `live-beat` | map, stops done vs pending, a named rep, the order he just took | the tracking post |
| `day-report` | named reps: visits, orders, ₹ collected | the report post |
| `before-after` | WhatsApp + Excel vs OZZO, **stacked** | `A6-whatsapp-and-excel` |
| `question-card` | a buyer's real question, answered in the picture | the `C` series |
| `switch-on` | plan features as something you can see | `B9-switch-on-what-you-paid-for` |

`before-after` stacks rather than sitting side by side: two columns inside the
~540px the cast leaves wrap their headings and start their lists at different
heights, which stops the comparison reading as like-for-like.

**Layout flows, it is not pinned.** Cards take their position from the measured
bottom of the header, so a headline that runs to three lines pushes them down.
Hard-coded pixel tops left ten pixels of clearance in `day-report` and would
have collided on any longer copy.

**The post DRAWS, it does not write.** The founder's second note, the same day:
*"the images are still text heavy i want it to be more graphically
representation than text representations."* A card full of sentences in a good
typeface is still a wall of text. So:

- `day-report` is a **bar chart** with stat tiles, not a table.
- `product-surface` is a **drawn phone** running the order screen, not a list.
- `before-after` is **two icon flows with arrows**, not eight sentences.
- `question-card` is a **speech bubble and three icon tiles**, not prose.
- `switch-on` draws **real switches**, it does not print "On" and "Off".
- `live-beat` gives the map the room and a **progress ring** that *is* the
  number; the order became a single chip.

`templates/_icons.html` holds a 25-glyph sprite. A topic's data carries a glyph
name beside a label of **two to four words** — never a sentence. A glyph name
not in the sprite draws an empty box and says nothing about it, so the validator
walks every topic's data and checks each name; a missing sprite is reported, not
skipped.

**The cast may stand in front of a card. It may never cover text.** Those are
different things: the first is what gives the picture depth, the second hides a
word. The renderer gates them separately.

**A template takes four substitutions only:** `{{kicker}}`, `{{headline}}`,
`{{subhead}}`, `{{dataJson}}`. The kicker is derived from the product line, so a
topic never restates it. Everything else the template builds from its own data,
and reports back through `window.__counts` for the gate in §3.2 to check.

### 3.4 Unit D — the review page

**Files:** `ozzo-partner/app/(portal)/social/` plus two OAuth callback routes.

**This lives in the Partner Portal, not the superadmin area of `wacrm-web`** —
the founder's decision, 2026-12-21.

**Gated by `isFounder()`, never by a right.** `ozzo-partner/lib/auth/is-founder.ts`
is true only for the wildcard Super Admin role (`permissions.all`), and
`requireFounder()` in `founder.ts` is how the accounting screens already gate.
This matters more here than it does there: **the Partner Portal has many
partners, and these tables hold OZZO's own live posting tokens.** A right, or a
partner-scoped policy, would hand every partner the keys to OZZO's Facebook Page.
Reuse the existing gate; do not invent a new one, and do not add a right to the
registry — a right starts granting the moment somebody ticks it in the roles
grid.

Phone-first layout. Shows:

- The pending card: image, the caption exactly as each platform will show it, and
  **Approve**, **Skip**, **Show me another** (the next unused topic of the same
  line, rendered on the spot). When that line has no unused topic left, the button
  is disabled with *"nothing else ready for this line today"* — it never re-offers
  a topic already published, and never silently shows another line's post.
- A **Copy pack for the company Page**: the caption, the hashtags, and a download
  button for the image — two taps on LinkedIn instead of writing anything.
- Published history with the real permalinks the jobs wrote back.
- **Reconnect Facebook** / **Reconnect LinkedIn** buttons, red-bannered when a
  token has failed.

## 4. Data

### `social_posts`

| Column | Type | Note |
| --- | --- | --- |
| `id` | uuid pk | |
| `topic_id` | text not null | matches `SocialTopic.id` |
| `scheduled_for` | date not null | |
| `status` | text not null | `pending` · `approved` · `skipped` · `published` · `failed` |
| `image_path` | text not null | `/social/2026-12-22-sfa-beat-coverage.jpg` |
| `caption_fb`, `caption_li`, `caption_ig` | text | rendered at pick time, so later bank edits never rewrite history |
| `alt_text` | text not null | |
| `fb_status`, `li_status`, `ig_status` | text | `pending` · `sent` · `failed` · `off` |
| `fb_permalink`, `li_permalink`, `ig_permalink` | text | |
| `last_error` | text | |
| `created_at`, `published_at` | timestamptz | |

`unique (topic_id, scheduled_for)` and a partial unique index on
`topic_id where status = 'published'` — a topic cannot go out twice.

### `social_tokens`

One row per platform: `platform`, `access_token`, `refresh_token`, `expires_at`,
`account_id`, `updated_at`.

### RLS

Both tables: **RLS enabled, with NO policies at all.** That is not an
oversight, it is the house pattern — `platform_payments`,
`platform_credit_notes` and `platform_invoice_amendments` ship exactly this way
(`20261204120000_partner_accounting.sql`, section 6). RLS on with zero policies
denies everyone except `service_role`, so no partner can read OZZO's posting
tokens even by accident, and every read goes through an API route behind
`requireFounder()`.

This is better than the founder policy this spec first described. A policy is a
rule somebody can widen later; no policy is nothing to widen. **Not the partner
role**, and no partner-scoped policy: the Partner Portal is multi-partner and
these rows are OZZO's own.
Four tables were world-readable once before
(`custom-values-public-policy-leak`); these two hold live posting tokens, so the
the absence of policies is verified both ways: an anonymous-key read and a read
as an ordinary signed-in partner must BOTH return zero rows. The service role reaches them from the Actions jobs — note the
known `SUPABASE_SERVICE_ROLE_KEY` naming mismatch when wiring env vars.

## 5. Publishing

**When an approved post goes out.** At the next slot after approval — 10:00, 14:00
or 19:00 IST — not at a time stored on the row. Approve at 09:30 and it posts at
10:00; approve at 15:00 and it posts at 19:00. `scheduled_for` is the day the topic
was drawn, used for ordering and the dedupe key, **not** a publish time. A post
approved days late still goes out at the next slot; one never expires unsent, and
the Social page shows how long a row has been waiting.

**Facebook Page** — `POST /{page-id}/photos` with `url` pointing at the Vercel-hosted
JPEG and `message` carrying the caption. Uses a long-lived Page token.

**LinkedIn member** — the Posts API with `author: urn:li:person:{id}` and scope
`w_member_social`. Image is registered, uploaded, then referenced. The token
expires every 60 days; expiry is handled, not assumed away.

**Instagram** — written and shipped behind `ig_status = 'off'`. When the account
exists and is a Business/Creator account linked to the Page, it becomes a two-step
container-then-publish call against the public image URL. No code change needed
beyond switching the flag and connecting.

**Per-platform independence is the point.** If Facebook succeeds and LinkedIn
fails, only `li_status` is `failed`; the retry at the next slot touches LinkedIn
alone. Facebook is never posted twice.

## 6. Copy and branding rules

Enforced by `--check`, not by memory.

1. **The first sentence of every caption carries the keywords, never the shock.**
   Since 10 July 2025 Google indexes public posts from professional accounts, and
   it often takes the caption's first sentence as the result title. The *image*
   carries the hook — on a phone it loads above the caption and stops the scroll by
   itself. Viral and rankable stop fighting once they are split this way.
2. **Alt text is always written.** Free indexed text that almost nobody fills in.
3. **Per platform:** LinkedIn longer and plain, 3–5 hashtags. Facebook medium, 5–8.
   Instagram a short hook with hashtags in the first comment.
4. **Buyer's vocabulary, from the founder's own list:** field sales app, salesman
   tracking app, sales force automation, SFA, **beat plan**, **outlet coverage**,
   order punching, van sales, DMS, GST billing.
5. **Every CTA link is tagged** — `?utm_source=linkedin&utm_medium=social&utm_campaign=daily`
   — and must resolve to a route that exists. Verified against
   `/products/crm`, `/products/sfa`, `/products/dms`, `/plans`, `/whatsapp-crm`,
   `/salesman-location-tracking-software`, `/contact`. GA4 and Search Console are
   already connected, so reach becomes measurable rather than assumed.
6. **Image law, from the 2026-10-12 rejection:** show a product surface, redrawn
   rather than screenshotted; put a **named person with a drawn face** in it;
   carry the CTA band; invent no numbers; and never show another line's screen
   on a line's post. These are CONTENT rules. They say nothing about the look —
   reading them as a licence for a plain cream page is the mistake that produced
   the rejected first design (§3.3).
7. **Why the people are drawn, not photographed or AI-generated.** The founder
   said he was open to AI people. Checked properly: the only **keyless** free
   generator (Pollinations) stamps a `pollinations.ai` watermark on every image
   and was returning 503 under load — a competitor's watermark on his brand
   posts. Every watermark-free provider needs an **API key**, which is not
   something to hand over or hold. Free stock (Pexels, Unsplash) is licence-clear
   but carries **no model release**, and these posts are advertising. Drawn
   characters need no account, no licence, and cannot fail at 8am. If photo-real
   is wanted later, the live route is **his own photographs of real salesmen and
   customers, with their agreement**.
8. **Brand:** wordmark `logo-light.png`/`logo-dark.png` 1950×475 and `icon.png`
   512×512 from **`ozzo-site/public/brand/`** — this repo's own copy, because a
   sibling repo's folder does not exist in `ozzo-site`'s CI. The light page uses
   `logo-light.png`. Hexes: navy `#171923`, ink `#0B0C16`,
   cream `#FBFAF6`, violet `#7935E8`/`#A556ED`, electric blue `#1E57FC`, cyan
   `#00CFFD`, magenta `#BD0EFD`. There is no vector source — raster masters only.

## 7. Failure handling

| Failure | Behaviour |
| --- | --- |
| Assertion fails | Throw. No image, no row, no post. GitHub issue opens. |
| Bank exhausted | Exit code 2, treated as "nothing to do". Issue *"Social topic queue is empty"* opens once, not every day. Never invents a subject. |
| Token rejected (401/403) | Row stays `approved`, platform marked `failed`, `social_tokens.expires_at` cleared, red banner on the Social page, issue opens. |
| One platform fails | Only that platform retries. |
| Duplicate | Blocked by the unique indexes. |
| Two runs overlap | `concurrency: group: social-daily, cancel-in-progress: false`. |

## 8. Testing

- **`--check`** — every entry: required fields present, caption inside each
  platform's limit, hashtag counts in range, alt text non-empty, `sourceScript`
  folder exists, CTA route exists, template known, line purity holds. Runs before
  anything else in CI, as the blog job checks its queue first.
- **`--dry-run`** — renders the image and prints the exact caption that would post,
  calling no platform API.
- **Renderer assertions** — per template, per topic, as §3.2.
- **RLS proof** — an anonymous-key read of both tables must return zero rows.
- **`workflow_dispatch`** on both workflows, so the founder can trigger a test run
  from the Actions tab in a browser, with no terminal.
- **Publishing ships disabled.** `social-publish.yml` has its `schedule` commented
  out exactly as `weekly-blog.yml` does, so the render-and-review loop runs for
  several days with nothing going live.

## 9. Build order

1. Bank (30) + templates + renderer. **Render all 30 and show the founder a contact
   sheet.** He judges tone and look before anything touches a platform. *This is
   the gate — nothing downstream is built until he passes it.*
2. `social_posts`, `social_tokens`, RLS, and the Partner Portal Social page. The
   approve loop works end to end; nothing posts.
3. Founder creates the Meta app and the LinkedIn app, pastes the two app IDs and
   secrets into Vercel's settings page himself, and presses Connect.
4. Facebook publishing on. After several clean days, LinkedIn on.
5. Instagram stays off until the account exists.

## 10. Founder-only steps

Claude will not do these, and must not be sent the credentials.

1. Create the Meta app (Facebook Login + `pages_manage_posts`,
   `pages_read_engagement`) and the LinkedIn app (Share on LinkedIn →
   `w_member_social`). Click-by-click plain-English instructions will be written
   to `docs/marketing/social-automation/SETUP.md`.
2. Paste the two app IDs and secrets into Vercel → Settings → Environment
   Variables.
3. Press **Connect Facebook** and **Connect LinkedIn** on the Social page and
   approve the permission screens. Tokens land in the database on their own; no
   long code is ever copied by hand.
4. Press **Reconnect LinkedIn** roughly every 60 days when the banner appears.

## 11. Explicitly out of scope

- Any LLM call, anywhere. The moment one is added this stops being free.
- LinkedIn company-Page API posting, until and unless LinkedIn approves an app.
- Instagram publishing, until the account exists.
- Replies, comments, DMs, or any engagement handling.
- Analytics dashboards. GA4 and Search Console already answer "did it work".
- Posts 31–90. Written after the founder has lived with the first month.
