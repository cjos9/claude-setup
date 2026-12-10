---
name: ship
description: Finish the current branch - set the project up if it has no .claude/flow.json, run the project's check and tests, review the diff in a fresh context, fix real findings, commit, push the branch and open a pull or merge request with evidence.
disable-model-invocation: true
argument-hint: "[notes for the pull or merge request]"
---

# Ship the current branch

Notes from the user for the request: $ARGUMENTS

- Branch: !`git branch --show-current`
- Status: !`git status --short`
- Ship gate: !`node "${CLAUDE_SKILL_DIR}/../../scripts/ship-gate.mjs" open "${CLAUDE_SESSION_ID}"`

## 1. Guard

- The ship gate lets this turn push the branch and open the request; the flow guard denies both at any other time. It closes when the turn ends, also when you stop to ask the user something: then tell them to type `/flow:ship` again once they have answered. If the gate line above says `closed`, stop and show the user that line.
- Run `node "${CLAUDE_SKILL_DIR}/../../scripts/forge.mjs"`. Its JSON names the `remote`, the forge `kind` (`github`, `gitlab`, `unknown`), the signed-in `cli` (`gh`, `glab` or `null`) and the `defaultBranch`. The base branch is `defaultBranch`; if it is `null`, ask.
- Stop if the branch is the base branch, `main`, `master` or empty (detached HEAD). Offer to move the work to a new branch (`git switch -c <type>/<short-name>`) and ask for the name.

## 2. Set the project up

If `.claude/flow.json` exists, go on with step 3. Otherwise the project was never set up for Claude Code; set it up on this branch first:

- Skip the setup for a contribution to someone else's project: the checkout is a fork (it has an `upstream` remote, or the forge marks it as a fork) or the user does not maintain the project. If that is unclear, ask once. When you skip it, go on with step 3.
- Read `${CLAUDE_SKILL_DIR}/../setup-project/SKILL.md` and follow its steps 2 to 5; the files it links (`stacks.md`, `CLAUDE.template.md`) are in the same folder. Update an existing `CLAUDE.md` or `.claude/settings.json` instead of replacing it.
- Commit only the files these steps wrote, as a commit of its own, separate from the branch's other changes: `chore: set up Claude Code (CLAUDE.md, permissions, flow check)`, unless the project's CLAUDE.md sets other commit rules.
- Name the setup in the request's **Summary**, so the reviewer reads the new CLAUDE.md.

## 3. Verify

- Run `node "${CLAUDE_SKILL_DIR}/../../scripts/run-flow.mjs" verify`. It runs `.claude/flow.json`'s `check`, then its `test`, the way the stop hook does, including `"runIn": "linux"`; it skips `check` when `test` already runs it or the stop hook found the current state green, and says so. Without a flow.json, take the commands from the project CLAUDE.md; if there are none, ask.
- On Windows, tests that need Docker, or that the machine's application control blocks (see machine.md), run through the `wsl` skill.
- Keep the exact commands and their summary lines as evidence. A red result, or a test run that found zero tests, stops shipping: find the root cause before you change code (with superpowers:systematic-debugging if it is available) and fix it, or report it and stop.

## 4. Review

A branch gets one full review. It is done when every finding has a verdict (fixed, dismissed with a reason, or named to the user) and `check` and `test` are green. A review that finds nothing is not the goal: every new full run finds other nits in the same code, so a second full review only starts another round. `review-state.mjs` keeps the record in the branch's local git config; without one, the branch gets its full review.

- Run `node "${CLAUDE_SKILL_DIR}/../../scripts/review-state.mjs"`. It fetches with `--prune` and prints the `mode` (`full` or `incremental`), `base` (the remote's base branch, such as `origin/main`; a local base branch may be stale), `since` (the branch as last pushed), `rebased` and the `reason`.
- **`mode` full** (no record, or a report that is pending or was lost): invoke the `code-review` skill on `<base>...HEAD`. If it runs in the foreground, handle its findings now; step 5 records the review. If it runs in the background, review the diff yourself in this turn as well (`<base>...HEAD`) and run `review-state.mjs pending`, with `--draft` when the branch has no request yet: step 6 then opens it as a draft. The report arrives in a later turn, after the ship gate has closed.
- **`mode` incremental** (the full review is done): don't invoke `code-review` again on the whole branch. Look only at what is new since `since` and did not come from the base branch: commits (`git log --no-merges -p <since>..HEAD ^<base>`), uncommitted changes (`git diff HEAD`) and untracked files (`git status --short`); of a merge from the base branch, only its conflict resolutions (`git show --remerge-diff <merge>`). If `rebased` is true, compare the patches instead (`git range-diff <base> <since> HEAD`) and check only those that changed. Where a change only does what a finding, a CI failure or a review comment on the request asked, check yourself that it does that and breaks nothing else. Where it holds more (work that followed from the task, finds fixed along the way), review it with the `code-review` skill, limited to that range, and handle its findings like a full review's. If that review runs in the background, review the range yourself as well and run `review-state.mjs pending`: step 5 then records nothing, and the report is handled like a full review's.
- When the user asks for a new full review of the branch, run `review-state.mjs pending` first.
- Handle every finding (with superpowers:receiving-code-review if it is available) in one pass, whatever its severity:
  - verify it against the code;
  - fix every real problem, also one that was there before the branch, nits included; when the fix goes beyond the task, list it under **Also fixed** in the request description;
  - a find that is a large undertaking of its own (a new feature, a redesign) is not fixed here: name it to the user;
  - in someone else's project (a fork, or a project the user does not maintain, as in step 2), fix only what the task needs and name the other finds to the user;
  - dismiss the rest with a one-line reason.
- After fixes, run `run-flow.mjs verify` again.
- **A background report that arrives after the turn**: handle it the same way, in that turn, in one pass. Then read the request's current description (`gh pr view --json body --jq .body`, `glab mr view`), add the verdicts under **Review** and **Also fixed**, write the whole description back (`gh pr edit --body-file <file>`, `glab mr update --description "$(cat <file>)"`; without a CLI, show the user the updated description). If you fixed something, commit it, run `review-state.mjs done` and tell the user that the next `/flow:ship` sends it, checks only those changes and then marks the request ready. If not, run `review-state.mjs done`, then `review-state.mjs ready`; if it answers `markReady: true`, mark the request ready (`gh pr ready`, `glab mr update --ready`; without a CLI, ask the user to), and tell the user the request is ready.

## 5. Commit

- Stage only the files that belong to the change. Never stage `.env*` files, `.claude/settings.local.json` or `.claude/.flow-state.json`.
- Commit with a Conventional Commit message in English. Keep existing commits; don't squash.
- Then, unless the review is pending, run `review-state.mjs done`: it records the reviewed commit, and the user's `merge` only merges what a review covered.
- Write the request description to a temporary file. Sections: **Summary** (bullets), **Verification** (commands and results), **Review** (findings fixed or dismissed with reason, and whether the background report is pending), **Also fixed** (fixes beyond the task, if any), **Notes** (the user's notes, if any). For a request that exists, start from its current description (`gh pr view --json body --jq .body`, `glab mr view`) and keep what still holds. The title is a Conventional Commit subject.

## 6. Push and open the request

Pick the first case that matches the forge JSON:

- **`kind` github, `cli` gh**: `git push -u <remote> HEAD`. If `gh pr view --json url` finds a pull request for the branch, the push updated it; write its updated description back with `gh pr edit --body-file <file>`, then run `review-state.mjs ready` and, if it answers `markReady: true`, `gh pr ready`. Otherwise `gh pr create --base <base> --title "<title>" --body-file <file>`, with `--draft` when `review-state.mjs pending --draft` ran. Report the URL and `gh pr checks` once.
- **`kind` gitlab, `cli` glab**: `git push -u <remote> HEAD`. If `glab mr view` finds a merge request for the branch, the push updated it; write its updated description back with `glab mr update --description "$(cat <file>)"`, then run `review-state.mjs ready` and, if it answers `markReady: true`, `glab mr update --ready`. Otherwise `glab mr create --source-branch <branch> --target-branch <base> --title "<title>" --description "$(cat <file>)" --yes`, with `--draft` when `review-state.mjs pending --draft` ran. Report the URL and `glab ci status` once.
- **`kind` gitlab, no `cli`**: `git push -u <remote> HEAD -o merge_request.create -o merge_request.target=<base> -o "merge_request.title=<title>"`; start the title with `Draft: ` when `review-state.mjs pending --draft` ran. GitLab prints the merge request URL in the push output; report it. Push options cannot carry the description: show the user the description so they can paste it. On a later push, run `review-state.mjs ready`; if it answers `markReady: true`, ask the user to mark the merge request ready.
- **Anything else**: `git push -u <remote> HEAD`, report the branch and show the user the description so they can open the request in the forge's web interface.

- Finally, tell the user in one line to read the request and write `merge` when it is fine.

Never merge on your own, and never ask the forge to merge automatically (no `gh pr merge --auto`, no `glab mr merge --auto-merge`, no auto-merge push option). The merge happens only when the user writes `merge`: the flow hook then hands you the merge steps. In many projects a merge deploys.
