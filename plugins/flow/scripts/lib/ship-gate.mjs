// The ship gate: open while /flow:ship runs in a session. guard-push lets Claude push branches and
// open pull or merge requests only while the session's gate is open. /flow:ship opens it when the
// user invokes the skill; the Stop hook closes it when the turn ends; an old gate expires.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const GATE_TTL_MS = 2 * 60 * 60 * 1000;

export function gateDir(env = process.env) {
  return env.FLOW_SHIP_GATE_DIR || path.join(os.tmpdir(), "claude-flow-ship");
}

// One file per session; null for a missing or malformed session id.
function gateFile(sessionId, dir) {
  if (typeof sessionId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(sessionId)) return null;
  return path.join(dir, `${sessionId}.json`);
}

export function openGate(sessionId, { dir = gateDir(), now = Date.now() } = {}) {
  const file = gateFile(sessionId, dir);
  if (!file) return false;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ opened: now }));
  return true;
}

export function closeGate(sessionId, { dir = gateDir() } = {}) {
  const file = gateFile(sessionId, dir);
  if (file) fs.rmSync(file, { force: true });
}

export function isGateOpen(sessionId, { dir = gateDir(), now = Date.now(), ttlMs = GATE_TTL_MS } = {}) {
  const file = gateFile(sessionId, dir);
  if (!file) return false;
  let opened;
  try {
    opened = JSON.parse(fs.readFileSync(file, "utf8")).opened;
  } catch {
    return false;
  }
  if (typeof opened === "number" && now - opened >= 0 && now - opened < ttlMs) return true;
  fs.rmSync(file, { force: true });
  return false;
}
