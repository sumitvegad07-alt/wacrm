# Run this SQL — the EXTEND TEMPORARY button

One block. Open Supabase → **SQL Editor** → paste everything between the lines
at the bottom → **Run**. It is safe to run twice.

## What this is

When a customer's subscription runs out, they now see a screen that says
**"Your account is expired"** with a **EXTEND TEMPORARY** button on it. They
press it, confirm their company name, phone number and email, hit Submit, and
get **7 more days**.

They can only do this **once**. After that they have to renew.

This SQL adds the one column and the one table that feature needs. The rest is
already live in the app.

## Until you run it

The app does not break. A customer who presses the button gets a clear message
asking them to contact you instead, and the Temporary extension box on the
company screen tells you to run this file.

## What you get after running it

| Part | What changes |
|---|---|
| **1** | One new column on `accounts` that holds the date a customer's extra time runs out. |
| **2** | A new table holding each request — company name, phone, email, who pressed it and when. This is your call-back list. |
| **3** | A rule that stops a customer taking a second extension in the same period. Without it the button is not a grace period, it is a free product. |
| **4** | Extra time joins the list of things **only OZZO** can change. A customer's own admin cannot extend themselves, the same way they cannot change their own plan. |

## What you see

**Admin → Registered Companies → click the company → Temporary extension.**

It shows you whether an extension is running, and underneath it lists every
request with the phone number and email they gave you — click to ring or mail
them. You can also set or clear the extension date yourself, as many times as
you like.

On the companies list, a customer on an extension reads **"Extended · 4 days
left"** instead of "Ended 3 days ago".

## One thing worth knowing

The customer's **status stays Expired** while they are on an extension, and
their expiry date is not moved. That is deliberate — your billing figures keep
counting them as unpaid, which is the truth, and when the 7 days run out they
simply lock again with nothing to undo.

A **Deactivated** account cannot be extended at all, by them or by you. Use
Deactivated for anyone who should stay out.

---

```sql
-- ============================================================
-- Temporary extension: the EXTEND TEMPORARY button on the expired screen.
--
-- The founder's design, 2026-12-23. An account whose subscription has run out
-- sees the locked screen; it carries a button. The customer's admin presses it,
-- confirms their company name, phone and email, and gets 7 more days — ONCE.
-- OZZO can also grant extra time from the superadmin company screen, any
-- number of times.
--
-- ── Why `extended_until` is a date and not a bump to subscription_expires_at ──
--
--   * The status and the expiry keep telling the truth. The account IS expired
--     and has NOT paid, so /admin/billing still counts it as expired — which is
--     the number the founder actually needs.
--   * The nightly expiry job needs no special case at all. It still moves a
--     lapsed account to `expired`, and the extension outlives that, because an
--     extension overrides the status rather than hiding behind it.
--   * When the 7 days run out the account simply locks again. Nothing has to be
--     undone and no remembered value has to be put back.
--
-- The rule that reads this column is `isLockedOut()` in
-- src/lib/billing/access.ts, and it is the only copy of it.
--
-- ── Why the request is a TABLE and not two more columns ──
--
-- The founder asked for the company name, contact number and admin email to be
-- collected. Those are not facts about the account — they are what somebody
-- typed while asking for more time, which is a lead he can act on and a record
-- he can audit. A row per request also makes "once per period" enforceable in
-- the database rather than only in the route that writes it.
-- ============================================================

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS extended_until timestamptz;

COMMENT ON COLUMN public.accounts.extended_until IS
  'Temporary access past the expiry date, granted by the customer''s own EXTEND TEMPORARY request or by OZZO. The status and subscription_expires_at are NOT changed. Read by isLockedOut() in src/lib/billing/access.ts.';

-- ── The record of who asked, and what they told us ──
CREATE TABLE IF NOT EXISTS public.subscription_extensions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,

  -- What they typed on the form. Kept as typed, NOT written back over the
  -- profile: a person correcting their number in order to be called back has
  -- not asked us to change their login details.
  company_name    text NOT NULL,
  contact_number  text NOT NULL,
  contact_email   text NOT NULL,

  -- Who pressed it, and what the account looked like at that moment. Stored so
  -- the founder can see the state he is being asked about without having to
  -- reconstruct it from the audit log.
  requested_by    uuid,
  requested_at    timestamptz NOT NULL DEFAULT now(),
  expires_before  timestamptz,
  status_before   text,
  extended_until  timestamptz NOT NULL,

  -- 'self' = the customer pressed the button. 'ozzo' = granted from the
  -- superadmin screen. Only 'self' counts towards the one-per-period limit.
  source          text NOT NULL DEFAULT 'self'
                  CHECK (source IN ('self', 'ozzo'))
);

CREATE INDEX IF NOT EXISTS subscription_extensions_account_idx
  ON public.subscription_extensions (account_id, requested_at DESC);

-- ONCE PER SUBSCRIPTION PERIOD, enforced here and not only in the route.
--
-- The period is identified by the expiry date in force when they asked. So a
-- second press while still expired is refused by the database, and the right
-- to ask comes back only when OZZO moves the expiry date — i.e. when the
-- customer has actually renewed. Without this the button is not a grace
-- period, it is a free product.
--
-- `expires_before` is nullable (an account with no expiry date cannot be
-- expired, so it cannot reach the button) and NULLS NOT DISTINCT would be
-- wrong for the 'ozzo' rows, so the index is partial on source = 'self'.
CREATE UNIQUE INDEX IF NOT EXISTS subscription_extensions_one_per_period
  ON public.subscription_extensions (account_id, expires_before)
  WHERE source = 'self';

ALTER TABLE public.subscription_extensions ENABLE ROW LEVEL SECURITY;

-- No policy grants INSERT. The route writes with the service-role key after
-- identifying the caller from their own session, the same "earned, not
-- supplied" pattern the rest of the admin surface uses. A tenant must not be
-- able to mint its own extension row, because the row is what the uniqueness
-- rule above is counting.
DROP POLICY IF EXISTS subscription_extensions_select_own ON public.subscription_extensions;
CREATE POLICY subscription_extensions_select_own
  ON public.subscription_extensions
  FOR SELECT
  USING (
    -- is_account_member() is the helper every other tenant-scoped policy on
    -- `accounts` uses (see 038_superadmin_and_billing.sql), so the scoping rule
    -- is the same one, not a second interpretation of it.
    public.is_account_member(account_id)
    OR public.is_superadmin()
  );

-- ── Fold extended_until into the commercial-columns guard ──
--
-- Extra time is as commercial as the plan: it is how long somebody keeps
-- working without paying. Leaving it unguarded would let any tenant admin
-- PATCH their own accounts row and extend themselves forever, since
-- accounts_update is a ROW policy and cannot restrict which columns change.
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
          OR NEW.extended_until          IS DISTINCT FROM OLD.extended_until) THEN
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
