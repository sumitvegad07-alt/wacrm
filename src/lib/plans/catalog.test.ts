import { describe, it, expect } from "vitest";
import {
  planLines,
  planHasLine,
  allowedModules,
  defaultModuleSettings,
  clampModuleSettings,
  isNewPlan,
  MODULE_KEYS,
  MODULE_LINE,
  PLAN_IDS,
  PLAN_LINES,
  PLAN_PRICE,
} from "./catalog";

describe("plan catalog — line mapping", () => {
  it("CRM grants only the CRM line", () => {
    expect(planLines("CRM")).toEqual({ crm: true, wfa: false, sfa: false, fsm: false, dms: false });
  });
  it("WFA grants only the Workforce line", () => {
    expect(planLines("WFA")).toEqual({ crm: false, wfa: true, sfa: false, fsm: false, dms: false });
  });
  it("SFA includes Workforce but not CRM", () => {
    expect(planLines("SFA")).toEqual({ crm: false, wfa: true, sfa: true, fsm: false, dms: false });
  });
  it("CRM+SFA grants everything", () => {
    expect(planLines("CRM_SFA")).toEqual({ crm: true, wfa: true, sfa: true, fsm: false, dms: false });
    expect(planHasLine("CRM_SFA", "sfa")).toBe(true);
  });
});

describe("plan catalog — legacy safety", () => {
  it("treats legacy Free/Enterprise as full access so nobody is locked out pre-migration", () => {
    expect(planLines("Free")).toEqual({ crm: true, wfa: true, sfa: true, fsm: false, dms: false });
    expect(planLines("Enterprise")).toEqual({ crm: true, wfa: true, sfa: true, fsm: false, dms: false });
  });
  it("treats unknown/null as full access", () => {
    expect(planLines(null)).toEqual({ crm: true, wfa: true, sfa: true, fsm: false, dms: false });
    expect(planLines("whatever")).toEqual({ crm: true, wfa: true, sfa: true, fsm: false, dms: false });
  });
  it("only the eight new plan ids are 'new' plans", () => {
    expect(isNewPlan("CRM")).toBe(true);
    expect(isNewPlan("Free")).toBe(false);
    expect(isNewPlan("Enterprise")).toBe(false);
  });
});

describe("plan catalog — allowed modules", () => {
  it("CRM allows only whatsapp + quotation", () => {
    expect([...allowedModules("CRM")].sort()).toEqual(["quotation", "whatsapp"]);
  });
  it("WFA allows the workforce modules only", () => {
    // Route Management is sold with SFA, not WFA (Pricing, Packages & Plans,
    // 2026-09-26), so a WFA plan cannot switch it on at all.
    expect([...allowedModules("WFA")].sort()).toEqual([
      "expense",
      "multi_shift",
      "reporting_hierarchy",
      "territory",
    ]);
  });

  it("WFA and CRM+WFA cannot enable Route Management", () => {
    expect(allowedModules("WFA").has("route")).toBe(false);
    expect(allowedModules("CRM_WFA").has("route")).toBe(false);
  });

  it("SFA and CRM+SFA still get Route Management", () => {
    expect(allowedModules("SFA").has("route")).toBe(true);
    expect(allowedModules("CRM_SFA").has("route")).toBe(true);
  });
  it("SFA allows workforce + sfa modules (no CRM modules)", () => {
    const a = allowedModules("SFA");
    expect(a.has("payment")).toBe(true);
    expect(a.has("dispatch")).toBe(true);
    expect(a.has("expense")).toBe(true); // WFA included
    expect(a.has("whatsapp")).toBe(false); // CRM excluded
    expect(a.has("quotation")).toBe(false);
  });
});

describe("plan catalog — default module settings on apply", () => {
  it("CRM defaults whatsapp+quotation on, everything else off", () => {
    expect(defaultModuleSettings("CRM")).toEqual({
      whatsapp: true,
      quotation: true,
      expense: false,
      dispatch: false,
      pending_dispatch: false,
      territory: false,
      reporting_hierarchy: false,
      route: false,
      payment: false,
      scheme: false,
      stock: false,
      service: false,
      multi_shift: false,
      target: false,
    });
  });
  it("optional/Available-Soon modules default OFF even when their line is on", () => {
    const wfa = defaultModuleSettings("WFA");
    expect(wfa.expense).toBe(true);
    expect(wfa.territory).toBe(true);
    expect(wfa.route).toBe(false); // Beat Planning optional
    expect(wfa.reporting_hierarchy).toBe(false); // User Hierarchy: Available Soon
  });
  it("CRM+SFA defaults every module on except the default-off ones", () => {
    const all = defaultModuleSettings("CRM_SFA");
    for (const k of MODULE_KEYS) {
      // service = FSM line, not on CRM+SFA; multi_shift is allowed on the WFA
      // line that CRM+SFA includes, but ships off like the other opt-ins.
      const expected =
        k !== "route" &&
        k !== "reporting_hierarchy" &&
        k !== "scheme" &&
        k !== "stock" &&
        k !== "service" &&
        k !== "multi_shift" &&
        k !== "target";
      expect(all[k]).toBe(expected);
    }
  });
});

describe("plan catalog — hard-lock clamp", () => {
  it("forces off-plan modules false no matter what is requested", () => {
    // A CRM tenant tries to switch on payment (an SFA module).
    const clamped = clampModuleSettings("CRM", {
      whatsapp: true,
      quotation: false,
      payment: true, // off-plan → must be forced false
      dispatch: true, // off-plan → forced false
    });
    expect(clamped.whatsapp).toBe(true); // allowed, kept
    expect(clamped.quotation).toBe(false); // allowed, honored off
    expect(clamped.payment).toBe(false); // clamped
    expect(clamped.dispatch).toBe(false); // clamped
  });
  it("legacy plans allow everything through the clamp", () => {
    const clamped = clampModuleSettings("Enterprise", { payment: true });
    expect(clamped.payment).toBe(true);
  });
});

describe('FSM product line', () => {
  it('includes WFA on every FSM plan, exactly as SFA does', () => {
    expect(PLAN_LINES.FSM.wfa).toBe(true);
    expect(PLAN_LINES.CRM_FSM.wfa).toBe(true);
    expect(PLAN_LINES.SFA_FSM.wfa).toBe(true);
  });

  it('turns the fsm line on for the three FSM plans and off for the rest', () => {
    const withFsm = PLAN_IDS.filter((p) => PLAN_LINES[p].fsm);
    expect([...withFsm].sort()).toEqual(['CRM_FSM', 'FSM', 'SFA_FSM']);
  });

  it('keeps CRM out of FSM-only and SFA_FSM plans', () => {
    expect(PLAN_LINES.FSM.crm).toBe(false);
    expect(PLAN_LINES.SFA_FSM.crm).toBe(false);
    expect(PLAN_LINES.CRM_FSM.crm).toBe(true);
  });

  it('maps the service module to the fsm line', () => {
    expect(MODULE_LINE.service).toBe('fsm');
  });

  it('unlocks the service module only on FSM plans', () => {
    expect(allowedModules('FSM').has('service')).toBe(true);
    expect(allowedModules('CRM_FSM').has('service')).toBe(true);
    expect(allowedModules('SFA_FSM').has('service')).toBe(true);
    expect(allowedModules('SFA').has('service')).toBe(false);
    expect(allowedModules('CRM').has('service')).toBe(false);
  });

  it('does not change what pre-existing plans unlock', () => {
    expect(allowedModules('SFA').has('route')).toBe(true);
    expect(allowedModules('CRM').has('whatsapp')).toBe(true);
  });

  it('never grants fsm to legacy, unknown or missing plans', () => {
    for (const raw of ['Free', 'Enterprise', 'whatever', null, undefined]) {
      expect(planLines(raw).fsm).toBe(false);
      expect(allowedModules(raw).has('service')).toBe(false);
      expect(defaultModuleSettings(raw).service).toBe(false);
    }
  });

  it('prices every plan', () => {
    for (const id of PLAN_IDS) expect(PLAN_PRICE[id]).toBeGreaterThan(0);
  });
});

describe("multi_shift (Multiple Shifts)", () => {
  // Attendance itself is sold in every column of the pricing sheet, but running
  // SEVERAL shifts is a workforce-management feature, so it rides the WFA line.
  it("is allowed on a WFA plan", () => {
    expect(allowedModules("WFA").has("multi_shift")).toBe(true);
    expect(allowedModules("CRM_WFA").has("multi_shift")).toBe(true);
  });

  it("is not allowed on a CRM-only plan", () => {
    expect(allowedModules("CRM").has("multi_shift")).toBe(false);
  });

  // The whole safety story: an existing tenant must see nothing change on
  // deploy, and one company-wide shift stays the default for ever.
  it("ships OFF even where the line allows it", () => {
    expect(defaultModuleSettings("WFA").multi_shift).toBe(false);
    expect(defaultModuleSettings("CRM_WFA").multi_shift).toBe(false);
    expect(defaultModuleSettings("SFA").multi_shift).toBe(false);
  });

  it("can be switched on by a tenant whose plan allows it", () => {
    expect(clampModuleSettings("WFA", { multi_shift: true }).multi_shift).toBe(true);
  });

  it("is forced off for a plan that does not include the line", () => {
    expect(clampModuleSettings("CRM", { multi_shift: true }).multi_shift).toBe(false);
  });
});
