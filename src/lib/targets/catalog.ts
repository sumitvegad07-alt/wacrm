/**
 * The target types an admin picks from.
 *
 * "Fully customisable" is real underneath -- any registry measure narrowed by
 * any registry filter -- but an admin should not have to know that `order` +
 * `item_net_amount` + a `product_category` filter is how you set a category
 * target. This is the translation layer: the founder's words on the left, the
 * registry on the right.
 *
 * Every entry names a measure and filter that were read from the LIVE registry
 * on 2026-12-18, and the database refuses anything it cannot find, so a typo
 * here fails loudly at save time rather than reporting 0 for ever.
 */
import type { ModuleKey } from "@/lib/plans/catalog";

export type TargetUnit = "number" | "currency";

export interface TargetType {
  id: string;
  /** What the admin reads. */
  label: string;
  /** One line under it, for the types whose scope is not obvious. */
  hint?: string;
  group: "Orders" | "Sales (delivered)" | "Secondary Sales" | "Visits";
  module: "order" | "sales" | "visit";
  measureKey: string;
  unit: TargetUnit;
  /**
   * The registry filter the admin picks a VALUE for, e.g. a category name.
   * Absent means the target is account-wide for that measure.
   */
  narrowBy?: "product" | "product_category" | "product_subcategory";
  /**
   * WHAT KIND of value that filter compares, which is NOT uniform:
   *   product            -> i.product_id = (...)::uuid   -- an ID
   *   product_category   -> COALESCE(...name...) = (...)  -- a NAME
   * Storing the wrong kind matches nothing at all and the target reads 0 for
   * ever, so the form picks the stored value from this and never guesses.
   */
  narrowValueKind?: "id" | "name";
  /** Extra filters always applied. Used to pin a classification. */
  fixedFilters?: Record<string, string>;
  /** Hidden unless secondary sales is configured for the account. */
  requiresSecondarySales?: boolean;
  /** The module switch that must be on for this to be offered at all. */
  requiresModule?: ModuleKey;
}

export const TARGET_TYPES: readonly TargetType[] = [
  // ── Orders: an order PLACED, whatever happens to it afterwards ───────────
  {
    id: "order_count",
    label: "Number of orders",
    group: "Orders",
    module: "order",
    measureKey: "order_count",
    unit: "number",
  },
  {
    id: "order_amount",
    label: "Order value",
    group: "Orders",
    module: "order",
    measureKey: "net_amount",
    unit: "currency",
  },
  {
    id: "order_quantity",
    label: "Order quantity (units)",
    group: "Orders",
    module: "order",
    measureKey: "product_quantity",
    unit: "number",
  },
  // Item-level measures, because grouping by product or category joins
  // order_items and repeats the ORDER total on every line. The item_* twins
  // are the ones that stay correct once that join is present -- the fan-out
  // rule already documented in salesReportConfig.ts.
  {
    id: "product_quantity",
    label: "Quantity of a product",
    hint: "Units of one product.",
    group: "Orders",
    module: "order",
    measureKey: "item_product_quantity",
    unit: "number",
    narrowBy: "product",
    narrowValueKind: "id",
  },
  {
    id: "product_amount",
    label: "Value of a product",
    group: "Orders",
    module: "order",
    measureKey: "item_net_amount",
    unit: "currency",
    narrowBy: "product",
    narrowValueKind: "id",
  },
  {
    id: "category_quantity",
    label: "Quantity in a category",
    hint: "Includes every sub-category beneath it.",
    group: "Orders",
    module: "order",
    measureKey: "item_product_quantity",
    unit: "number",
    narrowBy: "product_category",
    narrowValueKind: "name",
  },
  {
    id: "category_amount",
    label: "Value in a category",
    hint: "Includes every sub-category beneath it.",
    group: "Orders",
    module: "order",
    measureKey: "item_net_amount",
    unit: "currency",
    narrowBy: "product_category",
    narrowValueKind: "name",
  },
  {
    id: "subcategory_quantity",
    label: "Quantity in a sub-category",
    group: "Orders",
    module: "order",
    measureKey: "item_product_quantity",
    unit: "number",
    narrowBy: "product_subcategory",
    narrowValueKind: "name",
  },
  {
    id: "subcategory_amount",
    label: "Value in a sub-category",
    group: "Orders",
    module: "order",
    measureKey: "item_net_amount",
    unit: "currency",
    narrowBy: "product_subcategory",
    narrowValueKind: "name",
  },

  // ── Sales: the founder's own distinction. "order means simply the order
  //    and sales means delievererd/dispatched/Closed status of order."
  {
    id: "sales_amount",
    label: "Delivered value",
    hint: "Counts an order once it is dispatched or closed, not when it is placed.",
    group: "Sales (delivered)",
    module: "sales",
    measureKey: "net_amount",
    unit: "currency",
  },
  {
    id: "sales_count",
    label: "Delivered orders",
    group: "Sales (delivered)",
    module: "sales",
    measureKey: "order_count",
    unit: "number",
  },

  // ── Secondary sales ──────────────────────────────────────────────────────
  // secondary_value already sums only classification = 'secondary', so it needs
  // no filter. The COUNT has no such measure, so it uses order_count narrowed
  // by the sales_type filter instead -- same column, same answer.
  {
    id: "secondary_amount",
    label: "Secondary sales value",
    group: "Secondary Sales",
    module: "order",
    measureKey: "secondary_value",
    unit: "currency",
    requiresSecondarySales: true,
  },
  {
    id: "secondary_count",
    label: "Secondary sales orders",
    group: "Secondary Sales",
    module: "order",
    measureKey: "order_count",
    unit: "number",
    fixedFilters: { sales_type: "secondary" },
    requiresSecondarySales: true,
  },

  // ── Visits ───────────────────────────────────────────────────────────────
  {
    id: "visit_count",
    label: "Number of visits",
    group: "Visits",
    module: "visit",
    measureKey: "visit_count",
    unit: "number",
  },
  {
    id: "productive_visit_count",
    label: "Productive visits",
    hint: "Visits that produced an order.",
    group: "Visits",
    module: "visit",
    measureKey: "productive_visit_count",
    unit: "number",
  },
  {
    id: "unique_customer_visits",
    label: "Unique customers visited",
    group: "Visits",
    module: "visit",
    measureKey: "unique_customer_count",
    unit: "number",
  },
];

export function targetTypeById(id: string): TargetType | undefined {
  return TARGET_TYPES.find((t) => t.id === id);
}

/**
 * The types offered to this account.
 *
 * Secondary-sales types are hidden rather than shown empty: an account that
 * has not configured secondary sales would see every one of them read 0, which
 * looks like a broken feature rather than an unconfigured one.
 */
export function availableTargetTypes(opts: {
  secondarySalesEnabled: boolean;
}): TargetType[] {
  return TARGET_TYPES.filter((t) => !t.requiresSecondarySales || opts.secondarySalesEnabled);
}

/** The filters stored on the target row — never `user` or `date_range`. */
export function buildTargetFilters(
  type: TargetType,
  narrowValue: string | null,
): Record<string, string> {
  const out: Record<string, string> = { ...(type.fixedFilters ?? {}) };
  if (type.narrowBy && narrowValue) out[type.narrowBy] = narrowValue;
  return out;
}

/** "Value in a category — Beverages", the label stored on the row. */
export function targetLabel(type: TargetType, narrowValue: string | null): string {
  return type.narrowBy && narrowValue ? `${type.label} — ${narrowValue}` : type.label;
}

/**
 * The catalogue entry a STORED target came from.
 *
 * Needed to duplicate a target: the row records what the report engine needs
 * (module, measure, filters), not which menu item the admin picked, so the
 * entry has to be found again by matching all three. Matching on measure alone
 * would confuse "Quantity of a product" with "Quantity in a category", which
 * share item_product_quantity and differ only by which filter narrows them.
 */
export function targetTypeFor(
  module: string,
  measureKey: string,
  filters: Record<string, unknown>,
): TargetType | undefined {
  const keys = Object.keys(filters ?? {});
  return TARGET_TYPES.find((t) => {
    if (t.module !== module || t.measureKey !== measureKey) return false;
    if (t.narrowBy) return keys.includes(t.narrowBy);
    // An un-narrowed type must not match a row carrying a narrowing filter,
    // or "Order value" would swallow every category target.
    const fixed = Object.keys(t.fixedFilters ?? {});
    return keys.every((k) => fixed.includes(k));
  });
}
