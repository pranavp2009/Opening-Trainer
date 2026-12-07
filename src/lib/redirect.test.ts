import { test } from "node:test";
import assert from "node:assert/strict";
import { safeNext } from "./redirect.ts";

const O = "http://localhost:5173";

test("allows same-site paths", () => {
  assert.equal(safeNext("/studies/3/train?mode=all", O), "/studies/3/train?mode=all");
  assert.equal(safeNext("/profile#x", O), "/profile#x");
});

test("blocks open redirects", () => {
  for (const bad of ["//evil.com", "/\\evil.com", "/\\/evil.com", "/\tevil", "https://evil.com", "evil.com", "javascript:alert(1)", "/%0d%0a", "", null, undefined]) {
    const out = safeNext(bad as string, O);
    assert.ok(out.startsWith("/") && !out.startsWith("//") && !out.includes("\\"), `${String(bad)} -> ${out}`);
    if (bad && !String(bad).startsWith("/%0d")) assert.equal(out, "/dashboard", String(bad));
  }
});
