# Run this SQL — grace period for paid accounts

One block. Open Supabase → **SQL Editor** → paste everything between the lines
at the bottom → **Run**. It is safe to run twice.

## What this is

You asked for a 7-day grace period for paid customers only. This SQL adds the
four columns the grace period needs. The rest of it is already live in the app.

## Until you run it

The app does not break. Every account simply gets the standard **7 days** and
you cannot give one customer a different allowance. The grace box on the
company screen will tell you to run this if you try.

So there is no rush — but the box will not work until you do.

## What you get after running it

| Part | What changes |
|---|---|
| **1** | Four new columns on `accounts` to hold a per-customer grace allowance and the reason you gave for it. |
| **2** | A ceiling of 90 days, so a typo of 700 for 7 is refused instead of quietly becoming a free account. |
| **3** | The grace allowance joins the list of things **only OZZO** can change. A customer's own admin cannot extend their own grace, the same way they cannot change their own plan or seat count. |

## How the grace period works

**Paid customers only.** An account whose status is **Active** keeps working for
7 days after its expiry date. On day 8, nobody on that account can sign in.

**Trials get nothing.** An account on **Trialing** stops on its expiry date, with
no extra days. That is what you asked for.

**7 days is the standard, set in the app, not per customer.** On the company
screen the Days box is blank for almost everybody, and blank means "the
standard". Fill it in only when one customer needs something different — and
then the reason box becomes compulsory, which is what you asked for.

Put **0** in the box to give a customer no grace at all.

## Where the screen is

**Admin → Registered Companies → click the company → Grace period after expiry.**

It sits just under Subscription Expiry Date. It shows you, in a sentence, the
exact date that customer stops being able to sign in — worked out by the same
code the app locks on, so it cannot say one thing and do another.

## One thing to know

Turning this on means a customer who expired in the last 7 days gets back in.
That is the point of a grace period, but it is worth knowing before you run it:
if somebody is locked out today and you did not want them back, set their status
to **Deactivated** instead. Deactivated locks out immediately and grace never
applies to it.

---

```sql
-- ============================================================
-- A grace period for PAID accounts after their subscription date passes.
--
-- The founder's rule, 2026-12-23: an account that is Active gets 7 days past
-- its expiry before anybody is locked out. A TRIAL gets none — a trial that
-- has run out has run out.
--
-- Seven days is policy and lives in code (DEFAULT_PAID_GRACE_DAYS in
-- src/lib/billing/access.ts), so this column is an OVERRIDE and NULL means
-- "the standard". That matters: it keeps every account on the policy by
-- default, so changing the policy later is a one-line edit rather than an
-- UPDATE across the whole book. 0 means this account gets no grace at all.
--
-- `grace_reason` is required by the app whenever an override is set — the
-- founder asked for a reason to be recorded, and a different allowance with
-- no explanation is unreadable six months later.
--
-- ── Why these are GUARDED columns ──
--
-- Grace is commercial: it decides how long somebody keeps working without
-- paying. `20261107150000_accounts_commercial_columns_guard.sql` refuses
-- changes to the commercial columns from an end-user API role, and this adds
-- grace_days and grace_reason to that list. Putting grace in `accounts.settings`
-- instead would have been much easier and would have handed every tenant admin
-- the ability to extend their own.
-- ============================================================

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS grace_days    smallint,
  ADD COLUMN IF NOT EXISTS grace_reason  text,
  ADD COLUMN IF NOT EXISTS grace_set_at  timestamptz,
  ADD COLUMN IF NOT EXISTS grace_set_by  uuid;

COMMENT ON COLUMN public.accounts.grace_days IS
  'Days after subscription_expires_at before lockout, for a PAID (active) account. NULL = the standard 7. 0 = none. Trials never get grace.';
COMMENT ON COLUMN public.accounts.grace_reason IS
  'Why this account has a non-standard grace allowance. Required by the app when grace_days is set.';

-- 90 days is a ceiling, not a policy: an allowance measured in months is a
-- free account, and a typo of 700 for 7 should not become one silently.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'accounts_grace_days_check'
  ) THEN
    ALTER TABLE public.accounts
      ADD CONSTRAINT accounts_grace_days_check
      CHECK (grace_days IS NULL OR (grace_days >= 0 AND grace_days <= 90));
  END IF;
END $$;

-- ── Fold grace into the commercial-columns guard ──
--
-- Copied from 20261127120000 (the NEWEST definition), with grace_days and
-- grace_reason added to the "did anything commercial change" test. Everything
-- else is byte for byte what that migration wrote.
--
-- CAREFUL, and this is not hypothetical — it happened while writing this file.
-- The function has now been re-stated by FIVE migrations. Copying the ORIGINAL
-- 20261107150000 body, which is the one the comments point at, silently dropped
-- the custom_features checks that 20261127120000 had added, and the DB test
-- suite caught it as 13 failures: a tenant admin could grant themselves a
-- custom feature again. Before touching it next time, take the body from the
-- latest migration that defines it, never from the one that reads best:
--
--   grep -rln guard_account_commercial_columns supabase/migrations | sort | tail -1
CREATE OR REPLACE FUNCTION public.guard_account_commercial_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public
AS $$
DECLARE
  bad_key text;
BEGIN
  -- Cheapest test first: nothing commercial changed, nothing to guard. Keeps
  -- the role check and is_superadmin() off every ordinary tenant save (name,
  -- settings, module_settings).
  IF NOT (   NEW.subscription_plan       IS DISTINCT FROM OLD.subscription_plan
          OR NEW.subscription_status     IS DISTINCT FROM OLD.subscription_status
          OR NEW.subscription_expires_at IS DISTINCT FROM OLD.subscription_expires_at
          OR NEW.addon_lines             IS DISTINCT FROM OLD.addon_lines
          OR NEW.portal_seats_limit      IS DISTINCT FROM OLD.portal_seats_limit
          OR NEW.user_count              IS DISTINCT FROM OLD.user_count
          OR NEW.addons                  IS DISTINCT FROM OLD.addons
          OR NEW.custom_features         IS DISTINCT FROM OLD.custom_features
          OR NEW.grace_days              IS DISTINCT FROM OLD.grace_days
          OR NEW.grace_reason            IS DISTINCT FROM OLD.grace_reason) THEN
    RETURN NEW;
  END IF;

  -- Key shape, for EVERY writer including the service role and the SQL editor.
  -- A key is an identifier the code matches exactly; a stray space, capital or
  -- empty string grants nothing and is invisible on the screen, so it is
  -- refused at the door rather than stored and wondered about later.
  IF NEW.custom_features IS DISTINCT FROM OLD.custom_features
     AND NEW.custom_features IS NOT NULL THEN
    SELECT k INTO bad_key
      FROM unnest(NEW.custom_features) AS k
     WHERE k IS NULL OR k !~ '^[a-z][a-z0-9_]*$'
     LIMIT 1;
    IF bad_key IS NOT NULL OR array_position(NEW.custom_features, NULL) IS NOT NULL THEN
      RAISE EXCEPTION 'Not a custom feature key: %. Keys are lower_snake_case, from src/lib/plans/custom-features.ts.',
        coalesce(bad_key, '(null)')
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Not an end-user API role: service role, SQL editor, migrations, DBA.
  IF coalesce(current_setting('role', true), 'none') NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  -- A platform superadmin signed in with an ordinary user session.
  IF to_regprocedure('public.is_superadmin()') IS NOT NULL
     AND public.is_superadmin() THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Your plan, add-ons and login allowance are set by OZZO. Please contact us to change them.'
    USING ERRCODE = 'insufficient_privilege';
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_account_commercial_columns ON public.accounts;
CREATE TRIGGER trg_guard_account_commercial_columns
  BEFORE UPDATE ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.guard_account_commercial_columns();
```
