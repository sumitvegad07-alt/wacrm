# Rollback — social automation

Undoes `20261224120000_social_automation.sql`.

## Read this first

Safe to run, with one real cost. These tables are OZZO's own marketing rows:
no tenant, no customer and no screen outside the Partner Portal's `/social`
page reads them, so dropping them breaks nothing a customer can see.

**What you lose by dropping `social_tokens`:** the Facebook Page token and the
LinkedIn member token. Both have to be reconnected by hand afterwards, and the
LinkedIn one needs the founder to sign in to LinkedIn again. If the aim is only
to stop posting, there is a cheaper way — see below.

**What you lose by dropping `social_posts`:** the record of which topics have
already gone out. The rotation reads that table to avoid repeating itself, so
after a drop the next run starts the bank from the beginning and re-posts
things. If any post has ever been published, export it first:

```sql
-- Run this and save the result as CSV from the Supabase editor.
select * from public.social_posts where status = 'published' order by scheduled_for;
```

## Cheaper than a rollback, if you only want it to stop

Nothing here needs dropping to switch the thing off:

- **Stop the daily draw** — in GitHub, open
  `.github/workflows/daily-social.yml` in `ozzo-website` and comment out the
  `schedule:` block, the way `weekly-blog.yml` already is. The tables stay, the
  posts stop being drawn.
- **Hide the screen** — set the `/social` item in `ozzo-partner/lib/nav.ts`
  back to `built: false`.

Both are reversible in a minute. The rollback below is not.

## The rollback

No dependency order to worry about: `social_posts` has no foreign keys, and the
two tables do not reference each other.

```sql
drop table if exists public.social_posts;
drop table if exists public.social_tokens;
```

## The bucket is deliberately left alone

```sql
-- NOT part of the rollback. Deleting the bucket deletes every rendered image,
-- including posts already published — whose permalinks on Facebook and
-- LinkedIn would then point at a picture OZZO no longer holds a copy of.
-- Empty it from the Storage screen if that is genuinely what you want.
--
-- delete from storage.buckets where id = 'social-posts';
```

## Also revert in code

The database is only half of it. Leave these and the tests pass while the live
screen 500s on a missing table:

1. `ozzo-partner/lib/nav.ts` — set the `/social` item to `built: false`.
2. `wacrm-web/scripts/run-db-tests.sh` — remove `99_social_automation` from the
   `for f in …` list, or every future run fails on a file whose tables are gone.
3. `wacrm-web/supabase/tests/99_social_automation.sql` — delete it.

Leaving step 2 undone is the one that wastes an afternoon: the suite reports a
broken scenario file and it reads like a new bug rather than a rollback nobody
finished.
