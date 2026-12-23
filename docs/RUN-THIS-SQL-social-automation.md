# Run this SQL — daily social posts

One block. Open Supabase → **SQL Editor** → paste everything between the lines
at the bottom → **Run**. It is safe to run twice.

## What you get after running it

| Part | What changes |
|---|---|
| **1** | A new table **social_posts**. Every morning at 8am it will hold three OZZO posts for you to look at — the picture, the caption for each site, and whether you approved it. |
| **2** | A new table **social_tokens**. Empty for now. Later it holds the connection to your Facebook Page and your LinkedIn. |
| **3** | A private folder called **social-posts** where the pictures are kept. |

**Nothing posts anywhere.** Approving a post only records that you approved it.
Facebook and LinkedIn are not connected yet, and will not be until you create
those apps yourself and press Connect. That is a later step.

## Is it safe?

Yes. It only adds new things. It changes nothing you already have and deletes
nothing.

- No customer and no tenant can see these two tables. Nor can your own sales
  staff — not even somebody with every right ticked. I tested that: a staff
  member holding the full Super Admin role reads **zero rows**. Only the server
  itself can read them, and only on a page that checks it is you.
- I ran the whole database test suite after writing it: **1023 checks passed,
  none failed**, and nothing else in OZZO changed behaviour.
- I also pasted it twice on a throwaway database to be sure a double paste
  cannot hurt you.

**Until you run this, the new Social page will show an error.** Nothing else in
OZZO is affected.

## Steps

1. Open **https://supabase.com/dashboard** and sign in.
2. Click your project — the Mumbai one, **ltigfpywdbfilsagtpyd**.
3. In the left menu, click **SQL Editor**.
4. Click **New query**.
5. Copy **everything** in the grey box below and paste it into the box.
6. Click **Run** (bottom right).
7. You should see **Success. No rows returned**.

If you see a red error message instead, copy it and send it to me.

Running it twice does no harm — that was checked on a throwaway database, and
every statement in it is written to skip work already done. But send me the
error before you retry, because the error itself tells me what went wrong.

---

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
-- Plan:   docs/superpowers/plans/2026-12-23-ozzo-social-phase-2.md
-- Tests:  supabase/tests/99_social_automation.sql (section S)
--
-- ── The five questions ──
-- 1. Second FK between these tables? No. social_posts has no foreign key at
--    all; it names a topic by its kebab-case id, which lives in ozzo-site's
--    TypeScript bank, not in this database.
-- 2. Does a touched column appear in a .select() string? No — both tables are
--    new. Grepped both repos for "social_posts" and "social_tokens": nothing.
-- 3. New trigger/policy/constraint on a written table? New tables only, and
--    every constraint below has a scenario in section S.
-- 4. Can an existing row fail the new rule? There are no existing rows.
-- 5. What happens to a tenant who has not configured this? Nothing. These are
--    OZZO's own marketing rows, not tenant data. No tenant reads them, no
--    tenant screen queries them, and no customer-facing path touches them.
-- ============================================================

-- ------------------------------------------------------------
-- 1. The candidates
-- ------------------------------------------------------------

create table if not exists public.social_posts (
  id uuid primary key default gen_random_uuid(),

  -- The IST date this post is FOR. The job runs in UTC and converts; see
  -- ozzo-site/scripts/social/daily.ts. Never default this to current_date —
  -- that is the UTC date, which is still yesterday for the first 5.5 hours of
  -- every Indian day.
  scheduled_for date not null,

  -- 0 is the pick, 1 and 2 are the alternates behind "Show me another".
  slot smallint not null check (slot >= 0 and slot <= 4),

  -- The topic's kebab-case id from ozzo-site/src/lib/social-topics.ts. Text,
  -- not a foreign key: the bank is editorial content in a repo, and a topic
  -- that is later edited or retired must not orphan the post it produced.
  topic_id text not null,
  line text not null check (line in ('CRM', 'SFA', 'DMS', 'WFA', 'FSM')),
  template text not null,

  -- Path inside the PRIVATE 'social-posts' bucket, e.g. 2026-12-24/x.jpg.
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
  -- Shipped now although Phase 2 writes none of them, for the same reason
  -- social_tokens is: one hand-paste instead of two.
  --
  -- 'off' is a real state, not a missing one. Instagram is 'off' because no
  -- OZZO Instagram account exists; without it every row would look like a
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
-- twice: partial, so any number of rows may sit at 'pending' or 'skipped', but
-- only one may ever reach 'approved' or 'published'.
create unique index if not exists social_posts_one_decided_per_day
  on public.social_posts (scheduled_for)
  where status in ('approved', 'published');

-- A topic cannot go out twice, ever — not even months apart. NOT the same
-- guard as the one above: that stops two posts on one day, this stops the same
-- post on two days. Partial, so the topic may sit in as many pending or
-- skipped candidate slots as the rotation likes.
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
-- Built now though nothing reads it until Phase 3. The founder pastes SQL by
-- hand into the dashboard and cannot use a terminal, so a second paste a
-- fortnight from now is a scheduling risk, not a keystroke. One paste.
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

  -- The Facebook Page id, or the LinkedIn member URN. Which account this token
  -- actually posts to, so a reconnect to the wrong page is visible.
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
-- The guarantee is "no policies", NOT "no rights": section S proves that a
-- partner holding the wildcard {"all": true} role still reads zero rows.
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
-- watch for a jump in. The harness cannot check a bucket at all, so S12
-- records NOT CHECKED and privacy is confirmed on production by hand.
--
-- Private, not public. These are unreleased creative: a post the founder has
-- not approved, and may skip, should not sit on a guessable public URL. The
-- review page serves them through short-lived signed URLs instead.
--
-- Phase 3 note: Instagram's publishing API cURLs the image from a PUBLIC url,
-- so when an Instagram account exists, an approved post's image gets copied to
-- ozzo-site/public/social/ at publish time. Facebook and LinkedIn both accept
-- the bytes directly and need no public copy.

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

---

## After you run it

### 1. Check the tables are there

1. In the left menu, click **Table Editor**.
2. You should now see **social_posts** and **social_tokens** in the list.
3. Both will be empty. That is correct — the first posts arrive tomorrow
   morning at 8am.

### 2. Check the picture folder is PRIVATE

This one matters, and it is the one thing I could not test myself. A plain
test database has no file storage, so my tests record it as **not checked**
rather than pretending it passed. Please look:

1. In the left menu, click **Storage**.
2. You should see a bucket called **social-posts**.
3. Next to the name it must say **Private**.

**If it says Public, stop and tell me.** A post you have not approved yet — and
might reject — should not be sitting on a public web address where anyone could
find it.

Then just say "done" and I will carry on with the next step.
