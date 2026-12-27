# Rollback: Smart Selling, Stage 1

Migrations: `20261227120000_smart_selling_summary.sql` and `20261227160000_smart_selling_refresh_customer.sql`

Switching **Smart Selling** off in Organisation Settings hides it at once and needs no rollback.
Everything below is worked out from orders and visits, so dropping it loses no customer data.

```sql
SELECT cron.unschedule('smart-selling-tick');
SELECT cron.unschedule('smart-selling-nightly');
DROP TABLE IF EXISTS public.customer_selling_summary;
DROP TABLE IF EXISTS public.smart_selling_runs;
DROP FUNCTION IF EXISTS public.smart_selling_refresh_customer(uuid);
DROP FUNCTION IF EXISTS public.smart_selling_nightly();
DROP FUNCTION IF EXISTS public.smart_selling_tick();
DROP FUNCTION IF EXISTS public.smart_selling_refresh_account(uuid, boolean);
DROP FUNCTION IF EXISTS public.smart_selling_compute(uuid, uuid[], date);
DROP FUNCTION IF EXISTS public.smart_selling_reader_account();
DROP FUNCTION IF EXISTS public.smart_selling_enabled(uuid);
DROP INDEX IF EXISTS public.idx_orders_account_updated_at;
NOTIFY pgrst, 'reload schema';
```
