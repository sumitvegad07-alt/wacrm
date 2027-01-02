-- Bug round two (20270108120000).
\set ON_ERROR_STOP off
\set A '''aaaa0000-0000-0000-0000-000000000001'''
\set U '''11110000-0000-0000-0000-000000000001'''
\set G '''11110000-0000-0000-0000-000000000002'''
\set GP '''aaaa1111-0000-0000-0000-000000000002'''
SELECT set_config('test.uid', :U, false);
UPDATE accounts SET subscription_plan='SFA', module_settings=COALESCE(module_settings,'{}')||'{"route":true,"route_management":true,"target":true}', settings=settings||'{"timezone":"Asia/Kolkata","order_settings":{"hierarchy_enabled":false}}' WHERE id=:A;
INSERT INTO employee_roles(id,account_id,name,permissions) VALUES
 ('ee980000-0000-0000-0000-000000000001',:A,'R2 HR','{"manage_roles":true,"approve_devices":true}'),
 ('ee980000-0000-0000-0000-000000000002',:A,'R2 Sales','{"view_leads":true}');
UPDATE profiles SET employee_role_id='ee980000-0000-0000-0000-000000000002', status='active', account_role='agent' WHERE user_id=:G;

-- S14
INSERT INTO contacts(id,account_id,user_id,name,company,phone,opening_balance) VALUES
 ('c9800000-0000-0000-0000-000000000001',:A,:U,'R2a','R2 Shop','9800000001',50000),
 ('c9800000-0000-0000-0000-000000000002',:A,:U,'R2b','R2 Shop Two','9800000002',NULL);
SELECT qa('S14 a new customer owes the opening balance', (SELECT outstanding_balance FROM contacts WHERE id='c9800000-0000-0000-0000-000000000001')=50000, '');

-- W1
INSERT INTO territories(id,account_id,name,level) VALUES ('78900000-0000-0000-0000-000000000001',:A,'R2 Land',1);
UPDATE contacts SET territory_id='78900000-0000-0000-0000-000000000001' WHERE id='c9800000-0000-0000-0000-000000000001';
INSERT INTO employee_area_assignments(account_id,employee_id,territory_id) SELECT :A,id,'78900000-0000-0000-0000-000000000001' FROM profiles WHERE user_id=:U;
INSERT INTO routes(id,account_id,name,status,primary_assignee_id,created_by) SELECT 'd9800000-0000-0000-0000-000000000001',:A,'R2 Route','draft',(SELECT id FROM profiles WHERE user_id=:U),:U;
SET ROLE authenticated; SELECT set_config('test.uid', :U, false);
SELECT qa_allowed('W1 customers can be imported into a route', $$SELECT route_import_customers('d9800000-0000-0000-0000-000000000001','select',ARRAY['c9800000-0000-0000-0000-000000000001']::uuid[])$$);
RESET ROLE; SELECT set_config('test.uid', :U, false);
SELECT qa('W1a the customer is on the route', EXISTS(SELECT 1 FROM route_customers WHERE route_id='d9800000-0000-0000-0000-000000000001' AND contact_id='c9800000-0000-0000-0000-000000000001'), '');
SELECT qa('W1b both route functions name the partial rule', (SELECT count(*) FROM pg_proc WHERE proname IN ('route_import_customers','route_upsert') AND prosrc LIKE '%contact_id) where one_time_date is null%')=2, '');

-- W10
UPDATE accounts SET settings=settings||'{"territory_settings":{"assignment_mode":"area_wise"}}', module_settings=module_settings||'{"territory":false}' WHERE id=:A;
SELECT qa('W10 no area is demanded while Territory is off', NOT is_area_scoped_account(:A), '');
UPDATE accounts SET module_settings=module_settings||'{"territory":true}' WHERE id=:A;
SELECT qa('W10b it still is while Territory is on', is_area_scoped_account(:A), '');
UPDATE accounts SET settings=settings-'territory_settings' WHERE id=:A;

-- S9
INSERT INTO pipelines(id,account_id,user_id,name) VALUES ('f9800000-0000-0000-0000-000000000001',:A,:U,'R2 Pipe'),('f9800000-0000-0000-0000-000000000002',:A,:U,'R2 Empty');
INSERT INTO pipeline_stages(id,pipeline_id,name,position) VALUES ('f9810000-0000-0000-0000-000000000001','f9800000-0000-0000-0000-000000000001','New',1);
INSERT INTO deals(account_id,user_id,pipeline_id,stage_id,title,contact_id) VALUES (:A,:U,'f9800000-0000-0000-0000-000000000001','f9810000-0000-0000-0000-000000000001','R2 deal','c9800000-0000-0000-0000-000000000001');
SET ROLE authenticated; SELECT set_config('test.uid', :U, false);
SELECT qa_refused('S9 a pipeline with deals cannot be deleted', $$DELETE FROM pipelines WHERE id='f9800000-0000-0000-0000-000000000001'$$);
SELECT qa_allowed('S9b an empty pipeline can', $$DELETE FROM pipelines WHERE id='f9800000-0000-0000-0000-000000000002'$$);
RESET ROLE; SELECT set_config('test.uid', :U, false);
SELECT qa('S9c the deal is still there', EXISTS(SELECT 1 FROM deals WHERE title='R2 deal'), '');

-- S5 and S4
INSERT INTO orders(id,account_id,user_id,contact_id,order_number,date,status,total_amount,sub_total) VALUES
 ('09800000-0000-0000-0000-000000000001',:A,:U,'c9800000-0000-0000-0000-000000000002','R2-1',current_date,'Approved',100,100);
INSERT INTO products(id,account_id,user_id,name,price) VALUES ('a9800000-0000-0000-0000-000000000001',:A,:U,'R2 P1',10),('a9800000-0000-0000-0000-000000000002',:A,:U,'R2 P2',10);
INSERT INTO order_items(id,order_id,product_id,product_name,quantity,price,sub_total,total) VALUES
 ('b9800000-0000-0000-0000-000000000001','09800000-0000-0000-0000-000000000001','a9800000-0000-0000-0000-000000000001','R2 P1',6,10,60,60),
 ('b9800000-0000-0000-0000-000000000002','09800000-0000-0000-0000-000000000001','a9800000-0000-0000-0000-000000000002','R2 P2',4,10,40,40);
INSERT INTO order_dispatches(id,account_id,order_id,dispatch_number) VALUES ('e9800000-0000-0000-0000-000000000001',:A,'09800000-0000-0000-0000-000000000001','R2-D1');
INSERT INTO dispatch_items(dispatch_id,order_item_id,product_name,quantity) VALUES
 ('e9800000-0000-0000-0000-000000000001','b9800000-0000-0000-0000-000000000001','R2 P1',6),('e9800000-0000-0000-0000-000000000001','b9800000-0000-0000-0000-000000000002','R2 P2',4);
SELECT qa('S5 a full dispatch closes the order', (SELECT status FROM orders WHERE order_number='R2-1')='Closed', (SELECT status FROM orders WHERE order_number='R2-1'));
SELECT qa_allowed('S4 the lines of a full dispatch can be replaced', $$DELETE FROM dispatch_items WHERE dispatch_id='e9800000-0000-0000-0000-000000000001'$$);
SELECT qa('S4b the order is open again', (SELECT status='Approved' AND locked_at IS NULL FROM orders WHERE order_number='R2-1'), (SELECT status FROM orders WHERE order_number='R2-1'));
INSERT INTO dispatch_items(dispatch_id,order_item_id,product_name,quantity) SELECT 'e9800000-0000-0000-0000-000000000001',id,product_name,quantity FROM order_items WHERE order_id='09800000-0000-0000-0000-000000000001' AND NOT EXISTS (SELECT 1 FROM dispatch_items WHERE dispatch_id='e9800000-0000-0000-0000-000000000001');
DELETE FROM order_dispatches WHERE id='e9800000-0000-0000-0000-000000000001';
SELECT qa('S5b deleting the dispatch opens and unlocks the order', (SELECT status='Approved' AND locked_at IS NULL FROM orders WHERE order_number='R2-1'), (SELECT status FROM orders WHERE order_number='R2-1'));
UPDATE orders SET status='Closed' WHERE order_number='R2-1';
SELECT qa_refused('S5c a person still cannot reopen a closed order', $$UPDATE orders SET status='Approved' WHERE order_number='R2-1'$$);

-- N1 N5
INSERT INTO orders(id,account_id,user_id,contact_id,order_number,date,status,total_amount,sub_total) VALUES
 ('09800000-0000-0000-0000-000000000002',:A,:U,'c9800000-0000-0000-0000-000000000002','R2-2',current_date,'Cancelled',900,900);
SELECT qa('N1 a product row holds its own lines only', (SELECT (r->>'net_amount')::numeric=60 AND (r->>'product_quantity')::numeric=6 FROM jsonb_array_elements(execute_report(:A,'order',ARRAY['product'],ARRAY['product_quantity','net_amount'])) r WHERE r->>'product'='R2 P1'), execute_report(:A,'order',ARRAY['product'],ARRAY['product_quantity','net_amount'])::text);
SELECT qa('N1b without a product the order total is unchanged', (execute_report(:A,'order','{}'::text[],ARRAY['net_amount'])->0->>'net_amount')::numeric=(SELECT sum(total_amount) FROM orders WHERE account_id=:A AND status NOT IN ('Cancelled','Rejected')), '');
SELECT qa('N5 a cancelled order is still shown when asked for', (execute_report(:A,'order','{}'::text[],ARRAY['net_amount'],'{"status":"Cancelled"}')->0->>'net_amount')::numeric>=900, execute_report(:A,'order','{}'::text[],ARRAY['net_amount'],'{"status":"Cancelled"}')::text);
SELECT qa('N5b DSR leaves it out', (SELECT (r->>'order_amount')::numeric FROM jsonb_array_elements(execute_report(:A,'dsr',ARRAY['user'],ARRAY['order_amount'])) r ORDER BY 1 DESC LIMIT 1)=(SELECT max(s) FROM (SELECT sum(total_amount) s FROM orders WHERE account_id=:A AND status NOT IN ('Cancelled','Rejected') GROUP BY user_id) q), execute_report(:A,'dsr',ARRAY['user'],ARRAY['order_amount'])::text);

-- N6
SELECT qa('N6 collection goes by payment date', (SELECT count(*) FROM pg_proc WHERE proname IN ('dashboard_payment_daily','dashboard_collection_totals') AND prosrc LIKE '%p.payment_date%')=2, '');
SET ROLE authenticated; SELECT set_config('test.uid', :U, false);
SELECT qa_allowed('N6b and the dashboard functions still run', $$SELECT dashboard_collection_totals(p_account_id=>'aaaa0000-0000-0000-0000-000000000001', p_statuses=>ARRAY['Approved','Pending']), (SELECT count(*) FROM dashboard_payment_daily('aaaa0000-0000-0000-0000-000000000001',current_date-7,current_date,ARRAY['Approved','Pending']))$$);
RESET ROLE; SELECT set_config('test.uid', :U, false);
SELECT qa('N6c a rejected payment is not collected', (SELECT sql_select NOT LIKE '%Rejected%' FROM report_registry_measures WHERE module_name='dsr' AND key='payment_collected'), '');

-- N9
INSERT INTO targets(account_id,report_module,measure_key,label,employee_id,period_type,period_start,period_end,target_value) VALUES
 (:A,'order','net_amount','R2 rupees',:GP,'year',date_trunc('year',current_date)::date,(date_trunc('year',current_date)+interval '1 year -1 day')::date,1000),
 (:A,'visit','customer_visit_count','R2 visits',:GP,'year',date_trunc('year',current_date)::date,(date_trunc('year',current_date)+interval '1 year -1 day')::date,50);
SELECT qa('N9 rupees and visits are not added', (SELECT r->'target_value'='null'::jsonb FROM jsonb_array_elements(execute_report(:A,'target',ARRAY['employee'],ARRAY['target_value','achievement_pct'],jsonb_build_object('date_range',jsonb_build_object('start_date',current_date,'end_date',current_date)))) r LIMIT 1), execute_report(:A,'target',ARRAY['employee'],ARRAY['target_value','achievement_pct'],jsonb_build_object('date_range',jsonb_build_object('start_date',current_date,'end_date',current_date)))::text);

-- W2
UPDATE accounts SET settings = settings || '{"order_settings":{"hierarchy_enabled":true,"levels":[{"position":1,"name":"Distributor"},{"position":2,"name":"Dealer"}]}}' WHERE id=:A;
INSERT INTO import_jobs(id,account_id,user_id,module,target_table,file_name) VALUES ('19800000-0000-0000-0000-000000000001',:A,:U,'customers','contacts','r2.csv');
SELECT import_commit('19800000-0000-0000-0000-000000000001','[{"name":"R2 imp","phone":"9800000011","customer_level":"dealer"},{"name":"R2 bad","phone":"9800000012","customer_level":"Nobody"}]'::jsonb,true) AS imp \gset
SELECT qa('W2 import sets the customer level', (SELECT hierarchy_level FROM contacts WHERE phone='9800000011')=2, :'imp');
SELECT qa('W2b an unknown level says so', :'imp' LIKE '%not one of your levels%' OR EXISTS(SELECT 1 FROM import_jobs WHERE id='19800000-0000-0000-0000-000000000001' AND error_sample::text LIKE '%not one of your levels%'), :'imp');

-- W7
INSERT INTO expense_types(id,account_id,expense_name,allowance_type) SELECT '79800000-0000-0000-0000-000000000001',:A,'R2 Travel',(enum_range(NULL::public.expense_allowance_type))[1];
SET ROLE authenticated; SELECT set_config('test.uid', :U, false);
SELECT qa_allowed('W7 the owner can save rate tiers', $$INSERT INTO expense_rate_tiers(expense_type_id) VALUES ('79800000-0000-0000-0000-000000000001')$$);
SELECT set_config('test.uid', :G, false);
SELECT qa_refused('W7b a rep cannot', $$INSERT INTO expense_rate_tiers(expense_type_id) VALUES ('79800000-0000-0000-0000-000000000001')$$);
RESET ROLE; SELECT set_config('test.uid', :U, false);

-- New B, W14
INSERT INTO auth.users(id,email) VALUES ('11110000-0000-0000-0000-000000000098','r2owner@x.test');
INSERT INTO profiles(user_id,full_name,email,account_id,account_role,employee_role_id) VALUES ('11110000-0000-0000-0000-000000000098','R2 Owner','r2owner@x.test',:A,'owner','ee980000-0000-0000-0000-000000000002')
 ON CONFLICT (user_id) DO UPDATE SET account_id=EXCLUDED.account_id, account_role='owner', employee_role_id=EXCLUDED.employee_role_id;
UPDATE employee_roles SET permissions='{"all":true}' WHERE id='ee980000-0000-0000-0000-000000000002';
SELECT qa('B1 Full Access on a role makes its people admins', (SELECT account_role::text FROM profiles WHERE user_id=:G)='admin', '');
UPDATE employee_roles SET permissions='{"view_leads":true}' WHERE id='ee980000-0000-0000-0000-000000000002';
SELECT qa('B2 and taking it away takes it back', (SELECT account_role::text FROM profiles WHERE user_id=:G)='agent', '');
SELECT qa('B3 the owner is never touched', (SELECT account_role::text FROM profiles WHERE user_id='11110000-0000-0000-0000-000000000098')='owner', '');
UPDATE profiles SET employee_role_id='ee980000-0000-0000-0000-000000000001' WHERE user_id=:G;
INSERT INTO employee_devices(id,profile_id,device_id,status) SELECT '59800000-0000-0000-0000-000000000001',id,'R2-dev','pending' FROM profiles WHERE user_id=:U;
SET ROLE authenticated; SELECT set_config('test.uid', :G, false);
UPDATE employee_devices SET status='active' WHERE id='59800000-0000-0000-0000-000000000001';
SELECT qa_allowed('W14 a role maker can create a role', $$INSERT INTO employee_roles(account_id,name,permissions) VALUES ('aaaa0000-0000-0000-0000-000000000001','R2 made','{"view_leads":true}')$$);
SELECT qa_refused('W14b but not one with Full Access', $$INSERT INTO employee_roles(account_id,name,permissions) VALUES ('aaaa0000-0000-0000-0000-000000000001','R2 bad','{"all":true}')$$);
UPDATE employee_roles SET permissions='{"manage_roles":true,"approve_devices":true,"export_contacts":true}' WHERE id='ee980000-0000-0000-0000-000000000001';
RESET ROLE; SELECT set_config('test.uid', :U, false);
SELECT qa('W14c nor change the role they hold', (SELECT NOT permissions ? 'export_contacts' FROM employee_roles WHERE id='ee980000-0000-0000-0000-000000000001'), '');
SELECT qa('W14d and can approve a device', (SELECT status FROM employee_devices WHERE id='59800000-0000-0000-0000-000000000001')='active', '');

-- W8 W20
DELETE FROM notification_outbox;
INSERT INTO tenant_announcements(account_id,title,content) VALUES (NULL,'R2 all','hello');
SELECT qa('W8 an OZZO announcement is queued for every company', (SELECT count(*) FROM notification_outbox WHERE event_type='announcement_published')=(SELECT count(*) FROM accounts WHERE deleted_at IS NULL), '');
SELECT qa('W20 alerts are sent in groups of 100', (SELECT prosrc LIKE '%/ 100 AS batch%' FROM pg_proc WHERE proname='send_pending_push'), '');

-- W21
INSERT INTO route_plan_assignments(id,account_id,route_id,assignee_id,day_of_week,is_active,start_date,end_date) VALUES
 ('69800000-0000-0000-0000-000000000001',:A,'d9800000-0000-0000-0000-000000000001',:GP,1,true,current_date,current_date);
SET ROLE authenticated; SELECT set_config('test.uid', :U, false);
SELECT qa_allowed('W21 a one-day route can be removed', $$SELECT route_planner_remove('69800000-0000-0000-0000-000000000001')$$);
RESET ROLE; SELECT set_config('test.uid', :U, false);
SELECT qa('W21b and is gone', NOT EXISTS(SELECT 1 FROM route_plan_assignments WHERE id='69800000-0000-0000-0000-000000000001'), '');

-- The live check constraint allows auto_midnight; the repo never recorded it.
ALTER TABLE tracking_sessions DROP CONSTRAINT IF EXISTS tracking_sessions_end_reason_check;
-- W12. A shift that ends one hour from now and began yesterday evening.
UPDATE accounts SET module_settings=module_settings||'{"multi_shift":true}' WHERE id=:A;
INSERT INTO shifts(id,account_id,name,start_time,end_time) VALUES ('89800000-0000-0000-0000-000000000001',:A,'R2 Night','23:59','23:58'),('89800000-0000-0000-0000-000000000002',:A,'R2 Day','00:00','23:59');
DELETE FROM employee_shift_assignments WHERE profile_id=:GP;
INSERT INTO employee_shift_assignments(account_id,profile_id,shift_id,effective_from) VALUES (:A,:GP,'89800000-0000-0000-0000-000000000001',current_date-30);
INSERT INTO tracking_sessions(id,account_id,user_id,device_id,started_at) VALUES ('49800000-0000-0000-0000-000000000001',:A,:G,'R2',now()-interval '5 hours');
UPDATE tracking_sessions SET ended_at=now(), end_reason='auto_midnight' WHERE id='49800000-0000-0000-0000-000000000001';
SELECT qa('W12 midnight does not close a night shift', (SELECT ended_at IS NULL FROM tracking_sessions WHERE id='49800000-0000-0000-0000-000000000001'), '');
UPDATE employee_shift_assignments SET shift_id='89800000-0000-0000-0000-000000000002' WHERE profile_id=:GP;
UPDATE tracking_sessions SET ended_at=now(), end_reason='auto_midnight' WHERE id='49800000-0000-0000-0000-000000000001';
SELECT qa('W12b a day shift is closed as before', (SELECT ended_at IS NOT NULL FROM tracking_sessions WHERE id='49800000-0000-0000-0000-000000000001'), '');
UPDATE employee_shift_assignments SET shift_id='89800000-0000-0000-0000-000000000001' WHERE profile_id=:GP;
INSERT INTO tracking_sessions(id,account_id,user_id,device_id,started_at) VALUES ('49800000-0000-0000-0000-000000000002',:A,:G,'R2',now()-interval '60 hours');
SELECT close_finished_night_shifts() AS n \gset
SELECT qa('W12c a forgotten night shift is closed after it ends', (SELECT ended_at IS NOT NULL FROM tracking_sessions WHERE id='49800000-0000-0000-0000-000000000002'), :'n');
