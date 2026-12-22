-- ============================================================
-- Product Category and Product Sub-Category must never be the same query.
--
-- They were, on the `order` module, for both the dimension and the filter, and
-- nothing noticed because a report that repeats the category under a different
-- heading looks plausible. These scenarios assert the DIFFERENCE, not the text,
-- so they keep biting if someone pastes one definition over the other again.
-- ============================================================
\set ON_ERROR_STOP on

-- ── S1-S2: the two dimensions differ, and neither is the bare legacy column ──
SELECT qa('S1 order category and sub-category are different queries',
  (SELECT COUNT(DISTINCT sql_select) FROM report_registry_dimensions
    WHERE module_name = 'order'
      AND key IN ('product_category', 'product_subcategory')) = 2);

SELECT qa('S2 order category reads the category TABLE, not products.category',
  (SELECT sql_select FROM report_registry_dimensions
    WHERE module_name = 'order' AND key = 'product_category') LIKE '%pcat%');

-- A sub-category is a category WITH A PARENT. Without this the two collapse
-- back into the same answer even with different text.
SELECT qa('S3 sub-category is defined by having a parent',
  (SELECT sql_select FROM report_registry_dimensions
    WHERE module_name = 'order' AND key = 'product_subcategory') LIKE '%parent_id%');

-- ── S4-S5: the filters match the dimensions ─────────────────────────────────
SELECT qa('S4 order category and sub-category FILTERS are different too',
  (SELECT COUNT(DISTINCT sql_where) FROM report_registry_filters
    WHERE module_name = 'order'
      AND key IN ('product_category', 'product_subcategory')) = 2);

SELECT qa('S5 the sub-category filter requires a parent',
  (SELECT sql_where FROM report_registry_filters
    WHERE module_name = 'order' AND key = 'product_subcategory') LIKE '%parent_id IS NOT NULL%');

-- ── S6: THE ALIAS TRAP ──────────────────────────────────────────────────────
-- The order module already binds `pc` to CONTACTS (order_parent). If the
-- category join ever reuses pc or pcp, a report grouped by parent customer and
-- product category at once silently reads a contact as a category.
SELECT qa('S6 order category join does not reuse the pc alias held by contacts',
  (SELECT sql_join FROM report_registry_joins
    WHERE module_name = 'order' AND join_key = 'categories')
    NOT LIKE '%product_categories pc %'
  AND (SELECT sql_join FROM report_registry_joins
        WHERE module_name = 'order' AND join_key = 'categories')
    NOT LIKE '%product_categories pcp %');

SELECT qa('S7 the contacts alias pc is still what order_parent binds',
  (SELECT sql_join FROM report_registry_joins
    WHERE module_name = 'order' AND join_key = 'order_parent') LIKE '%contacts pc %');

-- ── S8: every module that offers both keys keeps them distinct ──────────────
-- The real guard. quotation, deal and ageing_product were already right; this
-- fails if any module ever ships the two as one query again.
SELECT qa('S8 no module defines category and sub-category identically',
  NOT EXISTS (
    SELECT 1
      FROM report_registry_dimensions a
      JOIN report_registry_dimensions b
        ON a.module_name = b.module_name
       AND a.sql_select  = b.sql_select
     WHERE a.key = 'product_category'
       AND b.key = 'product_subcategory'
  ));
