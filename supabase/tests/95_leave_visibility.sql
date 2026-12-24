-- ============================================================
-- 2026-12-24 — an employee's leave is their own
-- (migration 20261224120000_leave_visibility_own_only.sql)
--
-- `leaves_select` read `view_leaves` as an ACCOUNT-WIDE grant. That right is
-- the module-access checkbox, seeded `true` on the default "Sales Executive"
-- role at every signup, so on almost every tenant every field rep saw the whole
-- company's leave. Reported for 001317 Greensew Infratech: two agents each
-- reading the other's requests on the phone.
--
-- The scenario that must never regress is **V2**: a peer holding `view_leaves`
-- sees ZERO rows of someone else's leave. **V7** is its counterweight and is
-- just as load-bearing — `approve_leaves` must keep showing the account's
-- requests, because (founder, 2026-12-24) "if they can't see they can't
-- approve". A change that makes V2 pass by breaking V7 has not fixed anything,
-- it has only moved the damage to the approval queue.
--
-- A SELECT that RLS refuses does not raise, it returns no rows, and an UPDATE
-- whose USING clause hides the row touches nothing and raises nothing either.
-- So these scenarios assert on COUNTs and on the row's value afterwards, never
-- with qa_refused — which would report a silent no-op as "ALLOWED".
-- ============================================================
\set ON_ERROR_STOP on

\set ACCT_A '''aaaa0000-0000-0000-0000-000000000001'''
\set ACCT_B '''bbbb0000-0000-0000-0000-000000000002'''
\set ADMIN_A_UID '''11110000-0000-0000-0000-000000000001'''
\set ADMIN_B_UID '''22220000-0000-0000-0000-000000000001'''

-- Two peers who report to nobody, exactly like Greensew (hierarchy off, not one
-- profile with a manager_id), plus a manager over a third rep, and an HR desk
-- that manages nobody but holds approve_leaves.
\set VIDYA_UID '''95950000-0000-0000-0000-0000000000a1'''
\set PAVAN_UID '''95950000-0000-0000-0000-0000000000a2'''
\set MGR_UID   '''95950000-0000-0000-0000-0000000000a3'''
\set REP_UID   '''95950000-0000-0000-0000-0000000000a4'''
\set HR_UID    '''95950000-0000-0000-0000-0000000000a5'''

\set VIDYA '''95951111-0000-0000-0000-0000000000b1'''
\set PAVAN '''95951111-0000-0000-0000-0000000000b2'''
\set MGR   '''95951111-0000-0000-0000-0000000000b3'''
\set REP   '''95951111-0000-0000-0000-0000000000b4'''
\set HR    '''95951111-0000-0000-0000-0000000000b5'''

\set R_FIELD   '''95952222-0000-0000-0000-0000000000c1'''
\set R_APPROVE '''95952222-0000-0000-0000-0000000000c2'''

\set LT       '''95953333-0000-0000-0000-0000000000d1'''
\set LV_VIDYA '''95954444-0000-0000-0000-0000000000e1'''
\set LV_PAVAN '''95954444-0000-0000-0000-0000000000e2'''
\set LV_REP   '''95954444-0000-0000-0000-0000000000e3'''
\set LV_HR    '''95954444-0000-0000-0000-0000000000e4'''

SELECT set_config('test.uid', :ADMIN_A_UID, false);

-- ── clean slate ─────────────────────────────────────────────
DELETE FROM leave_days WHERE leave_id IN (:LV_VIDYA, :LV_PAVAN, :LV_REP, :LV_HR);
DELETE FROM leaves     WHERE id IN (:LV_VIDYA, :LV_PAVAN, :LV_REP, :LV_HR);
DELETE FROM leave_types WHERE id = :LT;
UPDATE profiles SET manager_id = NULL WHERE id IN (:VIDYA, :PAVAN, :MGR, :REP, :HR);
DELETE FROM profiles WHERE id IN (:VIDYA, :PAVAN, :MGR, :REP, :HR);
DELETE FROM employee_roles WHERE id IN (:R_FIELD, :R_APPROVE);
DELETE FROM accounts WHERE owner_user_id IN (:VIDYA_UID, :PAVAN_UID, :MGR_UID, :REP_UID, :HR_UID);
DELETE FROM auth.users WHERE id IN (:VIDYA_UID, :PAVAN_UID, :MGR_UID, :REP_UID, :HR_UID);

-- on_auth_user_created provisions a WHOLE TENANT for any new auth user, which
-- collides with tenant A and would silently drop every scenario below it. The
-- fixture disables it around its own inserts for the same reason.
ALTER TABLE auth.users DISABLE TRIGGER on_auth_user_created;
INSERT INTO auth.users(id, email) VALUES
 (:VIDYA_UID,'vidya@test.local'), (:PAVAN_UID,'pavan@test.local'),
 (:MGR_UID,'mgr@test.local'),     (:REP_UID,'rep@test.local'),
 (:HR_UID,'hr@test.local');
ALTER TABLE auth.users ENABLE TRIGGER on_auth_user_created;

-- R_FIELD is the default seeded rep role verbatim: view + apply, nothing else.
-- That exact permission set is what used to open the whole company's leave.
INSERT INTO employee_roles(id, account_id, name, permissions, status) VALUES
 (:R_FIELD,   :ACCT_A, 'QA Sales Executive',
  '{"mobile_access": true, "view_leaves": true, "manage_leaves": true}'::jsonb, 'active'),
 (:R_APPROVE, :ACCT_A, 'QA HR Approver',
  '{"view_leaves": true, "manage_leaves": true, "approve_leaves": true}'::jsonb, 'active');

INSERT INTO profiles(id, user_id, full_name, email, account_id, account_role, employee_role_id, manager_id) VALUES
 (:VIDYA, :VIDYA_UID, 'QA Vidya',   'vidya@test.local', :ACCT_A, 'agent', :R_FIELD,   NULL),
 (:PAVAN, :PAVAN_UID, 'QA Pavan',   'pavan@test.local', :ACCT_A, 'agent', :R_FIELD,   NULL),
 (:MGR,   :MGR_UID,   'QA Manager', 'mgr@test.local',   :ACCT_A, 'agent', :R_FIELD,   NULL),
 (:REP,   :REP_UID,   'QA Report',  'rep@test.local',   :ACCT_A, 'agent', :R_FIELD,   :MGR),
 (:HR,    :HR_UID,    'QA HR Desk', 'hr@test.local',    :ACCT_A, 'agent', :R_APPROVE, NULL);

INSERT INTO leave_types(id, account_id, name, status) VALUES
 (:LT, :ACCT_A, 'QA Casual Leave', 'Active');

-- One Pending request each — the shape the reported screenshot showed.
INSERT INTO leaves(id, account_id, employee_id, leave_number, leave_type_id,
                   from_date, to_date, total_days, reason, status, applied_by) VALUES
 (:LV_VIDYA, :ACCT_A, :VIDYA, 'LV-QA-001', :LT, DATE '2027-02-01', DATE '2027-02-01', 1, 'Personal leave',   'Pending', :VIDYA),
 (:LV_PAVAN, :ACCT_A, :PAVAN, 'LV-QA-002', :LT, DATE '2027-02-02', DATE '2027-02-02', 1, 'Going to village', 'Pending', :PAVAN),
 (:LV_REP,   :ACCT_A, :REP,   'LV-QA-003', :LT, DATE '2027-02-03', DATE '2027-02-03', 1, 'Family function',  'Pending', :REP),
 (:LV_HR,    :ACCT_A, :HR,    'LV-QA-004', :LT, DATE '2027-02-04', DATE '2027-02-04', 1, 'Own request',      'Pending', :HR);

INSERT INTO leave_days(leave_id, account_id, employee_id, leave_date, weightage, day_value, status) VALUES
 (:LV_VIDYA, :ACCT_A, :VIDYA, DATE '2027-02-01', 'full', 1.00, 'Pending'),
 (:LV_PAVAN, :ACCT_A, :PAVAN, DATE '2027-02-02', 'full', 1.00, 'Pending'),
 (:LV_REP,   :ACCT_A, :REP,   DATE '2027-02-03', 'full', 1.00, 'Pending'),
 (:LV_HR,    :ACCT_A, :HR,    DATE '2027-02-04', 'full', 1.00, 'Pending');

-- ── V1 — own leave is always visible ────────────────────────
SET ROLE authenticated;
SELECT set_config('test.uid', :VIDYA_UID, false);
SELECT qa('V1 an agent sees their own leave',
          (SELECT count(*) FROM leaves WHERE id = :LV_VIDYA) = 1,
          'read back by its own employee');

-- ── V2 — THE BUG ────────────────────────────────────────────
SELECT qa('V2 view_leaves does NOT show a peer leave',
          (SELECT count(*) FROM leaves WHERE id = :LV_PAVAN) = 0,
          'holder of view_leaves; the peer is not in her tree');

SELECT qa('V2b an agent leave list is their own rows only',
          (SELECT count(*) FROM leaves WHERE account_id = :ACCT_A) = 1,
          'the list the phone renders, not the company list');

-- ── V3 — leave_days follow the parent ───────────────────────
SELECT qa('V3 a peer day rows are hidden too',
          (SELECT count(*) FROM leave_days WHERE leave_id = :LV_PAVAN) = 0,
          'parent and days must agree or the detail screen half-renders');

SELECT qa('V3b own day rows are still visible',
          (SELECT count(*) FROM leave_days WHERE leave_id = :LV_VIDYA) = 1, '');

-- ── V4 — manage_leaves must not grant a write to an unseen row ──
-- An UPDATE policy is checked independently of SELECT, so a raw PATCH by id
-- needs no read at all. This is a separate hole, not a restatement of V2.
UPDATE leaves SET status = 'Approved' WHERE id = :LV_PAVAN;
RESET ROLE;
SELECT set_config('test.uid', :ADMIN_A_UID, false);
SELECT qa('V4 an agent cannot re-status a peer leave by id',
          (SELECT status FROM leaves WHERE id = :LV_PAVAN) = 'Pending',
          'raw UPDATE by a manage_leaves holder changed nothing');

-- ── V5 — an agent may still cancel their OWN pending request ──
SET ROLE authenticated;
SELECT set_config('test.uid', :VIDYA_UID, false);
UPDATE leaves SET status = 'Cancelled' WHERE id = :LV_VIDYA;
SELECT qa('V5 an agent can still cancel their own Pending leave',
          (SELECT status FROM leaves WHERE id = :LV_VIDYA) = 'Cancelled', '');

-- ── V6 — a reporting manager sees their downline ────────────
SELECT set_config('test.uid', :MGR_UID, false);
SELECT qa('V6 a manager sees a direct report leave',
          (SELECT count(*) FROM leaves WHERE id = :LV_REP) = 1,
          'approver = reporting manager at any depth');
SELECT qa('V6b but not an unrelated peer leave',
          (SELECT count(*) FROM leaves WHERE id = :LV_PAVAN) = 0, '');

-- ── V7 — approve_leaves must still see, or approvals break ──
-- The HR desk manages nobody and holds approve_leaves — the shape an account
-- uses to appoint an approver without a reporting tree.
SELECT set_config('test.uid', :HR_UID, false);
SELECT qa('V7 approve_leaves still shows the account leave',
          (SELECT count(*) FROM leaves WHERE id = :LV_PAVAN) = 1,
          'if they cannot see it they cannot approve it');
UPDATE leaves SET status = 'Approved' WHERE id = :LV_PAVAN;
SELECT qa('V7b and can decide on it',
          (SELECT status FROM leaves WHERE id = :LV_PAVAN) = 'Approved', '');

-- V7c — a reporting manager can decide on a report without holding the right
-- at all. This is the path an account gets for free by filling in the tree.
SELECT set_config('test.uid', :MGR_UID, false);
UPDATE leaves SET status = 'Approved' WHERE id = :LV_REP;
SELECT qa('V7c a reporting manager can approve a report leave',
          (SELECT status FROM leaves WHERE id = :LV_REP) = 'Approved', '');

-- ── V8 — admin still sees everything ────────────────────────
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('test.uid', :ADMIN_A_UID, false);
SELECT qa('V8 an admin sees every leave in the account',
          (SELECT count(*) FROM leaves WHERE account_id = :ACCT_A) = 4, '');

-- ── V9 — tenancy is untouched ───────────────────────────────
SELECT set_config('test.uid', :ADMIN_B_UID, false);
SELECT qa('V9 another tenant admin sees none of it',
          (SELECT count(*) FROM leaves WHERE account_id = :ACCT_A) = 0, '');

RESET ROLE;
SELECT set_config('test.uid', '', false);
