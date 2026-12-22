# Check that the two SQL blocks actually worked

Paste this into Supabase (same place as last time) and press Run.
It changes nothing. It only reports back in plain words.

```sql
select
  case
    when exists (
      select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'handle_new_user'
        and pg_get_functiondef(p.oid) ilike '%interval ''7 days''%'
    ) then 'YES - new sign ups now get a 7 day trial'
    else  'NO  - still 10 days, that block did not run'
  end as "1. Trial length",
  case
    when exists (
      select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'device_register'
        and pg_get_functiondef(p.oid) like '%require_approval%'
    ) then 'YES - the New Phone Approval switch is connected'
    else  'NO  - the switch will not do anything yet'
  end as "2. New Phone Approval switch";
```

You should see two YES answers.
If either says NO, that block needs pasting again from
docs/RUN-THIS-SQL-trial-7-days-and-device-approval.md
