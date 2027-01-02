-- Own rights, own leave, suppliers (20270106120000). Bugs S1 S2 S3 S8 M1 M2 M4.
\set ON_ERROR_STOP on
\set A '''aaaa0000-0000-0000-0000-000000000001'''
\set U '''11110000-0000-0000-0000-000000000001'''
\set G '''11110000-0000-0000-0000-000000000002'''
\set GP '''aaaa1111-0000-0000-0000-000000000002'''
SELECT set_config('test.uid', :U, false);
INSERT INTO employee_roles(id,account_id,name,permissions) VALUES
 ('ee990000-0000-0000-0000-000000000001',:A,'QA99 Full','{"all":true}'),
 ('ee990000-0000-0000-0000-000000000002',:A,'QA99 Rep','{"manage_leaves":true,"view_leaves":true,"create_orders":true,"edit_orders":true,"manage_order_status":true}');
UPDATE profiles SET employee_role_id='ee990000-0000-0000-0000-000000000002', status='active', account_role='agent' WHERE user_id=:G;
INSERT INTO leave_types(id,account_id,name,status) VALUES ('ab990000-0000-0000-0000-000000000001',:A,'QA99','Active');
INSERT INTO leaves(id,account_id,employee_id,leave_number,leave_type_id,from_date,to_date,total_days,reason,status) VALUES
 ('1e990000-0000-0000-0000-000000000001',:A,:GP,'LV-QA99-1','ab990000-0000-0000-0000-000000000001',current_date+300,current_date+300,1,'x','Approved');
INSERT INTO leave_days(leave_id,account_id,employee_id,leave_date,weightage,day_value,status) VALUES
 ('1e990000-0000-0000-0000-000000000001',:A,:GP,current_date+300,'full',1,'Approved');

SET ROLE authenticated; SELECT set_config('test.uid', :G, false);
SELECT qa_refused('S1 a rep cannot take the Full Access role', $$UPDATE profiles SET employee_role_id='ee990000-0000-0000-0000-000000000001' WHERE user_id='11110000-0000-0000-0000-000000000002'$$);
SELECT qa_allowed('S1b a rep can still change their own name', $$UPDATE profiles SET full_name='QA Rep' WHERE user_id='11110000-0000-0000-0000-000000000002'$$);
SELECT qa_refused('S2 approved leave cannot be extended by its owner', $$SELECT update_leave_request('1e990000-0000-0000-0000-000000000001','ab990000-0000-0000-0000-000000000001',current_date+300,current_date+309,(SELECT jsonb_agg(jsonb_build_object('date',d::text,'weightage','full')) FROM leave_eligible_dates('aaaa1111-0000-0000-0000-000000000002',current_date+300,current_date+309) d),'x','y')$$);
SELECT qa_refused('S2b nor by writing a day row directly', $$INSERT INTO leave_days(leave_id,account_id,employee_id,leave_date,weightage,day_value,status) VALUES ('1e990000-0000-0000-0000-000000000001','aaaa0000-0000-0000-0000-000000000001','aaaa1111-0000-0000-0000-000000000002',current_date+301,'full',1,'Approved')$$);
SELECT qa_refused('S3 cancelling own approved leave says no', $$SELECT update_leave_status('1e990000-0000-0000-0000-000000000001','Cancelled','x')$$);
SELECT qa_allowed('S2c a rep can apply for own leave', $$SELECT create_leave_request('aaaa1111-0000-0000-0000-000000000002','ab990000-0000-0000-0000-000000000001',current_date+310,current_date+312,(SELECT jsonb_agg(jsonb_build_object('date',d::text,'weightage','full')) FROM leave_eligible_dates('aaaa1111-0000-0000-0000-000000000002',current_date+310,current_date+312) d),'x',NULL,NULL,'1e990000-0000-0000-0000-000000000002')$$);
SELECT qa_allowed('S2d and change it while Pending', $$SELECT update_leave_request('1e990000-0000-0000-0000-000000000002','ab990000-0000-0000-0000-000000000001',current_date+310,current_date+314,(SELECT jsonb_agg(jsonb_build_object('date',d::text,'weightage','full')) FROM leave_eligible_dates('aaaa1111-0000-0000-0000-000000000002',current_date+310,current_date+314) d),'x')$$);
SELECT qa_allowed('S3b and withdraw it', $$SELECT update_leave_status('1e990000-0000-0000-0000-000000000002','Cancelled')$$);
SELECT create_leave_request((SELECT id FROM profiles WHERE user_id=:U),'ab990000-0000-0000-0000-000000000001',current_date+320,current_date+324,(SELECT jsonb_agg(jsonb_build_object('date',d::text,'weightage','full')) FROM leave_eligible_dates((SELECT id FROM profiles WHERE user_id=:U),current_date+320,current_date+324) d),'x',NULL,NULL,'1e990000-0000-0000-0000-000000000003') AS receipt \gset
SELECT qa('A10 applying for a colleague gives the number back', (:'receipt'::jsonb->>'leave_number') IS NOT NULL, :'receipt');
RESET ROLE; SELECT set_config('test.uid', :U, false);
SELECT qa('A10b and the total is not 0', (SELECT total_days FROM leaves WHERE id='1e990000-0000-0000-0000-000000000003') > 0, '');
SELECT qa('S2e the approved leave still has one day', (SELECT count(*) FROM leave_days WHERE leave_id='1e990000-0000-0000-0000-000000000001')=1, '');
UPDATE profiles SET status='inactive' WHERE user_id=:G;
SET ROLE authenticated; SELECT set_config('test.uid', :G, false);
SELECT qa_refused('S1c a removed employee cannot come back alone', $$UPDATE profiles SET status='active' WHERE user_id='11110000-0000-0000-0000-000000000002'$$);
SELECT set_config('test.uid', :U, false);
SELECT qa_allowed('S1d an admin may change own role', $$UPDATE profiles SET employee_role_id='ee990000-0000-0000-0000-000000000001' WHERE user_id='11110000-0000-0000-0000-000000000001'$$);
SELECT qa_allowed('S3c an admin can cancel an approved leave', $$SELECT update_leave_status('1e990000-0000-0000-0000-000000000001','Cancelled','x')$$);
RESET ROLE; SELECT set_config('test.uid', :U, false);
UPDATE profiles SET status='active' WHERE user_id=:G;

UPDATE accounts SET settings = settings || '{"order_settings":{"hierarchy_enabled":true,"levels":[{"position":1,"name":"Distributor"},{"position":2,"name":"Dealer"}]},"payment_settings":{"credit_limit_enforcement":"warn","enable_credit_days":false},"extra_settings":{"customer_mapping_mode":"area"}}' WHERE id=:A;
INSERT INTO territories(id,account_id,name,level,parent_id) VALUES ('79900000-0000-0000-0000-000000000001',:A,'QA99 Land',1,NULL),('79900000-0000-0000-0000-000000000002',:A,'QA99 State',2,'79900000-0000-0000-0000-000000000001');
INSERT INTO contacts(id,account_id,user_id,name,company,phone,hierarchy_level,territory_id) VALUES
 ('c9900000-0000-0000-0000-000000000001',:A,:U,'QA99a','QA99 Dist','9900000001',1,'79900000-0000-0000-0000-000000000002'),
 ('c9900000-0000-0000-0000-000000000002',:A,:U,'QA99b','QA99 Dealer','9900000002',2,'79900000-0000-0000-0000-000000000002');
INSERT INTO orders(id,account_id,user_id,order_number,contact_id,status,total_amount) VALUES ('0d990000-0000-0000-0000-000000000001',:A,:U,'QA99-1','c9900000-0000-0000-0000-000000000002','Approved',900);
UPDATE contacts SET credit_limit=100 WHERE id='c9900000-0000-0000-0000-000000000002';
UPDATE accounts SET settings = jsonb_set(settings,'{payment_settings,credit_limit_enforcement}','"block"') WHERE id=:A;
SELECT set_config('test.uid', :G, false);
INSERT INTO customer_channel_parents(account_id,territory_id,hierarchy_level,parent_contact_id) VALUES (:A,'79900000-0000-0000-0000-000000000002',1,'c9900000-0000-0000-0000-000000000001');
SELECT qa('M2 an order from before the mapping gets its supplier', (SELECT parent_contact_id FROM orders WHERE order_number='QA99-1')='c9900000-0000-0000-0000-000000000001','');
SELECT qa_refused('S8 a bigger order is still refused', $$UPDATE orders SET total_amount=5000 WHERE order_number='QA99-1'$$);
SELECT qa_allowed('S8b but it can be cancelled', $$UPDATE orders SET status='Cancelled' WHERE order_number='QA99-1'$$);
UPDATE contacts SET is_active=false WHERE id='c9900000-0000-0000-0000-000000000001';
SELECT qa('M4 an inactive supplier supplies nobody', (SELECT parent_id IS NULL FROM contacts WHERE id='c9900000-0000-0000-0000-000000000002'),'');
UPDATE contacts SET is_active=true WHERE id='c9900000-0000-0000-0000-000000000001';
SELECT qa('M4b and is back when active again', (SELECT parent_id FROM contacts WHERE id='c9900000-0000-0000-0000-000000000002')='c9900000-0000-0000-0000-000000000001','');
SELECT set_config('test.uid', '', false);
