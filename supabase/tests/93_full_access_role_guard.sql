-- ============================================================
-- 2026-12-14 — the last Full Access role cannot be deleted
-- (migration 20261214120000_protect_last_full_access_role.sql)
--
-- Customer 001317 deleted its seeded "Admin" role — the account's only role
-- carrying permissions {"all": true}. profiles.employee_role_id is ON DELETE
-- SET NULL (migration 054), so the delete also unhooked the owner, and the
-- Roles editor could only ever REMOVE the wildcard, never grant it: the tenant
-- was left unable to appoint an admin at all. The web app now refuses it, but
-- the app is not the ceiling — this file is about the database refusing it.
--
-- The scenario that MUST NOT regress is G5: deleting an account still cascades
-- its roles away. A guard that blocks the cascade would break every tenant
-- purge and this suite's own fixture, which clears its tenants by deleting the
-- account row.
-- ============================================================
\set ON_ERROR_STOP on

\set ACCT_A '''aaaa0000-0000-0000-0000-000000000001'''
\set ACCT_B '''bbbb0000-0000-0000-0000-000000000002'''
\set ADMIN  '''11110000-0000-0000-0000-000000000001'''

-- Roles created by this file only, so re-running is clean.
\set R_FULL   '''93930000-0000-0000-0000-0000000f0001'''
\set R_FULL2  '''93930000-0000-0000-0000-0000000f0002'''
\set R_PLAIN  '''93930000-0000-0000-0000-0000000e0001'''
\set R_B_FULL '''93930000-0000-0000-0000-0000000b0001'''
-- A throwaway tenant for the cascade scenario, so G5 never touches A or B.
\set PURGE_USER '''93910000-0000-0000-0000-000000000001'''
\set PURGE_ACCT '''93920000-0000-0000-0000-000000000001'''
\set R_PURGE    '''93930000-0000-0000-0000-0000000c0001'''

SELECT set_config('test.uid', :ADMIN, false);

-- A previous run leaves protected rows behind, and the guard will not let them
-- go while they still carry the wildcard — strip it first, exactly as an admin
-- would have to.
UPDATE employee_roles SET permissions = '{}'::jsonb
 WHERE id IN (:R_FULL, :R_FULL2, :R_PLAIN, :R_B_FULL, :R_PURGE);
DELETE FROM employee_roles WHERE id IN (:R_FULL, :R_FULL2, :R_PLAIN, :R_B_FULL, :R_PURGE);
-- `OR owner_user_id` as well as the id: an aborted earlier run can leave an
-- account that on_auth_user_created provisioned under a different id, and
-- accounts.owner_user_id would then block the auth.users delete below.
DELETE FROM accounts WHERE id = :PURGE_ACCT OR owner_user_id = :PURGE_USER;
DELETE FROM auth.users WHERE id = :PURGE_USER;

-- Tenant A: one wildcard role and one ordinary role — the shape every
-- provisioned account is seeded with (Admin + Sales Executive).
INSERT INTO employee_roles(id, account_id, name, description, permissions, status) VALUES
 (:R_FULL,  :ACCT_A, 'Admin',           'Full administrative access', '{"all": true}'::jsonb,          'active'),
 (:R_PLAIN, :ACCT_A, 'Sales Executive', 'Mobile-only field rep',      '{"view_contacts": true}'::jsonb, 'active');

-- Tenant B gets its own wildcard role: the count must be per ACCOUNT. A guard
-- that counted globally would happily let B delete its last one while A still
-- had one.
INSERT INTO employee_roles(id, account_id, name, permissions, status) VALUES
 (:R_B_FULL, :ACCT_B, 'Admin', '{"all": true}'::jsonb, 'active');

-- ── G1 — an ordinary role is not protected ───────────────────
SELECT qa_allowed('G1 an ordinary role can be deleted',
  format('DELETE FROM employee_roles WHERE id = %L', :R_PLAIN));

-- ── G2 — the one that happened to 001317 ─────────────────────
SELECT qa_refused('G2 the only Full Access role cannot be deleted',
  format('DELETE FROM employee_roles WHERE id = %L', :R_FULL));

SELECT qa('G2b and it is still there afterwards',
  EXISTS (SELECT 1 FROM employee_roles WHERE id = :R_FULL),
  'rows=' || (SELECT count(*) FROM employee_roles WHERE id = :R_FULL));

-- ── G3 / G4 — a second wildcard role unlocks the first ───────
INSERT INTO employee_roles(id, account_id, name, permissions, status) VALUES
 (:R_FULL2, :ACCT_A, 'Co-Admin', '{"all": true}'::jsonb, 'active');

SELECT qa_allowed('G3 one of two Full Access roles can be deleted',
  format('DELETE FROM employee_roles WHERE id = %L', :R_FULL2));

SELECT qa_refused('G4 and then the survivor is protected again',
  format('DELETE FROM employee_roles WHERE id = %L', :R_FULL));

-- ── G5 — THE REGRESSION TO WATCH: a tenant purge still works ─
-- accounts → employee_roles is ON DELETE CASCADE. If the guard fires inside
-- that cascade, no account can ever be deleted again and this suite's own
-- fixture stops being able to clear its tenants.
-- The runner disables auth.users triggers before the suite, but 00_fixture.sql
-- switches on_auth_user_created back ON at its last line. So creating a login
-- here PROVISIONS A WHOLE TENANT, and the account insert below then collides
-- with idx_accounts_one_per_owner — which is how the first run of this file
-- aborted, taking G5, G6 and G7 with it. Same trap as the partner portal hit.
ALTER TABLE auth.users DISABLE TRIGGER on_auth_user_created;
INSERT INTO auth.users(id, email) VALUES (:PURGE_USER, 'purge@test.local');
INSERT INTO accounts(id, name, owner_user_id) VALUES (:PURGE_ACCT, 'Purge Me', :PURGE_USER);
ALTER TABLE auth.users ENABLE TRIGGER on_auth_user_created;
INSERT INTO employee_roles(id, account_id, name, permissions, status) VALUES
 (:R_PURGE, :PURGE_ACCT, 'Admin', '{"all": true}'::jsonb, 'active');

SELECT qa_allowed('G5 deleting an account still cascades its Full Access role away',
  format('DELETE FROM accounts WHERE id = %L', :PURGE_ACCT));

SELECT qa('G5b the cascaded role is gone',
  NOT EXISTS (SELECT 1 FROM employee_roles WHERE id = :R_PURGE),
  'rows=' || (SELECT count(*) FROM employee_roles WHERE id = :R_PURGE));

-- ── G6 — the count is per account, not global ────────────────
SELECT qa_refused('G6 tenant B cannot delete its own last Full Access role',
  format('DELETE FROM employee_roles WHERE id = %L', :R_B_FULL));

-- ── G7 — an inactive wildcard role still counts ──────────────
-- Pinning the choice rather than leaving it to be discovered: status does not
-- enter into it. An account whose only Full Access role is switched off keeps
-- that role, because re-activating it is the one move that still works.
UPDATE employee_roles SET status = 'inactive' WHERE id = :R_B_FULL;

SELECT qa_refused('G7 an inactive Full Access role is still the last one',
  format('DELETE FROM employee_roles WHERE id = %L', :R_B_FULL));

-- ── Clean up, so a re-run starts where this file expects ─────
-- The guard means these cannot simply be deleted: drop the wildcard first,
-- which is the documented way out for a tenant that really wants the role gone.
UPDATE employee_roles SET permissions = '{}'::jsonb WHERE id IN (:R_FULL, :R_B_FULL);
DELETE FROM employee_roles WHERE id IN (:R_FULL, :R_B_FULL);
DELETE FROM auth.users WHERE id = :PURGE_USER;
