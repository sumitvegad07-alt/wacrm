-- Smart Selling: bring ONE customer up to date now, not at the next 10-minute run.
--
-- The founder booked an order at 14:32 and the shop still said "due since last 8
-- days" until the 14:40 run. The phone now calls this after it saves an order and
-- when a customer is opened.
--
-- Still NOT a trigger on orders: a fault here must never stop an order saving.
-- The 10-minute and nightly runs stay as they are and remain the safety net.
--
-- Needs 20261227120000_smart_selling_summary.sql.

CREATE OR REPLACE FUNCTION public.smart_selling_refresh_customer(p_contact_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
-- If a big run is holding this customer, give up: that run is doing the work.
SET lock_timeout = '2s'
AS $$
DECLARE
  -- Null unless the caller's company has it switched on AND they may view orders.
  v_account uuid := public.smart_selling_reader_account();
BEGIN
  -- Silent for a customer of another company, so it cannot be used to ask
  -- whether one exists.
  IF v_account IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.contacts c WHERE c.id = p_contact_id AND c.account_id = v_account
  ) THEN
    RETURN;
  END IF;
  PERFORM public.smart_selling_compute(v_account, ARRAY[p_contact_id]);
END;
$$;

COMMENT ON FUNCTION public.smart_selling_refresh_customer(uuid) IS
  'Recalculates one customer''s buying pattern for a signed-in user of that company. Returns nothing; the figures are read from customer_selling_summary under its own rules.';

REVOKE ALL ON FUNCTION public.smart_selling_refresh_customer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.smart_selling_refresh_customer(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
