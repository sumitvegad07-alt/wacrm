import { describe, it, expect } from "vitest";
import {
  TARGET_TYPES,
  availableTargetTypes,
  buildTargetFilters,
  targetLabel,
  targetTypeById,
  targetTypeFor,
} from "./catalog";

describe("target catalogue", () => {
  it("covers every type the founder asked for", () => {
    const ids = TARGET_TYPES.map((t) => t.id);
    for (const id of [
      "product_quantity",
      "product_amount",
      "category_quantity",
      "category_amount",
      "subcategory_quantity",
      "subcategory_amount",
      "order_count",
      "order_amount",
      "secondary_amount",
      "secondary_count",
      "visit_count",
    ]) {
      expect(ids, `missing ${id}`).toContain(id);
    }
  });

  // THE FAN-OUT RULE. Grouping or filtering by product or category joins
  // order_items, which repeats the ORDER total on every line. A target using
  // net_amount there would multiply its own figure by the number of lines.
  it("uses item-level measures for every product and category type", () => {
    for (const t of TARGET_TYPES) {
      if (!t.narrowBy) continue;
      expect(t.measureKey.startsWith("item_"), `${t.id} uses ${t.measureKey}`).toBe(true);
    }
  });

  // The founder's own distinction: an order is placed, a sale is delivered.
  it("keeps orders and delivered sales on different modules", () => {
    expect(targetTypeById("order_amount")!.module).toBe("order");
    expect(targetTypeById("sales_amount")!.module).toBe("sales");
  });

  it("hides secondary-sales types until secondary sales is configured", () => {
    const off = availableTargetTypes({ secondarySalesEnabled: false }).map((t) => t.id);
    expect(off).not.toContain("secondary_amount");
    expect(off).not.toContain("secondary_count");
    // The ordinary ones are untouched.
    expect(off).toContain("order_amount");

    const on = availableTargetTypes({ secondarySalesEnabled: true }).map((t) => t.id);
    expect(on).toContain("secondary_amount");
  });

  it("gives every type a unique id", () => {
    expect(new Set(TARGET_TYPES.map((t) => t.id)).size).toBe(TARGET_TYPES.length);
  });
});

describe("buildTargetFilters", () => {
  it("stores the narrowing value under its registry filter key", () => {
    const t = targetTypeById("category_amount")!;
    expect(buildTargetFilters(t, "Beverages")).toEqual({ product_category: "Beverages" });
  });

  it("keeps a fixed filter even with no narrowing", () => {
    const t = targetTypeById("secondary_count")!;
    expect(buildTargetFilters(t, null)).toEqual({ sales_type: "secondary" });
  });

  it("stores nothing for an account-wide type", () => {
    expect(buildTargetFilters(targetTypeById("order_count")!, null)).toEqual({});
  });

  // The database refuses these outright; the UI must never try.
  it("never emits user or date_range", () => {
    for (const t of TARGET_TYPES) {
      const f = buildTargetFilters(t, "x");
      expect(Object.keys(f)).not.toContain("user");
      expect(Object.keys(f)).not.toContain("date_range");
    }
  });
});

describe("targetLabel", () => {
  it("names the narrowing so the row reads on its own", () => {
    expect(targetLabel(targetTypeById("category_amount")!, "Beverages")).toBe(
      "Value in a category — Beverages",
    );
  });

  it("leaves an account-wide type alone", () => {
    expect(targetLabel(targetTypeById("order_count")!, null)).toBe("Number of orders");
  });
});

describe("narrowing value kind", () => {
  // The asymmetry that would silently break these targets: the product filter
  // compares i.product_id = (...)::uuid -- an ID -- while the category filters
  // compare a category NAME. Storing a name where an id belongs matches
  // nothing and the target reads 0 for ever.
  it("asks for an id for product targets and a name for category targets", () => {
    expect(targetTypeById("product_amount")!.narrowValueKind).toBe("id");
    expect(targetTypeById("product_quantity")!.narrowValueKind).toBe("id");
    expect(targetTypeById("category_amount")!.narrowValueKind).toBe("name");
    expect(targetTypeById("subcategory_amount")!.narrowValueKind).toBe("name");
  });

  // Every narrowed type must say which kind it needs; a new one that forgets
  // would fall back to a guess, and a guess here reads 0 rather than erroring.
  it("leaves no narrowed type without a value kind", () => {
    for (const t of TARGET_TYPES) {
      if (t.narrowBy) expect(t.narrowValueKind, `${t.id} has no narrowValueKind`).toBeTruthy();
      else expect(t.narrowValueKind).toBeUndefined();
    }
  });
});

describe("targetTypeFor (used to duplicate a stored target)", () => {
  it("tells apart two types that share a measure", () => {
    // Both are item_product_quantity; only the filter says which.
    expect(targetTypeFor("order", "item_product_quantity", { product: "p1" })?.id).toBe(
      "product_quantity",
    );
    expect(
      targetTypeFor("order", "item_product_quantity", { product_category: "Beverages" })?.id,
    ).toBe("category_quantity");
  });

  it("finds an un-narrowed type", () => {
    expect(targetTypeFor("order", "net_amount", {})?.id).toBe("order_amount");
  });

  // Without this "Order value" would match a row that is really a category
  // target, and duplicating it would quietly drop the category.
  it("does not match an un-narrowed type against a narrowed row", () => {
    expect(targetTypeFor("order", "net_amount", { product_category: "X" })).toBeUndefined();
  });

  it("keeps sales separate from orders", () => {
    expect(targetTypeFor("sales", "net_amount", {})?.id).toBe("sales_amount");
  });

  it("matches a type carrying a fixed filter", () => {
    expect(targetTypeFor("order", "order_count", { sales_type: "secondary" })?.id).toBe(
      "secondary_count",
    );
  });
});
