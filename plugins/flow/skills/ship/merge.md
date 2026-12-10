# Merge the current branch's request

The user read the request and wrote `merge`. Merge it now, without asking again, once every check below holds. If one does not, tell the user what is missing and stop: never merge around it.

1. **Request.** Find the request for the current branch: `gh pr view --json number,state,url,baseRefName,headRefOid` (GitHub) or `glab mr view --output json` (GitLab, its `sha`). No request, a closed one, or the branch is the default branch: tell the user and stop. Without `gh` or `glab`, tell the user to merge in the forge's web interface and stop. The request's head commit (`headRefOid`, `sha`) must equal `git rev-parse HEAD`; if it differs, someone changed the branch on the forge or locally since: tell the user to run `/flow:ship` and stop.
2. **Checks.** `gh pr checks <number>` or `glab ci status`. Every check passed, skipped or neutral: go on. Pending or failed, optional ones included: name them and stop. A repository without any CI (no checks reported, no pipeline) counts as passed: `check` and `test` already ran locally.
3. **Review.** Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/review-state.mjs"`. It must show `review` `"done"` and `coversHead` `true`. Otherwise the review does not cover what would be merged: tell the user to run `/flow:ship` first and stop.
4. **Nothing left behind.** `git status --short` is empty and the branch has no commits its remote branch lacks (`git log '@{u}..HEAD'` is empty). Otherwise the user did not read that work: tell them and stop.
5. **Merge.** Use the strategy the project's CLAUDE.md names; without one, a merge commit that keeps every commit:
   - GitHub, main checkout: `gh pr merge <number> --merge --delete-branch --match-head-commit <sha>`.
   - GitHub, in a worktree (the two paths `git rev-parse --path-format=absolute --git-dir --git-common-dir` prints differ): `gh pr merge <number> --merge --match-head-commit <sha>`. The default branch is checked out elsewhere, so gh cannot delete the branch locally; GitHub deletes the remote branch itself when the repository has "Automatically delete head branches" on. If it does not, tell the user the remote branch is left and that this setting removes merged branches.
   - GitLab: `glab mr merge <number> --auto-merge=false --remove-source-branch --yes --sha <sha>`.
   `<sha>` is the reviewed HEAD from step 1: the forge refuses the merge if the request's head moved. Run the merge command on its own, not chained with other commands: only a lone merge goes through without a prompt.
   If the forge refuses (the strategy is not allowed, branch protection wants an approval), report its message and stop. Never use `--admin`, `--auto` or another strategy on your own.
6. **Back to the default branch.** In the main checkout: `git switch <default>`, `git pull --ff-only`, and delete the local branch if it is still there (`git branch -d <branch>`). In a worktree the default branch is checked out elsewhere: leave the worktree and its branch alone and tell the user the worktree can be closed.
7. **Report** in one line: what was merged into which branch, with the request's URL.
