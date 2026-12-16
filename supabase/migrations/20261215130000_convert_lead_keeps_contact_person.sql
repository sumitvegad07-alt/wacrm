-- ════════════════════════════════════════════════════════════════════════════
-- Converting a lead must keep the CONTACT PERSON.
--
-- Founder, 2026-12-15:
--
--   "Lead se customer convert karte waqt contact person ka naam gayab ho jata
--    he, which is again not ideal."
--
-- Reproduced on the demo tenant and written up as BUGS.md #1: lead
-- "Ashirwad Residency", contact person "Jignesh Patel" → after Convert to
-- Customer the customer's Contact Person reads "Ashirwad Residency" and
-- Jignesh Patel is gone. BUGS.md guessed the live function was older than
-- migration 095. It is not. It is a DIFFERENT function.
--
-- THE ACTUAL CAUSE — AN OVERLOAD NOBODY NOTICED.
--
--   * 092_deal_numbers_and_timeline created
--       convert_lead_to_customer(p_lead_id uuid, p_hierarchy_level integer)
--     — TWO arguments, because the Customer Level prompt needed one.
--   * 095_leads_company_phone then fixed the name mapping in
--       convert_lead_to_customer(p_lead_id uuid)
--     — ONE argument.
--
-- Postgres keeps both: they are different functions with the same name. Both
-- repos call the TWO-argument one (`{ p_lead_id, p_hierarchy_level }` in
-- wacrm-web src/app/(dashboard)/leads/[id]/page.tsx and in wacrm-mobile
-- app/leads/[id].tsx), so 095's fix has never run in production even once.
-- The 092 body is what every conversion in this product has actually used,
-- and it writes:
--
--     name    <- v_lead.name        -- the BUSINESS, into the person's field
--     company <- v_lead.company     -- NULL on most leads
--     (v_lead.contact_person is never read at all)
--
-- So the person's name is not "lost" in transit — it was never copied, and
-- the business name was written over the top of the field meant for it.
-- That also matches [[customer-name-is-the-business]]: `leads.company` /
-- `leads.name` is the firm, `leads.contact_person` is the human.
--
-- FOUR MORE THINGS 092 DROPS that 095 copies, and that are equally gone from
-- every customer ever converted on this product:
--
--   1. address, city, state, country, latitude, longitude — the whole postal
--      and geo-tagged position of the business. A converted customer cannot
--      be geofenced for visits because it has no coordinates.
--   2. The lead's custom field values (lead_custom_values → contact_custom_values).
--   3. The lead's notes (lead_notes → contact_notes).
--   4. Open tasks are not re-pointed at the customer, so every follow-up
--      planned while it was a lead stays attached to a retired lead.
--
-- And one thing 092 does that is worse than dropping data: when a contact
-- already exists on the same phone number it UPDATEs that contact's `name` to
-- the lead's business name — overwriting a real contact person on a customer
-- that may have been on the books for years. That branch is kept (merging on
-- phone is deliberate) but it no longer overwrites a value that is already
-- there: COALESCE now runs the other way round, existing value first.
--
-- WHAT THIS MIGRATION DOES. Replaces the TWO-argument function with 095's
-- mapping and 095's copying, plus the hierarchy level and the timeline work
-- that are 092's own and must stay. The ONE-argument function is then
-- redefined to simply call the two-argument one with a NULL level, so the two
-- can never drift apart again — which is the whole fault being fixed here.
--
-- NOT TOUCHED ON PURPOSE: `area` and `territory_id`. `contacts` derives
-- `territory_name` / `needs_territory_review` from a trigger of its own
-- (see the territory denormalisation work), and writing those two columns
-- straight from the lead would fight it. Conversion carries the postal
-- address, which is what that trigger reads.
--
-- Five questions, per docs/engineering/WORKING-AGREEMENT.md:
--
--  1. Second FK between these tables? No. No column, table, FK, index,
--     trigger or policy is added or dropped. Two function bodies change.
--  2. Does a touched column appear in a `.select()` string? `contacts.name`
--     and `contacts.company` appear in dozens, in both repos. Neither their
--     type nor their presence changes — only WHICH of the lead's two names
--     lands in which, which is the fix. Existing customers are not rewritten
--     (see below).
--  3. New trigger / policy / constraint on a written table? None.
--  4. Can an existing row fail the new rule? No row is validated or
--     rewritten. A lead with no `contact_person` still resolves to
--     `lead.name` exactly as before, so a tenant that never filled the field
--     sees the same result it got yesterday.
--  5. A tenant who has not configured this feature? Conversion is not
--     configurable. A CRM-only tenant with hierarchy off passes
--     p_hierarchy_level = NULL and reaches the identical code path.
--
-- DELIBERATELY NOT BACKFILLED. Customers converted before today have the
-- business name sitting in `contacts.name`, and the lead they came from still
-- holds the real person in `leads.contact_person`. Rewriting them would mean
-- editing live customer records whose Contact Person an admin may since have
-- corrected by hand, and this migration cannot tell a corrected one from an
-- untouched one. The founder should be shown the list and decide; the query
-- that finds them is in ROLLBACK-convert-lead-contact-person.md.
--
-- Re-runnable: CREATE OR REPLACE only.
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.convert_lead_to_customer(
  p_lead_id uuid,
  p_hierarchy_level integer DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_lead    RECORD;
  v_contact_id uuid;
  v_company text;
  v_person  text;
  v_phone   text;
  v_updated int;
BEGIN
  SELECT * INTO v_lead FROM public.leads WHERE id = p_lead_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lead not found or not accessible';
  END IF;
  IF v_lead.is_converted THEN
    RAISE EXCEPTION 'Lead already converted';
  END IF;

  -- The split, named once and used everywhere below. `nullif(...,'')` because
  -- the lead form writes an empty string, not NULL, for a box left blank, and
  -- COALESCE would happily keep the empty string.
  v_company := COALESCE(NULLIF(v_lead.company, ''), v_lead.name);
  v_person  := COALESCE(NULLIF(v_lead.contact_person, ''), v_lead.name);
  v_phone   := COALESCE(NULLIF(v_lead.phone, ''), NULLIF(v_lead.whatsapp, ''), 'Unknown');

  -- Merge onto an existing customer with the same phone, rather than creating
  -- a second row for a business already on the books. Only ever FILLS blanks:
  -- the existing value wins every time, because this customer may have been
  -- edited by hand for years and the lead is the newer, thinner record.
  SELECT id INTO v_contact_id
    FROM public.contacts
   WHERE account_id = v_lead.account_id
     AND phone = v_lead.phone
     AND NULLIF(v_lead.phone, '') IS NOT NULL
   LIMIT 1;

  IF v_contact_id IS NOT NULL THEN
    UPDATE public.contacts c
       SET company   = COALESCE(NULLIF(c.company, ''), v_company),
           name      = COALESCE(NULLIF(c.name, ''), v_person),
           email     = COALESCE(NULLIF(c.email, ''), v_lead.email),
           address   = COALESCE(NULLIF(c.address, ''), v_lead.address),
           city      = COALESCE(NULLIF(c.city, ''), v_lead.city),
           state     = COALESCE(NULLIF(c.state, ''), v_lead.state),
           country   = COALESCE(NULLIF(c.country, ''), v_lead.country),
           latitude  = COALESCE(c.latitude, v_lead.latitude),
           longitude = COALESCE(c.longitude, v_lead.longitude),
           hierarchy_level = COALESCE(c.hierarchy_level, p_hierarchy_level),
           updated_at = NOW()
     WHERE c.id = v_contact_id;
  ELSE
    INSERT INTO public.contacts (
      account_id, user_id,
      company,        -- the BUSINESS: this is the customer's name
      name,           -- the PERSON who answers its phone
      phone, email,
      address, city, state, country, latitude, longitude,
      hierarchy_level
    )
    VALUES (
      v_lead.account_id,
      COALESCE(v_lead.owner_id, v_lead.user_id, auth.uid()),
      v_company,
      v_person,
      v_phone,
      v_lead.email,
      v_lead.address, v_lead.city, v_lead.state, v_lead.country,
      v_lead.latitude, v_lead.longitude,
      p_hierarchy_level
    )
    RETURNING id INTO v_contact_id;
  END IF;

  -- Custom field values, matched by field NAME across the two modules (095).
  INSERT INTO public.contact_custom_values (contact_id, custom_field_id, value)
  SELECT v_contact_id, ccf.id, lcv.value
    FROM public.lead_custom_values lcv
    JOIN public.custom_fields lcf
      ON lcf.id = lcv.custom_field_id AND lcf.module_name = 'lead'
    JOIN public.custom_fields ccf
      ON ccf.account_id = lcf.account_id
     AND ccf.module_name = 'contact'
     AND ccf.field_name = lcf.field_name
   WHERE lcv.lead_id = p_lead_id
     AND lcv.value IS NOT NULL AND lcv.value <> ''
  ON CONFLICT DO NOTHING;

  -- Notes (095).
  INSERT INTO public.contact_notes (account_id, contact_id, user_id, note_text)
  SELECT v_lead.account_id, v_contact_id, ln.user_id, ln.content
    FROM public.lead_notes ln
   WHERE ln.lead_id = p_lead_id;

  -- Open work moves with the business (095). Without this, every follow-up
  -- planned while it was a lead stays on a record that no list shows again.
  UPDATE public.tasks
     SET lead_id = NULL, contact_id = v_contact_id
   WHERE lead_id = p_lead_id;

  -- The lead's timeline is REPRODUCED on the customer (092), rather than
  -- moved, so the lead's own history survives on the retired lead too.
  INSERT INTO public.module_activities (
    account_id, user_id, module_name, record_id, action, message, details, created_at
  )
  SELECT account_id, user_id, 'contact', v_contact_id, action,
         '[From Lead ' || COALESCE(v_company, '') || '] ' || COALESCE(message, ''),
         details, created_at
    FROM public.module_activities
   WHERE module_name = 'lead' AND record_id = p_lead_id;

  INSERT INTO public.module_activities (
    account_id, user_id, module_name, record_id, action, message, details
  )
  VALUES
    (v_lead.account_id, COALESCE(auth.uid(), v_lead.user_id), 'contact', v_contact_id,
     'created', 'Customer created from Lead ' || COALESCE(v_company, ''),
     jsonb_build_object('lead_id', p_lead_id, 'lead_name', v_company)),
    (v_lead.account_id, COALESCE(auth.uid(), v_lead.user_id), 'lead', p_lead_id,
     'converted', 'Lead converted to Customer',
     jsonb_build_object('contact_id', v_contact_id, 'contact_name', v_company));

  -- Retire the lead. `is_active = false` is the CRM's soft delete, so the
  -- converted lead drops out of the Leads list (20261125120000 explains why
  -- this line matters).
  UPDATE public.leads
     SET is_converted = true,
         is_active = false,
         converted_contact_id = v_contact_id,
         -- 'won', NOT 095's 'converted'. 'won' is what production has written
         -- for months (092), so saved filters and the Leads board already
         -- carry it; changing the word here would be a regression dressed up
         -- as a tidy-up.
         status = 'won',
         updated_at = NOW()
   WHERE id = p_lead_id;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 0 THEN
    -- RLS let the SELECT through but refused the UPDATE. Without this the
    -- customer would exist and the lead would stay open — two records, one
    -- business, and nothing to say it went wrong.
    RAISE EXCEPTION 'Lead could not be marked converted';
  END IF;

  RETURN v_contact_id;
END;
$$;

-- The one-argument form is now a thin shim over the two-argument one. Keeping
-- a second COPY of this logic is precisely what let 095's fix sit unused for
-- months, so there is no second copy any more.
CREATE OR REPLACE FUNCTION public.convert_lead_to_customer(p_lead_id uuid)
RETURNS uuid
LANGUAGE sql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT public.convert_lead_to_customer(p_lead_id, NULL::integer);
$$;

GRANT EXECUTE ON FUNCTION public.convert_lead_to_customer(uuid, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.convert_lead_to_customer(uuid) TO authenticated;
