# Smart Selling Stage 2 Implementation Plan

> **For agentic workers:** executed inline with superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** the five figures on the phone's customer list and customer page, and the Buying Pattern tab.

**Architecture:** the phone reads the Stage 1 summary rows. Pure rules turn stored dates and values
into "6 days late", an arrow or a "stopped buying" list, using today's local date. Both customer
screens use the same component, so they cannot disagree.

**Tech Stack:** `wacrm-mobile`: Expo, React Native, AsyncStorage, vitest (pure files only).

**Spec:** `docs/superpowers/specs/2026-12-26-smart-selling-design.md` (sections 1, 3, 4, 15 to 17)

## Global constraints

- Nothing goes live in this stage: no push, no app update, no change to the live database.
- With the setting off, the table missing, or no `view_orders` right, both screens look as they do today.
- No native module is added.
- Dates are `YYYY-MM-DD` strings compared with the phone's local date.
- One download for the whole list. Never one request per row.

## Decisions made while planning

| Decision | Why |
|---|---|
| All customers: five figures only, packed. Products and chart: saved per customer when opened | Android gives this storage 6 MB by default and the unsent order queue shares it. Full rows for 5,000 customers measured 19 MB |
| Tab offline for a customer never opened: shows the figures and says products need internet once | Follows from the line above |
| "Repeat last order" button waits for Stage 3 | The order screen cannot receive it yet; a button that does nothing is worse than none |
| The strip runs the full width of the card, under the name block | The right column (directions, outstanding) leaves too little room on a small phone |

## Files (all in `wacrm-mobile`)

| File | Job |
|---|---|
| `src/lib/selling/pattern.ts` + test | Rules: next order, trend, due, stopped, growth |
| `src/lib/selling/summary.ts` + test | Row types, packing for storage, setting check |
| `src/lib/selling/api.ts` | Paged list download; one customer's full pattern with product names |
| `src/hooks/useSelling.ts` | Cache-first hooks for the list and for one customer |
| `src/components/selling/PatternStrip.tsx` | Five figures and the trend arrow |
| `src/components/selling/BuyingPatternTab.tsx` | The tab |
| `app/(drawer)/contacts.tsx`, `app/contact/[id].tsx` | Show them |

## Steps

- [x] Rules and packing: failing tests, then code, then passing tests.
- [x] Download and hooks.
- [x] Strip and arrow on the list and the page.
- [x] Buying Pattern tab.
- [x] Type check, all tests, and a rendered preview in light and dark with invented customers.

## Stage 3, built the same day

- [x] `src/lib/selling/order.ts`: usual products, due, low quantity, repeat last order (16 tests).
- [x] `ProductPicker`: optional `insights`. Deals, quotations and edit order do not pass it.
- [x] `app/order/new.tsx`: usual products first, Repeat last order card, `repeat=1` from the customer page.
- [x] Customer list: directions button uses the map icon (founder, 27 December 2026).
- "Usually buys" needs 2 orders of a product. A product sold in more than one unit gets no
  suggested quantity when the order did not record its unit. See the unit bug in `C:/Wacrm/BUGS.md`.
