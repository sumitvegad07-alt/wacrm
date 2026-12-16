-- ════════════════════════════════════════════════════════════════════════════
-- Module S — minting document numbers, and converting a lead.
--
-- Two production faults reported by the founder on 2026-12-15:
--
--   S-1..S-7  "Couldn't create order: new row violates row-level security policy
--           for table account_sequences — (42501)" on the MM Marketing tenant.
--           Every assertion below FAILS on the schema as it was: the account
--           with no counter row yet takes the INSERT path inside
--           get_next_order_number, which a SECURITY INVOKER function has to
--           clear the account_sequences INSERT policy to do.
--
--   S-8..S-13 "Lead se customer convert karte waqt contact person ka naam gayab
--           ho jata he." The two-argument overload of
--           convert_lead_to_customer wrote the BUSINESS name into
--           contacts.name and never read leads.contact_person at all.
--
-- Fixed by 20261215120000_sequence_minting_is_internal and
-- 20261215130000_convert_lead_keeps_contact_person.
-- ════════════════════════════════════════════════════════════════════════════
\set ON_ERROR_STOP off
DELETE FROM qa_results WHERE scenario LIKE 'S-%';

-- ── The exact production shape ──────────────────────────────────────────────
-- MM Marketing had never raised a document, so it had NO ROW in
-- `account_sequences`. `get_next_order_number` therefore took the INSERT side
-- of its INSERT ... ON CONFLICT, and a SECURITY INVOKER function has to clear
-- that table's INSERT policy as the REP to do it. Dropping the policy here
-- reproduces the live database, where migration 093 (which added it) never
-- landed — and, more usefully, asserts the property that matters: minting a
-- document number is the system's write, so it must not depend on what rights
-- the person saving the document happens to have on a table of counters.
DELETE FROM account_sequences WHERE account_id = 'aaaa0000-0000-0000-0000-000000000001';
DROP POLICY IF EXISTS "account_sequences_insert" ON account_sequences;

SELECT set_config('test.uid', '11110000-0000-0000-0000-000000000002', false);  -- Agent A, a plain rep
SET ROLE authenticated;

-- Each of the five is a separate trigger on a separate table, and each was one
-- first-document-in-the-account away from the same 42501.
SELECT qa_allowed('S-1 mint the account''s FIRST EVER order number',
  $$SELECT get_next_order_number('aaaa0000-0000-0000-0000-000000000001')$$);
SELECT qa_allowed('S-2 mint the account''s FIRST EVER dispatch number',
  $$SELECT get_next_dispatch_number('aaaa0000-0000-0000-0000-000000000001')$$);
SELECT qa_allowed('S-3 mint the account''s FIRST EVER expense number',
  $$SELECT get_next_expense_number('aaaa0000-0000-0000-0000-000000000001')$$);
SELECT qa_allowed('S-4 mint the account''s FIRST EVER payment number',
  $$SELECT get_next_payment_number('aaaa0000-0000-0000-0000-000000000001')$$);
SELECT qa_allowed('S-5 mint the account''s FIRST EVER leave number',
  $$SELECT get_next_leave_number('aaaa0000-0000-0000-0000-000000000001')$$);
RESET ROLE;

-- The number must still be the FIRST one, not a continuation of nothing.
DELETE FROM account_sequences WHERE account_id = 'aaaa0000-0000-0000-0000-000000000001';
SELECT qa('S-6 the first order of a fresh account is ORD-0001',
  get_next_order_number('aaaa0000-0000-0000-0000-000000000001') = 'ORD-0001',
  'format must not change: ORD-0001');

-- A counter that reissued a number would be a worse bug than the one fixed.
SELECT qa('S-7 the counter advances rather than reissuing',
  get_next_order_number('aaaa0000-0000-0000-0000-000000000001') = 'ORD-0002',
  'second call must be ORD-0002');

-- Put the policy back, so the rest of the database is as every other file
-- expects to find it.
DROP POLICY IF EXISTS "account_sequences_insert" ON account_sequences;
CREATE POLICY account_sequences_insert ON account_sequences
  FOR INSERT WITH CHECK (is_account_member(account_id));

-- ── Converting a lead keeps BOTH names ─────────────────────────────────────
DELETE FROM contacts WHERE id = 'c0000000-0000-0000-0000-0000000000f1';
DELETE FROM leads WHERE id = 'ead00000-0000-0000-0000-0000000000f1';

INSERT INTO leads(id, account_id, user_id, name, company, contact_person, phone, email,
                  address, city, state, country, latitude, longitude)
VALUES ('ead00000-0000-0000-0000-0000000000f1','aaaa0000-0000-0000-0000-000000000001',
        '11110000-0000-0000-0000-000000000001',
        'Ashirwad Residency',          -- the lead's own name: the BUSINESS
        'Ashirwad Residency',          -- the firm
        'Jignesh Patel',               -- the human, and the whole point
        '9000000911','jignesh@ashirwad.test',
        '12 Station Road','Surat','Gujarat','India', 21.1702, 72.8311);

SELECT set_config('test.uid', '11110000-0000-0000-0000-000000000001', false);  -- Admin A
SELECT convert_lead_to_customer('ead00000-0000-0000-0000-0000000000f1'::uuid, NULL::integer) AS new_contact
\gset

SELECT qa('S-8 the customer''s Contact Person is the PERSON, not the business',
  (SELECT name = 'Jignesh Patel' FROM contacts WHERE id = :'new_contact'::uuid),
  (SELECT 'name=' || coalesce(name,'<null>') FROM contacts WHERE id = :'new_contact'::uuid));

SELECT qa('S-9 the customer''s name is the BUSINESS',
  (SELECT company = 'Ashirwad Residency' FROM contacts WHERE id = :'new_contact'::uuid),
  (SELECT 'company=' || coalesce(company,'<null>') FROM contacts WHERE id = :'new_contact'::uuid));

SELECT qa('S-10 the postal address comes across',
  (SELECT address = '12 Station Road' AND city = 'Surat' AND state = 'Gujarat'
     FROM contacts WHERE id = :'new_contact'::uuid),
  (SELECT 'address=' || coalesce(address,'<null>') || ' city=' || coalesce(city,'<null>')
     FROM contacts WHERE id = :'new_contact'::uuid));

-- Without coordinates the converted customer can never be geofenced for visits.
SELECT qa('S-11 the geo-tagged position comes across',
  (SELECT latitude IS NOT NULL AND longitude IS NOT NULL
     FROM contacts WHERE id = :'new_contact'::uuid),
  (SELECT 'lat=' || coalesce(latitude::text,'<null>') FROM contacts WHERE id = :'new_contact'::uuid));

SELECT qa('S-12 the lead is retired from the Leads list',
  (SELECT is_converted AND NOT is_active FROM leads WHERE id = 'ead00000-0000-0000-0000-0000000000f1'),
  (SELECT 'converted=' || is_converted || ' active=' || is_active
     FROM leads WHERE id = 'ead00000-0000-0000-0000-0000000000f1'));

-- A lead that never had a contact person must still convert, falling back to
-- its own name — the behaviour every tenant has today and must keep.
DELETE FROM contacts WHERE id = 'c0000000-0000-0000-0000-0000000000f2';
DELETE FROM leads WHERE id = 'ead00000-0000-0000-0000-0000000000f2';
INSERT INTO leads(id, account_id, user_id, name, company, contact_person, phone)
VALUES ('ead00000-0000-0000-0000-0000000000f2','aaaa0000-0000-0000-0000-000000000001',
        '11110000-0000-0000-0000-000000000001','Solo Traders', NULL, '', '9000000912');
SELECT convert_lead_to_customer('ead00000-0000-0000-0000-0000000000f2'::uuid, NULL::integer) AS solo_contact
\gset
SELECT qa('S-13 a lead with no contact person still converts, using its own name',
  (SELECT company = 'Solo Traders' AND name = 'Solo Traders'
     FROM contacts WHERE id = :'solo_contact'::uuid),
  (SELECT 'company=' || coalesce(company,'<null>') || ' name=' || coalesce(name,'<null>')
     FROM contacts WHERE id = :'solo_contact'::uuid));

-- Tidy up so the files after this one see the fixture they expect.
DELETE FROM contacts WHERE id IN (:'new_contact'::uuid, :'solo_contact'::uuid);
DELETE FROM leads WHERE id IN ('ead00000-0000-0000-0000-0000000000f1','ead00000-0000-0000-0000-0000000000f2');
DELETE FROM orders WHERE account_id='aaaa0000-0000-0000-0000-000000000001' AND date='2026-12-15';
