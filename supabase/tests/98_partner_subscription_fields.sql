-- ============================================================
-- 2027-01-03 — plan, users and subscription dates on leads and customers:
-- carried by a conversion, and filled by a sign-up (20270103120000).
--
-- Owns its people and rows; cleans up before it starts.
-- ============================================================
\set ON_ERROR_STOP on

\set REP '''d2800000-0000-0000-0000-00000000000a'''

RESET ROLE;
DELETE FROM public.partner_customers WHERE company LIKE 'QAS %';
DELETE FROM public.partner_leads     WHERE name LIKE 'QAS %';
DELETE FROM public.partner_employees WHERE email LIKE '%@subs.test';
DELETE FROM public.accounts          WHERE name LIKE 'QAS %';
DELETE FROM auth.users               WHERE email LIKE '%@subs.test';

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES (:REP, 'rep@subs.test', '{"skip_account_provision":"true"}'::jsonb);
INSERT INTO public.partner_employees (user_id, full_name, email, role_id, status)
SELECT :REP, 'QAS Rep', 'rep@subs.test', r.id, 'active'
  FROM public.partner_roles r WHERE r.name = 'Sales Executive';
SELECT id AS rep_id FROM public.partner_employees WHERE email = 'rep@subs.test' \gset

-- ── conversion ───────────────────────────────────────────────
INSERT INTO public.partner_leads
  (name, status, owner_id, plan, users_count, subscription_start, subscription_end)
VALUES ('QAS Typed', 'New', :'rep_id', 'CRM_SFA', 20, '2027-01-10', '2028-01-09');
SELECT id AS typed_id FROM public.partner_leads WHERE name = 'QAS Typed' \gset
SET ROLE authenticated;
SELECT set_config('test.uid', :REP, false);
SELECT public.partner_convert_lead_to_customer(:'typed_id') AS cust_id \gset
RESET ROLE;
SELECT set_config('test.uid', '', false);
SELECT qa('S1 converting a lead carries plan, users and both dates',
  (SELECT (plan, users_count, subscription_start, subscription_end)
        = ('CRM_SFA'::text, 20, '2027-01-10'::date, '2028-01-09'::date)
     FROM public.partner_customers WHERE id = :'cust_id'));

SELECT qa_refused('S2 an end date before the start date is refused',
  format($$UPDATE public.partner_leads SET subscription_end = '2026-01-01' WHERE id = %L$$, :'typed_id'));
SELECT qa_refused('S3 zero users is refused',
  format($$UPDATE public.partner_customers SET users_count = 0 WHERE id = %L$$, :'cust_id'));

-- ── sign-up fills a lead ─────────────────────────────────────
INSERT INTO public.partner_leads (name, status, owner_id, phone, email) VALUES
  ('QAS By Phone', 'New', :'rep_id', '+91 98111 00001', null),
  ('QAS By Email', 'New', :'rep_id', null, 'Boss@Subs.test'),
  ('QAS Bystander', 'New', :'rep_id', '9811100009', 'nobody@subs.test');
INSERT INTO public.partner_leads
  (name, status, owner_id, phone, plan, users_count, subscription_start, subscription_end)
VALUES ('QAS Half Filled', 'New', :'rep_id', '9811100003', 'CRM_WFA', 50, '2027-02-01', '2028-01-31');

INSERT INTO auth.users (email, raw_user_meta_data) VALUES
  ('one@subs.test',  '{"company_name":"QAS Acc One","full_name":"A","phone":"09811100001","plan":"SFA","sales_users":"12"}'::jsonb),
  ('boss@subs.test', '{"company_name":"QAS Acc Two","full_name":"B","phone":"9811100002","plan":"CRM","sales_users":"3"}'::jsonb),
  ('tri@subs.test',  '{"company_name":"QAS Acc Three","full_name":"C","phone":"9811100003","plan":"SFA","sales_users":"5"}'::jsonb);

SELECT qa('S4 a sign-up with the lead''s phone number fills plan, users and dates',
  (SELECT l.plan = 'SFA' AND l.users_count = 12
      AND l.subscription_start = (a.created_at AT TIME ZONE 'Asia/Kolkata')::date
      AND l.subscription_end   = (a.subscription_expires_at AT TIME ZONE 'Asia/Kolkata')::date
      AND l.signup_account_id  = a.id
     FROM public.partner_leads l, public.accounts a
    WHERE l.name = 'QAS By Phone' AND a.name = 'QAS Acc One'));
SELECT qa('S5 the email matches too, whatever its capitals',
  (SELECT plan = 'CRM' AND users_count = 3 FROM public.partner_leads WHERE name = 'QAS By Email'));
SELECT qa('S6 what was already typed is kept',
  (SELECT (plan, users_count, subscription_end) = ('CRM_WFA'::text, 50, '2028-01-31'::date)
      AND signup_account_id IS NOT NULL
     FROM public.partner_leads WHERE name = 'QAS Half Filled'));
SELECT qa('S7 and the timeline says what the sign-up had',
  (SELECT count(*) FROM public.partner_module_activities m
     JOIN public.partner_leads l ON l.id = m.record_id
    WHERE l.name = 'QAS Half Filled' AND m.message LIKE '%SFA%5 users%') = 1);
SELECT qa('S8 a lead that did not sign up is not touched',
  (SELECT plan IS NULL AND signup_account_id IS NULL FROM public.partner_leads WHERE name = 'QAS Bystander'));

INSERT INTO auth.users (email, raw_user_meta_data) VALUES
  ('again@subs.test', '{"company_name":"QAS Acc Four","full_name":"A","phone":"9811100001","plan":"CRM","sales_users":"99"}'::jsonb);
SELECT qa('S9 a second sign-up does not overwrite the first',
  (SELECT plan = 'SFA' AND users_count = 12 FROM public.partner_leads WHERE name = 'QAS By Phone'));

-- ── and the link travels with the conversion ─────────────────
SELECT id AS phone_id FROM public.partner_leads WHERE name = 'QAS By Phone' \gset
SELECT id AS email_id FROM public.partner_leads WHERE name = 'QAS By Email' \gset
SELECT id AS acc2_id  FROM public.accounts WHERE name = 'QAS Acc Two' \gset
INSERT INTO public.partner_customers (company, owner_id, account_id)
VALUES ('QAS Already Linked', :'rep_id', :'acc2_id');
SET ROLE authenticated;
SELECT set_config('test.uid', :REP, false);
SELECT public.partner_convert_lead_to_customer(:'phone_id') AS phone_cust \gset
SELECT public.partner_convert_lead_to_customer(:'email_id') AS email_cust \gset
RESET ROLE;
SELECT set_config('test.uid', '', false);
SELECT qa('S10 the customer is linked to the account the lead signed up with',
  (SELECT c.account_id = a.id FROM public.partner_customers c, public.accounts a
    WHERE c.id = :'phone_cust' AND a.name = 'QAS Acc One'));
SELECT qa('S11 an account already on another customer does not stop a conversion',
  (SELECT account_id IS NULL AND plan = 'CRM' FROM public.partner_customers WHERE id = :'email_cust'));

-- ── a customer who signs up after converting ─────────────────
INSERT INTO public.partner_customers (company, owner_id, phone) VALUES ('QAS Late', :'rep_id', '9811100007');
INSERT INTO auth.users (email, raw_user_meta_data) VALUES
  ('late@subs.test', '{"company_name":"QAS Acc Late","full_name":"L","phone":"9811100007","plan":"WFA","sales_users":"8"}'::jsonb);
SELECT qa('S12 a customer not yet linked is filled and linked',
  (SELECT plan = 'WFA' AND users_count = 8 AND subscription_end IS NOT NULL AND account_id IS NOT NULL
     FROM public.partner_customers WHERE company = 'QAS Late'));

-- ── a sign-up must never fail because of the portal ──────────
INSERT INTO public.partner_leads (name, status, owner_id, phone)
VALUES ('QAS Breaks', 'New', :'rep_id', '9811100008');
ALTER TABLE public.partner_leads ADD CONSTRAINT qas_break CHECK (name <> 'QAS Breaks' OR plan IS NULL);
INSERT INTO auth.users (email, raw_user_meta_data) VALUES
  ('breaks@subs.test', '{"company_name":"QAS Acc Breaks","full_name":"X","phone":"9811100008","plan":"SFA","sales_users":"4"}'::jsonb);
ALTER TABLE public.partner_leads DROP CONSTRAINT qas_break;
SELECT qa('S13 a sign-up still gets its account and profile when the portal step fails',
  (SELECT count(*) FROM public.accounts a JOIN public.profiles p ON p.account_id = a.id
    WHERE a.name = 'QAS Acc Breaks') = 1);
