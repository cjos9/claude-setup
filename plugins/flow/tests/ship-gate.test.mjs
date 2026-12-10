import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { GATE_TTL_MS, closeGate, gateDir, isGateOpen, openGate } from "../scripts/lib/ship-gate.mjs";
import { removeDir } from "./helpers.mjs";

function tempGateDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-gate-"));
  t.after(() => removeDir(dir));
  return dir;
}

test("a gate is open for its session only, until it is closed", (t) => {
  const dir = tempGateDir(t);
  assert.equal(isGateOpen("s1", { dir }), false);
  assert.equal(openGate("s1", { dir }), true);
  assert.equal(isGateOpen("s1", { dir }), true);
  assert.equal(isGateOpen("s2", { dir }), false);
  closeGate("s1", { dir });
  assert.equal(isGateOpen("s1", { dir }), false);
});

test("a gate expires and its file goes away", (t) => {
  const dir = tempGateDir(t);
  openGate("s1", { dir, now: 1000 });
  assert.equal(isGateOpen("s1", { dir, now: 1000 + GATE_TTL_MS - 1 }), true);
  assert.equal(isGateOpen("s1", { dir, now: 1000 + GATE_TTL_MS }), false);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("a gate opened in the future or with a broken file counts as closed", (t) => {
  const dir = tempGateDir(t);
  openGate("s1", { dir, now: 5000 });
  assert.equal(isGateOpen("s1", { dir, now: 1000 }), false);
  fs.writeFileSync(path.join(dir, "s2.json"), "not json");
  assert.equal(isGateOpen("s2", { dir }), false);
});

test("missing or malformed session ids never open a gate or leave the gate folder", (t) => {
  const dir = tempGateDir(t);
  for (const id of [undefined, null, "", "${CLAUDE_SESSION_ID}", "../escape", "a/b", "x".repeat(129)]) {
    assert.equal(openGate(id, { dir }), false, String(id));
    assert.equal(isGateOpen(id, { dir }), false, String(id));
    closeGate(id, { dir });
  }
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("a gate binds to the first prompt id it sees and closes for any other prompt", (t) => {
  const dir = tempGateDir(t);
  openGate("s1", { dir });
  assert.equal(isGateOpen("s1", { dir, promptId: "p1" }), true, "binds to p1");
  assert.equal(isGateOpen("s1", { dir, promptId: "p1" }), true, "stays open for p1");
  assert.equal(isGateOpen("s1", { dir }), false, "a call without prompt id does not pass a bound gate");
  assert.equal(isGateOpen("s1", { dir, promptId: "p1" }), true, "nor close it");
  assert.equal(isGateOpen("s1", { dir, promptId: "p2" }), false, "a later prompt finds it closed");
  assert.equal(isGateOpen("s1", { dir, promptId: "p1" }), false, "and it stays closed");
});

test("without prompt ids the gate stays open until it is closed or expires", (t) => {
  const dir = tempGateDir(t);
  openGate("s1", { dir });
  assert.equal(isGateOpen("s1", { dir }), true);
  assert.equal(isGateOpen("s1", { dir, promptId: "" }), true);
  assert.equal(isGateOpen("s1", { dir }), true);
});

test("opening the gate again unbinds it for the new /flow:ship turn", (t) => {
  const dir = tempGateDir(t);
  openGate("s1", { dir });
  isGateOpen("s1", { dir, promptId: "p1" });
  openGate("s1", { dir });
  assert.equal(isGateOpen("s1", { dir, promptId: "p2" }), true);
});

test("calls from subagents never bind or close the gate", (t) => {
  const dir = tempGateDir(t);
  openGate("s1", { dir });
  assert.equal(isGateOpen("s1", { dir, promptId: "old", readOnly: true }), false, "an unbound gate stays closed to an agent with a prompt id");
  assert.equal(isGateOpen("s1", { dir, readOnly: true }), false, "and to an agent without one");
  assert.equal(isGateOpen("s1", { dir, promptId: "p1" }), true, "the main agent still binds it");
  assert.equal(isGateOpen("s1", { dir, promptId: "p1", readOnly: true }), true, "an agent of the same prompt passes");
  assert.equal(isGateOpen("s1", { dir, promptId: "old", readOnly: true }), false, "an agent of another prompt does not");
  assert.equal(isGateOpen("s1", { dir, promptId: "p1" }), true, "and does not close it");
});

test("the gate lives under the user's home unless FLOW_SHIP_GATE_DIR says otherwise", () => {
  assert.equal(gateDir({}), path.join(os.homedir(), ".claude", "claude-setup", "ship-gate"));
  assert.equal(gateDir({ FLOW_SHIP_GATE_DIR: "x" }), "x");
});

test("binding the gate leaves no temporary file behind", (t) => {
  const dir = tempGateDir(t);
  openGate("s1", { dir });
  isGateOpen("s1", { dir, promptId: "p1" });
  assert.deepEqual(fs.readdirSync(dir), ["s1.json"]);
  assert.equal(isGateOpen("s1", { dir, promptId: "p1" }), true);
});

test("the merge gate is separate from the ship gate", (t) => {
  const dir = tempGateDir(t);
  assert.equal(openGate("s1", { dir, kind: "merge" }), true);
  assert.equal(isGateOpen("s1", { dir, kind: "merge" }), true);
  assert.equal(isGateOpen("s1", { dir }), false, "the ship gate stays closed");
  closeGate("s1", { dir, kind: "merge" });
  assert.equal(isGateOpen("s1", { dir, kind: "merge" }), false);
  assert.equal(openGate("s1", { dir, kind: "other" }), false);
  assert.equal(isGateOpen("s1", { dir, kind: "other" }), false);
});

test("a gate opened with a prompt id is bound to that prompt", (t) => {
  const dir = tempGateDir(t);
  openGate("s1", { dir, kind: "merge", promptId: "p1" });
  assert.equal(isGateOpen("s1", { dir, kind: "merge", promptId: "p1", readOnly: true }), true, "already bound, so a subagent of the turn passes");
  assert.equal(isGateOpen("s1", { dir, kind: "merge", promptId: "p2" }), false);
  assert.equal(isGateOpen("s1", { dir, kind: "merge", promptId: "p1" }), false, "a later prompt closed it");
});
