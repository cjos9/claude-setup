#!/usr/bin/env node
// Stop hook: when the project defines a check in .claude/flow.json and relevant code changed,
// run it and keep Claude working until it passes. Each failing state blocks once.
// When Claude may stop, the turn ends and so does /flow:ship: the session's ship gate closes.
import { runHook } from "./lib/hook-io.mjs";
import { evaluateStop } from "./lib/check.mjs";
import { closeGate } from "./lib/ship-gate.mjs";

await runHook(async (input) => {
  const output = await evaluateStop(input);
  if (!output) closeGate(input.session_id);
  return output;
});
