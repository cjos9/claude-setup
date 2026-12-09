#!/usr/bin/env node
// SessionStart hook: names a newer claude-setup release than the checked-out one. It only reads a
// cache; a cache older than a day is refreshed by this script in a detached process (--refresh), so
// the session start never waits for the network. FLOW_UPDATE_CHECK=off turns it off.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runHook } from "./lib/hook-io.mjs";
import { CACHE_FILE, INSTALLED_FILE, gitRunner, installedRelease, isStale, noticeText, readJsonFile, refreshCache, stateDir } from "./lib/update.mjs";

const dir = stateDir();
const repo = () => {
  const value = readJsonFile(path.join(dir, INSTALLED_FILE))?.repo;
  return typeof value === "string" && fs.existsSync(value) ? value : null;
};

// Detached and without open stdio, so Claude Code does not wait for it; outside the project, so it
// never holds the project folder open on Windows.
function refreshInBackground() {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--refresh"], { detached: true, stdio: "ignore", windowsHide: true, cwd: os.tmpdir() });
  child.unref();
}

if (process.argv[2] === "--refresh") {
  try {
    const checkout = repo();
    if (checkout) refreshCache(checkout, dir);
  } catch {
    // Retried at a later session start.
  }
} else {
  await runHook(async () => {
    if (process.env.FLOW_UPDATE_CHECK === "off") return null;
    const checkout = repo();
    if (!checkout) return null;
    const installed = installedRelease(gitRunner(checkout));
    if (!installed) return null;
    const cache = readJsonFile(path.join(dir, CACHE_FILE));
    if (isStale(cache, Date.now())) refreshInBackground();
    // A main checkout can only fast-forward to releases its upstream contains.
    const notice = noticeText(installed.current, (installed.mode === "main" ? cache?.latestOnMain : cache?.latest) ?? null);
    return notice ? JSON.stringify({ systemMessage: notice }) : null;
  });
}
