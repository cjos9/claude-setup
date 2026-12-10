#!/usr/bin/env node
// Used by the update skill. `status` prints, as JSON, the checked-out release, the newest one and
// whether the checkout can be updated (reason when not). `apply <tag>` checks the tag out and runs
// its installer. The checkout is the one the claude-setup installer recorded in installed.json.
import fs from "node:fs";
import path from "node:path";
import { CACHE_FILE, INSTALLED_FILE, applyUpdate, parseRelease, readJsonFile, stateDir, updateStatus } from "./lib/update.mjs";

const USAGE = "usage: update.mjs status | apply <vMAJOR.MINOR.PATCH>";
const dir = stateDir();
const repo = readJsonFile(path.join(dir, INSTALLED_FILE))?.repo ?? null;
const [command, tag] = process.argv.slice(2);

if (command === "status") {
  console.log(JSON.stringify(updateStatus(repo), null, 2));
} else if (command === "apply" && parseRelease(tag)) {
  const result = applyUpdate(repo, tag);
  if (result.ok) {
    fs.rmSync(path.join(dir, CACHE_FILE), { force: true });
    console.log(result.output);
  } else {
    console.error(`update stopped at ${result.step}: ${result.output}`);
    process.exitCode = 1;
  }
} else {
  console.error(USAGE);
  process.exitCode = 2;
}
