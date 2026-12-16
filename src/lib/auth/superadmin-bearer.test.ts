import { describe, expect, it, vi, beforeEach } from "vitest";

// ============================================================
// The owner app calls these same admin routes with a Supabase access token
// instead of a browser cookie.
//
// `next/headers` does not exist in a node test environment, so both sources of
// truth are faked and the only question asked is: which one did the code use?
// That is the whole risk. Every admin route in this app goes through
// requireSuperadmin(), so getting the precedence wrong would not break one
// screen, it would break all of them.
// ============================================================

const cookieNames = vi.hoisted(() => ({ value: [] as string[] }));
const authHeader = vi.hoisted(() => ({ value: null as string | null }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => cookieNames.value.map((name) => ({ name, value: "x" })),
    set: () => {},
  }),
  headers: async () => ({
    get: (key: string) =>
      key.toLowerCase() === "authorization" ? authHeader.value : null,
  }),
}));

const getUser = vi.hoisted(() => vi.fn());
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({ auth: { getUser }, from: () => ({}) }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: { getUser }, from: () => ({}) }),
}));

beforeEach(() => {
  vi.resetModules();
  cookieNames.value = [];
  authHeader.value = null;
  getUser.mockReset();
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
});

describe("requestAuthMode", () => {
  it("reports bearer for a phone request", async () => {
    authHeader.value = "Bearer phone.token.here";
    const { requestAuthMode } = await import("@/lib/supabase/server");
    expect(await requestAuthMode()).toEqual({
      mode: "bearer",
      token: "phone.token.here",
    });
  });

  it("reports cookie when the browser sent a session, even with a header", async () => {
    cookieNames.value = ["sb-abc-auth-token"];
    authHeader.value = "Bearer phone.token.here";
    const { requestAuthMode } = await import("@/lib/supabase/server");
    expect(await requestAuthMode()).toEqual({ mode: "cookie" });
  });
});

describe("requireSuperadmin", () => {
  it("hands the bearer token to getUser, because getUser() alone reads cookies", async () => {
    authHeader.value = "Bearer phone.token.here";
    getUser.mockResolvedValue({ data: { user: null } });
    const { requireSuperadmin } = await import("@/lib/auth/superadmin");
    await expect(requireSuperadmin()).rejects.toThrow("Not signed in");
    expect(getUser).toHaveBeenCalledWith("phone.token.here");
  });

  it("calls getUser with no token for a browser request", async () => {
    cookieNames.value = ["sb-abc-auth-token"];
    getUser.mockResolvedValue({ data: { user: null } });
    const { requireSuperadmin } = await import("@/lib/auth/superadmin");
    await expect(requireSuperadmin()).rejects.toThrow("Not signed in");
    expect(getUser).toHaveBeenCalledWith(undefined);
  });

  it("refuses a request with neither a cookie nor a token", async () => {
    getUser.mockResolvedValue({ data: { user: null } });
    const { requireSuperadmin } = await import("@/lib/auth/superadmin");
    await expect(requireSuperadmin()).rejects.toThrow("Not signed in");
    expect(getUser).toHaveBeenCalledWith(undefined);
  });
});
