/**
 * Validate a post-login `?next=` target. Only same-site paths are allowed:
 * it must start with a single "/", contain no backslashes or control characters
 * (browsers treat "/\evil.com" like "//evil.com"), and resolve to this origin.
 */
export function safeNext(next: string | null | undefined, origin = "http://localhost"): string {
  const fallback = "/dashboard";
  if (!next || typeof next !== "string" || next.length > 2000) return fallback;
  if (!next.startsWith("/") || next.startsWith("//")) return fallback;
  if (/[\\\u0000-\u001f\u007f]/.test(next)) return fallback;
  try {
    const u = new URL(next, origin);
    if (u.origin !== new URL(origin).origin) return fallback;
    return u.pathname + u.search + u.hash;
  } catch {
    return fallback;
  }
}
