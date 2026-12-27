-- Smart Selling, Stage 1: the setting, the stored buying pattern, who may read it.
-- Spec: docs/superpowers/specs/2026-12-26-smart-selling-design.md
--
-- Uses its own three tenants, so it neither counts nor changes the shared
-- fixture's rows. "Today" is passed in as 26 December 2026 wherever a figure is
-- asserted, so the file gives the same answer on any day it is run.
\set ON_ERROR_STOP off
RESET ROLE;
SELECT set_config('test.uid', '', false);
DELETE FROM qa_results WHERE scenario LIKE 'SS%';

\set D '''dddd5e11-0000-0000-0000-000000000001'''
\set E '''dddd5e11-0000-0000-0000-000000000002'''
\set F '''dddd5e11-0000-0000-0000-000000000003'''
\set ADM '''dd115e11-0000-0000-0000-000000000001'''
\set REP '''dd115e11-0000-0000-0000-000000000002'''
\set NOR '''dd115e11-0000-0000-0000-000000000003'''
\set ADE '''dd115e11-0000-0000-0000-000000000004'''
\set ADF '''dd115e11-0000-0000-0000-000000000005'''
\set S1 '''dc005e11-0000-0000-0000-000000000001'''
\set S2 '''dc005e11-0000-0000-0000-000000000002'''
\set S3 '''dc005e11-0000-0000-0000-000000000003'''
\set S4 '''dc005e11-0000-0000-0000-000000000004'''
\set S5 '''dc005e11-0000-0000-0000-000000000005'''
\set S6 '''dc005e11-0000-0000-0000-000000000006'''
\set E1 '''dc005e11-0000-0000-0000-0000000000e1'''
\set F1 '''dc005e11-0000-0000-0000-0000000000f1'''
\set P1 '''db005e11-0000-0000-0000-000000000001'''
\set P2 '''db005e11-0000-0000-0000-000000000002'''
\set P3 '''db005e11-0000-0000-0000-000000000003'''
\set P4 '''db005e11-0000-0000-0000-000000000004'''

-- ── Clean slate, then three tenants ──────────────────────────
DELETE FROM orders      WHERE account_id IN (:D, :E, :F);
DELETE FROM site_visits WHERE account_id IN (:D, :E, :F);
DELETE FROM products    WHERE account_id IN (:D, :E, :F);
DELETE FROM contacts    WHERE account_id IN (:D, :E, :F);
DELETE FROM profiles    WHERE account_id IN (:D, :E, :F);
DELETE FROM employee_roles WHERE account_id IN (:D, :E, :F);
DELETE FROM accounts    WHERE id IN (:D, :E, :F);
DELETE FROM auth.users  WHERE id IN (:ADM, :REP, :NOR, :ADE, :ADF);

ALTER TABLE auth.users DISABLE TRIGGER on_auth_user_created;
INSERT INTO auth.users(id, email) VALUES
 (:ADM,'ss-adm@test.local'), (:REP,'ss-rep@test.local'), (:NOR,'ss-nor@test.local'),
 (:ADE,'ss-ade@test.local'), (:ADF,'ss-adf@test.local');
INSERT INTO accounts(id, name, owner_user_id, subscription_plan, settings) VALUES
 (:D,'SS Demo', :ADM,'SFA','{"timezone":"Asia/Kolkata"}'),
 (:E,'SS Other',:ADE,'SFA','{"extra_settings":{"smart_selling_enabled":true}}'),
 (:F,'SS CRM',  :ADF,'CRM','{"extra_settings":{"smart_selling_enabled":true}}');
ALTER TABLE auth.users ENABLE TRIGGER on_auth_user_created;

DELETE FROM employee_roles WHERE id IN ('de005e11-0000-0000-0000-000000000001','de005e11-0000-0000-0000-000000000002');
INSERT INTO employee_roles(id, account_id, name, permissions, status) VALUES
 ('de005e11-0000-0000-0000-000000000001', :D, 'SS Rep',      '{"view_orders": true}'::jsonb, 'active'),
 ('de005e11-0000-0000-0000-000000000002', :D, 'SS No Orders','{"view_contacts": true}'::jsonb, 'active');
INSERT INTO profiles(id, user_id, full_name, email, account_id, account_role, employee_role_id) VALUES
 ('da005e11-0000-0000-0000-000000000001',:ADM,'SS Admin','ss-adm@test.local',:D,'admin',NULL),
 ('da005e11-0000-0000-0000-000000000002',:REP,'SS Rep','ss-rep@test.local',:D,'agent','de005e11-0000-0000-0000-000000000001'),
 ('da005e11-0000-0000-0000-000000000003',:NOR,'SS NoRight','ss-nor@test.local',:D,'agent','de005e11-0000-0000-0000-000000000002'),
 ('da005e11-0000-0000-0000-000000000004',:ADE,'SS AdminE','ss-ade@test.local',:E,'admin',NULL),
 ('da005e11-0000-0000-0000-000000000005',:ADF,'SS AdminF','ss-adf@test.local',:F,'admin',NULL);

-- S5 belongs to the admin, so the rep must not see it. S1 belongs to the rep.
INSERT INTO contacts(id, account_id, user_id, name, company, phone) VALUES
 (:S1,:D,:REP,'One','Steady Shop','5550000001'),
 (:S2,:D,:REP,'Two','Two Day Shop','5550000002'),
 (:S3,:D,:REP,'Three','Holiday Shop','5550000003'),
 (:S4,:D,:REP,'Four','Never Bought','5550000004'),
 (:S5,:D,:ADM,'Five','Hidden Shop','5550000005'),
 (:S6,:D,:NOR,'Six','Mixed Units','5550000006'),
 (:E1,:E,:ADE,'E One','Other Tenant','5550000007'),
 (:F1,:F,:ADF,'F One','CRM Tenant','5550000008');
INSERT INTO products(id, account_id, user_id, name, price) VALUES
 (:P1,:D,:ADM,'SS P1',10),(:P2,:D,:ADM,'SS P2',10),(:P3,:D,:ADM,'SS P3',10),(:P4,:D,:ADM,'SS P4',10);

INSERT INTO orders(id, account_id, user_id, contact_id, order_number, date, status, total_amount) VALUES
 ('d0005e11-0000-0000-0000-000000000100',:D,:REP,:S1,'SS-100','2024-01-05','Closed',777),
 ('d0005e11-0000-0000-0000-000000000101',:D,:REP,:S1,'SS-101','2026-08-22','Closed',1000),
 ('d0005e11-0000-0000-0000-000000000102',:D,:REP,:S1,'SS-102','2026-09-11','Closed',1000),
 ('d0005e11-0000-0000-0000-000000000103',:D,:ADM,:S1,'SS-103','2026-10-01','Closed',1000),
 ('d0005e11-0000-0000-0000-000000000104',:D,:REP,:S1,'SS-104','2026-10-21','Closed',1000),
 ('d0005e11-0000-0000-0000-000000000105',:D,:ADM,:S1,'SS-105','2026-11-10','Closed',4000),
 ('d0005e11-0000-0000-0000-000000000106',:D,:REP,:S1,'SS-106','2026-11-30','Pending',1000),
 ('d0005e11-0000-0000-0000-000000000107',:D,:REP,:S1,'SS-107','2026-12-20',' cancelled ',9999),
 ('d0005e11-0000-0000-0000-000000000108',:D,:REP,:S1,'SS-108','2026-12-21','Rejected',9999),
 ('d0005e11-0000-0000-0000-000000000201',:D,:REP,:S2,'SS-201','2026-12-01','Closed',100),
 ('d0005e11-0000-0000-0000-000000000202',:D,:REP,:S2,'SS-202','2026-12-01','Closed',100),
 ('d0005e11-0000-0000-0000-000000000203',:D,:REP,:S2,'SS-203','2026-12-11','Closed',100),
 ('d0005e11-0000-0000-0000-000000000301',:D,:REP,:S3,'SS-301','2026-01-01','Closed',100),
 ('d0005e11-0000-0000-0000-000000000302',:D,:REP,:S3,'SS-302','2026-01-11','Closed',100),
 ('d0005e11-0000-0000-0000-000000000303',:D,:REP,:S3,'SS-303','2026-01-21','Closed',100),
 ('d0005e11-0000-0000-0000-000000000304',:D,:REP,:S3,'SS-304','2026-04-21','Closed',100),
 ('d0005e11-0000-0000-0000-000000000305',:D,:REP,:S3,'SS-305','2026-05-01','Closed',100),
 ('d0005e11-0000-0000-0000-000000000306',:D,:REP,:S3,'SS-306','2026-05-11','Closed',100),
 ('d0005e11-0000-0000-0000-000000000501',:D,:ADM,:S5,'SS-501','2026-12-01','Closed',100),
 ('d0005e11-0000-0000-0000-000000000601',:D,:ADM,:S6,'SS-601','2026-12-01','Closed',100),
 ('d0005e11-0000-0000-0000-000000000602',:D,:ADM,:S6,'SS-602','2026-12-05','Closed',100),
 ('d0005e11-0000-0000-0000-000000000603',:D,:ADM,:S6,'SS-603','2026-12-09','Closed',100),
 ('d0005e11-0000-0000-0000-0000000000e1',:E,:ADE,:E1,'SS-E1','2026-12-01','Closed',100);
INSERT INTO order_items(order_id, product_id, product_name, unit, quantity, is_scheme_goods) VALUES
 ('d0005e11-0000-0000-0000-000000000101',:P1,'P1','Box',10,false),
 ('d0005e11-0000-0000-0000-000000000101',:P2,'P2','Box',5,false),
 ('d0005e11-0000-0000-0000-000000000102',:P1,'P1','Box',10,false),
 ('d0005e11-0000-0000-0000-000000000102',:P2,'P2','Box',7,false),
 ('d0005e11-0000-0000-0000-000000000103',:P1,'P1','Box',12,false),
 ('d0005e11-0000-0000-0000-000000000103',:P3,'P3','Box',1,false),
 ('d0005e11-0000-0000-0000-000000000104',:P1,'P1','Box',10,false),
 ('d0005e11-0000-0000-0000-000000000105',:P1,'P1','Box',100,false),
 ('d0005e11-0000-0000-0000-000000000106',:P1,'P1','Box',10,false),
 ('d0005e11-0000-0000-0000-000000000106',:P4,'P4','Box',2,true),
 ('d0005e11-0000-0000-0000-000000000107',:P3,'P3','Box',50,false),
 ('d0005e11-0000-0000-0000-000000000601',:P1,'P1','Box',4,false),
 ('d0005e11-0000-0000-0000-000000000602',:P1,'P1','Box',6,false),
 ('d0005e11-0000-0000-0000-000000000603',:P1,'P1','Pieces',24,false);

-- 1 December 19:00 UTC is already 2 December in India.
INSERT INTO site_visits(account_id, user_id, contact_id, check_in_at) VALUES
 (:D,:REP,:S1,'2026-12-01 19:00+00'), (:D,:REP,:S1,'2026-12-10 06:00+00'),
 (:D,:REP,:S1,'2026-12-20 06:00+00'), (:D,:ADM,:S1,'2026-12-20 09:00+00');

SELECT qa('SS00 test data loaded', (SELECT count(*) FROM orders WHERE account_id=:D)=22
  AND (SELECT count(*) FROM site_visits WHERE account_id=:D)=4,
  (SELECT count(*)::text FROM orders WHERE account_id=:D));

-- ── The setting ──────────────────────────────────────────────
SELECT qa('SS01 missing setting means off', smart_selling_enabled(:D) IS FALSE);
UPDATE accounts SET settings = '{"timezone":"Asia/Kolkata","extra_settings":{"smart_selling_enabled":"rubbish"}}' WHERE id=:D;
SELECT qa('SS02 a rubbish value means off, not an error', smart_selling_enabled(:D) IS FALSE);
UPDATE accounts SET settings = '{"timezone":"Asia/Kolkata","extra_settings":{"smart_selling_enabled":true}}' WHERE id=:D;
SELECT qa('SS03 on for an SFA company', smart_selling_enabled(:D) IS TRUE);
SELECT qa('SS04 a company without SFA stays off even when set', smart_selling_enabled(:F) IS FALSE);
SELECT qa('SS05 an unknown company is off, never null', smart_selling_enabled('00000000-0000-0000-0000-00000000dead') IS FALSE);

-- ── The figures ──────────────────────────────────────────────
SELECT smart_selling_compute(:D, NULL, '2026-12-26');
SELECT qa('SS10 one row per customer with history, none without',
  (SELECT count(*)=5 AND bool_and(contact_id<>:S4) FROM customer_selling_summary WHERE account_id=:D),
  (SELECT count(*)::text FROM customer_selling_summary WHERE account_id=:D));
SELECT qa('SS11 steady buyer: every 20 days, last 30 Nov',
  (SELECT order_every_days=20 AND last_order_on='2026-11-30' FROM customer_selling_summary WHERE contact_id=:S1),
  (SELECT order_every_days||' '||last_order_on FROM customer_selling_summary WHERE contact_id=:S1));
SELECT qa('SS12 cancelled and rejected orders never count, 12 months only',
  (SELECT order_count=6 AND order_days=6 AND total_value=9000 AND avg_order_value=1500 AND max_order_value=4000 FROM customer_selling_summary WHERE contact_id=:S1),
  (SELECT concat_ws(' ',order_count,total_value,avg_order_value,max_order_value) FROM customer_selling_summary WHERE contact_id=:S1));
SELECT qa('SS13 customer since looks at all history',
  (SELECT first_order_on='2024-01-05' FROM customer_selling_summary WHERE contact_id=:S1));
SELECT qa('SS14 last 30 days against the 30 before; order count stays 90 days',
  (SELECT value_last_30=1000 AND value_prev_30=4000 AND orders_last_90=4 FROM customer_selling_summary WHERE contact_id=:S1),
  (SELECT concat_ws(' ',value_last_30,value_prev_30,orders_last_90) FROM customer_selling_summary WHERE contact_id=:S1));
SELECT smart_selling_compute(:D, ARRAY[:S1]::uuid[], '2026-12-30');
SELECT qa('SS14b an order exactly 30 days ago is in the earlier period',
  (SELECT value_last_30=0 AND value_prev_30=5000 FROM customer_selling_summary WHERE contact_id=:S1),
  (SELECT concat_ws(' ',value_last_30,value_prev_30) FROM customer_selling_summary WHERE contact_id=:S1));
SELECT smart_selling_compute(:D, ARRAY[:S1]::uuid[], '2026-12-20');
SELECT qa('SS14c an order exactly 60 days ago is in neither',
  (SELECT value_last_30=1000 AND value_prev_30=4000 FROM customer_selling_summary WHERE contact_id=:S1),
  (SELECT concat_ws(' ',value_last_30,value_prev_30) FROM customer_selling_summary WHERE contact_id=:S1));
SELECT smart_selling_compute(:D, ARRAY[:S1]::uuid[], '2026-12-26');
SELECT qa('SS15 month so far against the SAME DAYS last month',
  (SELECT month_to_date=0 AND prev_month_same_days=4000 FROM customer_selling_summary WHERE contact_id=:S1),
  (SELECT concat_ws(' ',month_to_date,prev_month_same_days) FROM customer_selling_summary WHERE contact_id=:S1));
SELECT qa('SS16 six months, empty months included',
  (SELECT monthly_values = '[{"month":"2026-07","value":0},{"month":"2026-08","value":1000},{"month":"2026-09","value":1000},{"month":"2026-10","value":2000},{"month":"2026-11","value":5000},{"month":"2026-12","value":0}]'::jsonb FROM customer_selling_summary WHERE contact_id=:S1),
  (SELECT monthly_values::text FROM customer_selling_summary WHERE contact_id=:S1));
SELECT qa('SS17 visits use the company clock, not UTC',
  (SELECT visit_every_days=9 AND last_visit_on='2026-12-20' AND visits_last_90=4 FROM customer_selling_summary WHERE contact_id=:S1),
  (SELECT concat_ws(' ',visit_every_days,last_visit_on,visits_last_90) FROM customer_selling_summary WHERE contact_id=:S1));
SELECT qa('SS18 average products per order ignores free goods',
  (SELECT avg_products_per_order=1.5 FROM customer_selling_summary WHERE contact_id=:S1),
  (SELECT avg_products_per_order::text FROM customer_selling_summary WHERE contact_id=:S1));
SELECT qa('SS19 two orders on one day are one order day, and two days are no pattern',
  (SELECT order_count=3 AND order_days=2 AND order_every_days IS NULL FROM customer_selling_summary WHERE contact_id=:S2));
SELECT qa('SS20 one 90-day closure does not change a 10-day habit',
  (SELECT order_every_days=10 FROM customer_selling_summary WHERE contact_id=:S3),
  (SELECT order_every_days::text FROM customer_selling_summary WHERE contact_id=:S3));

-- ── The products ─────────────────────────────────────────────
SELECT qa('SS30 most ordered product is first; free goods are absent',
  (SELECT products->0->>'product_id'=:P1 AND jsonb_array_length(products)=3
      AND NOT products @> jsonb_build_array(jsonb_build_object('product_id',:P4)) FROM customer_selling_summary WHERE contact_id=:S1),
  (SELECT products::text FROM customer_selling_summary WHERE contact_id=:S1));
SELECT qa('SS31 one bulk order does not change the usual quantity',
  (SELECT (products->0->>'usual_qty')::numeric=10 AND products->0->>'usual_unit'='Box'
      AND (products->0->>'orders')::int=6 AND (products->0->>'every_days')::int=20 AND products->0->>'last_on'='2026-11-30'
     FROM customer_selling_summary WHERE contact_id=:S1),
  (SELECT products->>0 FROM customer_selling_summary WHERE contact_id=:S1));
SELECT qa('SS32 two orders give a quantity really ordered, but no frequency',
  (SELECT (p->>'usual_qty')::numeric=5 AND p->>'every_days' IS NULL
     FROM customer_selling_summary, jsonb_array_elements(products) p WHERE contact_id=:S1 AND p->>'product_id'=:P2));
SELECT qa('SS33 one order gives no usual quantity',
  (SELECT p->>'usual_qty' IS NULL AND (p->>'orders')::int=1
     FROM customer_selling_summary, jsonb_array_elements(products) p WHERE contact_id=:S1 AND p->>'product_id'=:P3));
SELECT qa('SS34 usual quantity never mixes boxes with pieces',
  (SELECT products->0->>'usual_unit'='Box' AND (products->0->>'usual_qty')::numeric=4 FROM customer_selling_summary WHERE contact_id=:S6),
  (SELECT products->>0 FROM customer_selling_summary WHERE contact_id=:S6));
SELECT qa('SS35 repeat last order: the last real order, paid lines only',
  (SELECT jsonb_array_length(last_order_lines)=1 AND last_order_lines->0->>'product_id'=:P1
      AND (last_order_lines->0->>'qty')::numeric=10 FROM customer_selling_summary WHERE contact_id=:S1),
  (SELECT last_order_lines::text FROM customer_selling_summary WHERE contact_id=:S1));
SELECT qa('SS36 nothing says who took an order, or which order',
  NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='customer_selling_summary'
               AND (column_name ~ 'user|employee|profile|order_id|order_number'))
  AND NOT EXISTS (SELECT 1 FROM customer_selling_summary s WHERE s.account_id=:D
               AND to_jsonb(s)::text ~ 'dd115e11|da005e11|d0005e11|SS-'));

-- ── Who may read it ──────────────────────────────────────────
-- The runner hands these to everybody AFTER the migrations, undoing our REVOKE.
-- Granted here too, so the row rules alone have to hold, however it is run.
GRANT SELECT, INSERT, UPDATE, DELETE ON customer_selling_summary, smart_selling_runs TO authenticated;
SET ROLE authenticated;
SELECT set_config('test.uid', :ADM, false);
SELECT qa('SS40 an admin reads the whole company', (SELECT count(*)=5 FROM customer_selling_summary),
  (SELECT count(*)::text FROM customer_selling_summary));
SELECT set_config('test.uid', :REP, false);
SELECT qa('SS41 a rep reads only customers he can open',
  (SELECT count(*)=3 AND bool_and(contact_id IN (:S1,:S2,:S3)) FROM customer_selling_summary)
  AND NOT EXISTS (SELECT 1 FROM contacts WHERE id=:S5),
  (SELECT count(*)::text FROM customer_selling_summary));
SELECT qa('SS42 a rep sees the FULL pattern, colleagues'' orders included',
  (SELECT order_count=6 FROM customer_selling_summary WHERE contact_id=:S1));
SELECT set_config('test.uid', :NOR, false);
SELECT qa('SS43 without the right to view orders, nothing, even for his own customer',
  (SELECT count(*)=0 FROM customer_selling_summary) AND EXISTS (SELECT 1 FROM contacts WHERE id=:S6));
SELECT set_config('test.uid', :ADE, false);
SELECT qa('SS44 another company reads nothing of ours', (SELECT count(*)=0 FROM customer_selling_summary WHERE account_id=:D));
SELECT set_config('test.uid', '', false);
SELECT qa('SS45 no signed-in user reads nothing', (SELECT count(*)=0 FROM customer_selling_summary));
SELECT set_config('test.uid', :ADM, false);
SELECT qa_refused('SS46 not even an admin can add a row',
  $$INSERT INTO customer_selling_summary(account_id, contact_id) VALUES ('dddd5e11-0000-0000-0000-000000000001','dc005e11-0000-0000-0000-000000000004')$$);
UPDATE customer_selling_summary SET order_count=999 WHERE contact_id=:S1;
DELETE FROM customer_selling_summary WHERE contact_id=:S2;
SELECT qa('SS47 an admin cannot change or delete a row',
  (SELECT count(*)=5 AND max(order_count)=6 FROM customer_selling_summary));
SELECT qa('SS48 the job''s own notes are private', (SELECT count(*)=0 FROM smart_selling_runs));
SELECT qa_refused('SS49 a user cannot run the calculation', $$SELECT smart_selling_compute('dddd5e11-0000-0000-0000-000000000001')$$);
SELECT qa_refused('SS49b a user cannot run the job', $$SELECT smart_selling_tick()$$);
SELECT qa_refused('SS49c a user cannot run the nightly job', $$SELECT smart_selling_nightly()$$);
RESET ROLE;
SELECT set_config('test.uid', '', false);

-- ── The job ──────────────────────────────────────────────────
DELETE FROM customer_selling_summary WHERE account_id IN (:D,:E,:F);
DELETE FROM smart_selling_runs WHERE account_id IN (:D,:E,:F);
UPDATE accounts SET settings = settings || '{"timezone":"Mars/Phobos"}' WHERE id=:E;
SELECT smart_selling_tick();
SELECT qa('SS50 first run after switching on builds every customer',
  (SELECT count(*)=5 FROM customer_selling_summary WHERE account_id=:D));
SELECT qa('SS51 one broken company is noted and does not stop the others',
  (SELECT last_error IS NOT NULL AND last_full_at IS NULL FROM smart_selling_runs WHERE account_id=:E)
  AND (SELECT last_error IS NULL AND last_full_at IS NOT NULL FROM smart_selling_runs WHERE account_id=:D),
  (SELECT last_error FROM smart_selling_runs WHERE account_id=:E));
SELECT qa('SS52 a company without SFA is never calculated',
  NOT EXISTS (SELECT 1 FROM customer_selling_summary WHERE account_id=:F));

UPDATE accounts SET settings = settings - 'timezone' WHERE id=:E;
SELECT smart_selling_tick();
SELECT qa('SS53 it recovers by itself, with India as the default clock',
  (SELECT last_error IS NULL FROM smart_selling_runs WHERE account_id=:E)
  AND EXISTS (SELECT 1 FROM customer_selling_summary WHERE account_id=:E));

SELECT set_config('test.uid', :ADM, false);   -- a status change needs a signed-in user
UPDATE orders SET status='Cancelled' WHERE order_number='SS-106' AND account_id=:D;
UPDATE customer_selling_summary SET order_count=777 WHERE contact_id=:S3;   -- untouched customer
SELECT smart_selling_tick();
SELECT qa('SS54 a cancelled order drops out on the next run',
  (SELECT last_order_on='2026-11-10' FROM customer_selling_summary WHERE contact_id=:S1),
  (SELECT last_order_on::text FROM customer_selling_summary WHERE contact_id=:S1));

-- Every order was written moments ago, so the job rightly sees all of them as
-- changed. Age the others to prove it then leaves an unchanged customer alone.
ALTER TABLE orders DISABLE TRIGGER USER;
UPDATE orders SET updated_at = now() - interval '2 days' WHERE account_id=:D;
ALTER TABLE orders ENABLE TRIGGER USER;
UPDATE customer_selling_summary SET order_count=777 WHERE contact_id IN (:S1,:S3);
UPDATE orders SET total_amount=4001 WHERE order_number='SS-105' AND account_id=:D;
SELECT smart_selling_tick();
SELECT qa('SS55 only customers with a change are recalculated',
  (SELECT order_count<>777 FROM customer_selling_summary WHERE contact_id=:S1)
  AND (SELECT order_count=777 FROM customer_selling_summary WHERE contact_id=:S3));

-- ── One customer, right away (after an order is booked) ──────
UPDATE customer_selling_summary SET order_count=777 WHERE contact_id IN (:S1,:S2,:S3);
UPDATE customer_selling_summary SET order_count=777 WHERE contact_id=:E1;
SET ROLE authenticated;
SELECT set_config('test.uid', :REP, false);
SELECT smart_selling_refresh_customer(:S1);
SELECT smart_selling_refresh_customer(:E1);
SELECT set_config('test.uid', :NOR, false);
SELECT smart_selling_refresh_customer(:S2);
SELECT set_config('test.uid', '', false);
SELECT smart_selling_refresh_customer(:S2);
RESET ROLE;
SELECT qa('SS70 a rep brings the one customer up to date at once',
  (SELECT order_count<>777 FROM customer_selling_summary WHERE contact_id=:S1)
  AND (SELECT order_count=777 FROM customer_selling_summary WHERE contact_id=:S3));
SELECT qa('SS71 not a customer of another company',
  (SELECT order_count=777 FROM customer_selling_summary WHERE contact_id=:E1));
SELECT qa('SS72 not without the right to view orders, and not signed out',
  (SELECT order_count=777 FROM customer_selling_summary WHERE contact_id=:S2));
SELECT qa('SS73 the public key cannot call it',
  NOT has_function_privilege('anon', 'public.smart_selling_refresh_customer(uuid)', 'EXECUTE'));
UPDATE accounts SET settings = jsonb_set(settings,'{extra_settings,smart_selling_enabled}','false') WHERE id=:D;
SET ROLE authenticated;
SELECT set_config('test.uid', :ADM, false);
SELECT smart_selling_refresh_customer(:S3);
RESET ROLE;
SELECT qa('SS74 it does nothing while the setting is off',
  (SELECT order_count=777 FROM customer_selling_summary WHERE contact_id=:S3));
UPDATE accounts SET settings = jsonb_set(settings,'{extra_settings,smart_selling_enabled}','true') WHERE id=:D;

DELETE FROM orders WHERE order_number='SS-501' AND account_id=:D;
SELECT smart_selling_nightly();
SELECT qa('SS56 the nightly run removes a customer whose only order was deleted, and repairs the rest',
  NOT EXISTS (SELECT 1 FROM customer_selling_summary WHERE contact_id=:S5)
  AND (SELECT order_count<>777 FROM customer_selling_summary WHERE contact_id=:S3));

UPDATE accounts SET settings = jsonb_set(settings,'{extra_settings,smart_selling_enabled}','false') WHERE id=:D;
SET ROLE authenticated;
SELECT set_config('test.uid', :ADM, false);
SELECT qa('SS57 switching off hides everything at once', (SELECT count(*)=0 FROM customer_selling_summary));
RESET ROLE;
SELECT set_config('test.uid', '', false);
REVOKE INSERT, UPDATE, DELETE ON customer_selling_summary, smart_selling_runs FROM authenticated;
REVOKE SELECT ON smart_selling_runs FROM authenticated;
SELECT smart_selling_nightly();
SELECT qa('SS58 and the nightly run clears it away',
  NOT EXISTS (SELECT 1 FROM customer_selling_summary WHERE account_id=:D)
  AND NOT EXISTS (SELECT 1 FROM smart_selling_runs WHERE account_id=:D)
  AND EXISTS (SELECT 1 FROM customer_selling_summary WHERE account_id=:E));

-- ── It can never get in the way of an order ──────────────────
SELECT qa('SS60 no trigger was added to orders, lines or visits',
  NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid WHERE p.proname LIKE 'smart_selling%'));
ALTER TABLE customer_selling_summary RENAME TO customer_selling_summary_gone;
SELECT qa_allowed('SS61 an order still saves when the summary table is missing',
  $$INSERT INTO orders(account_id,user_id,contact_id,order_number,date,total_amount) VALUES
    ('dddd5e11-0000-0000-0000-000000000001','dd115e11-0000-0000-0000-000000000002','dc005e11-0000-0000-0000-000000000001','SS-900','2026-12-26',50)$$);
ALTER TABLE customer_selling_summary_gone RENAME TO customer_selling_summary;
