// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import type { BundleOverview } from "@/lib/admin/ai-bundle";

vi.mock("@/components/ui/link", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import AiBundlePage from "./page";
import { toast } from "sonner";
import { currentMonth, monthLabel, nextMonth } from "@/lib/admin/ai-bundle";

const calls: { url: string; method: string; body: Record<string, unknown> }[] = [];
let loads: string[] = [];
/** What the next requests answer; when empty, all goes well. */
let loadAnswers: (() => Promise<Response>)[] = [];
let changeAnswers: (() => Promise<Response>)[] = [];
const answer = (status: number, body: unknown) => async () =>
  new Response(JSON.stringify(body), { status });
let overview: BundleOverview;

beforeEach(() => {
  calls.length = 0;
  loads = [];
  loadAnswers = [];
  changeAnswers = [];
  overview = {
    month: currentMonth(),
    databaseMissing: false,
    problems: [],
    ready: { photo: true, voice: false },
    companies: [
      {
        id: "b",
        customer_id: "C-2",
        name: "Beta",
        settings: {
          enabled: true, entries_per_user: 150, seats: null, max_voice_seconds: 60,
          strong_percent: 30, ends_on: null, note: null,
          updated_at: "2026-12-20T05:00:00.123456+00:00",
        },
        usage: {
          seats: 4, entry_limit: 1100, used: 12, photo: 8, voice: 4, failed: 1, strong: 2,
          cost_paise: 34550, last_used_at: null,
        },
        packs: [
          { id: "p1", account_id: "b", month: `${currentMonth()}-01`, entries: 500, note: null, created_at: "x" },
        ],
      },
      { id: "a", customer_id: "C-1", name: "Alpha", settings: null, usage: null, packs: [] },
    ],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method === "GET") {
        loads.push(url);
        return (loadAnswers.shift() ?? answer(200, overview))();
      }
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : {} });
      return (changeAnswers.shift() ?? answer(200, { ok: true }))();
    }),
  );
  // jsdom has no PointerEvent, and the Switch builds one when it is clicked.
  vi.stubGlobal("PointerEvent", MouseEvent);
  // A native box appearing would mean the ConfirmProvider is not in reach.
  vi.stubGlobal("confirm", vi.fn(() => { throw new Error("native confirm used"); }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function manageBeta() {
  render(<AiBundlePage />);
  fireEvent.click(await screen.findByRole("button", { name: "Manage Beta" }));
  return screen.findByRole("dialog", { name: "AI Bundle for Beta" });
}

describe("AI Bundle page", () => {
  it("shows the month's figures and finds a company by customer id", async () => {
    render(<AiBundlePage />);
    expect(await screen.findByText("12 of 1,100")).toBeTruthy();
    expect(screen.getByText("All paid users (4)")).toBeTruthy();
    expect(screen.getByText("₹345.50")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "c-1" } });
    expect(screen.queryByText("Beta")).toBeNull();
    expect(screen.getByText("Alpha")).toBeTruthy();
  });

  it("says when the database part is missing and offers no change", async () => {
    overview = { ...overview, databaseMissing: true };
    render(<AiBundlePage />);
    expect(await screen.findByText("The database part is not installed yet.")).toBeTruthy();
    const button = screen.getByRole("button", { name: "Manage Beta" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it("asks before turning off, and does nothing on Cancel", async () => {
    const dialog = await manageBeta();
    fireEvent.click(within(dialog).getByRole("switch"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save settings" }));
    const ask = await screen.findByRole("dialog", { name: "Turn off the AI Bundle for Beta?" });
    expect(ask.textContent).toContain("camera and microphone buttons disappear");
    expect(ask.textContent).toContain("Nothing already saved changes");
    fireEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByText("Turn off the AI Bundle for Beta?")).toBeNull());
    expect(calls).toEqual([]);
    expect(screen.getByText("AI Bundle for Beta")).toBeTruthy();
  });

  it("turns off after a yes", async () => {
    const dialog = await manageBeta();
    fireEvent.click(within(dialog).getByRole("switch"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save settings" }));
    fireEvent.click(await screen.findByRole("button", { name: "Turn off" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({
      url: "/api/admin/ai-bundle/b",
      method: "PUT",
      body: {
        enabled: false, seats: "", entriesPerUser: "150",
        updatedAt: "2026-12-20T05:00:00.123456+00:00",
      },
    });
  });

  it("stops at a blank number and does not send it", async () => {
    const dialog = await manageBeta();
    fireEvent.change(within(dialog).getByLabelText(/Entries per user per month/), {
      target: { value: "" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save settings" }));
    expect(await within(dialog).findByText(/must be a whole number from 0 to 10000/)).toBeTruthy();
    expect(calls).toEqual([]);
  });

  it("adds a pack, and removes one only after asking", async () => {
    const dialog = await manageBeta();
    fireEvent.change(within(dialog).getByLabelText(/^Entries\s*\*?\s*\(required\)$/), {
      target: { value: "300" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add extra pack" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({
      url: "/api/admin/ai-bundle/b/packs",
      method: "POST",
      body: { entries: "300", month: currentMonth() },
    });

    fireEvent.click(await within(dialog).findByRole("button", { name: "Remove the pack of 500 entries" }));
    const ask = await screen.findByRole("dialog", { name: "Remove this pack of 500 entries?" });
    expect(calls).toHaveLength(1);
    fireEvent.click(within(ask).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toMatchObject({ url: "/api/admin/ai-bundle/b/packs?packId=p1", method: "DELETE" });
  });

  const beta = () => overview.companies[0];
  const typeEntries = (dialog: HTMLElement, value: string) =>
    fireEvent.change(within(dialog).getByLabelText(/^Entries\s*\*?\s*\(required\)$/), {
      target: { value },
    });
  const addPack = (dialog: HTMLElement) =>
    fireEvent.click(within(dialog).getByRole("button", { name: "Add extra pack" }));

  it("says what can be read", async () => {
    render(<AiBundlePage />);
    const line = await screen.findByText(/Photo reading ready:/);
    expect(line.textContent).toContain("Photo reading ready: Yes");
    expect(line.textContent).toContain("Voice reading ready: No");
  });

  it("puts Manage in the first column, beside the company name", async () => {
    render(<AiBundlePage />);
    const button = await screen.findByRole("button", { name: "Manage Beta" });
    expect(button.closest("td")).toBe(screen.getByText("Beta").closest("td"));
  });

  it("shows a failed load, and loads on Try again", async () => {
    loadAnswers = [answer(500, { error: "Internal server error" })];
    render(<AiBundlePage />);
    expect(await screen.findByText("Internal server error")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Beta")).toBeTruthy();
    expect(screen.queryByText("Internal server error")).toBeNull();
  });

  it("keeps Manage usable when only the packs could not load, and does not say there are none", async () => {
    beta().packs = null;
    overview.problems = ["The extra packs could not be loaded: boom"];
    const dialog = await manageBeta();
    expect(screen.getByText("The extra packs could not be loaded: boom")).toBeTruthy();
    expect(within(dialog).queryByText(/No extra pack in/)).toBeNull();
    expect(within(dialog).getByText("The extra packs could not be loaded.")).toBeTruthy();
  });

  it("keeps the form and what was typed when a save fails", async () => {
    changeAnswers = [answer(400, { error: "boom", fields: {} })];
    const dialog = await manageBeta();
    const users = within(dialog).getByLabelText("Users covered") as HTMLInputElement;
    fireEvent.change(users, { target: { value: "9" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("boom"));
    expect(users.isConnected && users.value).toBe("9");
  });

  it("shows the fresh values after somebody else's change, and saves over those only", async () => {
    changeAnswers = [answer(409, { error: "These settings changed. Open them again." })];
    const dialog = await manageBeta();
    beta().settings = { ...beta().settings!, seats: 50, updated_at: "later" };
    fireEvent.change(within(dialog).getByLabelText("Users covered"), { target: { value: "9" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save settings" }));
    await waitFor(() =>
      expect((within(dialog).getByLabelText("Users covered") as HTMLInputElement).value).toBe("50"),
    );
    expect(toast.error).toHaveBeenCalledWith("These settings changed. Open them again.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].body).toMatchObject({ seats: "50", updatedAt: "later" });
  });

  it("keeps sending the version it was opened with after the list reloads", async () => {
    const dialog = await manageBeta();
    const users = within(dialog).getByLabelText("Users covered") as HTMLInputElement;
    fireEvent.change(users, { target: { value: "9" } });
    beta().settings = { ...beta().settings!, seats: 50, updated_at: "later" };
    beta().packs = [];
    typeEntries(dialog, "300");
    addPack(dialog);
    await within(dialog).findByText(/No extra pack in/);
    expect(users.isConnected && users.value).toBe("9");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].body.updatedAt).toBe("2026-12-20T05:00:00.123456+00:00");
  });

  it("repeats a pack whose reply was lost under the same id, and refreshes the list", async () => {
    changeAnswers = [async () => { throw new TypeError("network"); }];
    const dialog = await manageBeta();
    typeEntries(dialog, "300");
    addPack(dialog);
    await waitFor(() => expect(loads).toHaveLength(2));
    expect(toast.error).toHaveBeenCalled();
    addPack(dialog);
    await waitFor(() => expect(loads).toHaveLength(3));
    expect(calls[0].body.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(calls[1].body.id).toBe(calls[0].body.id);
    // That one went through, so the next pack is a new one.
    typeEntries(dialog, "300");
    addPack(dialog);
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2].body.id).not.toBe(calls[0].body.id);
  });

  it.each(["entries", "note"])("gives the pack a new id when the %s is changed", async (what) => {
    changeAnswers = [answer(400, { error: "boom" })];
    const dialog = await manageBeta();
    typeEntries(dialog, "300");
    addPack(dialog);
    await waitFor(() => expect(loads).toHaveLength(2));
    if (what === "entries") typeEntries(dialog, "400");
    else fireEvent.change(within(dialog).getByLabelText("Pack note"), { target: { value: "x" } });
    addPack(dialog);
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].body.id).not.toBe(calls[0].body.id);
  });

  it("warns when the bundle ends before the pack's month starts", async () => {
    const next = nextMonth(currentMonth());
    beta().settings = { ...beta().settings!, ends_on: `${currentMonth()}-28` };
    const dialog = await manageBeta();
    expect(within(dialog).queryByText(/before .* starts/)).toBeNull();
    await choose(within(dialog).getByRole("combobox"), monthLabel(next));
    expect(within(dialog).getByText(new RegExp(`before ${monthLabel(next)} starts`))).toBeTruthy();
  });

  it("never shows one month's figures under another month's name", async () => {
    const next = nextMonth(currentMonth());
    const nextOverview = structuredClone({ ...overview, month: next });
    nextOverview.companies[0].usage!.used = 77;
    let release = () => {};
    const slow = new Promise<void>((r) => { release = r; });
    render(<AiBundlePage />);
    await screen.findByText("12 of 1,100");

    // Next month is slow; the person goes back before it answers.
    loadAnswers = [async () => { await slow; return answer(200, nextOverview)(); }];
    await choose(screen.getByRole("combobox", { name: "Month" }), monthLabel(next));
    await waitFor(() => expect(loads.at(-1)).toContain(`month=${next}`));
    expect(screen.queryByText("12 of 1,100")).toBeNull();
    await choose(screen.getByRole("combobox", { name: "Month" }), monthLabel(currentMonth()));
    await screen.findByText("12 of 1,100");
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText("77 of 1,100")).toBeNull();
    expect(screen.getByText("12 of 1,100")).toBeTruthy();

    loadAnswers = [answer(200, nextOverview)];
    await choose(screen.getByRole("combobox", { name: "Month" }), monthLabel(next));
    expect(await screen.findByText("77 of 1,100")).toBeTruthy();
  });
});

async function choose(trigger: HTMLElement, label: string) {
  fireEvent.click(trigger);
  const option = await screen.findByRole("option", { name: label });
  fireEvent.mouseMove(option);
  fireEvent.click(option);
  await waitFor(() => expect(trigger.textContent).toContain(label));
}
