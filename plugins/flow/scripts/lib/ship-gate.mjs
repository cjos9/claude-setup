// The session gates, one file per session and kind:
//   ship   open while /flow:ship runs: guard-push lets Claude push branches and open pull or merge
//          requests only then. /flow:ship opens it when the user invokes the skill.
//   merge  open in the turn whose prompt was the single word merge: guard-push lets a plain merge
//          of the request through without asking. The merge-on-word hook opens it.
// A gate opened with a prompt id is bound to that prompt; otherwise the first hook call that sees
// it binds it to its prompt id. Either way it stays open for that turn only, also when the turn
// ends by an interrupt. Without a prompt id the Stop hook closes it when the turn ends. An old
// gate expires either way.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const GATE_TTL_MS = 2 * 60 * 60 * 1000;

const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;

export function gateDir(env = process.env) {
  return env.FLOW_SHIP_GATE_DIR || path.join(os.homedir(), ".claude", "claude-setup", "ship-gate");
}

// Writes through a temporary file and a rename, so a parallel hook call never reads half a gate.
function writeGate(file, gate) {
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(gate));
  fs.renameSync(temp, file);
}

const GATE_SUFFIX = { ship: ".json", merge: ".merge.json" };

// One file per session and kind; null for a missing or malformed session id or an unknown kind.
function gateFile(sessionId, dir, kind) {
  if (typeof sessionId !== "string" || !SAFE_ID.test(sessionId) || !Object.hasOwn(GATE_SUFFIX, kind)) return null;
  return path.join(dir, `${sessionId}${GATE_SUFFIX[kind]}`);
}

const promptOf = (promptId) => (typeof promptId === "string" && promptId !== "" ? promptId : null);

export function openGate(sessionId, { kind = "ship", promptId, dir = gateDir(), now = Date.now() } = {}) {
  const file = gateFile(sessionId, dir, kind);
  if (!file) return false;
  fs.mkdirSync(dir, { recursive: true });
  const prompt = promptOf(promptId);
  writeGate(file, prompt === null ? { opened: now } : { opened: now, prompt });
  return true;
}

export function closeGate(sessionId, { kind = "ship", dir = gateDir() } = {}) {
  const file = gateFile(sessionId, dir, kind);
  if (file) fs.rmSync(file, { force: true });
}

// Whether the session's gate is open for the prompt the hook call belongs to. An unbound gate
// binds to the first prompt id it sees; a later prompt finds it bound to another one and closes it.
// readOnly (calls from subagents) never binds or closes: such a call passes only a gate already
// bound to its prompt.
export function isGateOpen(sessionId, { kind = "ship", promptId, readOnly = false, dir = gateDir(), now = Date.now(), ttlMs = GATE_TTL_MS } = {}) {
  const file = gateFile(sessionId, dir, kind);
  if (!file) return false;
  let gate;
  try {
    gate = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return false;
  }
  const age = now - gate?.opened;
  const fresh = typeof gate?.opened === "number" && age >= 0 && age < ttlMs;
  const prompt = promptOf(promptId);
  const bound = gate?.prompt !== undefined;
  if (readOnly) return fresh && bound && gate.prompt === prompt;
  if (fresh && bound && prompt === null) return false; // a bound gate opens only for its own prompt
  if (fresh && (!bound || gate.prompt === prompt)) {
    if (!bound && prompt !== null) writeGate(file, { ...gate, prompt });
    return true;
  }
  fs.rmSync(file, { force: true });
  return false;
}
