// Release updates of the claude-setup checkout: which release is checked out, which is the newest
// on its remote, the notice that names both, and the cache that keeps session starts off the network.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pickRemote } from "./forge.mjs";

export const CACHE_FILE = "update-check.json";
export const INSTALLED_FILE = "installed.json";
export const MAX_AGE_MS = 24 * 60 * 60 * 1000;

const RELEASE = /^v(\d+)\.(\d+)\.(\d+)$/;

export function parseRelease(tag) {
  const match = RELEASE.exec(tag ?? "");
  return match ? match.slice(1).map(Number) : null;
}

export function compareReleases(a, b) {
  const [x, y] = [parseRelease(a), parseRelease(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

const highest = (tags) => tags.filter((tag) => parseRelease(tag)).sort(compareReleases).at(-1) ?? null;

// `git ls-remote --tags` lists annotated tags twice; the "^{}" line names the commit.
export function remoteReleaseCommits(lsRemoteOutput) {
  const commits = new Map();
  for (const [, sha, tag, peeled] of lsRemoteOutput.matchAll(/^(\S+)\trefs\/tags\/([^\s^]+)(\^\{\})?$/gm)) {
    if (parseRelease(tag) && (peeled || !commits.has(tag))) commits.set(tag, sha);
  }
  return commits;
}

export function highestTag(tagListOutput) {
  return highest(tagListOutput.split(/\r?\n/).map((line) => line.trim()));
}

export function isStale(cache, now, maxAgeMs = MAX_AGE_MS) {
  return !Number.isFinite(cache?.checkedAt) || now - cache.checkedAt > maxAgeMs;
}

export function noticeText(current, latest) {
  if (!parseRelease(current) || !parseRelease(latest) || compareReleases(latest, current) <= 0) return null;
  const text = `claude-setup ${latest} is available (installed ${current}): /flow:update`;
  return parseRelease(latest)[0] > parseRelease(current)[0] ? `${text}. Major release: read what you have to do in its release notes.` : text;
}

export function stateDir(env = process.env) {
  return env.FLOW_STATE_DIR || path.join(os.homedir(), ".claude", "claude-setup");
}

export function readJsonFile(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

// Through a temporary file and a rename, so a session start never reads half a cache.
export function writeJsonFile(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(temp, file);
}

// The environment for git calls that may reach the remote: no prompt of any kind, neither in the
// terminal nor through an askpass dialog or ssh. A custom ssh command (GIT_SSH, GIT_SSH_COMMAND,
// core.sshCommand) is kept as it is.
export function gitEnv(env, hasSshCommandConfig) {
  const result = { ...env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "", SSH_ASKPASS_REQUIRE: "never", GIT_OPTIONAL_LOCKS: "0" };
  if (!env.GIT_SSH && !env.GIT_SSH_COMMAND && !hasSshCommandConfig) result.GIT_SSH_COMMAND = "ssh -o BatchMode=yes";
  return result;
}

export function gitRunner(repo) {
  const call = (env, args) => {
    const result = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", timeout: 30000, windowsHide: true, env });
    return { ok: result.status === 0, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
  };
  let env = null;
  return (...args) => {
    env ??= gitEnv(process.env, call(process.env, ["config", "--get", "core.sshCommand"]).ok);
    return call(env, args);
  };
}

const hasLocalChanges = (git) => git("status", "--porcelain", "--untracked-files=no").stdout.trim() !== "";

// The branch a main checkout follows: the remote's default branch, as the clone recorded it
// (refs/remotes/<remote>/HEAD), else main or master.
function followsDefaultBranch(git, branch, upstream) {
  const [remote, ...rest] = upstream.split("/");
  if (rest.join("/") !== branch) return false;
  const head = git("symbolic-ref", "--quiet", "--short", `refs/remotes/${remote}/HEAD`);
  return head.ok ? head.stdout.trim() === upstream : ["main", "master"].includes(branch);
}

// Why a checkout is neither a release checkout nor a main checkout, or what it is. Local only.
function inspectCheckout(git) {
  if (hasLocalChanges(git)) return { reason: "local-changes" };
  const branch = git("symbolic-ref", "--quiet", "--short", "HEAD");
  if (!branch.ok) {
    const described = git("describe", "--tags", "--exact-match", "--match", "v[0-9]*");
    const tag = described.ok ? described.stdout.trim() : "";
    return parseRelease(tag) ? { mode: "release", current: tag } : { reason: "not-on-release" };
  }
  const upstream = git("rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}");
  if (!upstream.ok || !followsDefaultBranch(git, branch.stdout.trim(), upstream.stdout.trim())) return { reason: "not-on-release" };
  if (git("rev-list", "--count", "@{upstream}..HEAD").stdout.trim() !== "0") return { reason: "local-commits" };
  return { mode: "main", current: highestTag(git("tag", "--merged", "HEAD", "--list", "v*").stdout) };
}

// The release a checkout runs: a release checkout's tag, or the highest release tag a main
// checkout contains. null for any other checkout.
export function installedRelease(git) {
  const checkout = inspectCheckout(git);
  return checkout.mode && checkout.current ? { mode: checkout.mode, current: checkout.current } : null;
}

// The newest releases on the remote: of all its release tags, and of those the checkout's upstream
// contains (only when asked; it needs the upstream fetched). null when the remote cannot be listed.
function newestOnRemote(git, remote, { onUpstream }) {
  const listed = git("ls-remote", "--tags", remote);
  if (!listed.ok) return null;
  const commits = remoteReleaseCommits(listed.stdout);
  const tags = [...commits.keys()].sort(compareReleases).reverse();
  const latestOnMain = onUpstream ? tags.find((tag) => git("merge-base", "--is-ancestor", commits.get(tag), "@{upstream}").ok) ?? null : null;
  return { latest: tags[0] ?? null, latestOnMain };
}

// Runs in the background. A main checkout fetches its branches, without tags, to learn which
// releases its upstream contains.
export function refreshCache(repo, dir, { git = gitRunner(repo), now = Date.now() } = {}) {
  const file = path.join(dir, CACHE_FILE);
  const remote = pickRemote(git);
  const onUpstream = inspectCheckout(git).mode === "main";
  if (remote && onUpstream) git("fetch", "--quiet", "--no-tags", remote);
  const newest = remote ? newestOnRemote(git, remote, { onUpstream }) : null;
  const old = readJsonFile(file);
  const cache = { checkedAt: now, latest: newest ? newest.latest : old?.latest ?? null, latestOnMain: newest ? newest.latestOnMain : old?.latestOnMain ?? null };
  writeJsonFile(file, cache);
  return cache;
}

// The remote is the truth: releases come from ls-remote, and tags the maintainer moved are fetched
// over the old ones (--force).
export function updateStatus(repo, { git = repo ? gitRunner(repo) : null } = {}) {
  const status = (fields) => ({ repo, mode: null, current: null, latest: null, canUpdate: false, reason: null, detail: null, ...fields });
  if (!repo || !fs.existsSync(repo) || !git("rev-parse", "--git-dir").ok) return status({ reason: "no-repo" });
  const remote = pickRemote(git);
  const fetched = remote ? git("fetch", "--tags", "--force", "--quiet", remote) : { ok: false, stderr: "the checkout has no remote" };
  if (!fetched.ok) return status({ reason: "fetch-failed", detail: fetched.stderr.trim() || "git fetch failed" });
  const checkout = inspectCheckout(git);
  const newest = newestOnRemote(git, remote, { onUpstream: checkout.mode === "main" });
  if (!newest) return status({ reason: "fetch-failed", detail: "git ls-remote failed" });
  if (checkout.reason) return status({ latest: newest.latest, reason: checkout.reason });
  const { mode, current } = checkout;
  const latest = mode === "main" ? newest.latestOnMain : newest.latest;
  if (!latest || (current && compareReleases(latest, current) <= 0)) return status({ mode, current, latest, reason: "up-to-date" });
  return status({ mode, current, latest, canUpdate: true });
}

const installWith = (repo) => spawnSync(process.execPath, [path.join(repo, "scripts", "install.mjs")], { stdio: "inherit", windowsHide: true });

// A release checkout switches to the tag; a main checkout fast-forwards to its upstream, which must
// contain the tag, checked before anything moves.
function moveTo(git, mode, tag) {
  if (mode === "release") {
    const checkout = git("checkout", "--quiet", "--detach", `refs/tags/${tag}`);
    return checkout.ok ? null : { step: "checkout", output: checkout.stderr.trim() };
  }
  if (!git("merge-base", "--is-ancestor", `refs/tags/${tag}`, "@{upstream}").ok) return { step: "merge", output: `${tag} is not on the branch this checkout follows` };
  const merged = git("merge", "--ff-only", "--quiet", "@{upstream}");
  return merged.ok ? null : { step: "merge", output: merged.stderr.trim() };
}

export function applyUpdate(repo, tag, { git = gitRunner(repo), runInstaller = installWith } = {}) {
  const status = updateStatus(repo, { git });
  if (!status.canUpdate || status.latest !== tag) {
    return { ok: false, step: "status", output: [status.reason, status.detail].filter(Boolean).join(": ") || `the newest release is ${status.latest}, not ${tag}` };
  }
  const failed = moveTo(git, status.mode, tag);
  if (failed) return { ok: false, ...failed };
  const installed = runInstaller(repo);
  if (installed.status !== 0) {
    const how = installed.status === null ? `signal ${installed.signal}` : `exit ${installed.status}`;
    return { ok: false, step: "install", output: `${tag} is checked out, but its installer failed (${how}): run install.ps1 or ./install.sh in ${repo} again` };
  }
  return { ok: true, step: null, output: `${tag} is checked out and installed` };
}
