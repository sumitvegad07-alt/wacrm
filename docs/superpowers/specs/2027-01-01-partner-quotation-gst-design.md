# Partner portal: Quotation, GST check, split proposals, invoice after payment

Status: approved by the founder on 1 January 2027, and built.
App: `ozzo-partner`. Database migration in `wacrm-web/supabase/migrations`.

## The flow

Quotation → GST check → Proposal → Payment received → Invoice.

## Decisions the founder made (1 January 2027)

1. GST check is free and manual: the portal checks the number, a person confirms on the government site.
2. A quotation shows the prices he picks: Yearly, Half yearly, Quarterly or All periods.
3. A company without GST can be marked Not registered and is not blocked.
4. One deal can be split across several GST numbers, one invoice for each.

## 1. Quotation

- New menu item **Quotations**, above Sales Proposals. List, create, edit, duplicate, delete, print.
- Own table `platform_quotations`, not a flag on `platform_proposals`. The forecast, the month counter,
  the lead and customer pages and the CRM's older copy all read every proposal row; a flag missed in one
  of them would count a quotation as business. RLS on, no policies, service role behind a right, as proposals.
- Reference `OZZO/QT/2027/01/SA-01`, its own monthly count. File name `<Company>_Quotation_<ref>`.
- Form: who it is for (lead, customer, or a typed name), plan, price rows, one-time charges, AI rows, offer,
  price buttons (Yearly / Half yearly / Quarterly / All periods), GST button, validity days. No From/To dates.
  A row still has Months, printed as the duration.
- GST button:
  - **With GST**: GST line and a total including GST.
  - **Without GST**: total before GST, and a highlighted strip "GST @ 18% extra".
- PDF, two pages, same branding. Page 1 is the proposal's page 1, unchanged: features and "Why <company> chooses OZZO".
  Page 2: price table, offer highlighted, effective rate, per user per day, price for the chosen period(s),
  terms and conditions.
- Never printed: bank details, UPI, signature, "next payment due", the 100% advance clause. In place of the clause:
  "This is a quotation, not a bill. Payment details come with the proposal."
  The print route never loads Invoice Settings, so bank details cannot leak in.
- Page components are shared with the proposal and take a `document: "quotation" | "proposal"` prop.
- Button **Make proposal**: copies everything across, after the GST check. The quotation then shows the proposal it became.
- The price calculator's "Create proposal" becomes "Create quotation".
- Rights: `view_/create_/edit_/delete_quotations`. Existing roles that hold the proposal right of the same verb
  are given the matching one in the migration.

## 2. GST numbers on a company

- Table `partner_gst_numbers`: id, partner_lead_id or partner_customer_id (exactly one), gstin, legal_name,
  address, pincode, state_code, is_primary, verified_at, verified_by, timestamps.
- Shown as a **GST numbers** section on the lead page and the customer page. Add, edit, remove, set main.
- One company with five GST numbers stays one company: one customer, one statement, one renewal.
- `gstin` is unique across the table. A number already saved elsewhere is refused. The other company is named only
  when the person may see it.
- Same PAN (characters 3 to 12) on another visible company gives a warning, not a block.
- Converting a lead moves its GST numbers to the customer, in the same transaction, by a trigger on the lead.
- `partner_customers.gstin` stays and always equals the main number, so the customer list and export keep working.
  Existing numbers are copied in as not verified.
- `gst_not_registered` and who/when, on both leads and customers.

### The check

1. Shape, state code and the last check digit. A mistyped number is caught without any website.
2. **Open GST site** opens the government taxpayer search; **Copy number** sits beside it.
3. The person types the legal name as shown there and ticks "Status is Active". **Mark verified** saves who and when.
4. Changing the number clears the verification. A name very different from the company name is pointed out, not blocked.

The portal does not read the government site itself: it is protected by a captcha.

## 3. Proposal needs the GST check

- A NEW proposal needs a linked lead or customer that has at least one verified GST number or is marked Not registered.
  Enforced in `POST /api/proposals`, not only on the screen. Applies to new, duplicate and from-quotation.
- Proposals that already exist open, edit and print as before.
- If not ready, the screen shows the GST section right there, then continues.

### Bill to, and splitting

- One GST: chosen automatically. Nothing extra to fill in.
- Two or more: pick one, or press **Split across GST numbers**. Each seat row then has a users box per GST; they must add up
  to the row's users. AI Bundle rows follow the same split. A one-time charge or a top-up has a rupee box per GST.
- Only verified numbers can be picked.
- Stored in the payload as `billTo: [{ gstId, gstin, legalName, address, stateCode, shares }]`, a snapshot, so a later edit
  of the company does not change a sent proposal. Missing `billTo` reads as today's behaviour.
- Tax is worked out per GST number with the same function the invoice uses, and the proposal total is the sum.
  The invoices therefore add up to the proposal to the rupee.
- The PDF prints the GSTIN under the client's name. When split, page 2 also prints one line per GST: number, state, users, amount.
  That list takes the place of the billing period table, because one A4 sheet cannot hold both.

## 4. Payment, then invoice

- On a proposal: **Record payment** (founder only, as all accounting is). One amount box per GST, date, mode, reference.
  Each GST with an amount makes its own receipt in `platform_payments`.
- New columns `proposal_id` and `bill_to_gstin` on `platform_payments` and `platform_invoices`.
- **Create invoice** opens for a GST once its receipts cover its amount. Before that the button says how much is still due.
  Founder's practice since 21 December 2026: invoice only after full payment.
- "Create anyway" stays available to the founder, for TDS or an agreed short payment.
- The invoice form opens filled in for that GST: its rows, users, address, state and GSTIN. Saving links the receipts,
  so the invoice shows Paid at once by the existing trigger. Receipts attach only when the invoice is issued; a draft takes none.
- One live invoice per proposal and GST. A second is refused unless the first is cancelled.
- The invoice's customer name is the company's name for every GST, so they share one statement.
- Recording the full payment marks the proposal Won.
- Invoices made without a proposal work exactly as today.

## Errors

- GST numbers changed while a split proposal is open: the save keeps the snapshot and says which number changed.
- Two people press Create invoice together: a unique index refuses the second.
- One SQL file covers all four parts. The code works as before until it is run, and says what is missing.

## Testing

- Unit tests first for: check digit, split arithmetic, sum of invoices equals proposal, quotation PDF containing no
  bank word or number, GST button wording, the proposal gate.
- Database scenarios: lead conversion moves GST numbers, another salesperson cannot read them, one invoice per GST,
  receipts attach and mark Paid.
- Both PDFs rendered and looked at. Full suite, type check, lint, build, `run-db-tests.sh`.

## Build order

1 Quotation. 2 GST numbers and check. 3 Proposal gate and split. 4 Payment and invoice.
Each goes live by itself.

## Not in this build

Automatic GST lookup, Quotation in the CRM's older admin screens, quotation approval or e-signature.
