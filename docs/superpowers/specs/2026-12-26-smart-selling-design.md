# Smart Selling: plan

**Date:** 2026-12-26
**Status:** visibility decision made by the founder on 26 December 2026 (section 6). He started Stage 1 the same day: see `docs/superpowers/plans/2026-12-26-smart-selling-stage-1.md`. Not live.
**Price:** free for every existing and new company with an SFA plan. It is **not** part of the
paid AI Bundle (founder, 26 December 2026).
**Turned on by:** the company's own admin, in Organisation Settings. Off until then.
**Works on:** the mobile app. The only web change is that setting.

Part A is in simple English. Part B is for whoever builds it.

---

# Part A: What the user gets

## 1. The customer screens

### A. The customer list (main Customers screen)

Each customer shows the five main figures without opening anything.

```
 (S)  Shree Traders  ▲                   Rs 24,500
      Ramesh Patel                     Outstanding
      98xxxxxx10
      Order: every 20 days    Visit: every 9 days
      Last order: 30 Nov
      Order is due since last 6 days
```

- **Buying trend** is only a symbol beside the name: a green up arrow when buying is up, a
  red down arrow when it is down. Steady buying or too little history shows no symbol.
- **Next order** shows "Next order in 4 days", "Next order is today",
  "Order is due since last 3 days" or "Order is 11 days late".
  Only late is red.
- A figure OZZO cannot work out yet shows "-". A customer with no orders and no visits
  shows no extra lines, so the row stays short.

### B. When a customer is opened

The same five figures sit under the customer's name, above the tabs. They stay visible on
every tab.

### C. A new Buying Pattern tab, next to Overview

It repeats the five figures and adds more:

| Group | Figures |
|---|---|
| **Value** | Average order value, total orders and total value in 12 months, biggest order |
| **Growth** | This month so far against the same days last month, and a small 6-month bar chart |
| **Visits** | Last visit date, and visits against orders ("12 visits, 7 orders" in 90 days) |
| **Products** | Top 5 products with usual quantity, average products per order |
| **Needs attention** | Products due now, and products the customer stopped buying |
| **History** | Customer since (first order date) |

It has two buttons: **Repeat last order** and **New order**.

- **Customer with 1 or 2 order days:** shows the last order, what they bought and
  **Repeat last order**. In place of the frequency it says "Pattern appears after 3 orders".
  It never guesses.
- **Customer with no orders:** says "No orders yet" and offers **New order**.
- **Blacklisted customer:** no suggestions and no order buttons on this tab.

## 2. The add-products screen

When a customer is chosen, the product list changes order.

1. **Usually buys** comes first. The most often ordered product is on top.
2. **Similar shops also buy** comes next, with at most 5 products.
3. **All other products** follow, in today's order.

Each product the customer usually buys shows:

- "Usually 10 boxes, every 20 days"
- A **Due since last 6 days** label when it is time to buy again
- An **Add 10** button that fills the usual quantity

Also on this screen:

- **Repeat last order** fills the same products and quantities at today's prices.
- **Low quantity alert:** "Usually 10. You entered 2." It never stops the order.
- **Scheme hints:** OZZO already works these out, so they stay as they are.

The user can change everything. OZZO never places an order alone.

## 3. How OZZO calculates

| Item | Rule |
|---|---|
| History used | Last 12 months. Cancelled and rejected orders, and free scheme goods, do not count. |
| Order frequency | The middle gap between the last 7 order days. Needs orders on at least 3 different days. |
| Visit frequency | Same rule, using visits. |
| Average order value | Total value divided by number of orders, last 12 months. |
| Next order expected | Last order date plus the usual gap. |
| Order is due | From the day after that, for half the usual gap more, at least 2 days. Decided by the founder on 27 December 2026. |
| Late | After those extra days. Counted from the expected date. |
| Buying trend | Last 30 days against the 30 days before. Up or down only if the change is 20% or more. No arrow until 60 days after the shop's first order. Decided by the founder on 27 December 2026, knowing the arrow may jump for shops that order rarely. |
| Most ordered | Number of orders that contain the product, not total quantity. |
| Usual quantity | The middle quantity of the last 6 orders, in the unit they use most. Needs 2 orders. |
| Due since last X days (products) | The usual gap for that product has passed. |
| Stopped buying | 3 times the usual gap has passed, and at least 30 days more than the usual gap. |
| Low quantity | Less than half the usual quantity, when the usual quantity is 4 or more. |
| Similar shops | Same city and same customer level. Needs at least 5 such shops. The product must be bought by 30% of them in 90 days, and never by this customer. |

**Why the "middle" number and not the average?** One unusual order spoils an average.
In our made-up test, a shop ordered 10, 10, 12, 10, 100 and 10. The average is 25. The
middle number is 10, which is right. A shop that orders every 10 days but closed once for
90 days shows 26 days by average and 10 days by the middle number.

## 4. No internet

The patterns are saved on the phone, so they work without internet. The card shows when
they were last updated. New orders appear in the pattern about 10 minutes after they reach
the server.

## 5. Cost and the setting

These are calculations on your own data. No AI company is paid for them, so there is no
monthly limit and it can be free. In sales material, call them "smart suggestions". Do not
say that AI predicts the order, because these are calculations.

**The setting:** Organisation Settings, **Smart Selling**, on or off.

> Shows how often each customer orders and is visited, when the next order is expected, and
> suggests products and quantities while ordering.

- It starts **off**, for existing and new companies. The admin turns it on.
- The first figures appear about 10 minutes after it is turned on.
- Turning it off hides everything. Orders are not affected.
- Companies without an SFA plan do not see the setting, because they have no orders.

## 6. Decided: a salesman sees the full pattern of the shop

Today a salesman sees only his own orders in the mobile app. That was your rule on
8 November. But a shop may be served by two salesmen, or order through the DMS portal.

- **Option 1 (CHOSEN by the founder, 26 December 2026): the shop's full pattern.** Uses every order of that shop. The
  salesman sees totals and products only. He does not see who took the orders, and he
  cannot open them. He sees this only for customers he can already open.
- **Option 2 (not chosen): his own orders only.** Follows the old rule fully, but the numbers will be
  wrong for shared shops. It could say "26 days late" when a colleague took an order
  yesterday.

His own-records rule of 8 November still applies everywhere else, including the Orders list.
The pattern shows totals and products only, never a salesman's name.

**What the live data shows (26 December, counts only):** in the six companies with fewer
orders, 34 of 207 buying customers (16%) already have orders from more than one user. In one
company it is 14 of 28. This supports Option 1.

## 7. Not in the first version

- **Usual payment delay.** Payments are not linked to a single order, so it needs its own
  careful calculation. It also needs the financial right.
- **Web order screen, quotations and editing an order.** Add them after mobile works well.
- **Who to visit today and customer going away alerts.** They belong to Smart Manager and
  will reuse this data.
- **Report on sales gained from suggestions.** Useful for renewals, so do it next.

- **Sorting the customer list by "late first".** A useful next step once the figures are there.

## 8. Build stages

| Stage | What | You can see |
|---|---|---|
| 1 | The Smart Selling setting and the calculations | The setting in Organisation Settings |
| 2 | Figures on the customer list and customer page, and the Buying Pattern tab | The new customer screens |
| 3 | Product order, usual quantity, Due now, Repeat last order, low quantity alert | The new order screen |
| 4 | Similar shops also buy | The extra product group |

Each stage is tested on a demo company first. To customers it is announced as **one big
update**: the setting stays hidden from them until all stages are ready.

It adds no new phone parts (native modules), so it should reach phones as an over-the-air
update without a new store release.

---

# Part B: Technical design

## 9. What exists today

| Fact | Where |
|---|---|
| Customer screen has Overview, Timeline, Financials and Leads tabs, with no buying figures | `wacrm-mobile/app/contact/[id].tsx` |
| New order loads products newest first and caches them for offline use | `wacrm-mobile/app/order/new.tsx` |
| Product picker is shared by new order, edit order and deals | `wacrm-mobile/src/components/orders/ProductPicker.tsx` |
| On/off settings live in `accounts.settings.extra_settings`; Buying Status is the pattern to copy | `wacrm-web/src/components/settings/module-settings.tsx`, `wacrm-mobile/src/lib/customers/buying-status.ts` |
| Database reads such a setting through a helper, e.g. `multi_unit_enabled(uuid)` | migration `20260908130000` |
| Customer list rows show name, phone, status, tags and outstanding | `renderContact` in `wacrm-mobile/app/(drawer)/contacts.tsx` |
| "Order counts" means status is not cancelled or rejected | `recount_buying_status`, migration `20261103140000` |
| Free goods are `order_items.is_scheme_goods` | migration `073` |
| `pg_cron` is in use | migration `20260918160000` |
| Every order update sets `orders.updated_at` | trigger `set_updated_at`, migration `068` |

## 10. Approaches considered

| Approach | Verdict |
|---|---|
| Calculate on the phone | Rejected. The phone holds only the rep's own orders, and reads cap at 1,000 rows without an error. |
| Calculate live in the database on each open | Rejected. No offline use. It also needs an elevated function with its own copy of the customer visibility rule, which would drift from `contacts_select`. |
| **Stored summary, refreshed by a job** | **Chosen.** Small download, works offline, and visibility follows the customer's own rule. |

There is **no trigger on `orders`**. A mistake in Smart Selling must never stop an order
from saving.

## 11. Data

### `customer_selling_summary`: one row per customer

| Column | Type | Note |
|---|---|---|
| `id` | uuid PK | Separate key, so PostgREST never reads this as a link table |
| `account_id` | uuid FK accounts, cascade | |
| `contact_id` | uuid FK contacts, cascade, UNIQUE | |
| `order_count`, `order_days` | integer | 12 months |
| `order_every_days`, `visit_every_days` | integer null | null means not enough history |
| `last_order_on`, `last_visit_on` | date null | account-local dates |
| `avg_order_value`, `total_value`, `max_order_value` | numeric null | 12 months |
| `monthly_values` | jsonb | last 6 calendar months |
| `month_to_date`, `prev_month_same_days` | numeric | with `computed_at`, labels the days compared |
| `avg_products_per_order` | numeric null | |
| `orders_last_90`, `visits_last_90` | integer | |
| `first_order_on` | date null | from all history, not 12 months |
| `value_last_30`, `value_prev_30` | numeric | phone derives the trend, only when `first_order_on` is 60 or more days ago, or every new customer looks like growth |
| `products` | jsonb | top 50 by order count |
| `last_order_lines` | jsonb | product, quantity, unit; paid lines only |
| `computed_at` | timestamptz | shown as "Updated" |

Each `products` entry has: `product_id`, `orders`, `every_days`, `last_on`, `usual_qty`,
`usual_unit_id`, `usual_unit` (the unit's name, because older order lines have no unit id).
It holds no product names or prices; the phone already has the catalogue. It holds
no salesman name or order id.

"Due", "stopped" and "late" are **not stored**. They change with the date, so the phone
works them out from today's local date. This keeps them right on a phone that was offline
for two days.

### `segment_best_sellers`: for similar shops (stage 4)

`id`, `account_id`, `city_key` (trimmed, lower case), `hierarchy_level` (null allowed),
`shops`, `products` jsonb (`product_id`, `share`), `computed_at`. Written only when `shops`
is 5 or more. A customer without a city gets no similar-shop suggestions.

## 12. Visibility

- `customer_selling_summary` SELECT: `smart_selling_enabled(account_id)`, the caller has
  `view_orders`, **and** `EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_id)`. That
  subquery runs under the caller's own `contacts` rules, so visibility cannot drift.
- `segment_best_sellers` SELECT: account member, `view_orders` and `smart_selling_enabled`.
- `smart_selling_enabled(account_id)` is true only when the setting is on **and**
  `account_has_line(account_id, 'sfa')`. Missing setting means off.
- No INSERT, UPDATE or DELETE policy on either table. Only the job writes.
- Refresh functions are `SECURITY DEFINER` with a fixed `search_path`, and EXECUTE is
  revoked from `public`, `anon` and `authenticated`.

## 13. Refresh job

- **Every 10 minutes:** for accounts with Smart Selling on, recompute customers that have an order or
  visit changed since the last successful run. Look back an extra 10 minutes so a slow
  transaction is not missed. An account with no rows yet gets a full build.
- **Every night:** full rebuild for those accounts, and removal of rows for accounts that
  turned it off. This picks up deleted orders, orders
  moved to another customer, and history leaving the 12-month window.
- An advisory lock stops two runs overlapping. One account failing must not stop the others.
- Add an index on `orders (account_id, updated_at)`. Find changed visits by check-in and
  check-out time, because the `site_visits` table was created without a changed-time column.
  A visit synced late from an offline phone is picked up by the nightly rebuild.
- `orders.date` is already a local date. Convert visit times with
  `accounts.settings.timezone`, default `Asia/Kolkata`. `app_account_tz()` does the same but has no
  migration in the repository, so a database rebuilt from the repository would not have it.

## 14. The setting

1. Key: `accounts.settings.extra_settings.smart_selling_enabled`, a boolean. Missing is off.
   No backfill, no new-signup default and no super admin switch.
2. Web: a `FeatureRow` in `module-settings.tsx`, inside `hasSFA`, copied from Buying Status.
   Add its state to load, save, reset **and the save callback's dependency list**.
   `module-settings.deps.test.ts` guards that list because this mistake shipped before.
3. Until all stages are ready, show the row only where the setting is already on, so a demo
   company is switched on in the database first. Launch is `SMART_SELLING_LAUNCHED` in
   `src/lib/selling/settings.ts`.
4. Mobile: `isSmartSellingEnabled(settings)`, read the way Buying Status is read and kept in
   the offline copy. It fails **closed**: unknown means off.
5. Everything shows only when the setting is on, `hasLine('sfa')` is true and the user has
   `view_orders`.
6. The paid AI Bundle will need its own switch later. That is a separate plan.

## 15. Mobile parts

| Part | Job |
|---|---|
| `src/lib/selling/pattern.ts` | Pure rules: due, stopped, late, trend, low quantity. No network. |
| `src/lib/selling/rank.ts` | Pure ordering of the product list. |
| `src/lib/selling/repeat-order.ts` | Turns `last_order_lines` into picker lines. |
| `src/lib/selling/summaryStore.ts` | Paged download, offline save, read one customer. |
| `src/components/selling/PatternStrip.tsx` | The five figures. Used by the list row and the customer page, so they always match. |
| `src/components/selling/BuyingPatternTab.tsx` | The new tab, placed after Overview. |
| `ProductPicker` | New **optional** `insights` prop. Without it, nothing changes, so deals and edit order stay the same. |

- **Offline save:** use the `@ozzo_cache_` prefix so sign-out clears it. Split it into
  blocks of 50 customers, because Android limits the size of one saved item.
- **Customer list speed:** load all summaries once into a map keyed by customer, as
  `outstanding` is today. Never one request per row. Scrolling must stay as smooth as now.
- **Dates on the list:** worked out from today's local date when the row is drawn.
- **Product list order:** fixed when the customer is chosen. It must not move while the user types.
- **Search and filters:** still cover all products and keep the same ranking.
- **Changing customer:** re-rank the list, keep lines already entered.
- **Repeat last order:** uses today's prices, price list and schemes. Skip inactive or
  deleted products and say so: "2 products are no longer available". If lines already
  exist, ask before replacing them. If a unit was removed, leave that quantity empty.
- **Stock:** do not suggest an out-of-stock product in "Similar shops also buy". For usual
  products, keep the existing stock warning.
- **Entry points:** visit, route stop and Orders list all open `/order/new`, so all three
  get this. The tab opens `/order/new?contactId=…&repeat=1`.

## 16. When something goes wrong

| Case | Result |
|---|---|
| Download fails | Use the saved copy and show its time |
| No saved copy | Hide the figures on the list, page and tab; the order screen works as today |
| Tables not there yet | Same as setting off; no error to the user |
| Setting turned off | Figures and suggestions disappear; orders are not affected |
| Job stops | "Updated" time gets old; after 2 days the tab shows it in amber |

## 17. Tests

**Phone rules:** under 3 order days gives nothing; two orders on one day count once; one
90-day closure does not change a 10-day gap; one bulk order does not change usual quantity;
a daily buyer is not "stopped" after 4 days; exactly 20% counts as up (a plain division
fails this through rounding, so compare with whole-number multiplication); ranking is
stable; repeat order handles missing products and units.

**Database scenarios:** cancelled, rejected and free goods are ignored; an edited, moved or
deleted order corrects the summary; a rep cannot read a customer outside their area; another
company reads nothing; setting off or missing reads nothing; a company without SFA reads
nothing even with the setting on;
nobody can write to the tables; an order still saves when the summary tables are missing.

**Customer screens:** list row and customer page show the same figures; no arrow for steady or
short history; "today", "in 4 days" and "6 days late" are right around midnight; a customer
with no history keeps today's row height; the list scrolls smoothly with 1,000 customers.

**Existing screens:** customer, order, deal and edit-order queries still load after the
migration. Deals and edit order look the same.

**Before release:** the gates in `docs/engineering/WORKING-AGREEMENT.md`, then a check on a
phone with the demo company, including airplane mode.

## 18. Schema safety questions

1. **Second link between two existing tables?** No. New tables only, each with its own key.
2. **Columns used in existing queries?** None changed.
3. **New trigger or rule on a table people write to?** No.
4. **Can an existing row fail?** No. No rule on existing tables changes.
5. **Company that has not turned it on?** Nothing changes.

## 19. Release order

1. Database migration.
2. Web setting, visible to the demo company only.
3. Turn it on for the demo company and check the numbers by hand for 5 customers.
4. Phone update, published for every app version in use.
5. Show the setting to every SFA company and announce the update.

## 20. Live data check, 26 December 2026

Read-only counts, with no names. Cancelled and rejected orders were left out.

| Company | Buying customers | With 3 or more order days | Middle order gap | Products bought again* | Ordered by more than one user |
|---|---|---|---|---|---|
| 1 | 140 | 135 | 7 days | 77% | 2 |
| 2 | 127 | 121 | 8 days | 72% | 0 |
| 3 | 169 | 11 | 9 days | 45% | 18 |
| 4 | 28 | 12 | 17 days | 53% | 14 |
| 5 to 8 | 10 | 0 | none | none | 2 |

*Customers with 3 or more orders: share of their products that appear in 2 or more orders.

- Companies 1 and 2 are probably the seeded demo companies. This was not confirmed, so do
  not treat their numbers as proof of real buying behaviour.
- In companies 3 to 8, only 23 of 207 buying customers (11%) have enough history for a
  frequency today. So the 1-or-2-order view in section 1 matters, and **Similar shops also
  buy** (stage 4) helps newer companies more than first expected.
- Largest history for one customer is 74 orders, so the calculation per customer is small.

## 21. Still to check

- The 20%, 30%, 5-shop and "stopped" limits are starting values. The live check measured
  how much history exists, not whether these limits are right. Check them in release step 3.
- The live `orders` visibility policy was not read directly. This design does not depend
  on it, but Option 2 in section 6 would.
