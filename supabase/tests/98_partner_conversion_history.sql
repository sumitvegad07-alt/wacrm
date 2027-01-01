-- ============================================================
-- 2027-01-04 — a converted lead leaves the list and takes its calls,
-- activities and history with it (20270104120000).
--
-- H4 onwards rebuilds rows as old conversions left them, then runs the
-- migration again over them. Owns its people and rows.
-- ============================================================
\set ON_ERROR_STOP on

\set REP '''d2900000-0000-0000-0000-00000000000a'''

RESET ROLE;
DELETE FROM public.partner_calls     WHERE number LIKE '98222000%';
DELETE FROM public.partner_tasks     WHERE description LIKE 'QAH %';
DELETE FROM public.partner_leads     WHERE name LIKE 'QAH %';
DELETE FROM public.partner_customers WHERE company LIKE 'QAH %';
DELETE FROM public.partner_employees WHERE email LIKE '%@hist.test';
DELETE FROM auth.users               WHERE email LIKE '%@hist.test';

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES (:REP, 'rep@hist.test', '{"skip_account_provision":"true"}'::jsonb);
INSERT INTO public.partner_employees (user_id, full_name, email, role_id, status)
SELECT :REP, 'QAH Rep', 'rep@hist.test', r.id, 'active'
  FROM public.partner_roles r WHERE r.name = 'Sales Executive';
SELECT id AS rep_id FROM public.partner_employees WHERE email = 'rep@hist.test' \gset

-- ── converting now ───────────────────────────────────────────
INSERT INTO public.partner_leads (name, status, owner_id, phone)
VALUES ('QAH New', 'New', :'rep_id', '9822200001'), ('QAH Bystander', 'New', :'rep_id', '9822200009');
SELECT id AS lead_id FROM public.partner_leads WHERE name = 'QAH New' \gset
SELECT id AS other_id FROM public.partner_leads WHERE name = 'QAH Bystander' \gset
INSERT INTO public.partner_calls (employee_id, direction, number, started_at, lead_id, recording_path, recording_bytes)
VALUES (:'rep_id', 'outgoing', '9822200001', '2027-01-01 10:00+05:30', :'lead_id', 'qah/one.m4a', 1000),
       (:'rep_id', 'outgoing', '9822200009', '2027-01-01 11:00+05:30', :'other_id', null, null);

SET ROLE authenticated;
SELECT set_config('test.uid', :REP, false);
SELECT public.partner_convert_lead_to_customer(:'lead_id') AS cust_id \gset
RESET ROLE;
SELECT set_config('test.uid', '', false);

SELECT qa('H1 the call and its recording move to the customer',
  (SELECT (customer_id, recording_path, recording_bytes) = (:'cust_id'::uuid, 'qah/one.m4a'::text, 1000::bigint)
      AND lead_id IS NULL
     FROM public.partner_calls WHERE number = '9822200001'));
SELECT qa('H2 another lead''s call stays where it was',
  (SELECT lead_id = :'other_id'::uuid AND customer_id IS NULL
     FROM public.partner_calls WHERE number = '9822200009'));
SELECT qa('H3 the lead is out of the active list',
  (SELECT record_status = 'inactive' FROM public.partner_leads WHERE id = :'lead_id'));

-- ── conversions from before ──────────────────────────────────
INSERT INTO public.partner_leads (name, status, owner_id) VALUES
  ('QAH Old', 'Won', :'rep_id'), ('QAH Half', 'New', :'rep_id');
SELECT id AS old_id  FROM public.partner_leads WHERE name = 'QAH Old' \gset
SELECT id AS half_id FROM public.partner_leads WHERE name = 'QAH Half' \gset
INSERT INTO public.partner_customers (company, owner_id, source_lead_id) VALUES
  ('QAH Old', :'rep_id', :'old_id'), ('QAH Half', :'rep_id', :'half_id');
SELECT id AS old_cust  FROM public.partner_customers WHERE company = 'QAH Old' \gset
SELECT id AS half_cust FROM public.partner_customers WHERE company = 'QAH Half' \gset
-- Converted and still active: what the first version of converting left.
UPDATE public.partner_leads SET converted_customer_id = :'old_cust', converted_at = '2026-11-22' WHERE id = :'old_id';
-- "Half" has a customer and was never marked converted at all.
INSERT INTO public.partner_calls (employee_id, direction, number, started_at, lead_id)
VALUES (:'rep_id', 'incoming', '9822200002', '2026-11-20 10:00+05:30', :'old_id'),
       (:'rep_id', 'incoming', '9822200003', '2026-11-20 10:00+05:30', :'half_id');
INSERT INTO public.partner_tasks (description, activity_type, status, assignee_id, lead_id)
VALUES ('QAH old follow up', 'Call', 'Pending', :'rep_id', :'old_id');
INSERT INTO public.partner_module_activities (module_name, record_id, action, message, created_at) VALUES
  ('lead', :'old_id', 'note',      'QAH first talk', '2026-11-20 10:00+05:30'),
  ('lead', :'old_id', 'converted', 'QAH converted',  '2026-11-22 10:00+05:30');

\ir ../migrations/20270104120000_partner_conversion_takes_history.sql
\ir ../migrations/20270104120000_partner_conversion_takes_history.sql

SELECT qa('H4 a lead converted earlier leaves the active list',
  (SELECT record_status = 'inactive' AND converted_at = '2026-11-22' FROM public.partner_leads WHERE id = :'old_id'));
SELECT qa('H5 a lead whose customer exists but was never marked is marked',
  (SELECT record_status = 'inactive' AND converted_customer_id = :'half_cust'::uuid AND converted_at IS NOT NULL
     FROM public.partner_leads WHERE id = :'half_id'));
SELECT qa('H6 old calls move for both',
  (SELECT count(*) = 2 FROM public.partner_calls
    WHERE (number = '9822200002' AND customer_id = :'old_cust' AND lead_id IS NULL)
       OR (number = '9822200003' AND customer_id = :'half_cust' AND lead_id IS NULL)));
SELECT qa('H7 old activities move',
  (SELECT customer_id = :'old_cust'::uuid AND lead_id IS NULL
     FROM public.partner_tasks WHERE description = 'QAH old follow up'));
SELECT qa('H8 old history is copied once however often this runs, with its own date',
  (SELECT count(*) = 1 AND min(created_at) = '2026-11-20 10:00+05:30' FROM public.partner_module_activities
    WHERE module_name = 'customer' AND record_id = :'old_cust' AND message LIKE 'QAH %'));
SELECT qa('H9 a history that was already copied is not doubled',
  (SELECT count(*) = count(DISTINCT (action, message, created_at)) FROM public.partner_module_activities
    WHERE module_name = 'customer' AND record_id = :'cust_id'));
SELECT qa('H10 a lead nobody converted is left alone',
  (SELECT record_status = 'active' AND converted_customer_id IS NULL
     FROM public.partner_leads WHERE id = :'other_id'));
