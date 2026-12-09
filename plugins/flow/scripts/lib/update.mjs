// Release updates of the claude-setup checkout: which release is checked out, which is the newest
// on its remote, the notice that names both, and the cache that keeps session starts off the network.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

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
