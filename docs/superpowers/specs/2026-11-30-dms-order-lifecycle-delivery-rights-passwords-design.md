# DMS order lifecycle, delivery tracking, DMS rights and admin-visible passwords

- **Date:** 2026-11-30
- **Status:** approved in brainstorming, not yet planned
- **Repos touched:** `wacrm-web` (DB + CRM screens), `ozzo-dms` (portal), `wacrm-mobile` (delivery buttons)
- **Related:** `docs/superpowers/plans/2026-11-16-dms-plan-6-filters-dispatch-reports.md`,
  `docs/engineering/WORKING-AGREEMENT.md`

---

## 1. What was asked for

Founder, 2026-11-30, after signing in to the live DMS portal:

> 1. The **New dispatch** button redirects me to the Pending Dispatch page.
> 2. User will go to order page, click any order to open it. By default the status
>    should be Pending, then options Approve, Reject & Cancel. Once Approve is
>    clicked there should be a new button **Create dispatch** and the dispatch
>    process starts. Make it the same process as our existing OZZO.
> 3. In the order detailed view I also want the similar view of our existing OZZO,
>    same to same.
> 4. The transactional statuses are good (Part Dispatch, Close) — do not touch them.
>    Add two more: **In Transit** and **Delivered**. Distributors can mark In Transit,
>    the delivery boy marks Delivered, and distributors can also mark Delivered.
> 5. Delivery needs more rights for the DMS portal. Put them where the admin has the
>    **Provide DMS Access** toggle. I don't know what other rights are needed,
>    specifically for the delivery boy.
> 6. For SFA and DMS both, the password should be visible to the admin — for
>    employees and for DMS customers.

## 2. What the code does today — verified, not assumed

| Claim | Evidence |
|---|---|
| The **New dispatch** button on the portal's Dispatch list links to `/pending-dispatch` | `ozzo-dms/app/(portal)/dispatches/page.tsx:158` |
| Dispatch creation **requires** an `?orderId=`, else it bounces to `/pending-dispatch` | `ozzo-dms/app/(portal)/dispatches/new/page.tsx:33` |
| The portal order screen has **no status buttons at all** | `ozzo-dms/app/(portal)/orders/[id]/page.tsx` — print only |
| OZZO CRM already has Approve / Reject / Cancel / Close Order and Create Dispatch | `wacrm-web/src/app/(dashboard)/orders/[id]/page.tsx:42-61` |
| The CRM order screen is three tabs — details, dispatches, summary — plus a Timeline | same file, `type Tab` |
| There are **seven** order statuses and the list is deliberately not configurable | `src/lib/orders/statuses.ts` |
| Transitions are enforced in the database | `order_status_transition_allowed`, migration `20260814144500` |
| Status changes go through **one** RPC that checks `manage_order_status` | `update_order_status`, migration `086` |
| A distributor dispatching **their own purchase order** is refused | `portal_create_dispatch`, migration `20261116150000` |
| There is already a **Dispatch** permission category in Roles | `src/lib/auth/permission-groups.ts:124` |
| `order_dispatches` has no delivery column of any kind | migration `068_orders_module.sql:138` |

### 2.1 The finding that shaped this design

**A fully dispatched order is auto-set to `Closed`, not `Dispatched`.**

`sync_order_dispatch_status` (migration `20260814151500_autoclose_fully_dispatched.sql`)
fires on every `dispatch_items` write and sets the order to `Approved`,
`Part Dispatch` or **`Closed`** — never `Dispatched`. And the Sales Report counts
`status = 'Closed'` as a sale; its own migration says so:

> "the dispatch trigger auto-closes an order the moment its last outstanding item
> ships, so 'fully dispatched' is read off `status = 'Closed'`"
> — `20260816210000_sales_report_module.sql`

`Closed` also has **no outgoing transition** (`Closed: []` in `statuses.ts`, and no
`('Closed', …)` pair in `order_status_transition_allowed`).

So putting In Transit and Delivered into `orders.status` gives one of two outcomes,
both bad:

1. They are **unreachable** — the trigger moves the order to `Closed` before anyone
   can press the button, and `Closed` is a dead end.
2. To make them reachable, `Closed` has to stop meaning "fully dispatched" — which
   **moves the company's sales figure** and everything built on it
   (`src/lib/payments/outstanding-config.ts`, `src/app/actions/sfa-analytics.ts`,
   the Sales Report config, and the portal's own `portal_report_sales`).

Neither is acceptable for a change whose point is delivery tracking. Hence §4.1.

## 3. Decisions taken

| # | Question | Decision |
|---|---|---|
| D1 | Who is the delivery boy? | A **company employee** on the OZZO mobile app. No new login type; no distributor sub-logins. |
| D2 | Two loads, one delivered and one on the road? | **Each load carries its own delivery status.** The order's delivery state is derived, never stored. |
| D3 | Which orders may a distributor approve? | **Sales orders only.** His own purchase orders to the company stay read-only in the portal. |
| D4 | Password visibility | Keep a copy of **only what an admin typed**, wiped the moment the user sets their own. |
| D5 | Rights scope | **Per distributor**, under the Provide DMS Access toggle. |

D2 is what makes the §2.1 problem disappear: delivery status lives on the dispatch,
so `orders.status` and everything built on it stay untouched.

## 4. Design

### 4.1 Delivery status lives on the load

`order_dispatches` gains a lifecycle of its own, independent of the order's:

```
Not sent  ->  In Transit  ->  Delivered
```

New columns on `order_dispatches`:

| Column | Type | Meaning |
|---|---|---|
| `delivery_status` | `text NOT NULL DEFAULT 'Not sent'` | CHECK in (`Not sent`, `In Transit`, `Delivered`) |
| `in_transit_at` | `timestamptz` | when it went on the road |
| `delivered_at` | `timestamptz` | when it reached the shop |
| `delivery_marked_by` | `uuid` → `profiles(id)` | the employee who marked it; NULL for a portal marking |
| `delivery_marked_by_contact_id` | `uuid` → `contacts(id)` | the distributor who marked it; NULL for an employee |
| `delivery_note` | `text` | optional, e.g. "left with the shop boy" |

Two "who" columns rather than one, for the same reason `collected_by_name` needed
them in Plan 6: a portal caller is **not** a `profiles` row, and forcing one would
name an employee who never touched the goods.

**Rules, enforced in the database and not only on screen:**

1. `Not sent → In Transit`, `Not sent → Delivered`, `In Transit → Delivered`.
   Nothing else. Going backwards is an admin-only correction in the CRM.
2. A dispatch on an order whose status is `Cancelled` or `Rejected` cannot be marked
   anything. Goods on a dead order are a return, not a delivery.
3. `delivered_at` may not be in the future, and may not precede `dispatched_at`.
   Note the type difference: `order_dispatches.dispatched_at` is a **DATE** and
   `delivered_at` is a `timestamptz`, so the comparison is against
   `dispatched_at::timestamptz` in the **account's** timezone, not the server's —
   otherwise a delivery logged the same evening in IST reads as the day before and
   is refused. `reports-and-dates-are-account-local` is the same trap.
4. Marking is **idempotent** on the same target status, the way
   `portal_create_dispatch` replays on `p_dispatch_id` — a double tap on a phone with
   one bar must not error.
5. Every marking writes a `module_activities` row (`dispatch_delivery_marked`), so it
   lands on the order's Timeline, which is where a disputed delivery gets settled.

**`sync_order_dispatch_status` is not edited.** It keys off `orders.status`, which
this design never moves, so the auto-close behaviour and the sales figure are
untouched. This is the single most important property of the design and gets its own
scenario (R1).

### 4.2 The order's delivery state is derived, never stored

Derived **in TypeScript, from the dispatch rows the screen already has** — not in
SQL, and not stored. The CRM order screen already loads
`order_dispatches` with their items, and `portal_order_detail` already returns
`order.dispatches`, so both have everything needed and neither gains a round trip.

One function, `orderDeliveryState(dispatches)`, in `src/lib/orders/delivery.ts`, then
**copied verbatim** into `ozzo-dms` and `wacrm-mobile` the way
`src/lib/route/permissions.ts` already is, with the same case table pinned as a test
in each of the three repos. Two different implementations of this rule would drift,
and the drift would show up as the paper disagreeing with the screen.

The badge beside the order status:

| Loads | Badge |
|---|---|
| no dispatches | *(nothing)* |
| every dispatch `Not sent` | *(nothing)* |
| any `In Transit`, none `Delivered` | **In Transit** |
| some `Delivered`, some not | **Part Delivered** |
| every dispatch `Delivered` | **Delivered** |

"Part Delivered" is a *label*, not a status — nothing can be set to it, nothing
stores it, and no transition leads to it.

**The trap this creates, and the answer.** An order that is `Part Dispatch` with its
first load `Delivered` can receive a second load; the new load starts at `Not sent`,
so the order's badge must fall back from Delivered to **Part Delivered**. The
derivation is therefore computed on read, every time — a cached or denormalised
delivery column goes stale exactly here (R2).

### 4.3 The portal order screen, in OZZO's shape

`ozzo-dms/app/(portal)/orders/[id]/page.tsx` is rebuilt to the CRM's layout:

- **Three tabs** — Details, Dispatches, Summary — named and ordered as
  `src/app/(dashboard)/orders/[id]/page.tsx` names them.
- The customer block as a `DetailGrid` / `DetailItem` pair and the line items through
  the shared `LineItemsTable` primitives, **copied verbatim** as the rest of the
  design system was (re-copy, never re-approximate — `dms-portal-app-built`).
- **Timeline** on the right. The existing `OrderHistory` becomes the Details tab's
  right column; the Dispatches tab lists each load with its delivery status and the
  marking buttons.
- Status badge, order number, `Placed via portal` / `Placed by the company` and
  `Booked by` all stay exactly where they are.

### 4.4 The status buttons, and who gets them

On a **sales order** only — `orders.contact_id IS DISTINCT FROM portal_caller()`, the
same line `portal_create_dispatch` already draws:

| Status | Buttons |
|---|---|
| Pending | `Approve` · `Reject` · `Cancel` |
| Approved | **`Create Dispatch`** · `Reject` · `Cancel` · `Close Order` |
| Part Dispatch | **`Create Dispatch`** · `Cancel` · `Close Order` |
| Closed / Rejected / Cancelled | none |

Per load, on the Dispatches tab: `Mark In Transit` and `Mark Delivered`.

`Dispatched` is not offered as a button in the portal, exactly as the CRM does not
offer it — it is reached by dispatching, not by choosing it.

On the distributor's **own purchase order**: no status buttons at all. The company
approves those in OZZO (D3).

**The portal cannot call `update_order_status`.** That RPC asks
`has_permission(auth.uid(), …)`, which reads `profiles` and the rights registry — and
a portal login has no `profiles` row, so every call would be refused. A new
`portal_set_order_status(p_order_id, p_status)` is the thin `security definer` gate in
front of it, exactly as `portal_place_order` fronts `create_order`:

1. the order belongs to one of the caller's own customers, and is **not** the
   caller's own purchase order — the `contact_id IS DISTINCT FROM portal_caller()`
   line (R6);
2. `portal_right('approve_orders')`;
3. the target is one of `Approved`, `Rejected`, `Cancelled`, `Closed` — never
   `Dispatched` or `Part Dispatch`, which only the dispatch trigger may set;
4. `order_status_transition_allowed(current, target)` — the one state machine, reused
   rather than restated;
5. then the same `module_activities` row the CRM writes. `user_id` FKs `auth.users`
   and `contacts.portal_user_id` **is** an auth user, so the distributor's own action
   is attributable without inventing a fake employee.

`SET search_path = 'public'`, not `''` — the status triggers name their tables
unqualified, which is what `portal_create_dispatch` was bitten by.

**The reported bug.** Dispatch now starts on the order, so the Dispatch list's
`New dispatch` button is **renamed `Pending dispatch`** and still goes to
`/pending-dispatch`. The list stays — it is the useful "everything waiting" screen —
but a button that says one thing and does another is the complaint, and renaming it
is the honest fix rather than inventing a second way in.

### 4.5 DMS rights, per distributor

`contacts.dms_rights jsonb NOT NULL DEFAULT '{}'::jsonb`, read only through
`portal_right(text)` — a `security definer` function over `portal_caller()`, the same
shape as `portal_can_create_customer`.

The eight. **None of these strings may repeat a role-permission key** —
`dispatch_goods` is deliberately not `create_dispatch`, which is an employee
permission (§4.6). Two namespaces sharing a string is a grep that lies, and a
future reader who "fixes" one breaks the other.

| Key | Label on the customer screen |
|---|---|
| `place_order` | Place order to the company |
| `add_shop` | Add a shop |
| `approve_orders` | Approve or reject sales orders |
| `dispatch_goods` | Create dispatch |
| `mark_in_transit` | Mark In Transit |
| `mark_delivered` | Mark Delivered |
| `record_payment` | Record payment |
| `view_reports` | See reports |

Rendered as a checkbox block inside `src/components/contacts/portal-access-block.tsx`,
visible only when the account holds the DMS add-on and access is actually on — the
same gate the toggle already uses. Saved through `/api/portal-access` (PATCH), which
is already admin-only.

**Two rules that are easy to get wrong and are therefore scenarios:**

1. **Nobody loses an ability on deploy day.** Every contact that already has a live
   portal login is backfilled with **all eight rights true**, because a distributor
   can already place orders, add shops, dispatch and record payments today (Plans 4
   and 6). A *new* login defaults to `place_order`, `add_shop`, `view_reports`. This
   is the failure mode the Route-rights backfill hit, where an `UPDATE … FROM`
   matched one target row twice and PostgreSQL silently applied only one of the
   matches. **Both backfills here are deliberately `UPDATE … WHERE` with a literal
   object and no `FROM` clause at all** — one row per target, nothing to double-match.
   The scenario still asserts the outcome rather than trusting the shape (R3).
2. **`add_shop` can only narrow, never widen.** The account switch
   `accounts.settings->'dms_settings'->>'allow_customer_create'` stays the master;
   the effective answer is `account_switch AND contact_right`. A company that has
   never turned the feature on must not find a distributor adding shops because
   somebody ticked a box on a customer (R4).

Every portal write function gains its gate on its own first line:
`portal_place_order`, `portal_create_customer`, `portal_create_dispatch`,
`portal_record_payment`, the four `portal_report_*`, and the two new marking
functions. A right checked only in the browser is not a right (R5).

`portal_me` returns the eight resolved booleans, so a screen needs no extra round
trip to know which buttons to draw, and `portal_can_create_customer` keeps working
unchanged for the one screen already calling it.

### 4.6 Delivery rights for the company's employees

Two new keys in the **Dispatch** category of Roles — not Orders, because delivery is
a property of the load:

| Key | Label |
|---|---|
| `mark_dispatch_in_transit` | Mark Dispatch In Transit |
| `mark_dispatch_delivered` | Mark Dispatch Delivered |

Added to `PERMISSIONS.DISPATCH` in `src/lib/auth/permissions-registry.ts`, to the
Dispatch group in `src/lib/auth/permission-groups.ts`, and to the **mobile copy** of
the registry — the web and mobile lists must stay in step, as
`route-rights-nine-not-twenty` records (R7).

`manage_order_status` keeps doing approve / reject / cancel / close and is not
touched. **Backfill:** every role already holding `create_dispatch` is given both new
keys, so no admin has to tick boxes for a team that was already sending goods. A
**Delivery Boy** role can then hold `view_dispatch` + `mark_dispatch_delivered` and
nothing else.

Checked by `has_permission(auth.uid(), account_id, …)` inside the marking RPC, the
way `update_order_status` checks its own — not in the screen.

### 4.7 Admin-visible passwords

Both an employee (`/api/team/employees`) and a DMS login (`/api/portal-access`) are
created with a password **an admin types**. That one value is kept; nothing else ever
is, because nothing else is knowable — an auth password is a one-way hash.

New table, service-role only:

```sql
login_password_vault(
  account_id    uuid not null references accounts(id) on delete cascade,
  subject_kind  text not null check (subject_kind in ('employee','portal')),
  subject_id    uuid not null,          -- profiles.id | contacts.id
  ciphertext    text not null,          -- AES-256-GCM, key from server env
  set_by        uuid references profiles(id),
  set_at        timestamptz not null default now(),
  primary key (account_id, subject_kind, subject_id)
)
```

RLS **deny-all**: no `authenticated` policy at all, so the only reader is a
service-role route (R9). Encryption happens in Node (`PASSWORD_VAULT_KEY`,
AES-256-GCM), **not** in the database — a key stored beside the ciphertext protects
nothing, and this way a stolen database dump on its own is useless.

- **Written** by the two creation routes and by both "set password" paths.
- **Read** by one new admin-only route, `GET /api/admin/login-password`, which writes
  an audit row on every reveal. Shown behind an eye icon on
  `src/app/(dashboard)/team/employees/[id]/page.tsx` and inside
  `portal-access-block.tsx`, labelled with `set_at`.
- **Deleted** the moment the user sets their own. All three paths are our own code, so
  this can be done truthfully rather than hopefully:
  `src/components/settings/password-form.tsx`,
  `src/app/(auth)/reset-password/page.tsx`, and any admin overwrite (which replaces
  the row). Mobile has no self-service password change at all — verified by grep for
  `updateUser` / `resetPasswordForEmail` / `changePassword` across `wacrm-mobile`,
  which returns nothing (R8).
- When no row exists the screen says **"Set by the user — not visible"** and offers
  Set Password, which is today's behaviour.

**Stated plainly because it is a real cost:** this puts readable passwords into the
system where today there are none. It is scoped as tightly as it can be — only
admin-typed values, only admins, every look audited, wiped on self-change, and
useless without the server key.

## 5. What deliberately does not change

- The seven order statuses, `ORDER_STATUSES`, and `order_status_transition_allowed`.
- `sync_order_dispatch_status` and the auto-close to `Closed`.
- The Sales Report, Order Report, outstanding rules, dashboard tiles, SFA analytics,
  the automation field catalog, and the four `portal_report_*` functions.
- `update_order_status` and `manage_order_status`.
- Distributor sub-logins: there are none, and this design does not add any (D1).
- The portal's three safety tests — no privileged key, no direct table reads, and the
  design-system parity pins — all stay green.

## 6. Risks, each of which gets a scenario seen to fail first

| # | Risk |
|---|---|
| R1 | A delivery marking changes `orders.status` (it must not) |
| R2 | A second load on a part-delivered order leaves the badge stale at Delivered |
| R3 | The rights backfill takes an ability away from a live distributor |
| R4 | `add_shop` ticked on a customer while the account switch is off lets a shop be created |
| R5 | A right is checked in the browser only, and a crafted RPC call gets through |
| R6 | A distributor approves or dispatches their own purchase order |
| R7 | The two new permission keys exist on web but not mobile, or vice versa |
| R8 | A password stays in the vault after the user changed it |
| R9 | The vault is readable by `authenticated` through some policy |
| R10 | `Delivered` is reachable on a Cancelled or Rejected order |

## 7. Testing

Per `docs/engineering/WORKING-AGREEMENT.md`, before anything reaches main:
`npx tsc --noEmit`, `npx vitest run`, `npm run lint:ui`,
`bash scripts/run-db-tests.sh`, and clicking it through. New DB scenarios go in
`supabase/tests/` alongside `70_portal_visibility` and `76`/`77`, run with
`scripts/run-db-scenarios-only.sh`, and every delivery rule is mutation-checked —
Plan 6's D4 is the reminder that a guard which has never failed is not a guard.

Expected figures in any scenario are computed **as the admin** and captured with
`\gset` before switching to the portal role: RLS hides `orders`, `order_items` and
`order_dispatches` from that role, so a second opinion computed as the portal user
compares a real number against NULL.

Migrations come to the founder as paste-ready `docs/RUN-THIS-SQL-*.md` documents,
each diff-verified byte-identical to its migration file.

## 8. Suggested phasing

This is too much for one plan. Four, in this order, because each needs the one
before it:

| Phase | What | Why here |
|---|---|---|
| **1** | The two rights systems — `contacts.dms_rights` + `portal_right()`, the two Dispatch permission keys, both backfills, the checkbox block under the toggle, the Roles entries | Every button in phases 2 and 3 is gated by one of these. Building the buttons first means shipping ungated writes. |
| **2** | Delivery status on the load — columns, the two marking RPCs, `orderDeliveryState`, the badge, and the mobile buttons | The thing he actually asked for, and it stands alone: it needs no new screen. |
| **3** | The portal order screen rebuilt in OZZO's shape, the status buttons, `portal_set_order_status`, `Create Dispatch` on the order, the renamed list button | The biggest UI piece, and it displays what phases 1 and 2 built. |
| **4** | Admin-visible passwords | Touches none of the above. Could run first or last; last, because it is the one with a security cost and deserves its own unhurried review. |

## 9. Out of scope, named so it is not forgotten

- **Assigning a load to a delivery boy.** Without it, any employee holding the right
  sees every dispatch inside their data scope and picks his own. This is the obvious
  next round and is what makes a real delivery app — his route for today, his loads,
  proof of delivery. Not in this spec.
- **Proof of delivery** — signature, photo, or OTP at the shop.
- **A distributor's own staff logins.** Ruled out for now by D1.
- **Delivery status on the four portal reports.** The reports stay as they are.
- **Export carrying the whole filtered set** rather than the page — pre-existing,
  recorded in Plan 6.
