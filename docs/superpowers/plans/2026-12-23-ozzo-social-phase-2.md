# OZZO Social Automation — Phase 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every morning a real OZZO post is waiting for the founder — picture drawn, captions written, three candidates to choose from — on a Social page in the Partner Portal where one tap approves it. Nothing publishes yet.

**Architecture:** A GitHub Actions job runs at 08:00 IST, picks three topics from the bank Phase 1 built, renders all three to 1080×1350 JPEGs with Playwright, uploads them to a private Supabase Storage bucket, and writes one `social_posts` row per candidate. The Partner Portal reads those rows behind `requireFounder()` and shows them with signed image URLs. Approve and Skip set a status. The database is the only thing the two repos share, so a `CHECK` constraint — not a shared TypeScript type — is the contract between them.

**Tech Stack:** PostgreSQL 17 + Supabase (Mumbai `ltigfpywdbfilsagtpyd`), Supabase Storage, `@supabase/supabase-js`, Next.js 15 App Router (ozzo-partner), Playwright + Chromium (ozzo-site), GitHub Actions, vitest 4.

**Spec:** `docs/superpowers/specs/2026-12-21-ozzo-social-automation-design.md` — read §3.3 (what the picture must contain), §3.4 (where the review page lives and why) and §10 (the steps only the founder can do) before Task 1.

---

## Global Constraints

Copied from the spec. Every task's requirements implicitly include this section.

- **Free forever. No paid API in the loop, ever.** No `ANTHROPIC_API_KEY`, no image-generation service, no scheduler that bills. The only recurring cost is GitHub Actions minutes, which are free on a private repo up to 2,000/month; this job uses about 90.
- **Image is exactly 1080×1350, JPEG, quality 92.** Instagram's publishing API rejects PNG, WebP and GIF. `WIDTH`, `HEIGHT` and `JPEG_QUALITY` are already exported from `ozzo-site/scripts/social/render.ts` — import them, never retype the numbers.
- **Captions come from the curated bank.** No LLM writes copy at run time.
- **Hashtag counts:** LinkedIn 3–5, Facebook 5–8, Instagram 3–20. **Caption ceilings:** LinkedIn 2800, Facebook 2000, Instagram 1500. Both already enforced by `HASHTAG_RANGE` and `CAPTION_MAX` in `src/lib/social-caption.ts`.
- **Every link carries `?utm_source=<platform>&utm_medium=social&utm_campaign=daily`** via `buildLink()`.
- **The CTA band is icons only** — a call icon, a WhatsApp icon, `92271 26301`, `ozzo.co.in`, FREE DEMO. The founder asked for no "Call or WhatsApp on:" wording.
- **Dates are account-local (IST), never UTC.** GitHub Actions runs in UTC; the job must stamp the IST date.
- **Nothing publishes in Phase 2.** `approved` is a terminal state. No social token is read, and no post reaches Facebook or LinkedIn until Phase 3 ships.
- **Claude is never sent an API key, app secret or access token.** Creating the Meta and LinkedIn apps and pasting secrets into Vercel and GitHub are founder-only steps (spec §10).

## Constraints from this codebase

These are not in the spec. They come from past outages in this repository and each one has cost real time.

- **RLS on, zero policies.** `platform_payments`, `platform_credit_notes` and `platform_invoice_amendments` ship exactly this way (`20261204120000_partner_accounting.sql` §6). A table with RLS enabled and no policies denies everyone except `service_role`. The Partner Portal is multi-partner and these rows are OZZO's own posting tokens, so no partner may read them at all. A policy is a rule somebody widens later; no policy is nothing to widen.
- **Every route calls `requireFounder()` from `lib/auth/founder.ts` before `serviceClient()`** — the pattern in `app/api/accounting/payments/route.ts`. The service-role key turns RLS off, so the route gate is the only gate.
- **`lib/nav.ts` must flip `built: true` in the same commit that adds the page.** `visibleNav()` shows an item only when it is both built and permitted, and `lib/nav.test.ts` walks `app/(portal)` and fails if a built item has no `page.tsx`. Gating on rights alone shipped eleven dead menu items on 2026-11-20.
- **Claude does not apply migrations.** `supabase/.temp/project-ref` still points at the dead Singapore project, so `supabase db push` would report success against a database nobody uses. The founder pastes the SQL into the Supabase dashboard himself, from one combined file. He cannot use a terminal.
- **The service-role key is read under two names.** Vercel production holds it as `service_role`, not `SUPABASE_SERVICE_ROLE_KEY`, and Vercel will not rename a Secret variable. `ozzo-partner/lib/auth/partner-service.ts` already resolves both via `serviceRoleKey()`.
- **A migration touching `storage.buckets` must guard itself** in a `do $$ … if to_regclass('storage.buckets') is not null … $$` block. A bare PostgreSQL has no storage schema, so an unguarded statement errors on every harness run and adds to the noise the runner tells you to watch for a jump in. The harness cannot verify a bucket — the test records NOT CHECKED rather than passing silently, and privacy is confirmed on production instead.
- **`SET LOCAL` does nothing in a scenario file.** psql runs each statement in its own transaction. Use `SET ROLE authenticated;` plus `SELECT set_config('test.uid', :UID, false);`, and reset with `RESET ROLE;`. A `\gset` must come before the `SET ROLE`. Getting this wrong makes a "must be refused" assertion report ALLOWED, and the failure points at the migration.
- **Inserting into `auth.users` fires `on_auth_user_created`**, which provisions a whole tenant and a `profiles` row. Wrap any such insert in `ALTER TABLE auth.users DISABLE TRIGGER on_auth_user_created;` … `ENABLE`, exactly as `00_fixture.sql` does, or the file collides with `idx_accounts_one_per_owner` and silently drops every scenario below it.
- **The runner's scenario list is hardcoded, not a glob.** A new file in `supabase/tests/` is simply never run and the suite reports its usual green total. Add the name to the `for f in …` loop in `scripts/run-db-tests.sh`.
- **Give every harness run its own port and data directory.** `PGPORT=54412 PGDATA_DIR=<scratch>/pgtest-social bash scripts/run-db-tests.sh`. A second bare run destroys the first's cluster and reports 60 or 183 errors instead of 47, which reads exactly like a broken migration.

## What changed from the spec, and why

**"Show me another" no longer renders on demand.** The spec described it as rendering a fresh topic on the spot. That cannot work: the renderer needs Playwright and Chromium, it lives in `ozzo-site`, and the review page lives in `ozzo-partner` — a different Vercel project, where a serverless function cannot drive a browser. Calling a `workflow_dispatch` and waiting several minutes is not "one tap".

So the daily job renders **three** candidates instead of one, and "Show me another" pages through what is already there. Same button, same feel, no render at review time, and the third candidate costs twenty seconds of a free CI minute. When a product line has fewer than three unused topics the day ships with fewer candidates and the page says so, which is the exhaustion behaviour the spec already asked for.

**The image lives in a private bucket, not in the site's `public/` folder.**
Spec §4 gives `image_path` as `/social/2026-12-22-sfa-beat-coverage.jpg`, which
implies the rendered JPEG is committed into `ozzo-site/public/` and served from
ozzo.co.in. Phase 2 puts it in a private Supabase Storage bucket instead, and
`image_path` becomes a key inside that bucket.

Two reasons. A candidate he has not approved — and may skip — is unreleased
creative, and committing it to a public folder puts it on a live URL before he
has seen it. And a daily commit of a 250 KB binary to the marketing site means
a Vercel production deploy every morning for a picture that may never be used.
The cost is that Instagram, which cURLs the image from a public URL, will need
an approved post's JPEG copied into `ozzo-site/public/social/` at publish time.
Facebook and LinkedIn both take the bytes directly and need no public copy, and
there is no OZZO Instagram account yet, so that cost falls due in Phase 3 at
the earliest.

**`social_tokens` ships in Phase 2 although Phase 2 never reads it.** That is deliberate, against YAGNI, for one reason: the founder pastes SQL by hand into a dashboard, and that is the step most likely to be delayed or mis-pasted. Two tables in one paste costs him one evening; two pastes a fortnight apart costs him two, and Phase 3 would be blocked on the second.

---

## File Structure

### `C:\Wacrm\wacrm-web` — the database lives here for both apps

| File | Responsibility |
|---|---|
| `supabase/migrations/20261224120000_social_automation.sql` | Create: both tables, their constraints, RLS on with no policies, the guarded storage bucket. |
| `supabase/tests/99_social_automation.sql` | Create: proves the deny-by-default, the per-day guards, and that an outsider and a signed-in partner both read zero rows. |
| `scripts/run-db-tests.sh` | Modify: add `99_social_automation` to the hardcoded scenario list. |
| `docs/RUN-THIS-SQL-social-automation.md` | Create: the paste-ready file, written for someone who cannot use a terminal. |
| `supabase/migrations/ROLLBACK-social-automation.md` | Create: how to undo it. |

### `C:\Wacrm\ozzo-site` — the picture and the daily job

| File | Responsibility |
|---|---|
| `src/lib/social-candidates.ts` | Create: pure. Given the bank and the history, choose today's three candidates. No I/O. |
| `src/lib/social-candidates.test.ts` | Create: its tests. |
| `scripts/social/daily.ts` | Create: the job body. Reads history from Supabase, calls the picker, renders, uploads, inserts. |
| `scripts/social/daily.test.ts` | Create: tests the pure seams — the IST date, the storage path, the row it builds. |
| `.github/workflows/daily-social.yml` | Create: the 08:00 IST cron. |
| `package.json` | Modify: add `social:daily`. |

### `C:\Wacrm\ozzo-partner` — the review page

| File | Responsibility |
|---|---|
| `lib/social/post.ts` | Create: the row type, the status union, and the grouping that turns rows into days. Pure. |
| `lib/social/post.test.ts` | Create: its tests. |
| `app/(portal)/social/page.tsx` | Create: server component. Founder gate, fetch, signed URLs. |
| `app/(portal)/social/social-review.tsx` | Create: client component. Candidate paging, Approve, Skip, the copy pack. |
| `app/(portal)/social/loading.tsx` | Create: the loading boundary. A missing one is what made clicks feel dead across the whole suite. |
| `app/api/social/decide/route.ts` | Create: POST. Approve or Skip one candidate. |
| `app/api/social/decide/route-shape.test.ts` | Create: proves the founder gate is called before any write. |
| `lib/nav.ts` | Modify: add the Social item, `founderOnly: true`, `built: true`. |

---

### Task 1: The two tables, their guards, and deny-by-default

**Files:**
- Create: `wacrm-web/supabase/migrations/20261224120000_social_automation.sql`
- Create: `wacrm-web/supabase/tests/99_social_automation.sql`
- Modify: `wacrm-web/scripts/run-db-tests.sh` (the `for f in …` list, around line 106)

**Interfaces:**
- Consumes: `public.partner_employees` and `public.partner_me()` from `20261120120000_partner_portal_foundation.sql`. Nothing else.
- Produces: tables `public.social_posts` and `public.social_tokens`, and the storage bucket `social-posts`. Task 3 writes `social_posts`; Tasks 6 and 7 read and update it. Column names are fixed here and every later task depends on them exactly as written.

- [ ] **Step 1: Write the failing test**

Create `wacrm-web/supabase/tests/99_social_automation.sql`:

```sql
-- ============================================================
-- 99_social_automation.sql — the daily social post queue
--
-- What this file is really testing: that NOBODY can read these two tables.
-- They hold OZZO's own Facebook and LinkedIn access tokens, and the Partner
-- Portal they live beside is multi-partner. The guarantee is "RLS on, zero
-- policies", so the assertions check the ABSENCE of policies as a fact about
-- the schema, and then prove it twice from outside: once with no session at
-- all, once as an ordinary signed-in partner employee.
--
-- Section S.
-- ============================================================

\set ON_ERROR_STOP on

-- Clean up anything a previous run left. Delete the auth user by email too,
-- not just by id: a half-provisioned account from an aborted run blocks it.
delete from public.social_posts where scheduled_for = '2026-01-15';
delete from public.social_tokens where platform = 'facebook';

-- S1: the tables exist at all.
select qa('S1', to_regclass('public.social_posts') is not null,
  'social_posts table exists');
select qa('S2', to_regclass('public.social_tokens') is not null,
  'social_tokens table exists');

-- S3: RLS is ENABLED on both. Without this, zero policies means wide open.
select qa('S3',
  (select bool_and(c.relrowsecurity)
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname in ('social_posts', 'social_tokens')),
  'RLS enabled on both social tables');

-- S4: and there are NO policies. This is the guarantee, stated as a fact.
select qa('S4',
  (select count(*) from pg_policies
    where schemaname = 'public'
      and tablename in ('social_posts', 'social_tokens')) = 0,
  'no policies on either social table — service_role only');

-- A row to try to read.
insert into public.social_posts
  (scheduled_for, slot, topic_id, line, template, image_path,
   caption_li, caption_fb, caption_ig, alt_text, status)
values
  ('2026-01-15', 0, 'test-topic', 'SFA', 'question-card',
   '2026-01-15/test-topic.jpg', 'li', 'fb', 'ig', 'alt', 'pending');

insert into public.social_tokens (platform, access_token)
values ('facebook', 'not-a-real-token');

-- S5: an anonymous caller — the anon key ships in every browser bundle.
--
-- A row count, not qa_refused: the runner issues GRANT SELECT ... TO anon
-- AFTER applying the migrations, so anon holds the table privilege and RLS
-- filters the read to nothing rather than raising "permission denied". That is
-- what the real database does too. Checked in scripts/run-db-tests.sh, not
-- assumed — had anon lacked the grant, this statement would have aborted the
-- file and silently dropped every scenario below it.
set role anon;
select qa('S5', (select count(*) from public.social_posts) = 0,
  'anon reads zero social_posts');
select qa('S6', (select count(*) from public.social_tokens) = 0,
  'anon reads zero social_tokens');
reset role;

-- S7/S8: an ORDINARY signed-in partner. This is the one that matters: the
-- portal is multi-partner, and a salesperson has a real authenticated session.
-- The trigger must be off or this insert provisions a whole tenant.
alter table auth.users disable trigger on_auth_user_created;
insert into auth.users (id, email, raw_user_meta_data)
values ('11111111-1111-1111-1111-111111111111', 'social-test@ozzo.test',
        '{"skip_account_provision":"true"}'::jsonb)
on conflict (id) do nothing;
alter table auth.users enable trigger on_auth_user_created;

insert into public.partner_employees (user_id, name, email, status)
values ('11111111-1111-1111-1111-111111111111', 'Social Test', 'social-test@ozzo.test', 'active')
on conflict (user_id) do nothing;

set role authenticated;
select set_config('test.uid', '11111111-1111-1111-1111-111111111111', false);
select qa('S7', (select count(*) from public.social_posts) = 0,
  'an ordinary partner reads zero social_posts');
select qa('S8', (select count(*) from public.social_tokens) = 0,
  'an ordinary partner reads zero social_tokens');
reset role;
select set_config('test.uid', '', false);

-- S9: only one post per day may be decided. Two approved rows for one date is
-- the bug that would post twice.
insert into public.social_posts
  (scheduled_for, slot, topic_id, line, template, image_path,
   caption_li, caption_fb, caption_ig, alt_text, status)
values
  ('2026-01-15', 1, 'test-topic-b', 'CRM', 'switch-on',
   '2026-01-15/test-topic-b.jpg', 'li', 'fb', 'ig', 'alt', 'pending');

update public.social_posts set status = 'approved'
 where scheduled_for = '2026-01-15' and slot = 0;

-- qa_refused takes TWO arguments: the scenario and the SQL. It writes its own
-- detail line ("refused: ..."), so a third description argument does not exist
-- and passing one fails the whole file with "function does not exist".
select qa_refused('S9', $$
  update public.social_posts set status = 'approved'
   where scheduled_for = '2026-01-15' and slot = 1
$$);

-- S10: an unknown status cannot be written. This CHECK is the contract between
-- ozzo-site (which inserts) and ozzo-partner (which updates) — two repos that
-- share no TypeScript, so a drifted copy must fail loudly here.
select qa_refused('S10', $$
  update public.social_posts set status = 'posted'
   where scheduled_for = '2026-01-15' and slot = 1
$$);

-- S11: one row per slot per day, so a job that runs twice cannot duplicate.
select qa_refused('S11', $$
  insert into public.social_posts
    (scheduled_for, slot, topic_id, line, template, image_path,
     caption_li, caption_fb, caption_ig, alt_text, status)
  values
    ('2026-01-15', 1, 'test-topic-c', 'DMS', 'day-report',
     '2026-01-15/c.jpg', 'li', 'fb', 'ig', 'alt', 'pending')
$$);

-- S13: a topic cannot go out twice, EVER. The guard above stops two posts in
-- one day; this one stops the same post turning up again next month.
update public.social_posts set status = 'published'
 where scheduled_for = '2026-01-15' and slot = 0;

insert into public.social_posts
  (scheduled_for, slot, topic_id, line, template, image_path,
   caption_li, caption_fb, caption_ig, alt_text, status)
values
  ('2026-01-16', 0, 'test-topic', 'SFA', 'question-card',
   '2026-01-16/test-topic.jpg', 'li', 'fb', 'ig', 'alt', 'pending');

select qa_refused('S13', $$
  update public.social_posts set status = 'published'
   where scheduled_for = '2026-01-16' and slot = 0
$$);

-- S12: the storage bucket. A bare PostgreSQL has no storage schema, so this
-- is recorded as NOT CHECKED rather than passed. Privacy of the bucket is
-- confirmed on production by Task 2's step 4, not here.
select qa('S12', true,
  'NOT CHECKED: storage bucket privacy — no storage schema on the harness');

-- Tidy up so a later file sees a clean table.
delete from public.social_posts where scheduled_for in ('2026-01-15', '2026-01-16');
delete from public.social_tokens where platform = 'facebook';
```

Then add the file to the runner. In `wacrm-web/scripts/run-db-tests.sh`, find the `for f in …` loop (around line 106) and append `99_social_automation` after `99_device_approval`:

```bash
for f in 00_fixture 10_buying_status ... 99_partner_calls 99_device_approval 99_social_automation; do
```

- [ ] **Step 2: Run the test and watch it fail**

The full chain takes 15–20 minutes and this is one new migration, so use the short recipe instead. From `wacrm-web`:

```bash
PGPORT=54412 PGDATA_DIR="$SCRATCH/pgtest-social" bash scripts/run-db-tests.sh 2>&1 | tail -40
```

Expected: `99_social_automation` fails at S1 — `social_posts` does not exist. If instead the run reports far more than ~47 migration errors and then "connection refused", another harness run is alive; stop it, remove the data directory, and start again on a fresh port.

- [ ] **Step 3: Write the migration**

Create `wacrm-web/supabase/migrations/20261224120000_social_automation.sql`:

```sql
-- ============================================================
-- The daily OZZO social post queue.
--
-- One row per CANDIDATE, not per day. The daily job renders three, the founder
-- pages through them on the Partner Portal's Social screen and approves one.
-- Three rows beat a jsonb array of three because the thing being approved,
-- skipped and later published is a candidate, and a status belongs on the row
-- it describes.
--
-- Design: docs/superpowers/specs/2026-12-21-ozzo-social-automation-design.md
--
-- ── The five questions ──
-- 1. Second FK between these tables? No. social_posts has no foreign key at
--    all; it references a topic by its kebab-case id, which lives in
--    ozzo-site's TypeScript bank, not in this database.
-- 2. Does a touched column appear in a .select() string? No — both tables are
--    new. Grepped both repos for "social_posts" and "social_tokens": nothing.
-- 3. New trigger/policy/constraint on a written table? New tables only, and
--    their constraints are covered by supabase/tests/99_social_automation.sql.
-- 4. Can an existing row fail the new rule? There are no existing rows.
-- 5. What happens to a tenant who has not configured this? Nothing. These are
--    OZZO's own marketing rows, not tenant data. No tenant reads them, no
--    tenant screen queries them, and no customer-facing code path touches them.
-- ============================================================

-- ------------------------------------------------------------
-- 1. The candidates
-- ------------------------------------------------------------

create table if not exists public.social_posts (
  id uuid primary key default gen_random_uuid(),

  -- The IST date this post is FOR. The job runs in UTC and converts; see
  -- scripts/social/daily.ts. Never default this to current_date — that would
  -- be the UTC date, which is yesterday's for the first 5.5 hours of IST.
  scheduled_for date not null,

  -- 0 is the pick, 1 and 2 are the alternates behind "Show me another".
  slot smallint not null check (slot >= 0 and slot <= 4),

  -- The topic's kebab-case id from ozzo-site/src/lib/social-topics.ts. Text,
  -- not a foreign key: the bank is editorial content in a repo, and a topic
  -- that is edited or retired must not orphan the post it already produced.
  topic_id text not null,
  line text not null check (line in ('CRM', 'SFA', 'DMS', 'WFA', 'FSM')),
  template text not null,

  -- Path inside the private 'social-posts' bucket, e.g. 2026-12-24/x.jpg.
  image_path text not null,

  caption_li text not null,
  caption_fb text not null,
  caption_ig text not null,
  alt_text text not null,

  -- THE CROSS-REPO CONTRACT. ozzo-site inserts 'pending'; ozzo-partner writes
  -- 'approved' or 'skipped'; Phase 3 writes 'published' or 'failed'. The two
  -- repos share no TypeScript, so this CHECK is the only thing that makes a
  -- drifted copy fail loudly instead of writing a status nothing recognises.
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'skipped', 'published', 'failed')),

  decided_at timestamptz,
  published_at timestamptz,

  -- Per platform, not one shared status. Spec §7: when one platform fails,
  -- only that platform retries — a single column cannot say "Facebook went
  -- out, LinkedIn did not", so a retry would either double-post or give up.
  -- Shipped in Phase 2 although Phase 2 writes none of them, for the same
  -- reason social_tokens is: one hand-paste instead of two.
  --
  -- 'off' is a real state, not a missing one. Instagram is 'off' because no
  -- OZZO Instagram account exists; without it, every row would look like a
  -- permanent Instagram failure.
  fb_status text not null default 'pending'
    check (fb_status in ('pending', 'sent', 'failed', 'off')),
  li_status text not null default 'pending'
    check (li_status in ('pending', 'sent', 'failed', 'off')),
  ig_status text not null default 'off'
    check (ig_status in ('pending', 'sent', 'failed', 'off')),

  fb_permalink text,
  li_permalink text,
  ig_permalink text,

  last_error text,

  created_at timestamptz not null default now()
);

-- A job that runs twice in one day must not duplicate its candidates.
create unique index if not exists social_posts_day_slot
  on public.social_posts (scheduled_for, slot);

-- At most ONE decided post per day. This is the guard that stops OZZO posting
-- twice: a partial unique index, so any number of rows may sit at 'pending'
-- or 'skipped', but only one may ever reach 'approved' or 'published'.
create unique index if not exists social_posts_one_decided_per_day
  on public.social_posts (scheduled_for)
  where status in ('approved', 'published');

-- A topic cannot go out twice, ever — not even months apart. Spec §4 asks for
-- this and it is NOT the same guard as the one above: that one stops two posts
-- on one day, this one stops the same post on two days. Partial, so the topic
-- may sit in as many pending or skipped candidate slots as the rotation likes.
create unique index if not exists social_posts_topic_published_once
  on public.social_posts (topic_id)
  where status = 'published';

-- One topic may not appear twice in a single day either. pickCandidates
-- already guarantees it; this makes a future caller unable to break it.
create unique index if not exists social_posts_topic_per_day
  on public.social_posts (topic_id, scheduled_for);

-- The review page asks for the newest days first.
create index if not exists social_posts_date_desc
  on public.social_posts (scheduled_for desc, slot);

-- ------------------------------------------------------------
-- 2. The posting tokens
-- ------------------------------------------------------------
--
-- Built in Phase 2 though nothing reads it until Phase 3. The founder pastes
-- SQL by hand into the dashboard and cannot use a terminal, so a second paste
-- a fortnight from now is a scheduling risk, not a keystroke. One paste.
--
-- Tokens live here rather than in GitHub Secrets so renewal is a Reconnect
-- button on a web page. LinkedIn's member token expires every 60 days.

create table if not exists public.social_tokens (
  id uuid primary key default gen_random_uuid(),

  -- No 'instagram' yet: OZZO has no Instagram account as of 2026-12-21, and
  -- LinkedIn company pages need the Community Management API, which is not
  -- self-serve. Adding a value here later is a one-line migration.
  platform text not null unique check (platform in ('facebook', 'linkedin')),

  access_token text not null,
  refresh_token text,
  expires_at timestamptz,

  -- The Facebook Page id, or the LinkedIn member URN. Which account this
  -- token actually posts to, so a reconnect to the wrong page is visible.
  account_id text,

  updated_at timestamptz not null default now()
);

-- ------------------------------------------------------------
-- 3. RLS: enabled, with NO policies
-- ------------------------------------------------------------
--
-- Not an oversight. This is how platform_payments, platform_credit_notes and
-- platform_invoice_amendments ship (20261204120000_partner_accounting.sql §6).
--
-- A table with RLS on and no policies denies everyone who is not service_role.
-- Every read goes through an API route behind requireFounder(). The Partner
-- Portal is multi-partner and social_tokens holds live access tokens for
-- OZZO's own Facebook Page, so a partner-scoped policy — or a right in the
-- roles grid — would hand every partner the keys to it.
--
-- A policy is a rule somebody widens later. No policy is nothing to widen.

alter table public.social_posts  enable row level security;
alter table public.social_tokens enable row level security;

-- ------------------------------------------------------------
-- 4. The image bucket — PRIVATE
-- ------------------------------------------------------------
--
-- Guarded: a bare PostgreSQL has no storage schema, so an unguarded insert
-- errors on every harness run and adds to the noise the runner tells you to
-- watch for a jump in.
--
-- Private, not public. These are unreleased creative: a post the founder has
-- not approved, and may skip, should not sit on a guessable public URL. The
-- review page serves them through short-lived signed URLs instead.
--
-- Phase 3 note: Instagram's publishing API cURLs the image from a PUBLIC url,
-- so when an Instagram account exists, an approved post's image gets copied
-- to ozzo-site/public/social/ at publish time. Facebook and LinkedIn both
-- accept the bytes directly and need no public copy.

do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('social-posts', 'social-posts', false, 5242880, array['image/jpeg'])
    on conflict (id) do update
      set public = false,
          file_size_limit = 5242880,
          allowed_mime_types = array['image/jpeg'];
  end if;
end $$;
```

- [ ] **Step 4: Run the test and watch it pass**

```bash
PGPORT=54413 PGDATA_DIR="$SCRATCH/pgtest-social-2" bash scripts/run-db-tests.sh 2>&1 | tail -40
```

Expected: section S reports S1–S13 passing, the suite total rises by 13, and the migration-error count stays at roughly 47. A jump in that count means this migration broke something else. S12 must read `NOT CHECKED` in its detail, not a bare pass.

- [ ] **Step 5: Commit**

```bash
cd /c/Wacrm/wacrm-web
git add supabase/migrations/20261224120000_social_automation.sql supabase/tests/99_social_automation.sql scripts/run-db-tests.sh
git commit -m "feat(social): social_posts and social_tokens, deny by default

RLS on with zero policies, matching the accounting tables: service_role only,
every read behind requireFounder(). The Partner Portal is multi-partner and
social_tokens holds OZZO's own Facebook and LinkedIn access tokens.

Twelve scenarios in supabase/tests/99_social_automation.sql, including an
anon read and an ordinary partner's read both returning zero rows.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 2: The paste-ready SQL, written for someone who cannot use a terminal

**Files:**
- Create: `wacrm-web/docs/RUN-THIS-SQL-social-automation.md`
- Create: `wacrm-web/supabase/migrations/ROLLBACK-social-automation.md`

**Interfaces:**
- Consumes: the migration from Task 1.
- Produces: nothing in code. This is the artefact the founder acts on; until he does, every later task is built but dead.

- [ ] **Step 1: Write the paste file**

Create `wacrm-web/docs/RUN-THIS-SQL-social-automation.md`. Short sentences, one idea each, exact button names, and what he should see when it worked.

````markdown
# Run this SQL — daily social posts

**What this does:** it adds two new tables to your database. One holds the
daily social media posts waiting for you to approve. The other will hold the
Facebook and LinkedIn connections, later.

**Is it safe?** Yes. It only adds new things. It does not change or delete
anything you already have. No customer and no tenant can see these tables.

**Until you do this, the new Social page will show an error.** Nothing else in
OZZO is affected.

## Steps

1. Open **https://supabase.com/dashboard** and sign in.
2. Click your project — the one called **ltigfpywdbfilsagtpyd** (Mumbai).
3. In the left menu, click **SQL Editor**.
4. Click **New query**.
5. Copy **everything** in the grey box below and paste it into the box.
6. Click **Run** (bottom right).
7. You should see **Success. No rows returned**.

If you see a red error message instead, copy it and send it to me.

Running it twice does no harm — that was checked on a throwaway database, and
every statement in it is written to skip work already done. But send me the
error before you retry, because the error itself tells me what went wrong.

```sql
<the complete contents of
 supabase/migrations/20261224120000_social_automation.sql, pasted verbatim>
```

## Then check it worked

1. In the left menu, click **Table Editor**.
2. You should now see **social_posts** and **social_tokens** in the list.
3. Both will be empty. That is correct — the first post arrives tomorrow
   morning at 8am.

## One more check, for the pictures

1. In the left menu, click **Storage**.
2. You should see a bucket called **social-posts**.
3. Click it. Next to the name it must say **Private**, not Public.
4. If it says Public, tell me. The pictures should not be public until you
   have approved them.

Then just say "done" and I will take it from there.
````

- [ ] **Step 2: Write the rollback**

Create `wacrm-web/supabase/migrations/ROLLBACK-social-automation.md`, following the shape of `ROLLBACK-partner-portal-phase2.md`:

````markdown
# Rollback — social automation (20261224120000)

Safe to run. These tables are OZZO's own marketing rows; no tenant, customer
or app screen outside the Partner Portal's /social page reads them.

**Before dropping `social_tokens`, know what you lose:** the Facebook Page
token and the LinkedIn member token. Both must be reconnected by hand through
the portal afterwards. The LinkedIn one needs the founder to sign in again.

```sql
drop table if exists public.social_posts;
drop table if exists public.social_tokens;

-- The bucket is left in place deliberately: dropping it deletes every
-- rendered image, including posts already published, whose permalinks on
-- Facebook and LinkedIn would then point at nothing on OZZO's side. Empty it
-- from the dashboard if that is really what you want.
```

Also revert in code: the `/social` nav item in `ozzo-partner/lib/nav.ts` must
go back to `built: false`, or `lib/nav.test.ts` passes while the live screen
500s on a missing table.
````

- [ ] **Step 3: Verify the paste file is complete, not a reference**

```bash
cd /c/Wacrm/wacrm-web
diff <(sed -n '/^```sql$/,/^```$/p' docs/RUN-THIS-SQL-social-automation.md | sed '1d;$d') \
     supabase/migrations/20261224120000_social_automation.sql && echo "IDENTICAL"
```

Expected: `IDENTICAL`. A paste file that says "paste the migration here" is the
single most expensive placeholder in this repo — he cannot open a `.sql` file
from a terminal, so the SQL must be in the markdown, in full.

- [ ] **Step 4: Commit**

```bash
git add docs/RUN-THIS-SQL-social-automation.md supabase/migrations/ROLLBACK-social-automation.md
git commit -m "docs(social): paste-ready SQL and rollback for the social tables

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 3: Choosing the day's three candidates

**Files:**
- Create: `ozzo-site/src/lib/social-candidates.ts`
- Create: `ozzo-site/src/lib/social-candidates.test.ts`

**Interfaces:**
- Consumes: `pickNext(bank, history)`, `nextForLine(bank, history, line)` and `PublishedRecord` from `./social-rotation`; `SocialTopic` from `./social-schema`.
- Produces: `pickCandidates(bank: SocialTopic[], history: PublishedRecord[]): SocialTopic[]` — one to three topics, slot order, never empty unless the bank is spent. Task 4 calls it.

- [ ] **Step 1: Write the failing test**

Create `ozzo-site/src/lib/social-candidates.test.ts`:

```ts
import { describe, expect, it } from "vitest";

import { pickCandidates } from "./social-candidates";
import type { PublishedRecord } from "./social-rotation";
import type { SocialTopic } from "./social-schema";

/** A topic with only the fields the picker reads. */
function topic(id: string, line: SocialTopic["line"], sourceScript = "B1"): SocialTopic {
  return {
    id,
    line,
    template: "question-card",
    sourceScript,
    headline: "h",
    subhead: "s",
    data: {},
    expect: {},
    caption: { lead: "l", body: "b", cta: "c", link: "/" },
    hashtags: { linkedin: [], facebook: [], instagram: [] },
    altText: "a",
  };
}

describe("pickCandidates", () => {
  it("returns three candidates, all from the same product line", () => {
    const bank = [
      topic("sfa-1", "SFA"),
      topic("sfa-2", "SFA"),
      topic("sfa-3", "SFA"),
      topic("crm-1", "CRM"),
    ];

    const out = pickCandidates(bank, []);

    expect(out.map((t) => t.id)).toEqual(["sfa-1", "sfa-2", "sfa-3"]);
  });

  it("never offers a topic that has already been published", () => {
    const bank = [topic("sfa-1", "SFA"), topic("sfa-2", "SFA"), topic("sfa-3", "SFA")];
    const history: PublishedRecord[] = [
      { topicId: "sfa-2", line: "SFA", sourceScript: "B1", date: "2026-12-01" },
    ];

    const out = pickCandidates(bank, history);

    expect(out.map((t) => t.id)).not.toContain("sfa-2");
  });

  it("returns fewer than three when the line is nearly spent", () => {
    // Only one SFA topic left. The day still ships — one candidate, no
    // alternates — and the page tells him there is nothing else for this line.
    const bank = [topic("sfa-1", "SFA"), topic("crm-1", "CRM"), topic("crm-2", "CRM")];
    const history: PublishedRecord[] = [];

    const out = pickCandidates(bank, history);

    expect(out).toHaveLength(1);
    expect(out[0].id).toBe("sfa-1");
  });

  it("returns nothing when the whole bank is spent", () => {
    const bank = [topic("sfa-1", "SFA")];
    const history: PublishedRecord[] = [
      { topicId: "sfa-1", line: "SFA", sourceScript: "B1", date: "2026-12-01" },
    ];

    expect(pickCandidates(bank, history)).toEqual([]);
  });

  it("never returns the same topic twice", () => {
    const bank = [topic("sfa-1", "SFA"), topic("sfa-2", "SFA"), topic("sfa-3", "SFA")];

    const ids = pickCandidates(bank, []).map((t) => t.id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it("honours the rotation rules for slot 0", () => {
    // Two CRM days running, so rule 3 blocks a third. Slot 0 must not be CRM,
    // and the alternates follow slot 0's line rather than reintroducing it.
    const bank = [topic("crm-1", "CRM"), topic("sfa-1", "SFA"), topic("sfa-2", "SFA")];
    const history: PublishedRecord[] = [
      { topicId: "crm-a", line: "CRM", sourceScript: "B1", date: "2026-12-02" },
      { topicId: "crm-b", line: "CRM", sourceScript: "B2", date: "2026-12-01" },
    ];

    const out = pickCandidates(bank, history);

    expect(out[0].line).toBe("SFA");
    expect(out.every((t) => t.line === "SFA")).toBe(true);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd /c/Wacrm/ozzo-site
npx vitest run src/lib/social-candidates.test.ts
```

Expected: FAIL — `Failed to resolve import "./social-candidates"`.

- [ ] **Step 3: Write the implementation**

Create `ozzo-site/src/lib/social-candidates.ts`:

```ts
import { nextForLine, pickNext, type PublishedRecord } from "./social-rotation";
import type { SocialTopic } from "./social-schema";

/**
 * How many pictures the daily job draws. Slot 0 is the pick; 1 and 2 sit
 * behind "Show me another".
 *
 * Three, not one, because the review page cannot render. The renderer needs
 * Playwright and Chromium and lives in this repo; the review page is a
 * separate Next.js app on a separate Vercel project, where a serverless
 * function cannot drive a browser. So the alternates are drawn up front, at a
 * cost of about twenty seconds of a free CI minute each.
 */
export const CANDIDATES_PER_DAY = 3;

/**
 * Today's candidates, in slot order.
 *
 * Slot 0 obeys the full rotation (never repeat, force an A-series post every
 * fortnight, no third consecutive day on one product line). Slots 1 and 2 are
 * the next unused topics of SLOT 0'S OWN LINE — "Show me another" means
 * another way of saying the same thing, not a different product. That is what
 * makes the button safe to press: it cannot quietly undo rule 3.
 *
 * Returns fewer than three when the line is nearly spent, and an empty array
 * when the bank is spent. Both are real states the page must show rather than
 * errors: an imperfect rotation beats a silent day, and a spent bank is a
 * message to the founder, not a crash.
 */
export function pickCandidates(
  bank: SocialTopic[],
  history: PublishedRecord[],
): SocialTopic[] {
  const first = pickNext(bank, history);
  if (!first) return [];

  const out = [first];

  // Each alternate is chosen as if the ones before it were already used, so
  // the same topic can never occupy two slots.
  const asUsed = (chosen: SocialTopic[]): PublishedRecord[] => [
    ...history,
    ...chosen.map((t) => ({
      topicId: t.id,
      line: t.line,
      sourceScript: t.sourceScript,
      date: "9999-12-31", // far future: present for "used", invisible to the date rules
    })),
  ];

  while (out.length < CANDIDATES_PER_DAY) {
    const alt = nextForLine(bank, asUsed(out), first.line);
    if (!alt) break;
    out.push(alt);
  }

  return out;
}
```

- [ ] **Step 4: Run the tests and watch them pass**

```bash
npx vitest run src/lib/social-candidates.test.ts
```

Expected: 6 passing.

- [ ] **Step 5: Commit**

```bash
git add src/lib/social-candidates.ts src/lib/social-candidates.test.ts
git commit -m "feat(social): pick three candidates a day, all from one line

Slot 0 obeys the rotation; the alternates behind 'Show me another' are the
next unused topics of slot 0's own line, so the button cannot undo the
no-third-consecutive-line rule.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 4: The daily job

**Files:**
- Create: `ozzo-site/scripts/social/daily.ts`
- Create: `ozzo-site/scripts/social/daily.test.ts`
- Modify: `ozzo-site/package.json` (scripts)

**Interfaces:**
- Consumes: `pickCandidates` from Task 3; `socialTopics` from `../../src/lib/social-topics`; `buildCaption` from `../../src/lib/social-caption`; `renderTopic`, `outputName` from `./render`.
- Produces: `istDate(now: Date): string`, `storagePath(date: string, topicId: string): string`, `buildRow(topic, slot, date): SocialPostRow`, and `main()`. Task 5's workflow calls `main()` through `npm run social:daily`.

- [ ] **Step 1: Write the failing test**

Create `ozzo-site/scripts/social/daily.test.ts`. Only the pure seams are tested — the Supabase calls and the browser are exercised by running the job for real in Task 5's step 4.

```ts
import { describe, expect, it } from "vitest";

import { buildRow, istDate, storagePath } from "./daily";
import { socialTopics } from "../../src/lib/social-topics";

describe("istDate", () => {
  it("is the IST date, not the UTC one", () => {
    // 22:30 UTC on the 23rd is 04:00 IST on the 24th. A job that stamped the
    // UTC date would file the post under yesterday.
    expect(istDate(new Date("2026-12-23T22:30:00Z"))).toBe("2026-12-24");
  });

  it("is still yesterday's IST date just before 18:30 UTC", () => {
    expect(istDate(new Date("2026-12-23T18:29:00Z"))).toBe("2026-12-23");
  });

  it("matches UTC at the job's own run time", () => {
    // The cron fires at 02:30 UTC = 08:00 IST, same calendar day.
    expect(istDate(new Date("2026-12-24T02:30:00Z"))).toBe("2026-12-24");
  });
});

describe("storagePath", () => {
  it("puts the day's images in a folder of their own", () => {
    expect(storagePath("2026-12-24", "stock-shown-live")).toBe(
      "2026-12-24/stock-shown-live.jpg",
    );
  });
});

describe("buildRow", () => {
  const topic = socialTopics[0];

  it("carries a caption for each platform", () => {
    const row = buildRow(topic, 0, "2026-12-24");

    expect(row.caption_li).toContain("ozzo.co.in");
    expect(row.caption_fb).toContain("utm_source=facebook");
    expect(row.caption_ig.length).toBeGreaterThan(0);
  });

  it("starts pending, at the slot it was given", () => {
    const row = buildRow(topic, 2, "2026-12-24");

    expect(row.status).toBe("pending");
    expect(row.slot).toBe(2);
    expect(row.scheduled_for).toBe("2026-12-24");
  });

  it("points at the image this job will upload", () => {
    const row = buildRow(topic, 0, "2026-12-24");

    expect(row.image_path).toBe(storagePath("2026-12-24", topic.id));
  });

  it("copies the alt text, which is free indexed text", () => {
    const row = buildRow(topic, 0, "2026-12-24");

    expect(row.alt_text).toBe(topic.altText);
    expect(row.alt_text.length).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run scripts/social/daily.test.ts
```

Expected: FAIL — `Failed to resolve import "./daily"`.

- [ ] **Step 3: Write the job**

Create `ozzo-site/scripts/social/daily.ts`:

```ts
// ============================================================
// The daily job. Runs at 08:00 IST from .github/workflows/daily-social.yml.
//
// Draws three pictures, uploads them to a private bucket, and writes three
// `pending` rows. It publishes nothing: the founder approves on the Partner
// Portal, and Phase 3 does the posting.
//
// Idempotent on purpose. The unique index on (scheduled_for, slot) means a second
// run the same day cannot duplicate, and this job checks first and exits
// quietly rather than erroring — a re-run after a CI hiccup is routine.
// ============================================================

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { buildCaption } from "../../src/lib/social-caption";
import { pickCandidates } from "../../src/lib/social-candidates";
import type { SocialTopic } from "../../src/lib/social-schema";
import { socialTopics } from "../../src/lib/social-topics";
import type { PublishedRecord } from "../../src/lib/social-rotation";
import { outputName, renderTopic } from "./render";

const BUCKET = "social-posts";
const TEMPLATE_DIR = join(__dirname, "templates");

export type SocialPostRow = {
  scheduled_for: string;
  slot: number;
  topic_id: string;
  line: string;
  template: string;
  image_path: string;
  caption_li: string;
  caption_fb: string;
  caption_ig: string;
  alt_text: string;
  status: "pending";
};

/**
 * The IST calendar date for an instant.
 *
 * GitHub Actions runs in UTC and OZZO's day is Indian Standard Time, which is
 * UTC+5:30 with no daylight saving. Shifting by 5.5 hours and reading the UTC
 * date of the result is correct and needs no timezone database. Stamping the
 * UTC date instead would file every post made between 18:30 and 00:00 IST
 * under the previous day.
 */
export function istDate(now: Date): string {
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

/** Where the day's image sits inside the private bucket. */
export function storagePath(date: string, topicId: string): string {
  return `${date}/${topicId}.jpg`;
}

/** The row this job inserts. Pure — no I/O, so the tests can read it. */
export function buildRow(topic: SocialTopic, slot: number, date: string): SocialPostRow {
  return {
    scheduled_for: date,
    slot,
    topic_id: topic.id,
    line: topic.line,
    template: topic.template,
    image_path: storagePath(date, topic.id),
    caption_li: buildCaption(topic, "linkedin"),
    caption_fb: buildCaption(topic, "facebook"),
    caption_ig: buildCaption(topic, "instagram"),
    alt_text: topic.altText,
    status: "pending",
  };
}

/**
 * Every topic already spent, read from the posts table.
 *
 * A SKIPPED candidate counts as spent. He looked at it and said no, so
 * offering it again tomorrow would waste the one decision this whole system
 * asks of him. A candidate that was merely an unchosen ALTERNATE does not
 * count: he never ruled on it, so it may lead another day.
 */
async function readHistory(db: SupabaseClient): Promise<PublishedRecord[]> {
  const { data, error } = await db
    .from("social_posts")
    .select("topic_id, line, scheduled_for, status")
    .in("status", ["approved", "published", "skipped"])
    .order("scheduled_for", { ascending: false });

  if (error) throw new Error(`could not read post history: ${error.message}`);

  const byId = new Map(socialTopics.map((t) => [t.id, t]));

  return (data ?? []).map((r) => ({
    topicId: r.topic_id as string,
    line: r.line as PublishedRecord["line"],
    // The A-series rule reads sourceScript, which lives in the bank, not the
    // database. A topic retired from the bank keeps its row but stops voting.
    sourceScript: byId.get(r.topic_id as string)?.sourceScript ?? "",
    date: r.scheduled_for as string,
  }));
}

function client(): SupabaseClient {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  // Named here, not aliased: unlike Vercel, I choose these secret names
  // myself, so the mismatch that broke every service-role route on
  // app.ozzo.co.in for five days cannot happen. Fail loudly if either is
  // missing — a job that runs green and posts nothing is worse than a red one.
  if (!url) throw new Error("SUPABASE_URL is not set");
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set");

  return createClient(url, key, { auth: { persistSession: false } });
}

/**
 * A spent bank is not a crash. Spec §7 gives it its own exit code so the
 * workflow can open ONE "queue is empty" issue instead of a failure every
 * morning, and so a genuine break still reads as a break.
 */
export const EXIT_BANK_SPENT = 2;

export async function main(argv: string[] = []): Promise<number> {
  // Renders and prints the exact captions that would post, writing nothing.
  // The only way to see tomorrow's post without committing to it.
  const dryRun = argv.includes("--dry-run");

  const db = client();
  const date = istDate(new Date());

  const { data: already, error: existsError } = await db
    .from("social_posts")
    .select("id")
    .eq("scheduled_for", date)
    .limit(1);

  if (existsError) throw new Error(`could not check today: ${existsError.message}`);
  if (already && already.length > 0 && !dryRun) {
    console.log(`${date}: already drawn, nothing to do`);
    return 0;
  }

  const history = await readHistory(db);
  const candidates = pickCandidates(socialTopics, history);

  if (candidates.length === 0) {
    // Not an error. The bank is editorial content and it runs out; the founder
    // writes more. Exit 0 so the workflow does not cry wolf every morning.
    console.log(`${date}: the topic bank is spent — no post today`);
    return EXIT_BANK_SPENT;
  }

  const outDir = mkdtempSync(join(tmpdir(), "ozzo-social-"));
  const rows: SocialPostRow[] = [];

  for (const [slot, topic] of candidates.entries()) {
    // renderTopic throws if the picture contradicts its own headline, or if
    // anything overflows the frame. A failed assertion must stop the day
    // rather than upload a broken image: a wrong picture is worse than none.
    await renderTopic(topic, { date, outDir, templateDir: TEMPLATE_DIR });

    const bytes = readFileSync(join(outDir, outputName(topic, date)));
    const path = storagePath(date, topic.id);

    if (dryRun) {
      console.log(`--- slot ${slot}: ${topic.id} (${topic.line}) ---`);
      console.log(buildCaption(topic, "linkedin"));
      console.log(`[image ${bytes.length} bytes at ${join(outDir, outputName(topic, date))}]`);
      continue;
    }

    const { error } = await db.storage
      .from(BUCKET)
      .upload(path, bytes, { contentType: "image/jpeg", upsert: true });

    if (error) throw new Error(`upload failed for ${path}: ${error.message}`);

    rows.push(buildRow(topic, slot, date));
    console.log(`${date}: slot ${slot} — ${topic.id} (${topic.line})`);
  }

  if (dryRun) {
    console.log(`${date}: dry run — nothing uploaded, nothing written`);
    return 0;
  }

  // One insert, so a failure half way leaves no partial day for the review
  // page to show.
  const { error } = await db.from("social_posts").insert(rows);
  if (error) throw new Error(`insert failed: ${error.message}`);

  console.log(`${date}: ${rows.length} candidate(s) ready for review`);
  return 0;
}

if (require.main === module) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
```

Add to `ozzo-site/package.json` scripts, beside the existing `social:check` and `social:sheet`:

```json
    "social:daily": "tsx scripts/social/daily.ts",
    "social:daily:dry": "tsx scripts/social/daily.ts --dry-run",
```

- [ ] **Step 4: Run the tests and watch them pass**

```bash
npx vitest run scripts/social/daily.test.ts
```

Expected: 8 passing.

- [ ] **Step 5: Check the whole suite and the types**

```bash
npx vitest run && npx tsc --noEmit
```

Expected: all tests pass (103 from Phase 1, plus 14 new), and `tsc` exits 0. If `tsc` complains that `@supabase/supabase-js` has no types, install it: `npm install @supabase/supabase-js@^2.60.0`. Do not chain these with `&&` and read only the last line — a failing typecheck has slipped through a green test run in this repo before.

- [ ] **Step 6: Commit**

```bash
git add scripts/social/daily.ts scripts/social/daily.test.ts package.json package-lock.json
git commit -m "feat(social): the daily job — draw three, upload, queue for review

Stamps the IST date, not the UTC one. Idempotent: a second run the same day
exits quietly. A spent bank and a failed render are different outcomes — the
first exits 0 with a message, the second fails the job rather than uploading
a picture that contradicts its own headline.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 5: The 08:00 IST schedule

**Files:**
- Create: `ozzo-site/.github/workflows/daily-social.yml`

**Interfaces:**
- Consumes: `npm run social:daily` from Task 4.
- Produces: a `workflow_dispatch` entry point, so the job can be run by hand from the GitHub website — which matters, because the founder can click a button on a web page but cannot use a terminal.

- [ ] **Step 1: Write the workflow**

Create `ozzo-site/.github/workflows/daily-social.yml`. Follow the shape of `weekly-blog.yml`, but with the cron live — unlike that one, this job calls no paid API.

```yaml
# The daily OZZO social post.
#
# Draws three pictures, uploads them, and queues them for approval on
# partner.ozzo.co.in/social. Publishes nothing.
#
# Free: Actions minutes on a private repo are free to 2,000/month and this
# uses about 90 (three Chromium renders a day, ~3 minutes a run).
name: Daily social post

on:
  schedule:
    # 02:30 UTC = 08:00 IST. Chosen so the post is waiting when he opens his
    # phone, not written while he is reviewing it. GitHub's scheduler can run
    # a cron late under load; the job is idempotent, so a late or doubled run
    # is harmless.
    - cron: "30 2 * * *"
  # So he can press a button on the website instead of waiting for tomorrow.
  workflow_dispatch:

# Never two at once: both would read the same empty day and race on the
# unique index.
concurrency:
  group: daily-social
  cancel-in-progress: false

permissions:
  contents: read
  # So a failed morning tells him, instead of failing quietly in a tab he
  # never opens. Spec §7.
  issues: write

jobs:
  draw:
    runs-on: ubuntu-latest
    timeout-minutes: 15

    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: "20"
          cache: npm

      - run: npm ci

      # Chromium only. The renderer uses no other engine, and pulling three
      # browsers would triple the install for nothing.
      - run: npx playwright install --with-deps chromium

      # Fail before drawing anything if the bank is unsound — a missing glyph
      # or a broken link is cheaper to catch here than in a published post.
      - run: npm run social:check

      - name: Draw today's post
        id: draw
        env:
          SUPABASE_URL: ${{ secrets.SUPABASE_URL }}
          SUPABASE_SERVICE_ROLE_KEY: ${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}
        run: |
          set +e
          npm run social:daily
          code=$?
          echo "code=$code" >> "$GITHUB_OUTPUT"
          # 2 means the topic bank is spent. That is a message, not a fault:
          # let the step pass and open an issue below. Any other non-zero is a
          # real break and must stay red.
          if [ "$code" = "2" ]; then exit 0; fi
          exit $code

      - name: Say the topic queue is empty
        if: steps.draw.outputs.code == '2'
        uses: actions/github-script@v7
        with:
          script: |
            const title = "Social topic queue is empty";
            // Once, not every morning. Spec §7 is explicit about this: a daily
            // duplicate is how a real warning gets ignored.
            const open = await github.rest.issues.listForRepo({
              ...context.repo,
              state: "open",
              per_page: 100,
            });
            if (open.data.some((i) => i.title === title)) return;
            await github.rest.issues.create({
              ...context.repo,
              title,
              body:
                "Every topic in `src/lib/social-topics.ts` has been posted or " +
                "skipped, so no post will go out until more are written. " +
                "Nothing is broken.",
            });

      - name: Say it broke
        if: failure()
        uses: actions/github-script@v7
        with:
          script: |
            const day = new Date().toISOString().slice(0, 10);
            await github.rest.issues.create({
              ...context.repo,
              title: `Daily social post failed — ${day}`,
              body:
                "The 08:00 IST job did not finish. Most likely a renderer " +
                "assertion: the picture contradicted its own headline, or " +
                "something overflowed the frame.\n\n" +
                `Log: ${context.serverUrl}/${context.repo.owner}/` +
                `${context.repo.repo}/actions/runs/${context.runId}`,
            });
```

- [ ] **Step 2: Commit and push**

```bash
cd /c/Wacrm/ozzo-site
git add .github/workflows/daily-social.yml
git commit -m "ci(social): draw the daily post at 08:00 IST

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
git push origin main
```

- [ ] **Step 3: Add the two secrets — founder-only**

**This step is the founder's, and Claude must not be sent the key.** Claude drives the pages; the founder pastes the value. Written as numbered steps naming the exact page and button:

1. Open **https://supabase.com/dashboard**, click the Mumbai project, then **Project Settings** → **API keys**.
2. Find **service_role**. Click the eye icon to reveal it, then copy it. *(This key can read and write everything. Do not paste it into a chat, including this one.)*
3. Open **https://github.com/sumitvegad07-alt/ozzo-website/settings/secrets/actions**.
4. Click **New repository secret**. Name: `SUPABASE_URL`. Value: `https://ltigfpywdbfilsagtpyd.supabase.co`. Click **Add secret**.
5. Click **New repository secret** again. Name: `SUPABASE_SERVICE_ROLE_KEY`. Value: the key you copied in step 2. Click **Add secret**.
6. You should now see both names in the list. GitHub never shows the values again, which is correct.

Then say "done".

- [ ] **Step 4: Run it once by hand and verify the real output**

Only after Task 2's SQL is applied and step 3's secrets exist. Claude drives this in the browser:

1. Open **https://github.com/sumitvegad07-alt/ozzo-website/actions/workflows/daily-social.yml**.
2. Click **Run workflow** → **Run workflow**.
3. Wait for the green tick, then open the run and read the `social:daily` step.

Expected in the log: three lines reading `slot 0 — <id> (<LINE>)`, `slot 1 …`, `slot 2 …`, then `3 candidate(s) ready for review`.

Then verify the data rather than trusting the log: in the Supabase dashboard, **Table Editor** → `social_posts` shows three rows for today with `status = pending`, and **Storage** → `social-posts` → today's folder holds three `.jpg` files. Open one and confirm it is a real 1080×1350 OZZO post, not a blank frame.

If the step fails with `SUPABASE_URL is not set`, step 3 was done on the wrong repository — `ozzo-website` is the one with the renderer, not `ozzo-partner`.

---

### Task 6: The Social page in the Partner Portal

**Files:**
- Create: `ozzo-partner/lib/social/post.ts`
- Create: `ozzo-partner/lib/social/post.test.ts`
- Create: `ozzo-partner/app/(portal)/social/layout.tsx`
- Create: `ozzo-partner/app/(portal)/social/page.tsx`
- Create: `ozzo-partner/app/(portal)/social/loading.tsx`
- Create: `ozzo-partner/app/(portal)/social/social-review.tsx`
- Modify: `ozzo-partner/lib/nav.ts`

**Interfaces:**
- Consumes: `requireFounder()` from `@/lib/auth/founder`; `serviceClient()` from `@/lib/auth/partner-service`; the `social_posts` columns from Task 1.
- Produces: `SocialPost`, `SocialStatus`, `groupByDay(rows): SocialDay[]` where `SocialDay = { date: string; candidates: SocialPost[]; decided: SocialPost | null }`. Task 7's route consumes `SocialStatus`.

- [ ] **Step 1: Write the failing test**

Create `ozzo-partner/lib/social/post.test.ts`:

```ts
import { describe, expect, it } from "vitest";

import { groupByDay, isDecided, type SocialPost } from "./post";

function post(overrides: Partial<SocialPost> = {}): SocialPost {
  return {
    id: "1",
    scheduled_for: "2026-12-24",
    slot: 0,
    topic_id: "t",
    line: "SFA",
    template: "question-card",
    image_path: "2026-12-24/t.jpg",
    caption_li: "li",
    caption_fb: "fb",
    caption_ig: "ig",
    alt_text: "a",
    status: "pending",
    decided_at: null,
    published_at: null,
    fb_status: "pending",
    li_status: "pending",
    ig_status: "off",
    fb_permalink: null,
    li_permalink: null,
    ig_permalink: null,
    last_error: null,
    created_at: "2026-12-24T02:30:00Z",
    ...overrides,
  };
}

describe("groupByDay", () => {
  it("puts a day's candidates together, in slot order", () => {
    const rows = [
      post({ id: "b", slot: 2 }),
      post({ id: "a", slot: 0 }),
      post({ id: "c", slot: 1 }),
    ];

    const [day] = groupByDay(rows);

    expect(day.date).toBe("2026-12-24");
    expect(day.candidates.map((c) => c.id)).toEqual(["a", "c", "b"]);
  });

  it("lists the newest day first", () => {
    const rows = [
      post({ id: "old", scheduled_for: "2026-12-20" }),
      post({ id: "new", scheduled_for: "2026-12-24" }),
    ];

    expect(groupByDay(rows).map((d) => d.date)).toEqual(["2026-12-24", "2026-12-20"]);
  });

  it("names the decided candidate when there is one", () => {
    const rows = [
      post({ id: "a", slot: 0, status: "pending" }),
      post({ id: "b", slot: 1, status: "approved" }),
    ];

    expect(groupByDay(rows)[0].decided?.id).toBe("b");
  });

  it("leaves decided null while the day is still pending", () => {
    expect(groupByDay([post()])[0].decided).toBeNull();
  });

  it("treats a published post as decided", () => {
    const rows = [post({ id: "a", status: "published" })];

    expect(groupByDay(rows)[0].decided?.id).toBe("a");
  });

  it("does NOT treat a skipped candidate as the day's decision", () => {
    // Skipping one alternate is not a decision about the day. If it were, the
    // page would stop offering him the other two.
    const rows = [
      post({ id: "a", slot: 0, status: "skipped" }),
      post({ id: "b", slot: 1, status: "pending" }),
    ];

    expect(groupByDay(rows)[0].decided).toBeNull();
  });
});

describe("isDecided", () => {
  it("is true only for approved and published", () => {
    expect(isDecided("approved")).toBe(true);
    expect(isDecided("published")).toBe(true);
    expect(isDecided("pending")).toBe(false);
    expect(isDecided("skipped")).toBe(false);
    expect(isDecided("failed")).toBe(false);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd /c/Wacrm/ozzo-partner
npx vitest run lib/social/post.test.ts
```

Expected: FAIL — `Failed to resolve import "./post"`.

- [ ] **Step 3: Write the types and the grouping**

Create `ozzo-partner/lib/social/post.ts`:

```ts
// ============================================================
// One candidate post, as the database holds it.
//
// This type is a COPY of a shape defined in another repository's migration,
// and that is deliberate: ozzo-site and ozzo-partner share no code. The thing
// that stops the two copies drifting is the CHECK constraint on
// social_posts.status, which makes a wrong value fail at the database rather
// than render as an unrecognised state. Do not soften this union to `string`.
// ============================================================

export const SOCIAL_STATUSES = [
  "pending",
  "approved",
  "skipped",
  "published",
  "failed",
] as const;

export type SocialStatus = (typeof SOCIAL_STATUSES)[number];

/** Per platform. 'off' means not configured — Instagram, for now. */
export const PLATFORM_STATUSES = ["pending", "sent", "failed", "off"] as const;

export type PlatformStatus = (typeof PLATFORM_STATUSES)[number];

export type SocialPost = {
  id: string;
  scheduled_for: string;
  slot: number;
  topic_id: string;
  line: string;
  template: string;
  image_path: string;
  caption_li: string;
  caption_fb: string;
  caption_ig: string;
  alt_text: string;
  status: SocialStatus;
  decided_at: string | null;
  published_at: string | null;
  fb_status: PlatformStatus;
  li_status: PlatformStatus;
  ig_status: PlatformStatus;
  fb_permalink: string | null;
  li_permalink: string | null;
  ig_permalink: string | null;
  last_error: string | null;
  created_at: string;
};

export type SocialDay = {
  date: string;
  candidates: SocialPost[];
  /** The one he chose, or null while the day is still open. */
  decided: SocialPost | null;
};

/**
 * Has this day been settled?
 *
 * Skipping a candidate is NOT settling the day — he can skip the first
 * picture and approve the second. Only approved and published close a day,
 * which is exactly what the partial unique index enforces in the database.
 */
export function isDecided(status: SocialStatus): boolean {
  return status === "approved" || status === "published";
}

/** Rows into days, newest first, candidates in slot order. */
export function groupByDay(rows: SocialPost[]): SocialDay[] {
  const days = new Map<string, SocialPost[]>();

  for (const row of rows) {
    const list = days.get(row.scheduled_for);
    if (list) list.push(row);
    else days.set(row.scheduled_for, [row]);
  }

  return [...days.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, candidates]) => {
      const sorted = [...candidates].sort((a, b) => a.slot - b.slot);
      return {
        date,
        candidates: sorted,
        decided: sorted.find((c) => isDecided(c.status)) ?? null,
      };
    });
}
```

- [ ] **Step 4: Run the tests and watch them pass**

```bash
npx vitest run lib/social/post.test.ts
```

Expected: 7 passing.

- [ ] **Step 5: Write the gate, the page and its loading boundary**

Create `ozzo-partner/app/(portal)/social/layout.tsx`:

```tsx
// ============================================================
// Daily social posts. Founder only — the gate is here, once.
//
// Founder only and NOT a right in the roles grid. This screen decides what
// goes out on OZZO's own Facebook Page and LinkedIn, and the table behind it
// sits next to social_tokens, which holds the access tokens for both. The
// Partner Portal is multi-partner: a right would put a tickbox in the roles
// grid that somebody could tick, and that tick would hand a salesperson
// OZZO's publishing accounts. Same reasoning as the accounting screens.
// ============================================================

import { requireFounder } from "@/lib/auth/founder";

export const dynamic = "force-dynamic";

export default async function SocialLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireFounder();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Social</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Today&apos;s post, drawn at 8am. Approve it, skip it, or look at the
          alternates.
        </p>
      </div>
      {children}
    </div>
  );
}
```

Create `ozzo-partner/app/(portal)/social/loading.tsx`:

```tsx
// Without this, the first click on Social does nothing and the second works —
// the bug that was traced across 26 screens to missing loading boundaries.
import { PageLoader } from "@/components/shared";

export default function Loading() {
  return <PageLoader />;
}
```

Create `ozzo-partner/app/(portal)/social/page.tsx`:

```tsx
import { serviceClient } from "@/lib/auth/partner-service";
import { groupByDay, type SocialPost } from "@/lib/social/post";
import SocialReview from "./social-review";

export const dynamic = "force-dynamic";

/** How long a review image URL stays valid. Long enough to read the page. */
const SIGNED_URL_SECONDS = 60 * 60;

/** The gate lives in layout.tsx, which Next runs before this. */
export default async function SocialPage() {
  const admin = serviceClient();

  // ALWAYS ordered. PostgREST returns rows in whatever order the plan
  // produced otherwise, so today's post can land anywhere in the list and
  // look like the job never ran.
  const { data, error } = await admin
    .from("social_posts")
    .select("*")
    .order("scheduled_for", { ascending: false })
    .order("slot", { ascending: true })
    .range(0, 299);

  if (error) {
    // Almost always one thing: the migration has not been pasted into
    // Supabase yet. Say so plainly rather than showing a stack trace.
    return (
      <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-6">
        <p className="font-medium">The social posts table is not there yet.</p>
        <p className="text-sm text-muted-foreground mt-2">
          The database step is still pending. Open{" "}
          <code>docs/RUN-THIS-SQL-social-automation.md</code> and follow it, then
          reload this page.
        </p>
        <p className="text-xs text-muted-foreground mt-3">{error.message}</p>
      </div>
    );
  }

  const rows = (data ?? []) as SocialPost[];
  const days = groupByDay(rows);

  // The bucket is private, so every image needs a signed URL. One batch call
  // rather than one per row: 300 round trips to Mumbai is how a page that
  // renders in 200ms starts taking nine seconds.
  const paths = rows.map((r) => r.image_path);
  const signed = new Map<string, string>();

  if (paths.length > 0) {
    const { data: urls } = await admin.storage
      .from("social-posts")
      .createSignedUrls(paths, SIGNED_URL_SECONDS);

    for (const u of urls ?? []) {
      if (u.signedUrl && u.path) signed.set(u.path, u.signedUrl);
    }
  }

  return (
    <SocialReview
      days={days}
      imageUrls={Object.fromEntries(signed)}
    />
  );
}
```

- [ ] **Step 6: Write the review component**

Create `ozzo-partner/app/(portal)/social/social-review.tsx`. "Show me another" is local state over the candidates already on the page — there is nothing to fetch and nothing to render.

```tsx
"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared";
import { isDecided, type SocialDay } from "@/lib/social/post";

type Props = {
  days: SocialDay[];
  imageUrls: Record<string, string>;
};

export default function SocialReview({ days, imageUrls }: Props) {
  const router = useRouter();
  const [shown, setShown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  if (days.length === 0) {
    return (
      <EmptyState
        title="No posts yet"
        description="The first one is drawn at 8am tomorrow. You can draw one now from the Actions page on GitHub if you would rather not wait."
      />
    );
  }

  const [today, ...history] = days;
  const candidate = today.candidates[shown] ?? today.candidates[0];
  const settled = today.decided;

  async function decide(status: "approved" | "skipped") {
    setBusy(true);
    setProblem(null);

    const res = await fetch("/api/social/decide", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: candidate.id, status }),
    });

    setBusy(false);

    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setProblem(body.error ?? "That did not save. Try again.");
      return;
    }

    router.refresh();
  }

  return (
    <div className="space-y-8">
      <section className="rounded-lg border p-5 space-y-4">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="font-semibold">{today.date}</h2>
          <span className="text-sm text-muted-foreground">
            {settled
              ? `Approved — ${settled.topic_id}`
              : `Option ${shown + 1} of ${today.candidates.length} · ${candidate.line}`}
          </span>
        </div>

        {/* A plain img, not next/image: the src is a signed URL that expires,
            so there is nothing for the optimiser to cache usefully. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={imageUrls[(settled ?? candidate).image_path] ?? ""}
          alt={(settled ?? candidate).alt_text}
          width={1080}
          height={1350}
          className="w-full max-w-sm rounded-md border"
        />

        {!settled && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => decide("approved")} disabled={busy}>
              Approve
            </Button>
            <Button
              variant="outline"
              onClick={() => decide("skipped")}
              disabled={busy}
            >
              Skip
            </Button>
            <Button
              variant="ghost"
              disabled={busy || today.candidates.length < 2}
              onClick={() => setShown((i) => (i + 1) % today.candidates.length)}
            >
              {today.candidates.length < 2
                ? "Nothing else ready for this line today"
                : "Show me another"}
            </Button>
          </div>
        )}

        {problem && <p className="text-sm text-destructive">{problem}</p>}

        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">
            Captions
          </summary>
          <div className="mt-3 space-y-3">
            {(
              [
                ["LinkedIn", (settled ?? candidate).caption_li],
                ["Facebook", (settled ?? candidate).caption_fb],
                ["Instagram", (settled ?? candidate).caption_ig],
              ] as const
            ).map(([name, text]) => (
              <div key={name}>
                <p className="font-medium">{name}</p>
                <pre className="whitespace-pre-wrap font-sans text-muted-foreground">
                  {text}
                </pre>
              </div>
            ))}
          </div>
        </details>
      </section>

      {history.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">Earlier</h2>
          <ul className="divide-y rounded-lg border">
            {history.map((day) => (
              <li key={day.date} className="flex justify-between gap-4 px-4 py-3 text-sm">
                <span>{day.date}</span>
                <span className="text-muted-foreground">
                  {day.decided
                    ? `${day.decided.topic_id} — ${
                        isDecided(day.decided.status) ? day.decided.status : ""
                      }`
                    : "not decided"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
```

- [ ] **Step 7: Flip the nav item on, in this same commit**

In `ozzo-partner/lib/nav.ts`, add `Megaphone` to the lucide-react import, then add the item beside Accounting — the other founder-only screen:

```ts
  {
    href: "/social",
    label: "Social",
    icon: Megaphone,
    // Founder only, like Accounting: this screen decides what goes out on
    // OZZO's own accounts, and a right in the grid is a tickbox somebody
    // could tick. See app/(portal)/social/layout.tsx.
    founderOnly: true,
    built: true,
    phase: 6,
  },
```

`built: true` goes in **this** commit, not a later one. `lib/nav.test.ts` walks `app/(portal)` and fails if a built item has no `page.tsx`, and `visibleNav()` hides an item that is not built — so a flag left false ships a working screen nobody can reach, and a flag flipped early ships a dead menu item. Eleven of those reached production on 2026-11-20.

- [ ] **Step 8: Run everything**

```bash
npx vitest run && npx tsc --noEmit && npm run build
```

Expected: all tests pass, including `lib/nav.test.ts` finding `app/(portal)/social/page.tsx`. `tsc` exits 0. The build succeeds. Run these as three separate commands and read each result — a `&&` chain let a failing typecheck through in `ozzo-site` earlier in this project.

- [ ] **Step 9: Commit**

```bash
git add lib/social app/\(portal\)/social lib/nav.ts
git commit -m "feat(social): the daily review screen, founder only

Shows today's candidates with signed image URLs from the private bucket.
'Show me another' pages through candidates already rendered — the portal
cannot run Playwright, so the alternates are drawn by the daily job.

Founder-gated in a layout, not by a right: a right would put a tickbox in the
roles grid in front of OZZO's own publishing accounts.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 7: Approve and Skip

**Files:**
- Create: `ozzo-partner/app/api/social/decide/route.ts`
- Create: `ozzo-partner/app/api/social/decide/route-shape.test.ts`

**Interfaces:**
- Consumes: `requireFounder()`; `serviceClient()`; `SocialStatus` from `@/lib/social/post`.
- Produces: `POST /api/social/decide` taking `{ id: string, status: "approved" | "skipped" }`. Task 6's component already calls it.

**On `visibleRow()`:** every other write route in this portal calls `visibleRow(table, id, columns)` first, because a right is not a row — `edit_leads` means "may edit leads", never "may edit THAT lead". This route is the one place that genuinely does not need it, and the reason must be written down rather than assumed: `visibleRow` re-reads the row on the caller's own RLS-scoped session to find out which rows they may touch, and `social_posts` has **no policies**, so that read returns nothing for everybody including the founder. There is no row-scope question to answer here: the table is not partitioned by owner, team or partner. The gate is `requireFounder()`, and the only caller who passes it is the one person these rows belong to. Do not "fix" this by adding a policy so `visibleRow` can be used — that would be widening the table's access to make a guard fit.

- [ ] **Step 1: Write the failing test**

Create `ozzo-partner/app/api/social/decide/route-shape.test.ts`, following `app/api/employees/route-shape.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const source = readFileSync(join(__dirname, "route.ts"), "utf8");

describe("POST /api/social/decide", () => {
  it("gates on the founder before it builds a service client", () => {
    // The service-role key turns RLS off, so this ordering IS the security.
    const gate = source.indexOf("requireFounder()");
    const client = source.indexOf("serviceClient()");

    expect(gate).toBeGreaterThan(-1);
    expect(client).toBeGreaterThan(-1);
    expect(gate).toBeLessThan(client);
  });

  it("accepts only approved and skipped", () => {
    // Phase 2 publishes nothing. A route that would take "published" from the
    // browser lets a stray request claim a post went out when it did not.
    expect(source).toContain('"approved"');
    expect(source).toContain('"skipped"');
    expect(source).not.toContain('"published"');
  });

  it("writes only the three decision columns", () => {
    // An update built from the request body would let the caller rewrite the
    // caption or repoint image_path — the column-scope hole that a BEFORE
    // UPDATE trigger had to close on partner_task_assignees.
    expect(source).not.toMatch(/\.update\(\s*(body|payload|parsed)\b/);
  });

  it("records WHEN the decision was taken", () => {
    expect(source).toContain("decided_at");
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run app/api/social/decide/route-shape.test.ts
```

Expected: FAIL — `ENOENT: no such file or directory … route.ts`.

- [ ] **Step 3: Write the route**

Create `ozzo-partner/app/api/social/decide/route.ts`:

```ts
// ============================================================
// Approve or skip one candidate.
//
// Why there is no visibleRow() call here, unlike every other write route in
// this portal: visibleRow re-reads the row on the CALLER'S OWN RLS-scoped
// session to discover which rows they may touch. social_posts has no policies
// at all, so that read returns nothing for everybody, the founder included.
// There is also no row-scope question to answer — the table is not divided by
// owner, team or partner; it is OZZO's own queue. requireFounder() is the
// whole gate, and the only caller who passes it owns every row.
//
// Do NOT add a policy so that visibleRow can be used here. That would widen a
// table holding OZZO's publishing queue in order to make a guard fit.
// ============================================================

import { NextResponse } from "next/server";

import { requireFounder } from "@/lib/auth/founder";
import { serviceClient } from "@/lib/auth/partner-service";

/** Only the two a human may choose. 'published' is Phase 3's to write. */
const DECIDABLE = ["approved", "skipped"] as const;
type Decision = (typeof DECIDABLE)[number];

function isDecision(value: unknown): value is Decision {
  return typeof value === "string" && (DECIDABLE as readonly string[]).includes(value);
}

export async function POST(request: Request) {
  await requireFounder();

  const body = (await request.json().catch(() => null)) as
    | { id?: unknown; status?: unknown }
    | null;

  if (!body || typeof body.id !== "string" || !isDecision(body.status)) {
    return NextResponse.json(
      { error: "Send an id and a status of approved or skipped." },
      { status: 400 },
    );
  }

  const admin = serviceClient();

  // Three named columns, never the request body. An update spread from the
  // body would let a caller rewrite the caption or repoint image_path at
  // another day's picture — the same column-scope hole that needed a BEFORE
  // UPDATE trigger on partner_task_assignees.
  const { data, error } = await admin
    .from("social_posts")
    .update({ status: body.status, decided_at: new Date().toISOString() })
    .eq("id", body.id)
    // Only an undecided candidate may be decided. Without this, a double tap
    // could flip an approved post to skipped after Phase 3 had posted it.
    .eq("status", "pending")
    .select("id")
    .maybeSingle();

  if (error) {
    // 23505 is the partial unique index: a post for this day is already
    // approved. That is the guard working, so say what happened rather than
    // reporting a server error.
    if (error.code === "23505") {
      return NextResponse.json(
        { error: "A post for this day is already approved." },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  if (!data) {
    return NextResponse.json(
      { error: "That post has already been decided." },
      { status: 409 },
    );
  }

  return NextResponse.json({ ok: true, id: data.id });
}
```

- [ ] **Step 4: Run the tests and watch them pass**

```bash
npx vitest run app/api/social/decide/route-shape.test.ts
```

Expected: 4 passing.

- [ ] **Step 5: Run everything**

```bash
npx vitest run
npx tsc --noEmit
npm run build
```

Expected: all three clean. Read each separately.

- [ ] **Step 6: Commit and push both repos**

```bash
cd /c/Wacrm/ozzo-partner
git add app/api/social/decide
git commit -m "feat(social): approve or skip a candidate

Three named columns, never the request body. Only a pending candidate may be
decided, and the day's partial unique index is reported as a conflict rather
than a server error.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
git push origin main
```

```bash
cd /c/Wacrm/ozzo-site
git push origin main
```

```bash
cd /c/Wacrm/wacrm-web
git push origin main
```

---

### Task 8: See it work on live data

**Files:** none. This task writes no code; it is the one that decides whether Phase 2 is actually done.

The working agreement says "tests pass" and "I opened it and it worked" are different claims. Everything above is the first. This is the second.

**Prerequisites:** Task 2's SQL applied (the founder says "done"), Task 5 step 3's secrets added, and Task 5 step 4's manual run green with three rows in the table.

- [ ] **Step 1: Confirm the deploy actually succeeded**

A pushed change that is not live usually means a failed build, not a broken hook. Open the Vercel dashboard, project **ozzo-partner**, and confirm the newest deployment for `main` is **Ready**. If it failed, read the build log before theorising.

- [ ] **Step 2: Open the page as the founder**

Claude drives the browser; the founder is already signed in to partner.ozzo.co.in in his Chrome.

1. Open **https://partner.ozzo.co.in** and confirm the sidebar now shows **Social**.
2. Click it.

Expected: today's post rendered as a real picture — not a broken image icon, which would mean the signed URL or the bucket name is wrong. The header reads `Option 1 of 3`.

- [ ] **Step 3: Exercise the three buttons**

1. Click **Show me another**. The picture changes and the header reads `Option 2 of 3`. Click it twice more and it returns to Option 1.
2. Click **Captions**. Three captions appear. Confirm each link carries `utm_source=`, the LinkedIn one has 3–5 hashtags and the Facebook one 5–8.
3. Click **Approve**. The buttons disappear and the header reads `Approved — <topic-id>`.
4. Reload. It still reads Approved — the decision is in the database, not in React state.

- [ ] **Step 4: Prove the guard bites on live data**

In the Supabase dashboard, **SQL Editor**, run:

```sql
-- IST, not current_date: the server's current_date is UTC, which is still
-- yesterday until 05:30 IST — the very trap this migration's own comment
-- warns about.
update public.social_posts set status = 'approved'
 where scheduled_for = (now() at time zone 'Asia/Kolkata')::date
   and status = 'pending';
```

Expected: `duplicate key value violates unique constraint "social_posts_one_decided_per_day"`. That error is the day's guard working. If it succeeds instead, the partial unique index did not apply and Phase 3 would post twice — stop and fix it before going further.

- [ ] **Step 5: Prove a salesperson cannot reach it**

The outstanding item from Phase 1 is that role gating has never been seen from a non-admin account, and this screen is the one where that matters most.

1. In the portal, create an employee on the **Sales Executive** role, or use one that exists.
2. Sign in as them in a private window.
3. Confirm **Social** does not appear in the sidebar.
4. Type **https://partner.ozzo.co.in/social** directly. It must return 404, not a login redirect and not the page.
5. From that session, open the browser console and run:

```js
await fetch("/api/social/decide", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ id: "00000000-0000-0000-0000-000000000000", status: "approved" }),
}).then((r) => r.status);
```

Expected: `404`. A `400` would mean the route parsed the body before checking who was asking, and a `200` would mean there is no gate at all.

- [ ] **Step 6: Report honestly**

Tell the founder, in plain English: what is live, with the commit hashes for all three repos; that nothing posts to Facebook or LinkedIn yet and why; and what Phase 3 adds. Name anything that was not checked, including the storage bucket's privacy if step 4 of Task 2's paste file was not confirmed.

---

## What Phase 3 will need, recorded here so it is not rediscovered

- **Facebook Page:** a long-lived Page token via `/{page-id}/photos`. Free, no app review.
- **LinkedIn personal profile:** `w_member_social`, self-serve, **token expires every 60 days** — hence the Reconnect button and `social_tokens.expires_at`.
- **LinkedIn company page:** needs the Community Management API — a registered legal entity, an access form, and a screencast of the OAuth flow. One source reports LinkedIn is not accepting access requests. So the company page stays **generate-and-paste**: the review page should grow a Copy caption button, not a publish button.
- **Instagram:** Business or Creator account linked to the Facebook Page, and Meta cURLs the image from a **public URL** — so an approved post's JPEG must be copied to `ozzo-site/public/social/` at publish time. There is no OZZO Instagram account yet.
- **Where the publisher runs:** a second GitHub Actions job, not a Vercel route. It needs the tokens, retries, and a place to write `last_error`, and a cron is the only free scheduler available since the founder's PC is not always on.
