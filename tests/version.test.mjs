import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setupVersion } from "../scripts/lib/version.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// A fake git: rev-parse answers with `top`, describe with `describe`.
function fakeGit({ top = "/repo", describe = { ok: true, stdout: "v1.2.0\n" } } = {}) {
  const calls = [];
  const run = (args) => {
    calls.push(args);
    return args.includes("rev-parse") ? (top === null ? { ok: false, stdout: "" } : { ok: true, stdout: `${top}\n` }) : describe;
  };
  return { run, calls };
}

test("the version is git describe's answer for release tags", () => {
  const git = fakeGit({ describe: { ok: true, stdout: "v1.2.0-3-gabc1234-dirty\n" } });
  assert.equal(setupVersion("/repo", git.run, "linux"), "v1.2.0-3-gabc1234-dirty");
  assert.deepEqual(git.calls, [
    ["-C", "/repo", "rev-parse", "--show-toplevel"],
    ["-C", "/repo", "describe", "--tags", "--match", "v[0-9]*", "--always", "--dirty"],
  ]);
});

test("a failing or empty git describe gives no version", () => {
  assert.equal(setupVersion("/repo", fakeGit({ describe: { ok: false, stdout: "" } }).run, "linux"), null);
  assert.equal(setupVersion("/repo", fakeGit({ describe: { ok: true, stdout: "\n" } }).run, "linux"), null);
  assert.equal(setupVersion("/repo", fakeGit({ top: null }).run, "linux"), null);
});

test("a folder inside another repository's work tree gives no version", () => {
  const git = fakeGit({ top: "/home/me/dotfiles" });
  assert.equal(setupVersion("/home/me/dotfiles/claude-setup", git.run, "linux"), null);
  assert.equal(git.calls.length, 1, "describe does not run");
});

test("the top folder is compared ignoring case and slashes on Windows only", () => {
  assert.equal(setupVersion("C:\\Dev\\Setup", fakeGit({ top: "c:/dev/setup" }).run, "win32"), "v1.2.0");
  assert.equal(setupVersion("/dev/Setup", fakeGit({ top: "/dev/setup" }).run, "linux"), null);
});

test("this checkout has a version, a subfolder of it and a fresh repository without commits have none", (t) => {
  assert.ok(setupVersion(ROOT));
  assert.equal(setupVersion(path.join(ROOT, "scripts")), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "setup-nogit-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  spawnSync("git", ["init", "-q", dir]);
  assert.equal(setupVersion(dir), null);
});
