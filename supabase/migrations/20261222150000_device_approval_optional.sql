-- ============================================================================
-- Make "a new phone must be approved by an admin" an account setting.
--
-- Founder, 2026-12-22: "Same username id and password logins on the same
-- device second time it throws pending device approval request which is not
-- ideal. This process should happen only when the device changes."
--
-- WHAT WAS ACTUALLY WRONG, measured on production rather than guessed:
-- The matching rule is already correct. There are 141 device rows and only 3
-- pending, and every one of those 3 is a genuinely different handset. What
-- goes wrong is the IDENTITY, not the decision — a phone arrives looking new:
--
--   * The install id lives in AsyncStorage, which an uninstall or a "clear
--     data" wipes. Fixed separately in wacrm-mobile/lib/device-registration.ts,
--     which now keeps it in the OS keychain as well (on iOS that survives the
--     app being deleted).
--   * ANDROID_ID is scoped to the app's SIGNING KEY, so every rep who moved
--     from a sideloaded APK to the Play Store build got a brand-new
--     fingerprint. Visible in the data: the same handset model under the same
--     profile with two different fingerprints on 16 and 22 December.
--   * iOS identifierForVendor is re-minted when the last app from this vendor
--     is removed, so a plain reinstall looks like a new iPhone. Visible too:
--     one iPhone 16 produced FIVE rows with five fingerprints in 87 minutes.
--
-- Those causes can be reduced but not abolished from inside the app. So the
-- admin gets the switch: an account that finds the gate more trouble than it
-- is worth can turn it off, and an account that wants it keeps it.
--
-- DEFAULT IS ON. The key is absent for every existing tenant and absent means
-- "require approval", so nothing changes for anybody until an admin chooses.
--
-- THE FIVE QUESTIONS (docs/engineering/WORKING-AGREEMENT.md)
--  1. Second FK between two tables?        No DDL at all.
--  2. Touched column in a .select()?       accounts.settings is read, not
--                                          written, and gains an OPTIONAL key.
--                                          Nothing that reads settings today
--                                          enumerates its keys.
--  3. New trigger/policy/constraint?       No. One existing SECURITY DEFINER
--                                          function is replaced.
--  4. Can an existing row fail a new rule? No. No row is validated.
--  5. A tenant who has not configured it?  Nothing happens — the coalesce
--                                          below makes the absent key mean
--                                          exactly today's behaviour.
--
-- The signature is UNCHANGED (the same six arguments), so this is a true
-- replace and creates no overload. The 2026-09-29 note about adding an
-- argument creating a second candidate still applies to any FUTURE change.
-- ============================================================================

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
    -- Refresh metadata and last_login, and take the fingerprint if we did not
    -- have one. NEVER change status here: only an admin moves a device between
    -- statuses.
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

  -- 2. A different install of the app on a handset this employee already has a
  --    decision recorded for. Prefer the most recently used row if somehow more
  --    than one carries the fingerprint.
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

      -- Self-cleaning: any other row for this employee carrying the SAME
      -- fingerprint is a superseded install of the same phone. Only rows we can
      -- positively identify by fingerprint are touched.
      update public.employee_devices
         set status = 'inactive', updated_at = now()
       where profile_id = v_profile
         and hardware_id = v_hw
         and id <> v_existing.id
         and status <> 'inactive';

      -- The row's EXISTING status: a rejected phone stays rejected.
      return jsonb_build_object(
        'status', v_existing.status, 'device_id', p_device_id, 'new', false, 'matched_by', 'hardware_id'
      );
    end if;
  end if;

  -- 3. Genuinely new device.
  --
  --    Whether that needs an admin's blessing is now the ACCOUNT's choice.
  --    Absent key, absent settings, null account: approval is required, which
  --    is what every tenant has today. Only an explicit `false` turns it off,
  --    so a malformed value can never silently open the gate.
  --    Compared as TEXT and not cast to boolean. `'nonsense'::boolean` RAISES,
  --    which would make a hand-edited settings blob break every login on the
  --    account instead of merely being ignored. Only the exact word `false`
  --    opens the gate; anything else, including a missing row, means on.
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
    -- First device for this profile is trusted; any additional one must be
    -- approved by an admin.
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

-- `create or replace` keeps the existing grants, but state them anyway so this
-- file is correct when run against a database where the function is new.
revoke all on function public.device_register(text, text, text, text, text, text) from public;
grant execute on function public.device_register(text, text, text, text, text, text)
  to anon, authenticated, service_role;
