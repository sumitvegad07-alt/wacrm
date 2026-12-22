# Run this SQL — 7-day trial, and the New Phone Approval switch

One block. Open Supabase → **SQL Editor** → paste everything between the lines
at the bottom → **Run**. It is safe to run twice.

## What you get after running it

| Part | What changes |
|---|---|
| **1** | Every **new signup** from now on gets a **7-day** trial instead of 10 days. |
| **2** | Settings → Modules & Features gets a **New Phone Approval** switch. It is **ON** for every account, which is exactly what happens today, so nothing changes until you choose to turn it off. |

## About Part 1

This only affects accounts created **after** you run it. Trials already running
keep the date they were given. If you want to shorten a trial that is already
running, tell me the Customer ID and I will do that one separately — changing
them all at once would cut short people who signed up yesterday expecting ten
days.

The website Terms page has also been updated to say 7 days, and will say so as
soon as the site deploys.

**One thing I did not change, on purpose.** Your pricing page and FAQ also
mention a **paid** 10-day trial for ₹1,000 and a 30-day trial for ₹2,500. Those
are different things — a paid pilot, not the free signup — so I left them
alone. If you want those changed too, say so.

## About Part 2 — why the same phone kept asking for approval

You said the same login on the same phone keeps asking for approval. I checked
your live database before changing anything. Of the 141 phones on record only 3
were waiting for approval, and all 3 were genuinely different handsets. So the
rule itself was working.

The real problem is that a phone **forgets who it is**, and then arrives looking
like a brand new phone:

1. The app stored its own ID in ordinary app storage. Uninstalling the app, or
   "Clear data", wipes it.
2. On Android, the backup ID is tied to how the app is **signed**. So everybody
   who moved from the APK you sent them to the Play Store version got a brand
   new ID. I can see this in your data: the same handset model, the same
   employee, two different IDs on 16 and 22 December.
3. On iPhone, the backup ID is thrown away when the app is deleted. One iPhone
   16 in your account created **five** device records in 87 minutes, because it
   was reinstalled five times.

**Two fixes.** First, the app now also stores its ID in the phone's keychain,
which is much harder to lose — on iPhone it even survives the app being
deleted. That comes with the next APK and the next iPhone build.

Second, this SQL gives you a switch. If your team changes or reinstalls phones
often, you can turn New Phone Approval off and anyone with a correct username
and password gets straight in on any phone.

**A phone you have already rejected stays rejected even with the switch off.**
That is deliberate: turning the switch off is a convenience for new phones, not
a way to let a blocked phone back in.

---

```sql
-- ============================================================
-- PART 1 — new signups get a 7-day trial instead of 10 days.
-- ============================================================
do $$
declare
  v_src text;
  v_new text;
begin
  select pg_get_functiondef(p.oid) into v_src
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'handle_new_user'
   limit 1;

  if v_src is null then
    raise warning 'handle_new_user() not found - nothing changed.';
    return;
  end if;

  v_new := replace(replace(v_src, 'interval ''10 days''', 'interval ''7 days'''),
                                  'INTERVAL ''10 days''', 'INTERVAL ''7 days''');

  if v_new = v_src then
    raise warning 'No 10-day trial line found in handle_new_user() - nothing changed. It may already be 7 days.';
    return;
  end if;

  execute v_new;
  raise notice 'Trial length is now 7 days.';
end
$$;


-- ============================================================
-- PART 2 — New Phone Approval becomes an account setting.
--
-- The default is ON. The setting key does not exist for any account yet, and
-- a missing key is read as "approval required", so this changes nothing for
-- anybody until an admin turns the switch off in Settings.
-- ============================================================
create or replace function public.device_register(
  p_device_id text,
  p_device_name text default null,
  p_device_model text default null,
  p_os text default null,
  p_app_version text default null,
  p_hardware_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile uuid;
  v_account uuid;
  v_require_approval boolean;
  v_existing public.employee_devices;
  v_active_count int;
  v_status text;
  v_hw text := nullif(btrim(lower(coalesce(p_hardware_id, ''))), '');
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_device_id is null or btrim(p_device_id) = '' then
    raise exception 'device_id is required' using errcode = '23514';
  end if;

  select id, account_id into v_profile, v_account
    from public.profiles where user_id = v_uid limit 1;
  if v_profile is null then
    raise exception 'No profile for current user' using errcode = '42501';
  end if;

  -- 1. This exact install, already known.
  select * into v_existing
  from public.employee_devices
  where profile_id = v_profile and device_id = p_device_id
  limit 1;

  if found then
    update public.employee_devices
       set last_login = now(),
           device_name = coalesce(p_device_name, device_name),
           device_model = coalesce(p_device_model, device_model),
           os = coalesce(p_os, os),
           application_version = coalesce(p_app_version, application_version),
           hardware_id = coalesce(hardware_id, v_hw),
           updated_at = now()
     where id = v_existing.id;

    return jsonb_build_object(
      'status', v_existing.status, 'device_id', p_device_id, 'new', false, 'matched_by', 'device_id'
    );
  end if;

  -- 2. A different install of the app on a handset already decided about.
  if v_hw is not null then
    select * into v_existing
    from public.employee_devices
    where profile_id = v_profile and hardware_id = v_hw
    order by last_login desc nulls last, created_at desc
    limit 1;

    if found then
      update public.employee_devices
         set device_id = p_device_id,
             last_login = now(),
             device_name = coalesce(p_device_name, device_name),
             device_model = coalesce(p_device_model, device_model),
             os = coalesce(p_os, os),
             application_version = coalesce(p_app_version, application_version),
             updated_at = now()
       where id = v_existing.id;

      update public.employee_devices
         set status = 'inactive', updated_at = now()
       where profile_id = v_profile
         and hardware_id = v_hw
         and id <> v_existing.id
         and status <> 'inactive';

      return jsonb_build_object(
        'status', v_existing.status, 'device_id', p_device_id, 'new', false, 'matched_by', 'hardware_id'
      );
    end if;
  end if;

  -- 3. Genuinely new device. Whether it needs approval is the account's choice.
  --    Compared as text, never cast to boolean: a hand-edited settings value
  --    must be ignored, not break every login on the account.
  select case
           when lower(coalesce(a.settings -> 'device_settings' ->> 'require_approval', '')) = 'false'
             then false
           else true
         end
    into v_require_approval
    from public.accounts a
   where a.id = v_account;
  v_require_approval := coalesce(v_require_approval, true);

  if not v_require_approval then
    v_status := 'active';
  else
    select count(*) into v_active_count
    from public.employee_devices
    where profile_id = v_profile and status = 'active';

    v_status := case when v_active_count = 0 then 'active' else 'pending' end;
  end if;

  insert into public.employee_devices(
    profile_id, device_id, device_name, device_model, os, status, last_login,
    application_version, hardware_id
  ) values (
    v_profile, p_device_id, p_device_name, p_device_model, p_os, v_status, now(),
    p_app_version, v_hw
  );

  return jsonb_build_object(
    'status', v_status, 'device_id', p_device_id, 'new', true, 'matched_by', 'new'
  );
end;
$$;

revoke all on function public.device_register(text, text, text, text, text, text) from public;
grant execute on function public.device_register(text, text, text, text, text, text)
  to anon, authenticated, service_role;
```

---

## After you run it

1. Go to **Settings → Modules & Features**.
2. Press **Ctrl + Shift + R** to hard refresh.
3. Under **Sales Person Tracking** you will see **New Phone Approval**.
4. Leave it ON unless the approvals are getting in your way.

To test it: turn it OFF, then have somebody sign in on a second phone. They
should get in straight away with no "waiting for approval" screen.
