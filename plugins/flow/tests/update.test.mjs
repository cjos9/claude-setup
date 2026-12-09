import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import { CACHE_FILE, applyUpdate, compareReleases, gitEnv, gitRunner, installedRelease, isStale, noticeText, parseRelease, readJsonFile, refreshCache, remoteReleaseCommits, updateStatus, writeJsonFile } from "../scripts/lib/update.mjs";
import { removeDir, runScript, tempRepo } from "./helpers.mjs";

test("only plain vMAJOR.MINOR.PATCH tags are releases", () => {
  assert.deepEqual(parseRelease("v1.10.0"), [1, 10, 0]);
  for (const tag of ["v2.0.0-rc1", "release-3", "1.2.3", "v1.2", "v1.2.0-3-gabc1234", "v1.2.0-dirty", ""]) assert.equal(parseRelease(tag), null, tag);
});

test("releases compare numerically", () => {
  assert.ok(compareReleases("v1.10.0", "v1.9.0") > 0);
  assert.ok(compareReleases("v1.9.9", "v2.0.0") < 0);
  assert.equal(compareReleases("v1.2.0", "v1.2.0"), 0);
});

test("ls-remote lines give each release tag's commit, the peeled one for annotated tags", () => {
  const out = "t1\trefs/tags/v1.9.0\nc1\trefs/tags/v1.9.0^{}\nc2\trefs/tags/v1.10.0\r\nx\trefs/tags/v2.0.0-rc1\ny\trefs/tags/nightly\n";
  assert.deepEqual([...remoteReleaseCommits(out)], [["v1.9.0", "c1"], ["v1.10.0", "c2"]]);
  assert.deepEqual([...remoteReleaseCommits("")], []);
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
  // A colleague's clone that follows main, made at v1.0.0.
  const mainClone = path.join(root, "main-clone");
  execFileSync("git", ["clone", "-q", bare, mainClone]);
  return { clone, bare, state, release, mainClone, work, git: gitRunner(clone) };
}

const commitIn = (dir, message) =>
  execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", message]);
const currentRelease = (git) => installedRelease(git)?.current ?? null;

test("a release checkout is a plain tag without commits past it or local changes", (t) => {
  const box = releaseSetup(t);
  assert.deepEqual(installedRelease(box.git), { mode: "release", current: "v1.0.0" });
  fs.writeFileSync(path.join(box.clone, "README.md"), "changed\n");
  assert.equal(installedRelease(box.git), null, "uncommitted change");
  execFileSync("git", ["-C", box.clone, "checkout", "-q", "--", "README.md"]);
  execFileSync("git", ["-C", box.clone, "switch", "-q", "-c", "feature"]);
  assert.equal(installedRelease(box.git), null, "another branch");
});

test("a main checkout's release is the highest release tag it contains, without local commits or changes", (t) => {
  const box = releaseSetup(t);
  const git = gitRunner(box.mainClone);
  assert.deepEqual(installedRelease(git), { mode: "main", current: "v1.0.0" });
  commitIn(box.mainClone, "local work");
  assert.equal(installedRelease(git), null, "a commit the remote does not have");
  execFileSync("git", ["-C", box.mainClone, "reset", "-q", "--hard", "HEAD~1"]);
  fs.writeFileSync(path.join(box.mainClone, "README.md"), "changed\n");
  assert.equal(installedRelease(git), null, "uncommitted change");
});

test("refreshing the cache records the newest release on the remote", (t) => {
  const box = releaseSetup(t);
  box.release("v1.1.0");
  const result = refreshCache(box.clone, box.state, { now: 1234 });
  assert.deepEqual(result, { checkedAt: 1234, latest: "v1.1.0", latestOnMain: null });
  assert.deepEqual(readJsonFile(path.join(box.state, CACHE_FILE)), result);
});

test("an unreachable remote still records the check time and keeps the last known release", (t) => {
  const box = releaseSetup(t);
  writeJsonFile(path.join(box.state, CACHE_FILE), { checkedAt: 1, latest: "v1.0.0" });
  execFileSync("git", ["-C", box.clone, "remote", "set-url", "origin", path.join(box.bare, "..", "gone.git")]);
  assert.deepEqual(refreshCache(box.clone, box.state, { now: 5000 }), { checkedAt: 5000, latest: "v1.0.0", latestOnMain: null });
});

test("the status says whether an update can be installed, and why not", (t) => {
  const box = releaseSetup(t);
  assert.equal(updateStatus(box.clone).reason, "up-to-date");
  box.release("v1.1.0");
  assert.deepEqual(updateStatus(box.clone), { repo: box.clone, mode: "release", current: "v1.0.0", latest: "v1.1.0", canUpdate: true, reason: null, detail: null });
  fs.writeFileSync(path.join(box.clone, "README.md"), "changed\n");
  assert.equal(updateStatus(box.clone).reason, "local-changes");
  execFileSync("git", ["-C", box.clone, "checkout", "-q", "--", "README.md"]);
  execFileSync("git", ["-C", box.clone, "switch", "-q", "-c", "feature"]);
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

test("a failing installer says the release is checked out and the installer must run again", (t) => {
  const box = releaseSetup(t);
  box.release("v1.1.0");
  const result = applyUpdate(box.clone, "v1.1.0", { runInstaller: () => ({ status: 1 }) });
  assert.deepEqual([result.ok, result.step], [false, "install"]);
  assert.equal(result.output, `v1.1.0 is checked out, but its installer failed (exit 1): run install.ps1 or ./install.sh in ${box.clone} again`);
  const killed = applyUpdate(box.mainClone, "v1.1.0", { runInstaller: () => ({ status: null, signal: "SIGTERM" }) });
  assert.match(killed.output, /installer failed \(signal SIGTERM\)/);
});

test("a failed fetch is reported instead of up-to-date", (t) => {
  const box = releaseSetup(t);
  execFileSync("git", ["-C", box.clone, "remote", "set-url", "origin", path.join(box.bare, "..", "gone.git")]);
  const status = updateStatus(box.clone);
  assert.deepEqual([status.canUpdate, status.reason], [false, "fetch-failed"]);
  assert.ok(status.detail, "the git error is passed on");
});

test("an update checks out the release tag even when a branch has the same name", (t) => {
  const box = releaseSetup(t);
  box.release("v1.1.0");
  execFileSync("git", ["-C", box.clone, "branch", "v1.1.0", "v1.0.0"]);
  const result = applyUpdate(box.clone, "v1.1.0", { runInstaller: () => ({ status: 0 }) });
  assert.equal(result.ok, true, result.output);
  assert.equal(currentRelease(box.git), "v1.1.0");
});

test("a main checkout is fast-forwarded to the new release and keeps following main", (t) => {
  const box = releaseSetup(t);
  box.release("v1.1.0");
  const git = gitRunner(box.mainClone);
  assert.deepEqual(updateStatus(box.mainClone), { repo: box.mainClone, mode: "main", current: "v1.0.0", latest: "v1.1.0", canUpdate: true, reason: null, detail: null });
  const result = applyUpdate(box.mainClone, "v1.1.0", { runInstaller: () => ({ status: 0 }) });
  assert.equal(result.ok, true, result.output);
  assert.deepEqual(installedRelease(git), { mode: "main", current: "v1.1.0" });
  assert.equal(git("symbolic-ref", "--short", "HEAD").stdout.trim(), "main");
});

test("a background refresh of a main checkout learns which releases its upstream contains", (t) => {
  const box = releaseSetup(t);
  box.release("v1.1.0");
  assert.deepEqual(refreshCache(box.mainClone, box.state, { now: 1 }), { checkedAt: 1, latest: "v1.1.0", latestOnMain: "v1.1.0" });
  assert.equal(execFileSync("git", ["-C", box.mainClone, "tag", "--list", "v1.1.0"], { encoding: "utf8" }), "", "the background refresh leaves local tags alone");
});

test("a tag deleted on the remote, or made only locally, is not offered", (t) => {
  const box = releaseSetup(t);
  box.release("v9.0.0");
  assert.equal(updateStatus(box.clone).latest, "v9.0.0");
  box.work.git("push", "-q", "origin", ":refs/tags/v9.0.0");
  execFileSync("git", ["-C", box.clone, "tag", "v8.0.0"]);
  assert.equal(updateStatus(box.clone).reason, "up-to-date");
});

test("a release tag the maintainer moved is fetched and installed, not reported as a failed fetch", (t) => {
  const box = releaseSetup(t);
  box.release("v1.1.0");
  assert.equal(updateStatus(box.clone).canUpdate, true);
  commitIn(box.work.dir, "fix the release");
  box.work.git("tag", "-f", "-a", "v1.1.0", "-m", "v1.1.0");
  box.work.git("push", "-q", "-f", "origin", "main", "v1.1.0");
  const status = updateStatus(box.clone);
  assert.deepEqual([status.canUpdate, status.reason], [true, null], status.detail);
  assert.equal(applyUpdate(box.clone, "v1.1.0", { runInstaller: () => ({ status: 0 }) }).ok, true);
  assert.equal(box.git("rev-parse", "HEAD").stdout, box.work.git("rev-parse", "v1.1.0^{commit}"));
});

test("a main checkout with local commits, or one that already has the newest tag, gets no update", (t) => {
  const box = releaseSetup(t);
  box.release("v1.1.0");
  commitIn(box.mainClone, "local work");
  assert.equal(updateStatus(box.mainClone).reason, "local-commits");
  // The maintainer tags their own main and pushes it: it contains the newest release.
  box.work.git("branch", "-q", "-u", "origin/main");
  assert.equal(updateStatus(box.work.dir).reason, "up-to-date");
});

test("a release tag off main stops a main checkout's update before anything moves", (t) => {
  const box = releaseSetup(t);
  box.work.git("switch", "-q", "-c", "hotfix");
  box.release("v1.1.0");
  box.work.git("push", "-q", "origin", "hotfix");
  box.work.git("switch", "-q", "main");
  commitIn(box.work.dir, "work on main");
  box.work.git("push", "-q", "origin", "main");
  const git = gitRunner(box.mainClone);
  const before = git("rev-parse", "HEAD").stdout;
  let ran = false;
  const result = applyUpdate(box.mainClone, "v1.1.0", { runInstaller: () => ((ran = true), { status: 0 }) });
  assert.deepEqual([result.ok, result.step, result.output], [false, "status", "up-to-date"]);
  assert.equal(git("rev-parse", "HEAD").stdout, before, "main did not move");
  assert.equal(updateStatus(box.mainClone).reason, "up-to-date", "a tag off main is not offered");
  assert.deepEqual(refreshCache(box.mainClone, box.state, { now: 1 }), { checkedAt: 1, latest: "v1.1.0", latestOnMain: "v1.0.0" });
  assert.equal(ran, false);
});

test("git never asks for credentials, and a custom ssh command is kept", () => {
  const env = gitEnv({ PATH: "/bin" }, false);
  assert.equal(env.GIT_TERMINAL_PROMPT, "0");
  assert.equal(env.GCM_INTERACTIVE, "never");
  assert.equal(env.GIT_ASKPASS, "");
  assert.equal(env.SSH_ASKPASS_REQUIRE, "never");
  assert.equal(env.GIT_OPTIONAL_LOCKS, "0", "git status in the hook never takes the index lock");
  assert.equal(env.GIT_SSH_COMMAND, "ssh -o BatchMode=yes");
  assert.equal(gitEnv({ GIT_SSH_COMMAND: "ssh -i key" }, false).GIT_SSH_COMMAND, "ssh -i key");
  assert.equal(gitEnv({ GIT_SSH: "plink" }, false).GIT_SSH_COMMAND, undefined);
  assert.equal(gitEnv({}, true).GIT_SSH_COMMAND, undefined);
});

const PLUGIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

// The hook as Claude Code runs it, with the state folder of the release setup.
function sessionStart(box, { cache, installed = { repo: box.clone }, env = {}, input = { hook_event_name: "SessionStart", source: "startup" } } = {}) {
  fs.mkdirSync(box.state, { recursive: true });
  if (installed) writeJsonFile(path.join(box.state, "installed.json"), installed);
  if (cache) writeJsonFile(path.join(box.state, CACHE_FILE), cache);
  return runScript("update-notice.mjs", input, { FLOW_STATE_DIR: box.state, ...env });
}

test("the session start shows the notice when the cache knows a newer release", (t) => {
  const box = releaseSetup(t);
  const result = sessionStart(box, { cache: { checkedAt: Date.now(), latest: "v1.1.0" } });
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), { systemMessage: noticeText("v1.0.0", "v1.1.0") });
});

test("no notice when the check is off, the checkout has local changes, or the checkout is unknown", (t) => {
  const box = releaseSetup(t);
  const cache = { checkedAt: Date.now(), latest: "v1.1.0" };
  assert.equal(sessionStart(box, { cache, env: { FLOW_UPDATE_CHECK: "off" } }).stdout, "");
  for (const installed of [{}, { repo: path.join(box.state, "gone") }]) {
    const result = sessionStart(box, { cache, installed });
    assert.deepEqual([result.status, result.stdout], [0, ""], JSON.stringify(installed));
  }
  fs.writeFileSync(path.join(box.clone, "README.md"), "changed\n");
  assert.equal(sessionStart(box, { cache }).stdout, "");
});

test("a stale cache is refreshed in the background without holding up the session start", async (t) => {
  const box = releaseSetup(t);
  box.release("v1.1.0");
  const result = sessionStart(box, { cache: { checkedAt: 1, latest: "v1.0.0" } });
  assert.deepEqual([result.status, result.stdout], [0, ""]);
  const file = path.join(box.state, CACHE_FILE);
  for (let i = 0; i < 100 && readJsonFile(file)?.latest !== "v1.1.0"; i++) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(readJsonFile(file)?.latest, "v1.1.0");
});

test("a main checkout gets the notice too", (t) => {
  const box = releaseSetup(t);
  const result = sessionStart(box, { cache: { checkedAt: Date.now(), latest: "v1.2.0", latestOnMain: "v1.1.0" }, installed: { repo: box.mainClone } });
  assert.deepEqual(JSON.parse(result.stdout), { systemMessage: noticeText("v1.0.0", "v1.1.0") }, "a main checkout counts only releases on main");
});

test("broken hook input lets the session start without output", (t) => {
  const box = releaseSetup(t);
  const result = sessionStart(box, { cache: { checkedAt: Date.now(), latest: "v1.1.0" }, input: "not json" });
  assert.deepEqual([result.status, result.stdout], [0, ""]);
});

test("the plugin runs the update notice at session start", () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(PLUGIN, "hooks", "hooks.json"), "utf8")).hooks;
  const command = hooks.SessionStart?.flatMap((entry) => entry.hooks).find((hook) => hook.args?.some((arg) => arg.endsWith("/scripts/update-notice.mjs")));
  assert.ok(command, "a SessionStart hook runs update-notice.mjs");
  assert.ok(fs.existsSync(path.join(PLUGIN, "scripts", "update-notice.mjs")));
});

// update.mjs as the skill runs it.
function updateCli(box, ...args) {
  fs.mkdirSync(box.state, { recursive: true });
  writeJsonFile(path.join(box.state, "installed.json"), { repo: box.clone });
  const result = spawnSync(process.execPath, [path.join(PLUGIN, "scripts", "update.mjs"), ...args], { encoding: "utf8", env: { ...process.env, FLOW_STATE_DIR: box.state } });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

test("update.mjs status prints whether an update can be installed", (t) => {
  const box = releaseSetup(t);
  box.release("v1.1.0");
  const result = updateCli(box, "status");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { repo: box.clone, mode: "release", current: "v1.0.0", latest: "v1.1.0", canUpdate: true, reason: null, detail: null });
});

test("update.mjs apply checks out the release, runs its installer and forgets the cached check", (t) => {
  const box = releaseSetup(t);
  box.release("v1.1.0");
  // The new release brings its own installer; a stub stands in for it.
  const maintainer = fs.mkdtempSync(path.join(os.tmpdir(), "flow-update-stub-"));
  t.after(() => removeDir(maintainer));
  execFileSync("git", ["clone", "-q", box.bare, maintainer]);
  fs.mkdirSync(path.join(maintainer, "scripts"));
  fs.writeFileSync(path.join(maintainer, "scripts", "install.mjs"), 'console.log("stub installer");\n');
  for (const args of [["add", "."], ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "installer"], ["-c", "user.name=t", "-c", "user.email=t@example.com", "tag", "-a", "v1.2.0", "-m", "v1.2.0"], ["push", "-q", "origin", "main", "v1.2.0"]]) {
    execFileSync("git", ["-C", maintainer, ...args]);
  }
  writeJsonFile(path.join(box.state, CACHE_FILE), { checkedAt: Date.now(), latest: "v1.2.0" });
  const result = updateCli(box, "apply", "v1.2.0");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /stub installer/);
  assert.equal(currentRelease(box.git), "v1.2.0");
  assert.equal(fs.existsSync(path.join(box.state, CACHE_FILE)), false);
});

test("update.mjs apply reports the step that stopped it", (t) => {
  const box = releaseSetup(t);
  box.release("v1.1.0");
  fs.writeFileSync(path.join(box.clone, "README.md"), "changed\n");
  const result = updateCli(box, "apply", "v1.1.0");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /^update stopped at status: local-changes/);
});

test("update.mjs refuses a tag that is not a release, and unknown commands", (t) => {
  const box = releaseSetup(t);
  for (const args of [["apply", "nightly"], ["apply"], ["bogus"], []]) {
    const result = updateCli(box, ...args);
    assert.equal(result.status, 2, args.join(" "));
    assert.match(result.stderr, /usage/);
  }
});
