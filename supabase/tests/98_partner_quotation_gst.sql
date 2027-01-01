-- ============================================================
-- 2027-01-02 — quotations, many GST numbers per company, and the links from a
-- proposal to its receipts and invoices (20270102120000).
--
-- Owns its people and rows; cleans up before it starts.
-- ============================================================
\set ON_ERROR_STOP on

\set REP  '''d2700000-0000-0000-0000-00000000000a'''
\set OTHR '''d2700000-0000-0000-0000-00000000000b'''
\set PROP '''d2700000-0000-0000-0000-00000000c001'''
\set INV1 '''d2700000-0000-0000-0000-00000000d001'''
\set INV2 '''d2700000-0000-0000-0000-00000000d002'''
\set INV3 '''d2700000-0000-0000-0000-00000000d003'''

RESET ROLE;
DELETE FROM public.platform_payments  WHERE proposal_id = :PROP;
DELETE FROM public.platform_proposals WHERE id = :PROP;
DELETE FROM public.partner_customers  WHERE company LIKE 'QAG %';
DELETE FROM public.partner_leads      WHERE name LIKE 'QAG %';
DELETE FROM public.partner_employees  WHERE email LIKE '%@gst.test';
DELETE FROM auth.users                WHERE email LIKE '%@gst.test';

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  (:REP,  'rep@gst.test',   '{"skip_account_provision":"true"}'::jsonb),
  (:OTHR, 'other@gst.test', '{"skip_account_provision":"true"}'::jsonb);
INSERT INTO public.partner_employees (user_id, full_name, email, role_id, status)
SELECT u.id, 'QAG ' || u.email, u.email, r.id, 'active'
  FROM auth.users u, public.partner_roles r
 WHERE u.email LIKE '%@gst.test' AND r.name = 'Sales Executive';
SELECT id AS rep_id FROM public.partner_employees WHERE email = 'rep@gst.test' \gset

INSERT INTO public.partner_leads (name, status, owner_id, record_status)
VALUES ('QAG Split Traders', 'New', :'rep_id', 'active'),
       ('QAG No Gst Shop',   'New', :'rep_id', 'active');
SELECT id AS lead_id  FROM public.partner_leads WHERE name = 'QAG Split Traders' \gset
SELECT id AS lead2_id FROM public.partner_leads WHERE name = 'QAG No Gst Shop' \gset

-- ── roles ────────────────────────────────────────────────────
SELECT qa('G1 a role that could see proposals can see quotations',
  (SELECT bool_and((permissions ->> 'view_quotations') = 'true')
     FROM public.partner_roles
    WHERE NOT is_system AND name IN ('Sales Manager', 'Sales Executive')
      AND (permissions ->> 'view_proposals') = 'true'));
SELECT qa('G2 and it was given nothing its proposals rights did not have',
  (SELECT count(*) FROM public.partner_roles
    WHERE NOT is_system AND (permissions ->> 'delete_quotations') = 'true'
      AND coalesce(permissions ->> 'delete_proposals', '') <> 'true') = 0);

-- ── two numbers on one lead ──────────────────────────────────
INSERT INTO public.partner_gst_numbers (partner_lead_id, gstin, legal_name, verified_at)
VALUES (:'lead_id', '24aaacs1234f1z5', 'Split Traders Pvt Ltd', now());
INSERT INTO public.partner_gst_numbers (partner_lead_id, gstin)
VALUES (:'lead_id', '27AAACS1234F1ZZ');

SELECT qa('G3 the number is stored in capitals with its state code',
  (SELECT count(*) FROM public.partner_gst_numbers
    WHERE gstin = '24AAACS1234F1Z5' AND state_code = '24') = 1);
SELECT qa('G4 the first number is the main one and the second is not',
  (SELECT array_agg(is_primary ORDER BY gstin) FROM public.partner_gst_numbers
    WHERE partner_lead_id = :'lead_id') = ARRAY[true, false]);
SELECT qa_refused('G5 the same number cannot go on a second company',
  format($$INSERT INTO public.partner_gst_numbers (partner_lead_id, gstin) VALUES (%L, '24AAACS1234F1Z5')$$, :'lead2_id'));

-- ── who may read them ────────────────────────────────────────
SET ROLE authenticated;
SELECT set_config('test.uid', :REP, false);
SELECT count(*) AS mine FROM public.partner_gst_numbers WHERE gstin LIKE '%AAACS1234F%' \gset
SELECT set_config('test.uid', :OTHR, false);
SELECT count(*) AS theirs FROM public.partner_gst_numbers WHERE gstin LIKE '%AAACS1234F%' \gset
RESET ROLE;
SELECT set_config('test.uid', '', false);
SELECT qa('G6 the owner reads both numbers', :mine = 2, 'saw ' || :mine);
SELECT qa('G7 another salesperson reads neither', :theirs = 0, 'saw ' || :theirs);

-- ── conversion ───────────────────────────────────────────────
UPDATE public.partner_leads SET gst_not_registered = true WHERE id = :'lead2_id';
SET ROLE authenticated;
SELECT set_config('test.uid', :REP, false);
SELECT public.partner_convert_lead_to_customer(:'lead_id')  AS cust_id \gset
SELECT public.partner_convert_lead_to_customer(:'lead2_id') AS cust2_id \gset
RESET ROLE;
SELECT set_config('test.uid', '', false);

SELECT qa('G8 converting a lead moves both numbers to ONE customer',
  (SELECT count(*) FROM public.partner_gst_numbers WHERE partner_customer_id = :'cust_id') = 2);
SELECT qa('G9 still verified after the move',
  (SELECT verified_at IS NOT NULL FROM public.partner_gst_numbers WHERE gstin = '24AAACS1234F1Z5'));
SELECT qa('G10 the customer shows the main number',
  (SELECT gstin FROM public.partner_customers WHERE id = :'cust_id') = '24AAACS1234F1Z5');
SELECT qa('G11 Not registered moves too',
  (SELECT gst_not_registered FROM public.partner_customers WHERE id = :'cust2_id'));

-- ── main number ──────────────────────────────────────────────
SELECT id AS second_id FROM public.partner_gst_numbers WHERE gstin = '27AAACS1234F1ZZ' \gset
SELECT public.partner_gst_set_main(:'second_id');
SELECT qa('G12 changing the main number changes the customer too',
  (SELECT gstin FROM public.partner_customers WHERE id = :'cust_id') = '27AAACS1234F1ZZ'
  AND (SELECT count(*) FROM public.partner_gst_numbers
        WHERE partner_customer_id = :'cust_id' AND is_primary) = 1);
DELETE FROM public.partner_gst_numbers WHERE id = :'second_id';
SELECT qa('G13 removing the main number promotes the other',
  (SELECT gstin FROM public.partner_customers WHERE id = :'cust_id') = '24AAACS1234F1Z5');
UPDATE public.partner_gst_numbers SET gstin = '24AAACS1234F2Z4' WHERE gstin = '24AAACS1234F1Z5';
SELECT qa('G14 changing the number clears its verification',
  (SELECT verified_at IS NULL FROM public.partner_gst_numbers WHERE gstin = '24AAACS1234F2Z4'));
INSERT INTO public.partner_gst_numbers (partner_customer_id, gstin) VALUES (:'cust2_id', '29AAACS9999F1Z5');
SELECT qa('G15 adding a number clears Not registered',
  (SELECT NOT gst_not_registered FROM public.partner_customers WHERE id = :'cust2_id'));
INSERT INTO public.partner_customers (company, gstin, owner_id)
VALUES ('QAG Typed In', '07AAACS8888F1Z5', :'rep_id');
SELECT qa('G16 a customer added with a number has it in the list, not verified',
  (SELECT count(*) FROM public.partner_gst_numbers g
     JOIN public.partner_customers c ON c.id = g.partner_customer_id
    WHERE c.company = 'QAG Typed In' AND g.verified_at IS NULL AND g.is_primary) = 1);

-- ── proposal, receipts, invoice ──────────────────────────────
INSERT INTO public.platform_proposals (id, ref, client_name) VALUES (:PROP, 'QAG/1', 'QAG Split Traders');
INSERT INTO public.platform_payments (receipt_no, fy, seq, proposal_id, bill_to_gstin, party_name, amount) VALUES
  ('QAG/R1', '98-99', 1, :PROP, 'A', 'QAG Name When It Paid', 6000),
  ('QAG/R2', '98-99', 2, :PROP, 'A', 'QAG Split Traders', 4000),
  ('QAG/R3', '98-99', 3, :PROP, 'B', 'QAG Split Traders', 5000);
INSERT INTO public.platform_invoices
  (id, invoice_no, series, fy, seq, client_name, gst_enabled, gst_type, gst_rate,
   subtotal, taxable_value, total, status, proposal_id, bill_to_gstin)
VALUES (:INV1, 'QAG/98/1', 'gst', '98-99', 1, 'QAG Split Traders', true, 'intrastate', 18,
        10000, 10000, 10000, 'draft', :PROP, 'A');
SELECT qa('G17 a draft takes no receipts',
  (SELECT count(*) FROM public.platform_payments WHERE invoice_id = :INV1) = 0);
SELECT qa_refused('G18 a second live invoice for the same part is refused',
  format($$INSERT INTO public.platform_invoices (id, invoice_no, series, fy, seq, client_name, status, proposal_id, bill_to_gstin)
    VALUES (%L, 'QAG/98/2', 'gst', '98-99', 2, 'x', 'draft', %L, 'A')$$, :INV2, :PROP));

UPDATE public.platform_invoices SET status = 'issued' WHERE id = :INV1;
SELECT qa('G19 issuing takes its own receipts and is Paid at once',
  (SELECT status = 'paid' AND amount_received = 10000 FROM public.platform_invoices WHERE id = :INV1),
  (SELECT status || ' ' || amount_received FROM public.platform_invoices WHERE id = :INV1));
SELECT qa('G27 its receipts take the invoice''s party, so they share one statement',
  (SELECT bool_and(party_name = 'QAG Split Traders') FROM public.platform_payments WHERE invoice_id = :INV1));
SELECT qa('G20 and leaves the other GST number''s receipt alone',
  (SELECT invoice_id IS NULL FROM public.platform_payments WHERE receipt_no = 'QAG/R3'));

INSERT INTO public.platform_invoices
  (id, invoice_no, series, fy, seq, client_name, gst_enabled, gst_type, gst_rate,
   subtotal, taxable_value, total, status, proposal_id, bill_to_gstin)
VALUES (:INV2, 'QAG/98/2', 'gst', '98-99', 2, 'QAG Split Traders', true, 'interstate', 18,
        8000, 8000, 8000, 'draft', :PROP, 'B');
UPDATE public.platform_invoices SET status = 'issued' WHERE id = :INV2;
SELECT qa('G21 an invoice issued early shows only what came in',
  (SELECT status = 'part_paid' AND amount_received = 5000 FROM public.platform_invoices WHERE id = :INV2));
INSERT INTO public.platform_payments (receipt_no, fy, seq, proposal_id, bill_to_gstin, party_name, amount)
VALUES ('QAG/R4', '98-99', 4, :PROP, 'B', 'QAG Name When It Paid', 1000);
SELECT qa('G22 money recorded on the proposal later lands on that invoice',
  (SELECT amount_received = 6000 FROM public.platform_invoices WHERE id = :INV2)
  AND (SELECT party_name = 'QAG Split Traders' FROM public.platform_payments WHERE receipt_no = 'QAG/R4'));

UPDATE public.platform_invoices SET status = 'cancelled' WHERE id = :INV2;
SELECT qa('G23 cancelling hands the receipts back to the proposal',
  (SELECT count(*) FROM public.platform_payments
    WHERE proposal_id = :PROP AND bill_to_gstin = 'B' AND invoice_id IS NULL) = 2);
INSERT INTO public.platform_invoices
  (id, invoice_no, series, fy, seq, client_name, gst_enabled, gst_type, gst_rate,
   subtotal, taxable_value, total, status, proposal_id, bill_to_gstin)
VALUES (:INV3, 'QAG/98/3', 'gst', '98-99', 3, 'QAG Split Traders', true, 'interstate', 18,
        6000, 6000, 6000, 'draft', :PROP, 'B');
UPDATE public.platform_invoices SET status = 'issued' WHERE id = :INV3;
SELECT qa('G24 and the replacement invoice takes them',
  (SELECT status = 'paid' FROM public.platform_invoices WHERE id = :INV3));
SELECT qa_refused('G25 a proposal with money on it cannot be deleted',
  format('DELETE FROM public.platform_proposals WHERE id = %L', :PROP));

-- ── quotations ───────────────────────────────────────────────
SET ROLE authenticated;
SELECT set_config('test.uid', :REP, false);
SELECT count(*) AS seen FROM public.platform_quotations \gset
RESET ROLE;
SELECT set_config('test.uid', '', false);
SELECT qa('G26 quotations are locked to the service role',
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.platform_quotations'::regclass)
  AND (SELECT count(*) FROM pg_policies WHERE tablename = 'platform_quotations') = 0);
