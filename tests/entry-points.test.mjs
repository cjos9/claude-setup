import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Node loads a script started through a symlinked folder from its real path; a script that then
// mistakes itself for an imported module exits 0 without doing anything.
test("the installer and wsl-verify run when started through a symlinked folder", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "setup-link-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const link = path.join(dir, "claude-setup");
  fs.symlinkSync(ROOT, link, "junction");
  const run = (file, args = []) => spawnSync(process.execPath, [path.join(link, file), ...args], { encoding: "utf8" });
  assert.equal(run("scripts/install.mjs", ["--bogus"]).status, 2, "install.mjs prints its usage");
  assert.equal(run("plugins/flow/skills/wsl/wsl-verify.mjs").status, 2, "wsl-verify.mjs prints its usage");
});
