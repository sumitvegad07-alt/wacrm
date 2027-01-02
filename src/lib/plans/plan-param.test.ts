import { describe, expect, it } from "vitest";
import { parsePlanParam, planHighlights } from "./catalog";

/** What the page really receives for a link, `+` turned into a space and all. */
const fromLink = (query: string) =>
  parsePlanParam(new URLSearchParams(query).get("plan"));

describe("parsePlanParam", () => {
  it("reads CRM+WFA from a link, where + arrives as a space", () => {
    // Every CRM+WFA and CRM+SFA customer from Nov 2026 to Jan 2027 was created
    // as CRM only, because "CRM WFA" matched no plan.
    expect(fromLink("plan=CRM+WFA")).toBe("CRM_WFA");
    expect(fromLink("plan=CRM+SFA")).toBe("CRM_SFA");
  });

  it("accepts the other ways people write two products", () => {
    for (const q of ["CRM_WFA", "crm_wfa", "CRM-WFA", "CRM%2BWFA", "CRM%20%2B%20WFA", "WFA_CRM", "CRMWFA", "CRM%26WFA"]) {
      expect(fromLink(`plan=${q}`), q).toBe("CRM_WFA");
    }
    expect(fromLink("plan=SFA-CRM")).toBe("CRM_SFA");
    expect(fromLink("plan=FSM+SFA")).toBe("SFA_FSM");
  });

  it("knows SFA already contains WFA", () => {
    expect(fromLink("plan=SFA+WFA")).toBe("SFA");
    expect(fromLink("plan=CRM+WFA+SFA")).toBe("CRM_SFA");
  });

  it("still reads single plans", () => {
    for (const p of ["CRM", "WFA", "SFA", "FSM"]) expect(fromLink(`plan=${p}`)).toBe(p);
  });

  it("returns null for anything that is not a plan we sell", () => {
    for (const q of ["", "plan=", "plan=GOLD", "plan=CRM+GOLD", "plan=CRM+SFA+FSM", "plan=XCRM"]) {
      expect(fromLink(q), q).toBeNull();
    }
    expect(parsePlanParam(null)).toBeNull();
  });
});

describe("planHighlights", () => {
  it("shows the field team features on CRM + WFA, not only CRM", () => {
    const text = planHighlights("CRM_WFA").join(" ");
    for (const word of ["leads", "attendance", "tracking", "expenses", "territory"]) expect(text).toContain(word);
    expect(planHighlights("CRM").join(" ")).not.toContain("attendance");
  });
});
