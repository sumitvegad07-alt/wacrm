// A copy of this file lives at ozzo-partner/lib/auth/auth-mode.ts, because the
// two apps deploy separately. Change both or neither.
// ============================================================
// Which credential identifies this request: a browser cookie, or a phone's
// bearer token.
//
// A pure function over two arrays of strings so it can be tested at all: this
// repo's vitest runs in a `node` environment with no Supabase service to ask.
//
// The cookie ALWAYS wins. The private owner app is a new caller on routes the
// websites already use, and no header a proxy or an extension attaches may be
// allowed to change who a browser request is from.
//
// Written for docs/superpowers/specs/2026-12-16-ozzo-owner-app-design.md.
// ============================================================

export type AuthMode =
  | { mode: "cookie" }
  | { mode: "bearer"; token: string }
  | { mode: "none" };

/**
 * Supabase SSR writes `sb-<project-ref>-auth-token`, and splits it into
 * `…-auth-token.0` / `.1` when it outgrows one cookie. Matching the SUFFIX
 * rather than the `sb-` prefix means an unrelated `sb-` cookie is not mistaken
 * for a session.
 */
function hasAuthCookie(cookieNames: string[]): boolean {
  return cookieNames.some(
    (name) => name.startsWith("sb-") && /-auth-token(\.\d+)?$/.test(name),
  );
}

export function chooseAuthMode(
  cookieNames: string[],
  authorizationHeader: string | null,
): AuthMode {
  if (hasAuthCookie(cookieNames)) return { mode: "cookie" };

  const header = (authorizationHeader ?? "").trim();
  const match = /^Bearer\s+(\S.*)$/i.exec(header);
  if (!match) return { mode: "none" };

  const token = match[1].trim();
  return token ? { mode: "bearer", token } : { mode: "none" };
}
