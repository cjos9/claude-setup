#!/usr/bin/env node
// Prints, as JSON, whether /flow:ship gives the current branch its full review or checks only what
// is new since the last push: mode (full, incremental), the open request ({ url, draft } or null),
// since (the ref to check from in incremental mode) and the reason.
import { reviewState } from "./lib/review-state.mjs";

console.log(JSON.stringify(reviewState(process.cwd()), null, 2));
