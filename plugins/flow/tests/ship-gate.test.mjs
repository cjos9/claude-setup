import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { GATE_TTL_MS, closeGate, isGateOpen, openGate } from "../scripts/lib/ship-gate.mjs";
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
  assert.equal(isGateOpen("s1", { dir }), true, "a call without prompt id does not close it");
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
