import { describe, expect, it } from "vitest";
import { chooseAuthMode } from "./auth-mode";

const SB = "sb-ltigfpywdbfilsagtpyd-auth-token";

describe("chooseAuthMode", () => {
  it("picks the cookie when a Supabase auth cookie is present", () => {
    expect(chooseAuthMode([SB], null)).toEqual({ mode: "cookie" });
  });

  it("picks the cookie even when a bearer token is also sent", () => {
    // THE test. A browser request must never be re-identified by a header, or
    // every existing website screen is at the mercy of whatever a proxy or an
    // extension decides to attach.
    expect(chooseAuthMode([SB], "Bearer abc.def.ghi")).toEqual({ mode: "cookie" });
  });

  it("recognises a chunked auth cookie", () => {
    expect(chooseAuthMode([`${SB}.0`, `${SB}.1`], null)).toEqual({ mode: "cookie" });
  });

  it("ignores cookies that merely start with sb-", () => {
    expect(chooseAuthMode(["sb-something-else"], null)).toEqual({ mode: "none" });
  });

  it("picks bearer when there is no cookie", () => {
    expect(chooseAuthMode([], "Bearer abc.def.ghi")).toEqual({
      mode: "bearer",
      token: "abc.def.ghi",
    });
  });

  it("accepts a lowercase scheme, because header casing is not ours to control", () => {
    expect(chooseAuthMode([], "bearer abc.def.ghi")).toEqual({
      mode: "bearer",
      token: "abc.def.ghi",
    });
  });

  it("refuses a bearer with no token", () => {
    expect(chooseAuthMode([], "Bearer ")).toEqual({ mode: "none" });
    expect(chooseAuthMode([], "Bearer")).toEqual({ mode: "none" });
  });

  it("refuses a scheme that is not bearer", () => {
    expect(chooseAuthMode([], "Basic YWJjOmRlZg==")).toEqual({ mode: "none" });
  });

  it("is none when nothing is offered", () => {
    expect(chooseAuthMode([], null)).toEqual({ mode: "none" });
  });

  it("trims surrounding whitespace from the token", () => {
    expect(chooseAuthMode([], "Bearer   abc.def.ghi  ")).toEqual({
      mode: "bearer",
      token: "abc.def.ghi",
    });
  });
});
