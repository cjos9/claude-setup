# claude-setup

A Claude Code setup you install once per machine and then use for every project: global settings, global instructions, and the `flow` plugin that guards risky pushes and secrets, keeps the build green before Claude may stop, notifies you when Claude waits, and ships finished work as a pull or merge request (GitHub, GitLab). It runs on Windows, macOS and Linux.

**Contents**

1. [What you get](#1-what-you-get)
2. [Set up a machine](#2-set-up-a-machine)
3. [Set up a project](#3-set-up-a-project)
4. [The development workflow](#4-the-development-workflow)
5. [Working in parallel and on several machines](#5-working-in-parallel-and-on-several-machines)
6. [Reference](#6-reference)

## 1. What you get

The setup has up to four layers. The installer merges them into `~/.claude/settings.json` and imports their instructions into `~/.claude/CLAUDE.md`; later layers win on conflicts.

| Layer | Where | What it holds |
| --- | --- | --- |
| Template | `template/`, `plugins/flow/` | Settings for everyone (auto mode, deny rules for secrets, status line, a 600k-token auto-compact window (capped at the model's context window), plugins), working rules in `template/CLAUDE.md`, the `flow` plugin |
| Team (optional) | A team repository passed with `--team`, or `team/` in a team's fork of this repository | Rules for everyone in the team: conventions, extra plugins, permission rules, trusted infrastructure (see [The team layer](#the-team-layer)) |
| Profile | A folder of your own outside this repository, started from `profiles/example/` | Your own values: model, effort, extra plugins, your language and working rules |
| Machine | `~/.claude/claude-setup/` | Generated on every install: OS, where Docker and Python run (host or WSL), Smart App Control, signed-in forge CLIs |

## 2. Set up a machine

Do this once per machine. It takes about five minutes.

### Step 1: Check the prerequisites

| Tool | Required | Check |
| --- | --- | --- |
| git | yes | `git --version` (on macOS without the Command Line Tools, this offers to install them) |
| Node.js (LTS) | yes | `node --version` |
| Claude Code, signed in | yes | `claude --version` |
| GitHub CLI (`gh`) or GitLab CLI (`glab`), signed in | for `/flow:ship`; on GitLab optional | `gh auth status`, `glab auth status` |
| Docker, uv, .NET SDK | only if your projects use them | detected by the installer |

### Step 2: Clone the repository

```bash
git clone <url of this repo> claude-setup
cd claude-setup
```

The clone is on `main`, the newest state. To use a release instead, check out its tag, for example `git checkout v1.0.0` (see [Versions](#versions)).

### Step 3: Create your profile

Your profile lives in a folder of your own next to `claude-setup`, not inside it, and in a private repository of your own. This repository only holds the example.

On your first machine, copy the example and put it under version control:

```bash
cp -r profiles/example ../claude-profile
git -C ../claude-profile init
```

On every further machine, clone your profile repository next to `claude-setup` instead: `git clone <url of your profile repo> ../claude-profile`.

Fill in the files:

| File | What to put in |
| --- | --- |
| `settings.json` | Only what differs from the template and holds on every machine you use: `model`, `effortLevel`, extra `enabledPlugins` (for example [superpowers](#optional-the-superpowers-workflow)), `"attribution": { "commit": "", "pr": "" }` to leave Claude's co-author trailer out of commits and its attribution line out of pull request descriptions. Permission lists add to the template's; other values replace it. |
| `CLAUDE.md` | The language Claude should chat in and your personal working rules. |
| `setup.mjs` | Optional. Installs tools your plugins need (for example a language server). It receives the path to `machine.json`. Delete it if you need nothing. |

A profile holds lasting personal preferences only: no repository names, hosts, accounts, versions or temporary facts. Accounts and forges are detected on each machine; deploy targets and production hosts go into each project's `CLAUDE.md`, which `/flow:setup-project` writes.

Commit the profile in its own repository and push it to a private repository on your forge, so your other machines can clone it.

### Step 4: Run the installer

Windows (PowerShell):

```powershell
powershell -ExecutionPolicy Bypass -File install.ps1 --profile ../claude-profile
```

macOS and Linux (Terminal):

```bash
./install.sh --profile ../claude-profile
```

If your team keeps a team repository (see [The team layer](#the-team-layer)), clone it next to `claude-setup` and add `--team ../claude-team` to the first run.

The installer backs up `~/.claude/settings.json` and `~/.claude/CLAUDE.md` to `~/.claude/backups/` (the 10 newest stay), detects the machine, registers the plugin marketplaces, installs missing plugins, merges the settings, imports the instructions and runs your profile's `setup.mjs`. Permission entries that an earlier install added and no layer provides any more are removed; entries you added yourself stay. On a machine that already has its own `settings.json`, the first install keeps your permission entries, plugins and auto mode entries, and names every value of yours it replaced (for example `statusLine.command`). It remembers the profile and the team folder, so later runs need no arguments. A relative `--profile` or `--team` path is looked up in the current folder first, then in the repository.

Without `--profile`, only the template and, if there is one, the team layer are installed.

### Step 5: Restart Claude Code

Close every running Claude Code session and start a new one.

### Step 6: Check that everything works

- [ ] The installer's output starts with a `claude-setup` line naming the version, and has a `Machine:`, a `Tools on the host:` and a `Forges:` line that describe this machine correctly.
- [ ] `claude` shows the status line at the bottom.
- [ ] `/plugin` lists `flow` and the other plugins as enabled.
- [ ] `~/.claude/claude-setup/machine.md` names your OS and where Docker and Python run.
- [ ] A test notification appears: `echo '{"message":"test"}' | node plugins/flow/scripts/notify.mjs`

If one of these fails, see [Troubleshooting](#troubleshooting).

## 3. Set up a project

Do this once per repository, when you want Claude to know the project's commands and to run its build check.

1. Start Claude at the repository root: `cd <repo> && claude`.
2. Run `/flow:setup-project`. Claude reads the CI and build files and writes, on a branch `chore/claude-setup`:
   - `CLAUDE.md`: exact build, test and lint commands, conventions and gotchas, and above all what deploys or publishes (merges to the default branch, tags, deploy jobs) and which hosts are production.
   - `.claude/settings.json`: an allowlist for harmless commands such as `dotnet build` or `npm run lint`.
   - `.claude/flow.json`: the `check` the stop hook runs, the `test` command `/flow:ship` runs, and `runIn` where needed (see [flow.json](#claudeflowjson)).
3. Claude runs the check and the test command once. The check must be green on the unchanged code, and the test run must find tests.
4. Read the new `CLAUDE.md`. Correct anything wrong; it steers every future session.
5. Run `/flow:ship` to open the pull or merge request, then merge it.

If you skip this, the first `/flow:ship` in the repository does the same setup on its branch, in a commit of its own. It leaves it out for contributions to someone else's project, such as a fork.

## 4. The development workflow

One task, from idea to merged pull request. "You" is the developer, "Claude" is Claude Code with this setup.

### Step 1: Start from a fresh main

You:

```bash
git switch main && git pull
```

Once a week, also update the setup itself: in `claude-setup`, `git pull` on `main` or check out the newest release tag (see [Versions](#versions)); `git pull` in your profile repository and, if you use one, in your team repository; run the installer; restart Claude Code. Sessions tell you when a newer release exists, and `/flow:update` installs it.

### Step 2: Start a session for the task

You start Claude in the repository:

- One task at a time: `claude`
- Several tasks in parallel: `claude --worktree <task-name>`, one worktree per task (see [section 5](#5-working-in-parallel-and-on-several-machines))

Auto mode is on: Claude works without asking for routine actions, and a classifier stops risky ones. `Shift+Tab` switches to plan mode or manual approval when you want more control. Where auto mode is not available (the model or your provider does not support it, or your organisation turned it off), sessions start in manual mode instead; the guards and the stop check work the same.

### Step 3: Describe the task

You describe what you want and why, in a few sentences. Name constraints you know about (deadlines, APIs that must not change, performance limits).

For anything beyond a small change, switch to plan mode first (`Shift+Tab`): Claude reads the code, asks what it needs and proposes a plan, and nothing changes until you approve it. Answer its questions; say so when a question does not matter to you.

### Step 4: Let Claude implement

Claude creates one branch for the task (`feat/…`, `fix/…`, `chore/…`) and implements the approved plan. What follows from the work, and what Claude finds along the way, goes onto the same branch; a new, unrelated task gets a branch of its own.

While Claude works, the setup protects you:

- **Stop check**: when relevant files changed on the branch, committed or not, Claude cannot end its turn while `.claude/flow.json`'s `check` fails. It fixes the build or tells you why the failure is unrelated.
- **Guards**: pushes to the default branch (`main`, `master` or the repository's own), tag pushes, force pushes (`--force-with-lease --force-if-includes` only to those branches), auto-merges and merges ask you first, also in auto mode, except the merge you start by writing `merge`. Approve only if you intend exactly that. Outside `/flow:ship`, any other push and opening a pull or merge request through `git`, `gh` or `glab` in Bash or PowerShell are denied. Secrets (`.env`, keys) stay closed to Claude's file tools and shell file commands (see [What the guards do](#what-the-guards-do)).
- **Notifications**: when Claude waits for you, a desktop notification appears.

Your job in this step: answer questions, approve or reject prompts, and look at intermediate results when Claude reports them.

### Optional: the superpowers workflow

The `superpowers@claude-plugins-official` plugin replaces steps 3 and 4 with a stricter workflow. It is not part of the template; enable it in your profile's `enabledPlugins`.

Claude classifies the task and tells you which path it takes:

| Path | For | What you approve |
| --- | --- | --- |
| Spike | "Can we…?" questions | The question and how Claude will find out; you get a recommendation, no code to keep |
| Bounded | A contained change to existing code | A short design in the chat |
| Architectural | New features, new subsystems, changed interfaces | The design section by section, then the written spec, then the implementation plan and how to execute it |

Claude asks one question at a time and implements test-first: each behaviour gets a failing test, then the code that makes it pass. Specs and plans go into the project's `docs/superpowers/`. For an architectural plan you choose:

- **Inline**: Claude implements every task itself and one fresh reviewer checks the whole branch at the end. Cheaper and faster.
- **Subagent-driven**: a fresh subagent implements each task and a fresh reviewer checks it before the next one. Most thorough, most expensive.

When the branch is done, Claude points you to `/flow:ship` instead of merging or opening the request itself. Outside `/flow:ship` the guard denies Claude pushes and new pull or merge requests through `git`, `gh` or `glab`.

### Step 5: Ship the branch

You run `/flow:ship` (optionally with notes for the PR: `/flow:ship closes #12`). Claude then:

1. Stops if you are on `main` and offers to move the work to a branch.
2. Sets the project up if it has no `.claude/flow.json` (see [Set up a project](#3-set-up-a-project)), in a commit of its own.
3. Runs the project's `check` and `test` and keeps the results as evidence; `check` is skipped when `test` already runs it or the stop hook found the current state green.
4. Reviews the diff once per branch, in a fresh context, and handles every finding in one pass: it fixes every real problem, also ones from before the branch, nits included, lists fixes beyond the task under **Also fixed**, names finds that are a large undertaking of their own to you instead of fixing them, and dismisses the rest with a one-line reason. In someone else's project it fixes only what the task needs. The review is recorded in the branch's local git config (`branch.<name>.flowReview`); a request that `/flow:ship` opens while the report is pending stays a draft until the findings are handled and pushed. A later `/flow:ship` on the same branch checks only what changed since the last push: fixes from the review, CI or review comments it checks itself, new work it reviews in a fresh context, limited to that range. The review is recorded for the commit it covered (`branch.<name>.flowReviewHead`).
5. Commits with a Conventional Commit message and pushes the branch.
6. Opens the pull request (GitHub) or merge request (GitLab; with `glab`, or through push options without it) with a summary, the verification evidence, the review results and your notes, and reports the CI status once. On other forges it pushes the branch and gives you the description.

Claude never merges on its own.

### Step 6: Review and merge

You read the pull or merge request: the summary, the diff, the evidence and the CI result. If something is off, say so in the session; Claude fixes it on the same branch and `/flow:ship` updates the request.

When you are satisfied, send the single message `merge`. Claude checks that the request's CI passed (a repository without CI counts as passed), that the review covers the latest commit and that nothing is left uncommitted or unpushed; then it merges with a merge commit, deletes the branch, switches to the default branch and pulls. If a check fails, it tells you what is missing instead. Any other message that mentions merging is an ordinary prompt.

### Step 7: Close the task

1. If Claude learned something about the project that the next session should know (a gotcha, a command, a convention), run `/revise-claude-md` and ship that change too.
2. Run `/clear` before the next task, so it starts with a clean context.

## 5. Working in parallel and on several machines

**Parallel tasks.** Start each task with `claude --worktree <task-name>`. Every worktree has its own checkout and branch, so sessions never overwrite each other. Never run two sessions in one checkout. Remove a worktree when its branch is merged.

**Several machines.** Install the setup on each machine with the same profile, cloned from your profile repository. The machine layer takes care of the differences (for example Docker in WSL on Windows, native on macOS and Linux), and `.claude/flow.json` commands with `"runIn": "linux"` run in the right place on each.

**Keeping the profile in sync.** Changed something inside Claude Code, for example with `/model` or `/permissions`? Write it into your profile, commit, and pull it on the other machines:

```bash
./install.sh --pull                                                 # macOS, Linux
powershell -ExecutionPolicy Bypass -File install.ps1 --pull          # Windows
git -C ../claude-profile diff                                       # review, then commit and push
```

On the other machines: `git pull` in the profile repository, then run the installer. On a machine with its own changes, run `--pull` before `git pull`, so git merges both.

`--pull` writes into the profile installed on this machine. A key you removed inside Claude Code (for example `/model` set back to Default) is removed from the profile too. Template entries cannot be removed through a profile; they come back on the next install. A plugin the template no longer enables stays enabled on machines that had it, and `--pull` leaves it out of your profile: to keep it everywhere, add it to your profile's `enabledPlugins`. Auto mode entries (`autoMode`) are never pulled: they stay on the machine you added them on, and installs keep them.

## 6. Reference

### What the guards do

| Situation | Result |
| --- | --- |
| Push to the default branch (`main`, `master`, or the branch the remote's `HEAD` names; explicit or as current branch), tag push, force push (`--force-with-lease --force-if-includes` on a feature branch passes), `--delete`/`--mirror`/`--all`, or a push whose branch the guard cannot determine (e.g. `--git-dir`) | Confirmation prompt, also in auto mode |
| Any other push (except `--dry-run`), `gh pr create`, `glab mr create`, and `gh api`/`glab api` calls that open a pull or merge request, outside a `/flow:ship` turn | Denied with a hint to `/flow:ship`; `/flow:ship` allows them until its turn ends (at most two hours) |
| Push options `merge_request.merge_when_pipeline_succeeds` or `merge_request.auto_merge`, also through `git -c push.pushOption=…` | Confirmation prompt |
| One lone `gh pr merge` or `glab mr merge/accept` (with `--auto-merge=false`) of this repository's request, without `--auto`, `--admin` or `-R`, in the turn where your whole message was `merge` | Allowed without a prompt |
| `gh pr merge`, `gh release create/edit/delete`, `gh repo edit/rename/archive/delete`, `gh workflow run`, `gh api` calls that merge, change releases or change remote branches and tags | Confirmation prompt |
| `glab mr merge/accept`, any `glab mr` command with `--auto-merge`, `glab release create/update/upload/delete`, `glab repo update/transfer/delete`, `glab ci trigger/run/run-trig` (also through glab's aliases `project`, `pipeline`, `pipe`, `ci create`), `glab api` calls that merge, publish, play a job or change remote branches | Confirmation prompt |
| Read or write `.env`, `.env.*` (except `*.example`, `*.sample`, `*.template`, `*.dist`), keys and certificates (`*.key`, `*.pem`, `*.pfx`, `*.p12`) and private SSH keys with Claude's file tools, or read them with a file command in Bash (`cat`, `head`, `tail`, …) | Denied |
| Write into `.git/`, lockfiles, `*.sops.*`/`*.enc.*` files | Denied with a hint to the right tool |
| Claude waits for you | Desktop notification "Claude Code · <project>" (Windows toast, macOS Notification Center, `notify-send` on Linux); in iTerm2, Ghostty and kitty (not inside tmux) Claude Code's own notification instead, unless `preferredNotifChannel` turns it off |
| Relevant files changed (uncommitted, or committed since the branch left the default branch) and `check` is red | Claude must keep working; each red state blocks once |

The secret rules do not cover a script or program that opens a file itself. To enforce them at the operating system level, enable Claude Code's sandbox with `/sandbox` (macOS, Linux and WSL2; not native Windows).

The push guard reads a command as it is written: a push through a variable, `eval`, a git alias or a script is left to auto mode's classifier. To enforce the push rules on the server, protect the default branch on your forge (on GitHub with a ruleset; private repositories need a paid plan for it).

### `.claude/flow.json`

| Key | Meaning |
| --- | --- |
| `check` | Fast command that proves the code builds (and lints); runs before Claude may stop |
| `checkOn` | File suffixes whose changes trigger the check |
| `test` | Full test command; used by `/flow:ship` |
| `runIn` | `"linux"`: on Windows run in the WSL distro from machine.json (or `FLOW_WSL_DISTRO`), on macOS and Linux run directly. Leave it out for commands that run on the host everywhere |
| `timeoutSec` | Default 300; keep it below 900, the stop hook itself is cancelled after 900 s |

The file is shared by every machine that works on the repository, so write commands that work on Windows, macOS and Linux.

### Environment variables

| Variable | Effect |
| --- | --- |
| `FLOW_NOTIFY=off` | No desktop notifications when Claude waits for you |
| `FLOW_UPDATE_CHECK=off` | No check for newer claude-setup releases and no notice at session start |
| `FLOW_WSL_DISTRO=<name>` | On Windows, `runIn: "linux"` commands and the `wsl` skill use this WSL distro instead of the one the installer detected |

Set them in the shell that starts Claude Code, or for every session in your profile's `settings.json`, for example `"env": { "FLOW_NOTIFY": "off" }`.

### The team layer

A team shares settings and rules through a team folder with the two files below. The folder lives in one of two places:

- A team repository of its own on the team's forge. Each member clones it and passes it once with `--team <dir>`; the installer remembers it. Everyone keeps using this repository as it is.
- `team/` in a team's fork of this repository (see [Fork for a team](#fork-for-a-team)). The installer picks it up when no `--team` was given.

| File | What to put in |
| --- | --- |
| `settings.json` | Settings for everyone in the team, merged like a profile: permission lists and `autoMode.environment` add to the template's, other values replace them, and a profile's values win over the team's. The team's trusted infrastructure (hosts, registries, its forge) goes into `autoMode.environment`; `${TEAM}` stands for the team folder's path. |
| `CLAUDE.md` | Team conventions. Claude reads them after the template's rules and before the profile's. |

`--pull` never writes into the team folder, and team entries stay out of profiles. Permission entries and `autoMode.environment` lines the team removes disappear from `settings.json` on the next install; other settings it removes, plugins included, stay until you remove them. Pass `--team <dir>` again to switch to another team folder, or `--no-team` to forget it (a fork then uses its own `team/` again). The team layer applies to every project on the machine: rules and skills for one kind of project, for example the PLC repositories, belong into those repositories' `CLAUDE.md` and `.claude/skills/`. Rules that users must not override belong in managed settings, which the organisation's administrators set up.

### Adding skills

A skill is a folder with a `SKILL.md`: a YAML header whose `description` says what the skill does and when to use it, then the instructions in Markdown. Claude loads a skill when its description fits the task, and `/<folder name>` runs it directly. Files next to `SKILL.md` (references, examples, scripts) are read when the instructions point to them. The [skills documentation](https://code.claude.com/docs/en/skills) lists the other header fields.

| Where | Who gets it |
| --- | --- |
| `.claude/skills/<name>/SKILL.md` in a repository | Everyone working on that repository, once it is committed |
| `~/.claude/skills/<name>/SKILL.md` | You, in every project on this machine |
| A plugin | Everyone who installs the plugin |

A team that needs its skills in many repositories puts them into a plugin in a marketplace: a Git repository with a `.claude-plugin/marketplace.json` (see [plugin marketplaces](https://code.claude.com/docs/en/plugin-marketplaces)), which can be the team repository itself. The team folder's `settings.json` declares the marketplace and enables the plugin:

```json
{
  "extraKnownMarketplaces": {
    "team-tools": { "source": { "source": "git", "url": "<clone URL of the marketplace repository>" }, "autoUpdate": true }
  },
  "enabledPlugins": { "plc@team-tools": true }
}
```

After the next install, Claude Code adds the marketplace and installs the plugin when a session starts. With `autoUpdate`, later sessions pick up new commits, as long as the plugin's `plugin.json` has no `version`; with a `version`, everyone stays on it until it is raised.

### Commands worth knowing

| Command | Use |
| --- | --- |
| `Shift+Tab` | Cycle permission modes (auto, manual, accept edits, plan) |
| `Esc` / `Esc Esc` | Stop Claude / rewind conversation and code to a checkpoint |
| `/clear` | Fresh context between unrelated tasks |
| `/compact <focus>` | Summarize the conversation, keeping what you name |
| `/btw <question>` | Side question that doesn't enter the context |
| `/context` | See what fills the context window |
| `/model fable`, `/effort max`, `ultrathink` | More reasoning for the hardest problems |
| `claude --continue`, `claude --resume` | Pick up the last or any earlier session |
| `/rename <name>` | Name a session so you can resume it later |
| `/code-review`, `/simplify`, `/security-review` | Built-in reviews of the current diff |
| `/permissions` → Recently denied | See and retry what auto mode blocked |
| `claude auto-mode config` | Show the classifier's effective rules |
| `/flow:update` | Install the newest claude-setup release (see [Versions](#versions)) |

### Versions

Releases are git tags `vMAJOR.MINOR.PATCH` on `main`, each with release notes on the forge's releases page. A major release changes something you have to act on (a rule, a setting, a command); a minor one adds features; a patch fixes bugs.

| Task | Command |
| --- | --- |
| See which version is installed | The first line of every installer run (also `--pull`), for example `claude-setup v1.2.0`, `claude-setup v1.2.0-3-gabc1234` (three commits past v1.2.0) or with `-dirty` (uncommitted changes); also `version` in `~/.claude/claude-setup/installed.json` |
| List the releases | `git fetch --tags`, then `git tag --list "v*" --sort=-v:refname` |
| Use a release | `git fetch --tags`, then `git checkout v1.2.0`; run the installer and restart Claude Code |
| Follow the newest state | `git switch main`, then `git pull`; run the installer and restart Claude Code |

The installer installs the `flow` plugin from the checked-out commit.

Sessions in any project tell you when the claude-setup checkout has a newer release: `claude-setup v1.3.0 is available (installed v1.2.0): /flow:update`, and for a new major version that the release asks you to act. The `flow` plugin checks the remote's release tags at most once a day, in the background, so a session start never waits for it; for a checkout that follows `main` it counts only releases on `main` and fetches its branches, without tags, to know them. `/flow:update` shows the release notes (or the commits between the two releases without a signed-in `gh` or `glab`), asks whether to install, then moves the checkout and runs the installer: a checkout on a release tag switches to the new tag, a checkout that follows `main` is fast-forwarded and keeps following it. Restart Claude Code afterwards. A checkout on another branch, with uncommitted changes or with commits the remote does not have gets no notice; update it with git. `FLOW_UPDATE_CHECK=off` turns the check off.

To publish a release, the maintainer tags a commit on `main` after its pull request is merged and creates the release with generated notes:

```bash
git switch main
git pull
git tag -a v1.2.0 -m "v1.2.0"
git push origin v1.2.0
gh release create v1.2.0 --generate-notes      # GitLab: glab release create v1.2.0
```

A team fork tags its own releases; its tags can differ from upstream's.

### Changing the setup

After changing anything in this repository: commit, run the installer, restart Claude Code. If the path to the repository, the team folder or the profile contains spaces, Claude Code reads copies of their `CLAUDE.md` files from `~/.claude/claude-setup/`, and only the installer refreshes those copies. To try plugin changes without installing: `claude --plugin-dir plugins/flow`. Tests: `node --test` (CI runs them on Windows, macOS and Linux).

### Removing the setup

1. Run `claude plugin marketplace remove claude-setup`; it also uninstalls the `flow` plugin. Uninstall the other plugins you no longer want under `/plugin`.
2. In `~/.claude/CLAUDE.md`, delete the lines from `<!-- claude-setup:begin -->` to `<!-- claude-setup:end -->`.
3. In `~/.claude/settings.json`, remove what the setup wrote: `~/.claude/claude-setup/installed.json` lists the permission entries, `autoMode`, plugins and profile keys of the last install, the team folder's `settings.json` names the team's keys, and the template also sets `statusLine` and `permissions.defaultMode`. If `~/.claude/backups/` still has a backup from before your first install, you can copy its `settings.json` back instead.
4. Delete `~/.claude/claude-setup/` and restart Claude Code.

### Fork for a team

A team that wants its own copy of the setup, for example on a company GitLab, runs a fork of this repository and keeps it in step with this one (upstream). A team that only shares settings and rules can use a team repository with `--team` instead (see [The team layer](#the-team-layer)).

1. Create an empty repository on the team's forge and push this repository into it:

   ```bash
   git clone <url of this repo> claude-setup && cd claude-setup
   git remote rename origin upstream
   git remote add origin <url of the team repository>
   git push -u origin main
   ```

2. Put the team's rules into `team/` (see [The team layer](#the-team-layer)) on a branch and merge them through a merge request. Leave every other file as upstream has it.
3. Team members clone the team repository and [set up their machines](#2-set-up-a-machine) with their own profiles.

To bring upstream changes into the fork, the maintainer merges them on a branch and opens a merge request:

```bash
git fetch upstream
git switch -c chore/sync-upstream origin/main
git merge upstream/main
git push -u origin chore/sync-upstream
```

Changes that are not specific to the team go into upstream first and reach the fork with the next sync.

### Troubleshooting

- **A hook seems inactive**: `/hooks` lists what is loaded, `/plugin` shows plugin errors, `claude --debug` logs every hook run. Did you restart Claude Code after the install?
- **A plugin is missing**: run the installer again; it installs missing plugins and prints the command for any it could not install.
- **machine.md looks wrong** (for example after installing Docker or WSL, or Docker was not running during the install): run the installer again; it detects the machine on every run.
- **`/flow:ship` does not find your forge CLI**: run `gh auth status` or `glab auth status --hostname <host>`; after signing in, run the installer again so `machine.md` lists it.
- **Tests report "Zero tests ran" or `0x800711C7` on Windows**: Smart App Control blocked a fresh DLL. Ask Claude to run them in WSL; it loads the `wsl` skill on its own (the skill is not in the `/` menu).
- **Auto mode keeps blocking a routine action**: add the destination under `/permissions` → Auto mode, or run `/auto-mode-setup`. The entry stays in this machine's `~/.claude/settings.json`; installs keep it and `--pull` leaves it out of your profile. Deploy targets and production hosts of one project belong in that project's `CLAUDE.md`.
- **The installer stops with "is not valid JSON"**: fix the named file (often a trailing comma after a hand edit) and run it again; nothing was changed.
