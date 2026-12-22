-- ============================================================
-- Order reports: Product Category and Product Sub-Category were the SAME query
--
-- WHAT WAS WRONG
-- Both the dimension and the filter, for both keys, on the `order` module read
-- the legacy free-text column:
--
--     product_category     -> COALESCE(p.category, 'General')
--     product_subcategory  -> COALESCE(p.category, 'General')
--
-- Identical. So grouping an order report by Sub-Category silently repeated the
-- Category, and filtering by one filtered by the other.
--
-- Worse, products.category is the OLD text column. Of 400 products sampled in
-- production, 285 carry a category_id and those rows have category = NULL, so
-- every properly categorised product was filed under 'General'. Product Summary
-- and every order report grouped by category have been reading that way.
--
-- `quotation`, `deal` and `ageing_product` were already correct. Only `order`
-- was wrong, and `sales` reads the order module, so this fixes both.
--
-- THE FIVE QUESTIONS
-- 1. What breaks if this is wrong? Order reports grouped or filtered by
--    category change their numbers -- which is the POINT, but it means a saved
--    report that read 'General' for everything will now read real category
--    names. Nothing is deleted and no order row is touched.
-- 2. What existing data does it touch? None. Only four registry rows and one
--    join definition.
-- 3. Can it run twice? Yes. Each statement deletes its own row first, so a
--    re-run lands in the same state whether or not the row was there.
-- 4. How is it rolled back? ROLLBACK note at the foot of this file.
-- 5. What did we verify first? Read live production: the four broken rows, the
--    correct quotation/deal versions, the full alias map, and the 285-of-400
--    products whose category_id is set while category is NULL.
--
-- THE ALIAS TRAP -- why this does NOT copy quotation's join verbatim
-- quotation/deal/ageing_product name their category joins pc and pcp. The ORDER
-- module already has:
--
--     order_parent -> LEFT JOIN contacts pc ON base.parent_contact_id = pc.id
--
-- so in THIS module `pc` is a CONTACT. Reusing it would collide the moment a
-- report grouped by parent customer and product category together, which is an
-- ordinary distributor report. Hence pcat / pcatp here, which nothing else uses.
-- ============================================================

-- ── The join ────────────────────────────────────────────────────────────────
delete from public.report_registry_joins
 where module_name = 'order' and join_key = 'categories';

insert into public.report_registry_joins (module_name, join_key, sql_join)
values (
  'order',
  'categories',
  'LEFT JOIN product_categories pcat ON p.category_id = pcat.id '
  'LEFT JOIN product_categories pcatp ON pcat.parent_id = pcatp.id'
);

-- ── Dimensions ──────────────────────────────────────────────────────────────
delete from public.report_registry_dimensions
 where module_name = 'order' and key in ('product_category', 'product_subcategory');

insert into public.report_registry_dimensions
  (module_name, key, label, sql_select, required_joins)
values
  -- A product filed under a CHILD category reports under its PARENT here, so
  -- "Beverages" totals include "Soft Drinks". p.category is kept as the last
  -- resort for products never migrated off the text column.
  ('order', 'product_category', 'Product Category',
   'COALESCE(pcatp.name, pcat.name, p.category, ''Uncategorized'')',
   '["order_items", "products", "categories"]'::jsonb),
  -- Only a category that HAS a parent is a sub-category. A top-level category
  -- reports '-' rather than repeating itself, which is the whole difference
  -- between this and the row above.
  ('order', 'product_subcategory', 'Product Sub-Category',
   'CASE WHEN pcat.parent_id IS NOT NULL THEN pcat.name ELSE ''-'' END',
   '["order_items", "products", "categories"]'::jsonb);

-- ── Filters ─────────────────────────────────────────────────────────────────
delete from public.report_registry_filters
 where module_name = 'order' and key in ('product_category', 'product_subcategory');

insert into public.report_registry_filters
  (module_name, key, label, sql_where, required_joins)
values
  ('order', 'product_category', 'Product Category',
   'COALESCE(pcatp.name, pcat.name, p.category) = ($2::jsonb->>''product_category'')',
   '["order_items", "products", "categories"]'::jsonb),
  ('order', 'product_subcategory', 'Product Sub-Category',
   'pcat.name = ($2::jsonb->>''product_subcategory'') AND pcat.parent_id IS NOT NULL',
   '["order_items", "products", "categories"]'::jsonb);

-- ── ROLLBACK ────────────────────────────────────────────────────────────────
-- To restore the previous (incorrect) behaviour exactly:
--
--   delete from public.report_registry_joins
--    where module_name = 'order' and join_key = 'categories';
--   update public.report_registry_dimensions
--      set sql_select = 'COALESCE(p.category, ''General'')',
--          required_joins = '["order_items","products"]'::jsonb
--    where module_name = 'order'
--      and key in ('product_category','product_subcategory');
--   update public.report_registry_filters
--      set sql_where = 'p.category = ($2::jsonb->>''' || key || ''')',
--          required_joins = '["order_items","products"]'::jsonb
--    where module_name = 'order'
--      and key in ('product_category','product_subcategory');
--
-- Note what a rollback costs: category figures go back to reading 'General'
-- for the 285-in-400 products that have a real category.
