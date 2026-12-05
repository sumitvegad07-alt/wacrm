# DMS Phase 2 + 3 — build record, decisions and follow-ups

Companion to `2026-12-05-dms-phase-2-3-delivery-and-order-screen.md` (the plan)
and `../specs/2026-11-30-dms-order-lifecycle-delivery-rights-passwords-design.md`
(the spec).

Eight tasks across three repositories. Every decision taken on the founder's
behalf is recorded below with what it costs if wrong, because these were made
without asking him. Kept in git because the working directory this was built in
is scratch and gets deleted.

**What the founder asked for, and where it is:**

| His ask (2026-11-30) | Built in |
|---|---|
| 1. "New dispatch" goes to Pending Dispatch — wrong | Task 7: the label renamed, destination left alone |
| 2. Open an order → Pending, then Approve / Reject / Cancel, then Create Dispatch | Tasks 5 + 6 |
| 3. The order view "same to same" as OZZO's | Task 6 |
| 4. In Transit and Delivered, distributor and delivery boy | Tasks 1, 3, 4, 7 |
| 5. The eight rights | **Phase 1, already live** |
| 6. Admin-visible passwords | **Phase 4, not in this plan** |

---

## Final state

| Gate | Result |
|---|---|
| Database scenarios, fast runner, whole list in order | **626 / 0** |
| Database scenarios, FROM-SCRATCH full rebuild | **861 / 0** (Phase 1's baseline was 754) |
| New scenarios in this plan | 58 in `91_dms_delivery.sql`, 41 in `92_dms_order_status.sql` |
| Delivery mutation check | 8 rules, 8 named failures |
| Order-status mutation check | 6 rules, 6 named failures, 1 rule documented as deliberately not mutated |
| `wacrm-web` typecheck | clean |
| `wacrm-web` tests | **4267 / 4267** in 249 files |
| `wacrm-web` `lint:ui` | one PRE-EXISTING drift, not mine — see "The lint baseline" below |
| `ozzo-dms` typecheck | clean |
| `ozzo-dms` tests | **171 / 171** in 20 files (was 136 before this plan) |
| `ozzo-dms` build | compiled successfully |
| `wacrm-mobile` typecheck | clean |
| `wacrm-mobile` tests | **350 / 350** in 37 files |
| Paste documents | both byte-identical to their migrations (`node scripts/verify-paste-doc.mjs`) |

---

## The three things this build turned up that the plan had wrong

These are recorded first because each one is a test that would have passed while
proving nothing — the failure mode the working agreement's third rule exists for.

### 1. S7 would have been a sleeping guard

The plan's scenario S7 was to try setting a **Pending** order to `Dispatched`
through the portal and watch it be refused. `('Pending','Dispatched')` is not a
legal transition, so the shared state machine would have refused it **whether or
not** the four-value whitelist existed — and that whitelist is the only thing
standing between a crafted portal call and a manual `Dispatched`, because the
`app.order_status_system` flag the function must set also skips the trigger's
own "Dispatched is system-only" guard.

S7 is now on an **Approved** order, from which both `Dispatched` and
`Part Dispatch` are legal. `S7d` asserts that difference out loud, so the next
reader does not quietly move it back.

Found by writing the mutation check before believing the scenario.

### 2. S5 could only ever test the wording

The plan's S5 asserted that `Closed → Approved` is refused.
`trg_enforce_order_status_transition` validates the same transition and is
**not** skipped by the flag, so removing the function's own transition check
leaves the write refused anyway — by the trigger, with a developer's sentence.
What actually changes is what the distributor reads. `S5d` now asserts this
function's own sentence, and that is what the mutation check watches.

### 3. A fixture bug of mine that only the clock exposed

`91_dms_delivery.sql`'s D16c dates a load in `Pacific/Kiritimati` (UTC+14) to
prove the account-day rule, and left it dated that way. From **15:30 IST**
onward Kiribati is already on the next day, so once the timezone was restored
that load was dated *tomorrow* in the account's own calendar — and D22b, five
scenarios later, was refused by RULE 3 for a reason that had nothing to do with
the portal gate it was testing.

The suite passed every morning and failed every afternoon. It passed at 13:43
and broke at 16:02 on the same day. Fixed at both ends (D16c hands the date
back; D22's setup states its own precondition, asserted by W0b) and
mutation-checked by removing the restore and watching D16e fail by name.

---

## Decisions taken on the founder's behalf

### D6 — the portal sets `app.order_status_system` rather than editing a trigger

`trg_enforce_order_status_transition` calls
`has_permission(auth.uid(), NEW.account_id, 'manage_order_status')`, which reads
`profiles`. **A portal login has no `profiles` row**, so that trigger refuses
every portal status change *even from inside a `SECURITY DEFINER` function*. The
two ways out were to edit a trigger every order in the company depends on, or to
set the existing system flag for one statement, the way `lock_order_on_dispatch`
already does.

The flag was chosen. **The cost, and it is real:** that flag also skips the
trigger's "Dispatched and Part Dispatch are system-only" guard, so the
function's own four-value whitelist becomes the only thing refusing a crafted
manual `Dispatched`. It is the first rule in the function, it has scenario S7
(see above), and it is mutation-checked.

**If this is wrong:** a distributor who could forge an RPC call could set an
order `Dispatched` without goods moving, which would close it and count it as a
sale. The whitelist is what prevents it, and it is the one rule in this plan
whose test was rewritten specifically to be able to fail.

### D7 — a distributor cannot mark the load YOUR company sent HIM

**This one needs the founder's eye.** `portal_set_dispatch_delivery` refuses any
load whose order is the caller's own purchase order from the company — the same
line `portal_create_dispatch` draws. So a distributor marks what he sends to his
shops, and never what the company sends him.

The reasoning: marking that load Delivered is signing for a delivery the company
has not said it made, on the primary ledger.

**But he is the one who receives those goods.** If the founder wants a
proof-of-receipt tick for his distributors, it is one `OR` in that function and
a scenario of its own. It was not added because nobody asked for it and it
changes who may write to the primary ledger. **Flagged, not assumed.**

### D8 — no delivered-by name reaches a distributor

`delivery_marked_by` and `delivery_marked_by_contact_id` are recorded on the
row, and neither is in any portal payload. `70_portal_visibility`'s T6 asserts
against the whole payload text so a field added later cannot slip an employee's
details in front of an outsider; a `delivered_by_name` key would fail that
scenario, correctly. Re-run as 92's S16 and 91's D27.

**If this is wrong:** a distributor disputing a delivery has to ring the company
to find out who marked it. The founder reversed exactly this call on 2026-11-16
for who BOOKED and who COLLECTED; if he wants it for delivery too, it is one key
and one changed scenario.

### D9 — `delivered_at` is `now()`, never a caller-supplied date

No "delivered on" date field anywhere. The stamp is the moment the button was
pressed, so "a delivery cannot be in the future" needs no rule at all.

**If this is wrong:** a load delivered on Friday and marked on Monday reads as
Monday. The alternative is a date field, a backdating limit and a future check —
three more rules, for a tap that normally happens at the shop.

### D10 — a note is SET, never cleared

A note typed at **In Transit** survives the **Delivered** marking: the update
keeps the old note when the new one is blank. Scenario D25.

**If this is wrong:** somebody who wants to clear a note cannot, and has to ask
the company. Losing "left with the shop boy" because a later tap carried no note
is the worse of the two.

### D11 — delivery is on the LOAD, and `orders.status` never moves

Not a new decision — the spec's — but it is what everything else rests on and it
is asserted first in 91 (R1). `sync_order_dispatch_status` auto-closes a fully
dispatched order to `Closed`, and the Sales report counts `Closed` as a sale. A
delivery that moved `orders.status` would move the company's sales figure every
time a delivery boy tapped a button.

### D12 — the account's own timezone, for delivery and for what the screen prints

RULE 3 compares the delivery day against `dispatched_at` in
`account_timezone()`, not in UTC: a delivery entered at 9pm IST is still today.
And the portal's new `lib/portal/stamp.ts` formats `in_transit_at` /
`delivered_at` in the account's timezone, because those screens render **on the
server** and the server runs in UTC — a delivery marked at 10:30pm in India
would otherwise have printed as 5:00pm.

### D13 — the Dispatch list's button was renamed, not re-pointed

The founder's complaint #1 was a button saying "New dispatch" that opens the
Pending Dispatch *list*. A load now starts on its order (Create Dispatch), so
the list is still the useful "everything waiting" screen and the label is what
was wrong. Renamed to **Pending dispatch**; the old string is forbidden by
`app/portal-screens.test.ts` so it cannot drift back.

---

## The lint baseline

`npm run lint:ui` in `wacrm-web` reports `inline grid-cols-* declarations:
347 -> 348`. This was verified as **pre-existing on main** with `git stash -u` on
a clean tree during Task 3 and is **not** from this plan. The baseline was
deliberately **not** re-recorded: doing so would hide somebody else's
regression. The hardcoded-control-heights counter was touched by this plan
(an `h-8` on a note input) and was fixed rather than re-recorded — the shared
`Input` sets its own height.

---

## What is NOT done

Named explicitly, so none of it is mistaken for built:

- **Phase 4 — admin-visible passwords.** Spec §4.7, untouched. This is the
  founder's ask #6 and the only part of the 2026-11-30 spec still unbuilt.
- **Assigning a load to a named delivery boy.** Spec §9. Without it, any
  employee holding `mark_dispatch_delivered` sees every dispatch in their data
  scope and picks their own. There is no "my deliveries" list.
- **Proof of delivery** — no signature, no photo, no OTP at the shop. The note
  field is the only evidence.
- **A distributor confirming receipt of the company's own load.** Decision D7
  above; flagged for him.
- **Delivery on the four portal reports.** They are unchanged. Sales still
  counts a `Closed` order, not a delivered one, which is deliberate (D11).
- **Delivery anywhere in the CRM's reports.** Same.
- **My Activity / Follow-ups in the portal.** Still blocked by
  `tasks.user_id NOT NULL → auth.users`.
- **Export carries the page, not the whole filtered set.** Pre-existing.
- **A dispatch print sheet.** Orders and payments print from the portal;
  dispatches do not.
- **`npm run lint` in `ozzo-dms`** fails for want of an `eslint.config.js` in
  that repo. Pre-existing, not touched, and not one of that repo's gates
  (typecheck, vitest and `next build` are).

---

## Pushed

All three repositories, directly to their default branch, 2026-12-05:

| Repository | Branch | Range |
|---|---|---|
| `wacrm` | `main` | `0194ea3..294d8c0` |
| `ozzo-dms` | `main` | `3fea490..5866db0` |
| `wacrm-mobile` | **`master`** | `24d4e71..0b769bf` |

`wacrm-mobile`'s default branch is `master`, not `main`. The plan said `main`
and the push was refused outright with *"src refspec main does not match any"* —
noted here because the next plan will say `main` again otherwise.

`ozzo-dms` pushing to `main` redeploys dms.ozzo.co.in on Vercel by itself.

---

## What the founder has to do

1. Paste `docs/RUN-THIS-SQL-dms-phase-2-delivery.md` — **first**.
2. Paste `docs/RUN-THIS-SQL-dms-phase-3-order-status.md`.

Until he pastes them, the CRM and the portal both show no delivery badge and no
delivery buttons: every screen treats the missing column as "nothing to draw".
The portal's status buttons appear, and the call answers `PGRST202`, which both
message mappers turn into *"not switched on yet — your company has one last step
to finish."*

From the moment he pastes, the three rights that were dead since Phase 1 —
**Approve or reject sales orders**, **Mark In Transit**, **Mark Delivered** — are
live. A login created before Phase 1 holds all eight; a new one gets only place
order, add a shop and see reports.
