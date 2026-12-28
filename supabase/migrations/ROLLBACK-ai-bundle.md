# Rollback: AI Bundle

Undoes `20261227180000_ai_bundle.sql`.

## If you only want it to stop

Do not drop anything. Switch it off in Super Admin > AI Bundle, or for every company at once:

```sql
update public.ai_bundle_accounts set enabled = false, updated_at = now() where enabled;
```

Nothing is lost. A photo being read at that moment still finishes. The next one is refused.

## Only the part of visits, activities, several expenses and leave

Undoes `20261228120000_ai_bundle_visit.sql`: run `20261227180000_ai_bundle.sql` again, then
`drop function if exists public.ai_bundle_credits_asked();`. The phones then go back to the visit,
activity, expense and leave screens without speaking. Entries that were made stay, and so does the wider check.

## The full rollback

It touches no existing table, so no other screen is affected. **What you lose:** which companies had
the bundle, their limits and packs, and the record of what the AI cost. Save those first. In the
Supabase SQL editor run these three one at a time, set the row limit to "No limit", and export each
result as CSV:

```sql
select * from public.ai_bundle_accounts;
```
```sql
select * from public.ai_bundle_packs;
```
```sql
select * from public.ai_bundle_usage order by created_at;
```

The web app can stay as it is: without these functions the bundle just looks switched off on the phone.
The Super Admin > AI Bundle page then says that its database part is missing. Run:

```sql
begin;
drop function if exists public.ai_bundle_credits_asked();
drop function if exists public.ai_bundle_admin_usage(date);
drop function if exists public.ai_bundle_finish(uuid, uuid, text, boolean, text, integer, integer, numeric, numeric, text);
drop function if exists public.ai_bundle_reserve(uuid, uuid, uuid, text, text);
drop function if exists public.ai_bundle_status();
drop function if exists public.ai_bundle_usage_json(bigint, bigint);
drop function if exists public.ai_bundle_figures(uuid, date);
drop function if exists public.ai_bundle_day(timestamptz);
drop function if exists public.ai_bundle_month(timestamptz);
drop table if exists public.ai_bundle_usage;
drop table if exists public.ai_bundle_packs;
drop table if exists public.ai_bundle_accounts;
commit;
```

Also take `99_ai_bundle` out of the list in `scripts/run-db-tests.sh`.
