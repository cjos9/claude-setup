import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setupVersion } from "../scripts/lib/version.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("the version is git describe's answer for release tags", () => {
  const calls = [];
  const run = (args) => (calls.push(args), { ok: true, stdout: "v1.2.0-3-gabc1234-dirty\n" });
  assert.equal(setupVersion("/repo", run), "v1.2.0-3-gabc1234-dirty");
  assert.deepEqual(calls, [["-C", "/repo", "describe", "--tags", "--match", "v[0-9]*", "--always", "--dirty"]]);
});

test("a failing or empty git describe gives no version", () => {
  assert.equal(setupVersion("/repo", () => ({ ok: false, stdout: "" })), null);
  assert.equal(setupVersion("/repo", () => ({ ok: true, stdout: "\n" })), null);
});

test("this checkout has a version and a folder outside git has none", (t) => {
  assert.ok(setupVersion(ROOT));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "setup-nogit-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(setupVersion(dir), null);
});
