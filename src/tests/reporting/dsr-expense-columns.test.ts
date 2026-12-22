import { describe, expect, it } from "vitest";
import { dsrReportConfig } from "@/lib/reports/dsrReportConfig";

/**
 * Founder, 2026-12-22: "In DSR Reports we don't have expense columns like
 * claimed expense, pending expense and approved expenses amount."
 *
 * They were never missing from the ENGINE — `expense_claimed`,
 * `expense_approved`, `expense_pending` and `expense_rejected` have been
 * registered DSR measures, with working SQL, since migration
 * 20260818180000_dsr_report_module.sql. They were missing from the tab's
 * default column list, which is the only thing anyone ever sees: a measure
 * nobody switches on in Manage Column does not exist as far as the business is
 * concerned.
 */
describe("the DSR shows the expense money by default", () => {
  const tabs = dsrReportConfig.tabConfigs ?? [];

  it("registers the four expense measures", () => {
    const keys = dsrReportConfig.measures.map((m) => m.key);
    expect(keys).toContain("expense_claimed");
    expect(keys).toContain("expense_pending");
    expect(keys).toContain("expense_approved");
    expect(keys).toContain("expense_rejected");
  });

  it.each(tabs.map((t) => t.key))("shows claimed, pending and approved on the %s tab", (tabKey) => {
    const tab = tabs.find((t) => t.key === tabKey)!;
    expect(tab.defaultMeasures).toContain("expense_claimed");
    expect(tab.defaultMeasures).toContain("expense_pending");
    expect(tab.defaultMeasures).toContain("expense_approved");
  });

  it("leaves Rejected available but off, so the line does not grow a fourth money column", () => {
    for (const tab of tabs) expect(tab.defaultMeasures).not.toContain("expense_rejected");
  });

  it("keeps the expense columns together, right after the payment ones", () => {
    const order = tabs[0].defaultMeasures;
    const lastPayment = Math.max(...order.map((m, i) => (m.startsWith("payment") ? i : -1)));
    const firstExpense = order.findIndex((m) => m.startsWith("expense"));
    expect(firstExpense).toBe(lastPayment + 1);
  });
});
