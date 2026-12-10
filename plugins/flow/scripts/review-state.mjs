#!/usr/bin/env node
// /flow:ship's review record for the current branch, as JSON.
//   review-state.mjs                    mode (full, incremental), base, since, rebased, reason,
//                                       review (done, pending, null), coversHead (no commit since done)
//   review-state.mjs pending [--draft]  a background report is out; --draft: the request opens as a draft
//   review-state.mjs done               the review's findings are handled, as of the current HEAD
//   review-state.mjs ready              after the push; markReady: mark ship's draft ready, once
import { recordReview, reviewState } from "./lib/review-state.mjs";

const [action, ...flags] = process.argv.slice(2);
try {
  const result = action ? recordReview(process.cwd(), action, { draft: flags.includes("--draft") }) : reviewState(process.cwd());
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.log(JSON.stringify({ error: error?.message ?? String(error) }));
  process.exitCode = 1;
}
