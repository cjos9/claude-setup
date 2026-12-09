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

// `git ls-remote --tags --refs` prints "<sha>\trefs/tags/<tag>" per line.
export function latestRelease(lsRemoteOutput) {
  return highest([...lsRemoteOutput.matchAll(/\trefs\/tags\/(\S+)/g)].map(([, tag]) => tag));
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

// git in the checkout. Calls that reach the remote must never wait for credentials.
export function gitRunner(repo) {
  return (...args) => {
    const result = spawnSync("git", ["-C", repo, ...args], {
      encoding: "utf8",
      timeout: 30000,
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" },
    });
    return { ok: result.status === 0, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
  };
}

// The release the checkout is on: a detached HEAD exactly at a release tag, without local changes.
export function currentRelease(git) {
  if (git("symbolic-ref", "--quiet", "HEAD").ok) return null;
  const described = git("describe", "--tags", "--match", "v[0-9]*", "--dirty");
  return described.ok ? (parseRelease(described.stdout.trim()) ? described.stdout.trim() : null) : null;
}

const hasLocalChanges = (git) => git("status", "--porcelain", "--untracked-files=no").stdout.trim() !== "";

export function refreshCache(repo, dir, { git = gitRunner(repo), now = Date.now() } = {}) {
  const file = path.join(dir, CACHE_FILE);
  const remote = pickRemote(git);
  const listed = remote ? git("ls-remote", "--tags", "--refs", remote) : { ok: false };
  const latest = listed.ok ? latestRelease(listed.stdout) : readJsonFile(file)?.latest ?? null;
  const cache = { checkedAt: now, latest };
  writeJsonFile(file, cache);
  return cache;
}

export function updateStatus(repo, { git = repo ? gitRunner(repo) : null } = {}) {
  const status = (fields) => ({ repo, current: null, latest: null, canUpdate: false, reason: null, ...fields });
  if (!repo || !fs.existsSync(repo) || !git("rev-parse", "--git-dir").ok) return status({ reason: "no-repo" });
  const remote = pickRemote(git);
  if (remote) git("fetch", "--tags", "--quiet", remote);
  const latest = highestTag(git("tag", "--list", "v*").stdout);
  if (hasLocalChanges(git)) return status({ latest, reason: "local-changes" });
  const current = currentRelease(git);
  if (!current) return status({ latest, reason: "not-on-release" });
  if (!latest || compareReleases(latest, current) <= 0) return status({ current, latest, reason: "up-to-date" });
  return status({ current, latest, canUpdate: true });
}

const installWith = (repo) => spawnSync(process.execPath, [path.join(repo, "scripts", "install.mjs")], { stdio: "inherit", windowsHide: true });

export function applyUpdate(repo, tag, { git = gitRunner(repo), runInstaller = installWith } = {}) {
  const status = updateStatus(repo, { git });
  if (!status.canUpdate || status.latest !== tag) {
    return { ok: false, step: "status", output: status.reason ?? `the newest release is ${status.latest}, not ${tag}` };
  }
  const checkout = git("checkout", "--quiet", tag);
  if (!checkout.ok) return { ok: false, step: "checkout", output: checkout.stderr.trim() };
  const installed = runInstaller(repo);
  if (installed.status !== 0) return { ok: false, step: "install", output: `the installer exited with ${installed.status}` };
  return { ok: true, step: null, output: `checked out ${tag} and ran the installer` };
}
