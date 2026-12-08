#!/usr/bin/env node
// Opens or closes the session's ship gate: `ship-gate.mjs open|close <session id>`.
// /flow:ship runs `open` when the user invokes it; its output becomes part of the skill text.
import { closeGate, openGate } from "./lib/ship-gate.mjs";

const [action, sessionId] = process.argv.slice(2);
try {
  if (action === "open") {
    console.log(
      openGate(sessionId)
        ? "open: this turn may push the branch and open the request"
        : "closed: no session id; pushes and requests will be denied, tell the user",
    );
  } else if (action === "close") {
    closeGate(sessionId);
    console.log("closed");
  } else {
    console.log("usage: ship-gate.mjs open|close <session id>");
  }
} catch (error) {
  console.log(`closed: ${error?.message ?? error}; pushes and requests will be denied, tell the user`);
}
