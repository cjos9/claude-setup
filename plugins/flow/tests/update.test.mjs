import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { CACHE_FILE, applyUpdate, compareReleases, currentRelease, gitRunner, isStale, latestRelease, noticeText, parseRelease, readJsonFile, refreshCache, updateStatus, writeJsonFile } from "../scripts/lib/update.mjs";
import { removeDir, tempRepo } from "./helpers.mjs";

test("only plain vMAJOR.MINOR.PATCH tags are releases", () => {
  assert.deepEqual(parseRelease("v1.10.0"), [1, 10, 0]);
  for (const tag of ["v2.0.0-rc1", "release-3", "1.2.3", "v1.2", "v1.2.0-3-gabc1234", "v1.2.0-dirty", ""]) assert.equal(parseRelease(tag), null, tag);
});

test("releases compare numerically", () => {
  assert.ok(compareReleases("v1.10.0", "v1.9.0") > 0);
  assert.ok(compareReleases("v1.9.9", "v2.0.0") < 0);
  assert.equal(compareReleases("v1.2.0", "v1.2.0"), 0);
});

test("the highest release wins among ls-remote lines, others are ignored", () => {
  const out = "a\trefs/tags/v1.9.0\nb\trefs/tags/v1.10.0\r\nc\trefs/tags/v2.0.0-rc1\nd\trefs/tags/nightly\n";
  assert.equal(latestRelease(out), "v1.10.0");
  assert.equal(latestRelease(""), null);
});

test("a cache is stale when missing, malformed or older than a day", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  assert.equal(isStale(null, now), true);
  assert.equal(isStale({ checkedAt: "x" }, now), true);
  assert.equal(isStale({ checkedAt: now - 86400000 - 1 }, now), true);
  assert.equal(isStale({ checkedAt: now - 1000 }, now), false);
});

test("the notice names both versions, a major release says so, no newer release gives none", () => {
  assert.equal(noticeText("v1.2.0", "v1.3.0"), "claude-setup v1.3.0 is available (installed v1.2.0): /flow:update");
  assert.equal(noticeText("v1.2.0", "v2.0.0"), "claude-setup v2.0.0 is available (installed v1.2.0): /flow:update. Major release: read what you have to do in its release notes.");
  assert.equal(noticeText("v1.3.0", "v1.3.0"), null);
  assert.equal(noticeText("v1.3.0", "v1.2.9"), null);
  assert.equal(noticeText("v1.3.0", null), null);
});

test("a corrupt or missing state file reads as null, a written one reads back", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-update-"));
  t.after(() => removeDir(dir));
  const file = path.join(dir, "update-check.json");
  assert.equal(readJsonFile(file), null);
  fs.writeFileSync(file, "{not json");
  assert.equal(readJsonFile(file), null);
  writeJsonFile(file, { checkedAt: 1, latest: "v1.0.0" });
  assert.deepEqual(readJsonFile(file), { checkedAt: 1, latest: "v1.0.0" });
});

// A release setup: a bare remote, a maintainer's repository that tags and pushes to it, and a
// colleague's clone checked out at v1.0.0.
function releaseSetup(t) {
  const work = tempRepo({ name: "flow-update-work-" });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "flow-update-"));
  t.after(() => {
    work.cleanup();
    removeDir(root);
  });
  const bare = path.join(root, "remote.git");
  const clone = path.join(root, "clone");
  work.git("tag", "-a", "v1.0.0", "-m", "v1.0.0");
  execFileSync("git", ["clone", "-q", "--bare", work.dir, bare]);
  work.git("remote", "add", "origin", bare);
  execFileSync("git", ["clone", "-q", bare, clone]);
  execFileSync("git", ["-C", clone, "checkout", "-q", "v1.0.0"]);
  const release = (tag) => {
    work.write("CHANGELOG.md", `${tag}\n`);
    work.git("add", ".");
    work.git("commit", "-q", "-m", tag);
    work.git("tag", "-a", tag, "-m", tag);
    work.git("push", "-q", "origin", "main", tag);
  };
  const state = path.join(root, "state");
  return { clone, bare, state, release, git: gitRunner(clone) };
}

test("the checked-out release is a plain tag without commits past it or local changes", (t) => {
  const box = releaseSetup(t);
  assert.equal(currentRelease(box.git), "v1.0.0");
  fs.writeFileSync(path.join(box.clone, "README.md"), "changed\n");
  assert.equal(currentRelease(box.git), null, "uncommitted change");
  execFileSync("git", ["-C", box.clone, "checkout", "-q", "--", "README.md"]);
  execFileSync("git", ["-C", box.clone, "switch", "-q", "main"]);
  execFileSync("git", ["-C", box.clone, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "past"]);
  assert.equal(currentRelease(box.git), null, "commit past the tag");
});

test("refreshing the cache records the newest release on the remote", (t) => {
  const box = releaseSetup(t);
  box.release("v1.1.0");
  const result = refreshCache(box.clone, box.state, { now: 1234 });
  assert.deepEqual(result, { checkedAt: 1234, latest: "v1.1.0" });
  assert.deepEqual(readJsonFile(path.join(box.state, CACHE_FILE)), result);
});

test("an unreachable remote still records the check time and keeps the last known release", (t) => {
  const box = releaseSetup(t);
  writeJsonFile(path.join(box.state, CACHE_FILE), { checkedAt: 1, latest: "v1.0.0" });
  execFileSync("git", ["-C", box.clone, "remote", "set-url", "origin", path.join(box.bare, "..", "gone.git")]);
  assert.deepEqual(refreshCache(box.clone, box.state, { now: 5000 }), { checkedAt: 5000, latest: "v1.0.0" });
});

test("the status says whether an update can be installed, and why not", (t) => {
  const box = releaseSetup(t);
  assert.equal(updateStatus(box.clone).reason, "up-to-date");
  box.release("v1.1.0");
  assert.deepEqual(updateStatus(box.clone), { repo: box.clone, current: "v1.0.0", latest: "v1.1.0", canUpdate: true, reason: null });
  fs.writeFileSync(path.join(box.clone, "README.md"), "changed\n");
  assert.equal(updateStatus(box.clone).reason, "local-changes");
  execFileSync("git", ["-C", box.clone, "checkout", "-q", "--", "README.md"]);
  execFileSync("git", ["-C", box.clone, "switch", "-q", "main"]);
  assert.equal(updateStatus(box.clone).reason, "not-on-release");
  assert.equal(updateStatus(path.join(box.state, "missing")).reason, "no-repo");
  assert.equal(updateStatus(null).reason, "no-repo");
});

test("applying an update checks out the release and runs the installer", (t) => {
  const box = releaseSetup(t);
  box.release("v1.1.0");
  const ran = [];
  const result = applyUpdate(box.clone, "v1.1.0", { runInstaller: (repo) => (ran.push(repo), { status: 0 }) });
  assert.equal(result.ok, true, result.output);
  assert.equal(currentRelease(box.git), "v1.1.0");
  assert.deepEqual(ran, [box.clone]);
});

test("local changes stop an update before the checkout, and the installer does not run", (t) => {
  const box = releaseSetup(t);
  box.release("v1.1.0");
  fs.writeFileSync(path.join(box.clone, "README.md"), "changed\n");
  let ran = false;
  const result = applyUpdate(box.clone, "v1.1.0", { runInstaller: () => ((ran = true), { status: 0 }) });
  assert.equal(result.ok, false);
  assert.equal(result.step, "status");
  assert.equal(ran, false);
  assert.equal(execFileSync("git", ["-C", box.clone, "describe", "--tags"], { encoding: "utf8" }).trim(), "v1.0.0");
});

test("a failing installer is reported as the install step", (t) => {
  const box = releaseSetup(t);
  box.release("v1.1.0");
  const result = applyUpdate(box.clone, "v1.1.0", { runInstaller: () => ({ status: 1 }) });
  assert.deepEqual([result.ok, result.step], [false, "install"]);
});
