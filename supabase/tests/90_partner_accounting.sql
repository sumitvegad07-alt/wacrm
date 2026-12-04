-- ============================================================
-- 2026-12-04 — the money on an invoice is derived, not typed.
--
-- The rule under test: platform_invoices.amount_received, status and paid_at
-- are recomputed from the invoice's payments and its ISSUED credit notes, by
-- trigger, on every write to either table. Nothing else writes them.
--
-- Why this file exists at all: before today "Mark Part Paid" asked the founder
-- for a figure and wrote it straight to amount_received. The column and his
-- memory were two sources of truth and only one could be audited. Moving to a
-- derived column is only an improvement if the derivation is actually right in
-- every direction — including the ones nobody clicks: a deleted payment, a
-- payment moved between invoices, a credit note that settles a balance, a
-- cancelled invoice that must not come back to life.
--
-- Owns its own ids in the ee00…/ff00… range and creates no contacts, so it
-- collides with nothing in 70-89.
-- ============================================================
\set ON_ERROR_STOP on

\set OWNER '''ee000000-0000-0000-0000-0000000000a1'''
\set INV_A '''ff000000-0000-0000-0000-00000000a001'''
\set INV_B '''ff000000-0000-0000-0000-00000000a002'''
\set INV_C '''ff000000-0000-0000-0000-00000000a003'''
\set INV_D '''ff000000-0000-0000-0000-00000000a004'''
\set PAY_1 '''ff000000-0000-0000-0000-00000000b001'''
\set PAY_2 '''ff000000-0000-0000-0000-00000000b002'''
\set CN_1  '''ff000000-0000-0000-0000-00000000c001'''

RESET ROLE;

-- ── the fixture ─────────────────────────────────────────────
-- Four issued GST invoices of 10,000 each, in a financial year of their own so
-- the unique index on (series, fy, seq) cannot collide with anything.
INSERT INTO public.platform_invoices
  (id, invoice_no, series, fy, seq, invoice_date, client_name, gst_enabled,
   gst_type, gst_rate, subtotal, taxable_value, total, status)
VALUES
  (:INV_A, 'OZZO/99-00/001', 'gst', '99-00', 1, '2026-12-01', 'Test Party One',
   true, 'intrastate', 18, 10000, 10000, 10000, 'issued'),
  (:INV_B, 'OZZO/99-00/002', 'gst', '99-00', 2, '2026-12-01', 'Test Party One',
   true, 'intrastate', 18, 10000, 10000, 10000, 'issued'),
  (:INV_C, 'OZZO/99-00/003', 'gst', '99-00', 3, '2026-12-01', 'Test Party Two',
   true, 'intrastate', 18, 10000, 10000, 10000, 'issued'),
  (:INV_D, 'OZZO/99-00/004', 'gst', '99-00', 4, '2026-12-01', 'Test Party Two',
   true, 'intrastate', 18, 10000, 10000, 10000, 'cancelled')
ON CONFLICT (id) DO NOTHING;

SELECT qa('A0 the fixture invoices exist, so everything below measures something',
  (SELECT count(*) FROM public.platform_invoices
    WHERE id IN (:INV_A, :INV_B, :INV_C, :INV_D)) = 4);

SELECT qa('A1 an issued invoice starts with nothing received',
  (SELECT amount_received FROM public.platform_invoices WHERE id = :INV_A) = 0
  AND (SELECT status FROM public.platform_invoices WHERE id = :INV_A) = 'issued');


-- ── one part payment ────────────────────────────────────────
INSERT INTO public.platform_payments
  (id, receipt_no, fy, seq, payment_date, invoice_id, party_name, amount, mode)
VALUES (:PAY_1, 'RCP/99-00/001', '99-00', 1, '2026-12-02', :INV_A,
        'Test Party One', 4000, 'upi');

SELECT qa('A2 a part payment lands on the invoice without anybody typing a figure',
  (SELECT amount_received FROM public.platform_invoices WHERE id = :INV_A) = 4000);

SELECT qa('A3 and moves it to part_paid, with no payment date yet',
  (SELECT status FROM public.platform_invoices WHERE id = :INV_A) = 'part_paid'
  AND (SELECT paid_at FROM public.platform_invoices WHERE id = :INV_A) IS NULL);


-- ── the balance ─────────────────────────────────────────────
INSERT INTO public.platform_payments
  (id, receipt_no, fy, seq, payment_date, invoice_id, party_name, amount, mode)
VALUES (:PAY_2, 'RCP/99-00/002', '99-00', 2, '2026-12-05', :INV_A,
        'Test Party One', 6000, 'bank');

SELECT qa('A4 the balance settles it',
  (SELECT amount_received FROM public.platform_invoices WHERE id = :INV_A) = 10000
  AND (SELECT status FROM public.platform_invoices WHERE id = :INV_A) = 'paid');

SELECT qa('A5 paid_at is the date of the LAST payment, not today',
  -- Recording a January payment in March must date the settlement January.
  (SELECT paid_at FROM public.platform_invoices WHERE id = :INV_A) = DATE '2026-12-05');


-- ── a payment deleted ───────────────────────────────────────
DELETE FROM public.platform_payments WHERE id = :PAY_2;

SELECT qa('A6 deleting a payment puts the invoice back to part_paid',
  (SELECT amount_received FROM public.platform_invoices WHERE id = :INV_A) = 4000
  AND (SELECT status FROM public.platform_invoices WHERE id = :INV_A) = 'part_paid');

SELECT qa('A7 and clears the payment date, which a plain sum would have left behind',
  (SELECT paid_at FROM public.platform_invoices WHERE id = :INV_A) IS NULL);


-- ── a payment moved to another invoice ──────────────────────
UPDATE public.platform_payments SET invoice_id = :INV_B WHERE id = :PAY_1;

SELECT qa('A8 the invoice it LEFT is recomputed too, not just the one it joined',
  -- The one that bites: syncing only NEW.invoice_id leaves the old invoice
  -- showing money it no longer has.
  (SELECT amount_received FROM public.platform_invoices WHERE id = :INV_A) = 0
  AND (SELECT status FROM public.platform_invoices WHERE id = :INV_A) = 'issued');

SELECT qa('A9 and the one it joined now holds it',
  (SELECT amount_received FROM public.platform_invoices WHERE id = :INV_B) = 4000
  AND (SELECT status FROM public.platform_invoices WHERE id = :INV_B) = 'part_paid');


-- ── a credit note settles a balance ─────────────────────────
INSERT INTO public.platform_credit_notes
  (id, credit_note_no, series, fy, seq, note_date, invoice_id, party_name,
   gst_enabled, gst_type, gst_rate, subtotal, total, status)
VALUES (:CN_1, 'CN/99-00/001', 'gst', '99-00', 1, '2026-12-06', :INV_B,
        'Test Party One', true, 'intrastate', 18, 6000, 6000, 'draft');

SELECT qa('B1 a DRAFT credit note changes nothing — nobody has seen it',
  (SELECT status FROM public.platform_invoices WHERE id = :INV_B) = 'part_paid');

UPDATE public.platform_credit_notes SET status = 'issued' WHERE id = :CN_1;

SELECT qa('B2 issuing it settles the invoice, although only 4,000 was received',
  (SELECT status FROM public.platform_invoices WHERE id = :INV_B) = 'paid');

SELECT qa('B3 amount_received still says 4,000 — a credit is not money',
  -- The distinction the books depend on: a waived 6,000 must never report as
  -- 6,000 collected.
  (SELECT amount_received FROM public.platform_invoices WHERE id = :INV_B) = 4000);

UPDATE public.platform_credit_notes SET status = 'cancelled' WHERE id = :CN_1;

SELECT qa('B4 cancelling the note re-opens the balance',
  (SELECT status FROM public.platform_invoices WHERE id = :INV_B) = 'part_paid');


-- ── a cancelled invoice stays cancelled ─────────────────────
INSERT INTO public.platform_payments
  (id, receipt_no, fy, seq, payment_date, invoice_id, party_name, amount, mode)
VALUES (gen_random_uuid(), 'RCP/99-00/003', '99-00', 3, '2026-12-07', :INV_D,
        'Test Party Two', 10000, 'cash');

SELECT qa('C1 money against a CANCELLED invoice is recorded',
  (SELECT amount_received FROM public.platform_invoices WHERE id = :INV_D) = 10000);

SELECT qa('C2 but never revives it',
  -- It is a real receipt and worth keeping; it is not a reason to undo a
  -- cancellation nobody asked to undo.
  (SELECT status FROM public.platform_invoices WHERE id = :INV_D) = 'cancelled');


-- ── on-account money ────────────────────────────────────────
INSERT INTO public.platform_payments
  (id, receipt_no, fy, seq, payment_date, invoice_id, party_name, amount, mode)
VALUES (gen_random_uuid(), 'RCP/99-00/004', '99-00', 4, '2026-12-08', NULL,
        'Test Party Two', 2500, 'cheque');

SELECT qa('C3 an advance with no invoice is accepted and touches no invoice',
  (SELECT count(*) FROM public.platform_payments
    WHERE invoice_id IS NULL AND party_name = 'Test Party Two') = 1
  AND (SELECT amount_received FROM public.platform_invoices WHERE id = :INV_C) = 0);


-- ── the party key ───────────────────────────────────────────
SELECT qa('D1 a hand-typed invoice and a hand-typed receipt share one party key',
  -- What puts both on one statement. Case and stray spaces must not split a
  -- customer into two.
  (SELECT party_key FROM public.platform_invoices WHERE id = :INV_C)
  = (SELECT party_key FROM public.platform_payments
      WHERE receipt_no = 'RCP/99-00/004'));

SELECT qa('D2 and it is case- and space-insensitive',
  (SELECT party_key FROM public.platform_invoices WHERE id = :INV_C) = 'name:test party two');

SELECT qa('D3 two different customers do not share a key',
  (SELECT party_key FROM public.platform_invoices WHERE id = :INV_A)
  <> (SELECT party_key FROM public.platform_invoices WHERE id = :INV_C));


-- ── the constraints ─────────────────────────────────────────
DO $$
BEGIN
  BEGIN
    INSERT INTO public.platform_payments
      (receipt_no, fy, seq, invoice_id, party_name, amount, mode)
    VALUES ('RCP/99-00/900', '99-00', 900, NULL, 'X', -100, 'cash');
    PERFORM qa('E1 a negative payment is refused', false,
               'the amount CHECK let a negative receipt through');
  EXCEPTION WHEN check_violation THEN
    PERFORM qa('E1 a negative payment is refused', true);
  END;

  BEGIN
    INSERT INTO public.platform_payments
      (receipt_no, fy, seq, invoice_id, party_name, amount, mode)
    VALUES ('RCP/99-00/901', '99-00', 901, NULL, 'X', 100, 'bitcoin');
    PERFORM qa('E2 an unknown payment mode is refused', false,
               'the mode CHECK let an unknown mode through');
  EXCEPTION WHEN check_violation THEN
    PERFORM qa('E2 an unknown payment mode is refused', true);
  END;

  BEGIN
    INSERT INTO public.platform_credit_notes
      (credit_note_no, series, fy, seq, invoice_id, party_name,
       gst_enabled, gst_type, total, status)
    VALUES ('CN/99-00/900', 'non_gst', '99-00', 900, NULL, 'X',
            false, 'intrastate', 100, 'draft');
    PERFORM qa('E3 a non-GST credit note carrying a gst_type is refused', false,
               'the paired CHECK let a non-GST note keep a stale gst_type');
  EXCEPTION WHEN check_violation THEN
    PERFORM qa('E3 a non-GST credit note carrying a gst_type is refused', true);
  END;

  BEGIN
    INSERT INTO public.platform_payments
      (receipt_no, fy, seq, invoice_id, party_name, amount, mode)
    VALUES ('RCP/99-00/001', '99-00', 902, NULL, 'X', 100, 'cash');
    PERFORM qa('E4 a duplicate receipt number is refused', false,
               'the unique index on receipt_no did not bite');
  EXCEPTION WHEN unique_violation THEN
    PERFORM qa('E4 a duplicate receipt number is refused', true);
  END;
END
$$;


-- ============================================================
-- F — 20261204140000: the legacy backfill, and a corrected total
--
-- Two faults the first accounting migration left. Both are about the same
-- assumption — that amount_received is always the sum of the payment rows —
-- and the first of them would have erased the founder's only settled invoice.
-- ============================================================

\set INV_LEGACY '''ff000000-0000-0000-0000-00000000a005'''
\set INV_PART   '''ff000000-0000-0000-0000-00000000a006'''
\set INV_RAISE  '''ff000000-0000-0000-0000-00000000a007'''

-- Invoices exactly as the OLD "Mark Paid" button left them: a figure in
-- amount_received, a paid_at, and no payment row anywhere.
INSERT INTO public.platform_invoices
  (id, invoice_no, series, fy, seq, invoice_date, client_name, gst_enabled,
   gst_type, gst_rate, subtotal, taxable_value, total, amount_received, status, paid_at)
VALUES
  (:INV_LEGACY, 'OZZO/99-00/B005', 'non_gst', '99-00', 5, '2026-12-02', 'Legacy Paid Party',
   false, null, 0, 13500, 13500, 13500, 13500, 'paid', '2026-12-02'),
  (:INV_PART, 'OZZO/99-00/B006', 'non_gst', '99-00', 6, '2026-12-02', 'Legacy Part Party',
   false, null, 0, 10000, 10000, 10000, 4000, 'part_paid', null),
  (:INV_RAISE, 'OZZO/99-00/B007', 'non_gst', '99-00', 7, '2026-12-02', 'Raise Party',
   false, null, 0, 13500, 13500, 13500, 13500, 'paid', '2026-12-02')
ON CONFLICT (id) DO NOTHING;

SELECT qa('F0 the legacy fixture exists, so F1-F8 measure something',
  (SELECT count(*) FROM public.platform_invoices
    WHERE id IN (:INV_LEGACY, :INV_PART, :INV_RAISE)) = 3
  AND (SELECT count(*) FROM public.platform_payments
        WHERE invoice_id IN (:INV_LEGACY, :INV_PART, :INV_RAISE)) = 0,
  'a legacy invoice must start with money and NO receipt');

-- THE ORDER PROBLEM. The runner applies every migration BEFORE any scenario
-- file, so by the time the backfill ran these rows did not exist and it saw
-- nothing. The pre-state is built above and the REAL migration is re-executed
-- from the REAL file — it is idempotent by construction, and \ir resolves
-- relative to THIS file rather than psql's working directory. Re-running the
-- shipped file is the point: a copy of the logic pasted in here would pass
-- while the migration itself was wrong. Same reasoning as 89_dms_rights.
\ir ../migrations/20261204140000_partner_invoice_total_resync.sql

SELECT qa('F1 a paid invoice settled before receipts existed KEEPS its money',
  -- THE ONE THAT MATTERS. The first draft of this migration recomputed from
  -- the payments without backfilling them, which found zero and would have
  -- put every settled invoice in the book back to Issued with nothing
  -- received — erasing the record that the customer had paid at all.
  (SELECT amount_received FROM public.platform_invoices WHERE id = :INV_LEGACY) = 13500
  AND (SELECT status FROM public.platform_invoices WHERE id = :INV_LEGACY) = 'paid');

SELECT qa('F2 and keeps the date it was paid on',
  (SELECT paid_at FROM public.platform_invoices WHERE id = :INV_LEGACY) = DATE '2026-12-02');

SELECT qa('F3 it now HAS the receipt that was always implied',
  (SELECT count(*) FROM public.platform_payments WHERE invoice_id = :INV_LEGACY) = 1
  AND (SELECT amount FROM public.platform_payments WHERE invoice_id = :INV_LEGACY) = 13500);

SELECT qa('F4 the receipt admits the method was never recorded',
  -- Inventing "UPI" for money whose method nobody wrote down would be a worse
  -- lie than saying it is unknown.
  (SELECT mode FROM public.platform_payments WHERE invoice_id = :INV_LEGACY) = 'other'
  AND (SELECT reference FROM public.platform_payments WHERE invoice_id = :INV_LEGACY)
      = 'Recorded before receipts existed');

SELECT qa('F5 a part-paid legacy invoice keeps its part, and stays part paid',
  (SELECT amount_received FROM public.platform_invoices WHERE id = :INV_PART) = 4000
  AND (SELECT status FROM public.platform_invoices WHERE id = :INV_PART) = 'part_paid');

-- Running the whole migration a second time must create nothing further.
\ir ../migrations/20261204140000_partner_invoice_total_resync.sql

SELECT qa('F6 running the backfill twice does not double the receipts',
  (SELECT count(*) FROM public.platform_payments
    WHERE invoice_id IN (:INV_LEGACY, :INV_PART)) = 2
  AND (SELECT amount_received FROM public.platform_invoices WHERE id = :INV_LEGACY) = 13500);

-- ── a correction that moves the total ───────────────────────
UPDATE public.platform_invoices
   SET total = 15000, taxable_value = 15000, subtotal = 15000
 WHERE id = :INV_RAISE;

SELECT qa('F7 raising the total of a PAID invoice re-opens the balance',
  -- Without the resync trigger the status stayed 'paid' with 1,500 owed and
  -- nothing on the outstanding report — a balance nobody would ever chase.
  (SELECT status FROM public.platform_invoices WHERE id = :INV_RAISE) = 'part_paid'
  AND (SELECT amount_received FROM public.platform_invoices WHERE id = :INV_RAISE) = 13500
  AND (SELECT paid_at FROM public.platform_invoices WHERE id = :INV_RAISE) IS NULL);

UPDATE public.platform_invoices
   SET total = 13500, taxable_value = 13500, subtotal = 13500
 WHERE id = :INV_RAISE;

SELECT qa('F8 and correcting it back settles it again',
  (SELECT status FROM public.platform_invoices WHERE id = :INV_RAISE) = 'paid'
  AND (SELECT paid_at FROM public.platform_invoices WHERE id = :INV_RAISE) IS NOT NULL);

-- The recompute UPDATEs platform_invoices, which is what the trigger watches.
-- If the WHEN clause ever stops guarding it, this is where the run dies with
-- "stack depth limit exceeded" rather than three screens later.
SELECT qa('F9 a correction that does not touch the total changes nothing',
  (SELECT status FROM public.platform_invoices WHERE id = :INV_LEGACY) = 'paid');

UPDATE public.platform_invoices SET client_name = 'Legacy Paid Party Ltd'
 WHERE id = :INV_LEGACY;

SELECT qa('F10 and editing a name on a paid invoice leaves its money alone',
  (SELECT amount_received FROM public.platform_invoices WHERE id = :INV_LEGACY) = 13500
  AND (SELECT status FROM public.platform_invoices WHERE id = :INV_LEGACY) = 'paid');
