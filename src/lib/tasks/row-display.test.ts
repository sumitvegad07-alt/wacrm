import { describe, it, expect } from "vitest";
import { taskRowLabel, taskRowLinks } from "./row-display";

const name = (c: { company?: string | null; name?: string | null }) => c.company || c.name || "Customer";

describe("taskRowLabel", () => {
  it("prints what the Add Activity form saved, which is description", () => {
    expect(taskRowLabel({ title: null, description: "Site survey ke liye call karna hai", activity_type: "Follow up" }))
      .toBe("Site survey ke liye call karna hai");
  });

  it("still prints an older task that carries a title", () => {
    expect(taskRowLabel({ title: "Send the panel brochure", description: null })).toBe("Send the panel brochure");
  });

  it("falls back to the activity type rather than printing nothing", () => {
    expect(taskRowLabel({ title: null, description: "   ", activity_type: "Call" })).toBe("Call");
  });

  it("never returns an empty string", () => {
    expect(taskRowLabel({})).toBe("No description");
  });
});

describe("taskRowLinks", () => {
  it("shows a lead the task is linked to", () => {
    const links = taskRowLinks({ lead: { id: "l1", name: "Ashirwad Residency" } }, name);
    expect(links).toEqual([{ kind: "lead", label: "Ashirwad Residency", href: "/leads/l1" }]);
  });

  it("shows a contact and a deal together", () => {
    const links = taskRowLinks(
      { contact: { id: "c1", company: "Umiya Nagar" }, deal: { id: "d1", title: "5kW rooftop" } },
      name,
    );
    expect(links.map((l) => l.kind)).toEqual(["contact", "deal"]);
    expect(links[0].label).toBe("Umiya Nagar");
    expect(links[1].href).toBe("/deals/d1");
  });

  it("returns nothing when the task is linked to nothing", () => {
    expect(taskRowLinks({}, name)).toEqual([]);
  });
});
