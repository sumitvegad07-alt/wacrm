// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ keys: [] as string[] }));
const rpc = vi.hoisted(() => ({ calls: [] as unknown[], error: null as { message: string } | null }));

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ hasPermission: (k: string) => auth.keys.includes(k) }),
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc: async (name: string, args: unknown) => {
      rpc.calls.push({ name, args });
      return { data: null, error: rpc.error };
    },
  }),
}));
vi.mock("sonner", () => ({ toast: { error: () => {}, success: () => {} } }));

import { DeliveryActions } from "./delivery-actions";

const IN_TRANSIT = "mark_dispatch_in_transit";
const DELIVERED = "mark_dispatch_delivered";

describe("DeliveryActions — a button that comes back refused is worse than no button", () => {
  it("offers both buttons to someone holding both keys", () => {
    auth.keys = [IN_TRANSIT, DELIVERED];
    const { container } = render(<DeliveryActions dispatchId="d1" status="Not sent" onDone={() => {}} />);
    expect(container.textContent).toContain("Mark In Transit");
    expect(container.textContent).toContain("Mark Delivered");
  });

  // The Delivery Boy role: view_dispatch + mark_dispatch_delivered and nothing
  // else. He is the reason the two keys are separate.
  it("offers Delivered but NOT In Transit to the delivery boy", () => {
    auth.keys = [DELIVERED];
    const { container } = render(<DeliveryActions dispatchId="d1" status="Not sent" onDone={() => {}} />);
    expect(container.textContent).toContain("Mark Delivered");
    expect(container.textContent).not.toContain("Mark In Transit");
  });

  it("renders nothing at all for someone holding neither key", () => {
    auth.keys = ["view_dispatch"];
    const { container } = render(<DeliveryActions dispatchId="d1" status="Not sent" onDone={() => {}} />);
    expect(container.innerHTML).toBe("");
  });

  it("renders nothing once the load has landed, even for someone holding both", () => {
    auth.keys = [IN_TRANSIT, DELIVERED];
    const { container } = render(<DeliveryActions dispatchId="d1" status="Delivered" onDone={() => {}} />);
    expect(container.innerHTML).toBe("");
  });

  // Not sent -> In Transit -> Delivered. A load already on the road cannot be
  // put back on the road, so only Delivered is offered.
  it("drops In Transit once the load is already in transit", () => {
    auth.keys = [IN_TRANSIT, DELIVERED];
    const { container } = render(<DeliveryActions dispatchId="d1" status="In Transit" onDone={() => {}} />);
    expect(container.textContent).not.toContain("Mark In Transit");
    expect(container.textContent).toContain("Mark Delivered");
  });

  // A database that has not had the 2026-12-05 block pasted returns rows with
  // no delivery_status at all. That must read as 'Not sent', not as 'landed'.
  it("treats a missing status as Not sent rather than hiding the buttons", () => {
    auth.keys = [IN_TRANSIT, DELIVERED];
    const { container } = render(<DeliveryActions dispatchId="d1" status={null} onDone={() => {}} />);
    expect(container.textContent).toContain("Mark In Transit");
  });
});
