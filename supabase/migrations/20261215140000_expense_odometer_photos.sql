-- ════════════════════════════════════════════════════════════════════════════
-- A per-km travel claim needs TWO odometer photos, not one.
--
-- Founder, 2026-12-15:
--
--   "Mobile app me jab bhi odometer se travel expense add karte he tabhi waha
--    pe starting km and ending km bharna padta he, lekin photo add karne ka
--    sirf ek hi option he — jabki actually starting km photo aur ending km
--    photo, do option aane chahiye."
--
-- He is right, and the product already agrees with him everywhere else:
-- `tracking_sessions` has carried `odometer_in_photo_url` AND
-- `odometer_out_photo_url` since migration 062, because a punch-in/punch-out
-- pair proves the day's distance with two pictures of the dial. The MANUAL
-- claim — the one a rep files when the day was not GPS-tracked — asks for
-- both readings and then offers a single generic "Proof Image". One photo
-- cannot evidence two readings, so the approver is being asked to take the
-- larger of the two numbers on trust, which is the one number worth faking.
--
-- Two nullable TEXT columns, matching the names and the storage bucket the
-- punch flow already uses (`odometer_photos`, public since migration 065).
--
-- Five questions, per docs/engineering/WORKING-AGREEMENT.md:
--
--  1. Second FK between these tables? No FK at all — two nullable TEXT
--     columns on `expenses`, no reference to any other table.
--  2. Does a touched column appear in a `.select()` string? They are new, so
--     no existing select can name them. `expenses` is read with explicit
--     column lists AND with `*` in places; a new nullable column is additive
--     to both. Grepped both repos for `odometer_` — the only other hits are
--     `tracking_sessions.odometer_in_*` / `odometer_out_*`, which are
--     different columns on a different table and are not touched.
--  3. New trigger / policy / constraint on a written table? None. The
--     existing `expenses` RLS policies cover the new columns automatically —
--     a policy grants a ROW, not a column list.
--  4. Can an existing row fail the new rule? No. Nullable, no default, no
--     check. Every expense already filed keeps NULL in both, which renders
--     as "no photo" exactly as it does today.
--  5. A tenant who has not configured this feature? Nothing to configure.
--     A tenant with no per-km expense type never sees either field, and a
--     rep whose claim is linked to a tracked session still sees the
--     session's own two photos, unchanged.
--
-- Re-runnable: IF NOT EXISTS.
-- ════════════════════════════════════════════════════════════════════════════

ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS odometer_start_photo_url TEXT,
  ADD COLUMN IF NOT EXISTS odometer_end_photo_url   TEXT;

COMMENT ON COLUMN public.expenses.odometer_start_photo_url IS
  'Photo of the odometer at the START reading, for a manual per-km travel claim. Mirrors tracking_sessions.odometer_in_photo_url, which covers the GPS-tracked case.';
COMMENT ON COLUMN public.expenses.odometer_end_photo_url IS
  'Photo of the odometer at the END reading, for a manual per-km travel claim. Mirrors tracking_sessions.odometer_out_photo_url.';
