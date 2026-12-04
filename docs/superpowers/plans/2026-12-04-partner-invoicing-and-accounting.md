# Partner Portal — invoice fixes + the Accounting module

2026-12-04. Founder's five asks, taken in one pass. Approved in chat before
any code was written.

## 1. The company picker was broken (root cause, proven)

`app/api/invoices/companies/route.ts` selected `seat_count` from `accounts`.
**That column does not exist.** `grep -rn "seat_count" wacrm-web/supabase/migrations/`
returns nothing; the real column is `user_count` (039_account_addons_and_users.sql),
and the CRM's own `/api/admin/companies` reads `user_count` and *renames* it to
`seat_count` in its response mapping.

So PostgREST answered 400 on every call, the route returned `{error}`, and the
form did `setCompanies(payload?.companies ?? [])` — swallowing it. The dropdown
showed only "Type the details by hand…", which is why the founder also had to
type the customer name: the prefill never ran because there was nothing to pick.

Fix: select `user_count`, map to `seat_count` in the response. And make the form
TELL the user when that fetch fails instead of silently showing an empty list.

## 2. GSTIN on the PDF

- The Customer GSTIN input was rendered only when `series === "gst"`. Show it
  always — a party's GSTIN is worth recording on a non-GST bill too.
- The document printed `gst && buyer?.gstin`. Print it whenever it is filled.
- Seller GSTIN already prints only when non-empty, which is exactly what the
  founder asked for ("put the space, don't show it yet"). Settings gets a hint
  on the box so it is obvious it is waiting for him.

## 3. Place of supply

There was no field — only a State dropdown and a warning telling him to use it.
Add an explicit Place of supply select that defaults from the GSTIN, then the
state, and can be overridden. `placeOfSupply()` keeps the derivation; the form
now passes an explicit override through `meta.placeOfSupplyCode`.

## 4. Branded PDF

OZZO logo bundled at `public/brand/logo-light.png` and used when Settings has no
uploaded logo. Violet accent rule, violet section labels, tinted table header
and totals block. `print-color-adjust: exact` so it survives the print dialog,
and every coloured element also carries a border or weight so the document is
still readable with colour off.

## 5. Accounting

Founder-only (his choice), four screens under one **Accounting** sidebar entry.

### New tables

- `platform_payments` — a receipt. `RCP/<fy>/<nnn>`, invoice_id nullable so an
  advance can sit on account.
- `platform_credit_notes` — `CN/<fy>/<nnn>` (and `CN/<fy>/B<nnn>` for the
  non-GST book), frozen `data` like an invoice.
- `platform_invoice_amendments` — the change log for an edited issued invoice.

### Derived money

`platform_invoices.amount_received` becomes the SUM of its payments, maintained
by a trigger, and status moves issued → part_paid → paid on its own. The manual
"Mark Part Paid / Paid" amount box goes away: money is recorded once, as a
payment, and the status follows it.

### Five questions before the schema change (working agreement)

1. **Second FK between the same two tables?** No. `platform_payments` has one FK
   each to `platform_invoices`, `accounts` and `auth.users`; three different
   tables. The orders bug was two FKs to *contacts*.
2. **Does a touched column appear in a `.select()` string?** `amount_received`
   does, in `LIST_COLUMNS` in `app/api/invoices/route.ts` and in `select("*")`
   on the detail/print pages. Its TYPE and NAME do not change — only who writes
   it — so every existing select keeps working.
3. **New trigger/policy/constraint on a written table?** Yes:
   `platform_payments_sync_invoice` on platform_payments. It gets a scenario in
   `supabase/tests/`.
4. **Can an existing row fail the new rule?** No. The trigger only fires on
   payment rows, and there are none yet. Back-filling is a no-op: every existing
   invoice keeps the `amount_received` it already has until a payment is
   recorded against it.
5. **What happens to a tenant who has not configured this?** Nothing. These are
   `platform_*` tables — OZZO's own books, not tenant data. No tenant table is
   touched, so no tenant can notice.

## Delivery

MCP cannot write to live Mumbai (see memory `supabase-mcp-reaches-prod-by-ref`),
so the migration ships as `docs/RUN-THIS-SQL-partner-accounting.md` for the
founder to paste. Code is pushed and deployed as usual.
