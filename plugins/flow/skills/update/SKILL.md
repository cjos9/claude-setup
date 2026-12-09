---
name: update
description: Install the newest claude-setup release - show what changes, ask, check the release tag out and run the installer.
disable-model-invocation: true
---

# Update claude-setup

1. Run `node "${CLAUDE_SKILL_DIR}/../../scripts/update.mjs" status`. Its JSON names the checkout (`repo`), the checked-out release (`current`), the newest release (`latest`), `canUpdate` and, when it cannot update, the `reason`. If `canUpdate` is false, explain the reason in one line and stop:
   - `up-to-date`: `current` is the newest release.
   - `local-changes`: the checkout has uncommitted changes; commit or discard them first.
   - `not-on-release`: the checkout follows a branch or has commits past a release tag; update it with git.
   - `no-repo`: the installer has not recorded the checkout yet; run the installer once (`install.ps1` or `./install.sh`).
2. Show what changes from `current` to `latest`. Run `node "${CLAUDE_SKILL_DIR}/../../scripts/forge.mjs"` in `repo`. With a signed-in `cli`, show the release notes of every release after `current` up to `latest` (`gh release view <tag> --json body --jq .body`, `glab release view <tag>`); otherwise, or when there are none, show `git -C <repo> log --oneline <current>..<latest>`. When the major version rises, say first that this release asks the user to act, and show what it asks.
3. Ask the user whether to install `latest` now, with yes and no as the answers (AskUserQuestion when available). On no, stop.
4. Run `node "${CLAUDE_SKILL_DIR}/../../scripts/update.mjs" apply <latest>` and show the installer's output. If it stops, show the step and the message and stop.
5. Tell the user to restart Claude Code so the new plugin and settings take effect. Profile and team repositories are not updated: `git pull` in them if they are used.
