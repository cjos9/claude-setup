#!/usr/bin/env node
// Installs the claude-setup template, an optional team folder and profile, and the detected machine
// facts into ~/.claude. Usage: install.mjs [--profile <dir>] [--team <dir> | --no-team] [--pull] [--no-plugins]
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hasSetupImports, importLine, importTarget, unfilledPlaceholders, updateManagedBlock } from "./lib/claude-md.mjs";
import {
  detectMachine, forgesLine, machineEnvironmentLine, machineEnvironmentLines, missingToolMessage, onPath, renderMachineMd, toolsLine,
} from "./lib/machine.mjs";
import {
  ensureMarketplace, ensurePluginMarketplaces, installMissing, isInstalled, pluginIds, refreshPlugin, windowsCommandLine,
} from "./lib/plugins.mjs";
import {
  changedKeys, deepEqual, dropStaleListEntries, dropStaleProfileKeys, keepOwnAutoMode, layerSettings, managedLists,
  mergeIntoUser, pullToProfile, replacedValues, resolvePlaceholders, unresolvePlaceholders,
} from "./lib/settings.mjs";
import { setupVersion } from "./lib/version.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MARKETPLACE = "claude-setup";
const FLOW = `flow@${MARKETPLACE}`;
const KEEP_BACKUPS = 10;
const INSTALLED = "installed.json"; // the claude-setup version and checkout (read by the flow update notice), the profile and team folder, the profile's keys and values, the permission lists, autoMode and enabledPlugins the last install put into settings.json
// The template's permission lists and plugins as installs put them into settings.json before
// installed.json recorded them.
const UNRECORDED_PLUGINS = {
  "superpowers@claude-plugins-official": true, "context7@claude-plugins-official": true,
  "code-simplifier@claude-plugins-official": true, "claude-md-management@claude-plugins-official": true, [FLOW]: true,
};
const UNRECORDED_LISTS = {
  deny: [
    "Read(.env)", "Read(.env.local)", "Read(.env.*.local)", "Read(.env.production)", "Read(.env.development)",
    "Read(.env.staging)", "Read(.env.test)", "Read(*.pfx)", "Read(*.p12)", "Read(*.key)", "Read(id_rsa*)",
    "Read(id_ed25519*)", "Read(~/.ssh/id_*)", "Read(~/.claude/.credentials.json)", "Bash(git push --force *)",
    "Bash(git push -f *)",
  ],
};
// A machine that never ran the installer: the last install put nothing into settings.json, so every
// entry there is the user's own.
const NOTHING_INSTALLED = { profile: null, keys: [], values: {}, lists: {}, autoMode: {}, plugins: {} };

class UserError extends Error {}

function parseArgs(argv) {
  const args = { profile: null, team: null, noTeam: false, pull: false, plugins: true };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--profile" && argv[i + 1]) args.profile = argv[++i];
    else if (argv[i] === "--team" && argv[i + 1]) args.team = argv[++i];
    else if (argv[i] === "--no-team") args.noTeam = true;
    else if (argv[i] === "--pull") args.pull = true;
    else if (argv[i] === "--no-plugins") args.plugins = false;
    else return null;
  }
  return args.team && args.noTeam ? null : args;
}

// A relative --profile or --team path is looked up from the current directory, then from the repository.
function resolveDir(dir, cwd) {
  const fromCwd = path.resolve(cwd, dir);
  const fromRepo = path.resolve(REPO, dir);
  return !fs.existsSync(fromCwd) && fs.existsSync(fromRepo) ? fromRepo : fromCwd;
}

// Lenient: a missing or unreadable file counts as `fallback`. For Claude Code's own bookkeeping
// files and the installer's state, where starting over is safe.
function readJson(file, fallback = {}) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return fallback;
  }
}

// Strict: only a missing file counts as empty. A settings file that does not parse stops the
// install, because treating it as empty would overwrite the user's own keys.
function readSettings(file) {
  if (!fs.existsSync(file)) return {};
  try {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new UserError(`${file} is not valid JSON (${error.message}). Fix it, then run the installer again.`);
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

// The claude CLI is an .exe or a .cmd shim on Windows; the shell finds both. With a shell, Node wants
// one command string (arguments next to shell: true are deprecated).
function runClaude(args) {
  let result;
  if (process.platform === "win32") {
    const line = windowsCommandLine(["claude", ...args]);
    if (line === null) throw new UserError(`Cannot pass ${JSON.stringify(args)} to claude through cmd.exe: remove ", %, ! and trailing backslashes.`);
    result = spawnSync(line, { encoding: "utf8", shell: true, windowsHide: true });
  } else {
    result = spawnSync("claude", args, { encoding: "utf8", windowsHide: true });
  }
  return { ok: result.status === 0, stdout: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

function backup(claudeDir, log) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 19); // 20260925-074411.123: two runs in one second get two folders
  const backups = path.join(claudeDir, "backups");
  const target = path.join(backups, `claude-setup-${stamp}`);
  fs.mkdirSync(target, { recursive: true });
  for (const file of ["settings.json", "CLAUDE.md"]) {
    const source = path.join(claudeDir, file);
    if (fs.existsSync(source)) fs.copyFileSync(source, path.join(target, file));
  }
  const all = fs.readdirSync(backups).filter((name) => name.startsWith("claude-setup-")).sort();
  for (const old of all.slice(0, Math.max(0, all.length - KEEP_BACKUPS))) fs.rmSync(path.join(backups, old), { recursive: true, force: true });
  log(`Backup: ${target}`);
  return target;
}

function machineFacts(stateDir) {
  const override = process.env.CLAUDE_SETUP_MACHINE;
  const machine = override ? readJson(override, null) : detectMachine();
  if (!machine) throw new UserError(`CLAUDE_SETUP_MACHINE points to an unreadable file: ${override}`);
  writeJson(path.join(stateDir, "machine.json"), machine);
  fs.writeFileSync(path.join(stateDir, "machine.md"), renderMachineMd(machine));
  return machine;
}

// The team layer: the folder given with --team (null when none was given), else a fork's own team/.
const teamFolder = (team) => team ?? path.join(REPO, "team");

// The team layers over the template, and from then on both count as the base: what a profile adds
// on top of it is the profile's, the rest never goes into a profile.
function layers({ profile, team }, machine) {
  const teamDir = teamFolder(team);
  const vars = { REPO, TEAM: teamDir, PROFILE: profile };
  const template = resolvePlaceholders(readSettings(path.join(REPO, "template", "settings.json")), vars);
  const teamSettings = resolvePlaceholders(readSettings(path.join(teamDir, "settings.json")), vars);
  const profileSettings = profile ? resolvePlaceholders(readSettings(path.join(profile, "settings.json")), vars) : {};
  return { vars, template: layerSettings(template, teamSettings), profileSettings, machineLines: machine ? machineEnvironmentLines(machine) : [] };
}

// The permission lists the last install put into settings.json; null before the first install.
const previousLists = (installed) => (installed ? installed.lists ?? UNRECORDED_LISTS : null);
const previousPlugins = (installed) => (installed ? installed.plugins ?? UNRECORDED_PLUGINS : {});

// settings.json only reflects the profile and the team folder installed on this machine, so --pull
// writes into that profile, with that team as part of the base. Installs from before installed.json
// existed are known from config.json.
function pull({ claudeDir, stateDir, profile, team, config, log }) {
  if (!profile) throw new UserError("--pull needs a profile: run the installer with --profile <dir> first");
  const installed = readJson(path.join(stateDir, INSTALLED), null);
  const installedProfile = installed ? installed.profile : config.profile ?? null;
  if (installedProfile !== profile) {
    throw new UserError(`--pull writes into the profile installed on this machine (${installedProfile ?? "none"}). Run the installer with --profile ${profile} first.`);
  }
  const installedTeam = installed ? installed.team ?? null : config.team ?? null;
  if (installedTeam !== team) {
    throw new UserError(`--pull works with the team folder installed on this machine (${installedTeam ?? "none"}). Run the installer with ${team ? `--team ${team}` : "--no-team"} first.`);
  }
  const machine = readJson(path.join(stateDir, "machine.json"), null);
  const { vars, template, profileSettings, machineLines } = layers({ profile, team }, machine);
  const managed = layerSettings(template, profileSettings, machineLines);
  const user = dropStaleListEntries(readSettings(path.join(claudeDir, "settings.json")), previousLists(installed), managed);
  const installedKeys = Array.isArray(installed?.keys) ? installed.keys : [];
  const next = pullToProfile(user, template, profileSettings, machineLines, installedKeys, previousPlugins(installed));
  if (deepEqual(next, profileSettings)) {
    log("Profile settings already match ~/.claude/settings.json");
    return;
  }
  writeJson(path.join(profile, "settings.json"), unresolvePlaceholders(next, vars));
  log(`Updated ${path.join(profile, "settings.json")}: ${changedKeys(profileSettings, next).join(", ")}. Review it with git diff.`);
}

function plugins({ claudeDir, managed, log }) {
  const known = readJson(path.join(claudeDir, "plugins", "known_marketplaces.json"), null);
  const marketplace = ensureMarketplace({ run: runClaude, known, name: MARKETPLACE, dir: REPO });
  if (marketplace !== "current") log(`Marketplace ${MARKETPLACE} ${marketplace} at ${REPO}`);
  const { added, unknown, pending } = ensurePluginMarketplaces({ run: runClaude, known, ids: pluginIds(managed), declared: managed.extraKnownMarketplaces });
  for (const name of added) log(`Marketplace ${name} added`);
  for (const name of pending) log(`Marketplace ${name} is declared in extraKnownMarketplaces but not added yet: Claude Code adds it and installs its enabled plugins when a session starts. If this line shows up again after a session, /plugin in Claude Code shows why it could not add it.`);
  for (const name of unknown) console.warn(`warning: plugins from marketplace ${name} need it registered first: claude plugin marketplace add <source of ${name}>`);
  const flowWasInstalled = isInstalled(runClaude(["plugin", "list"]).stdout, FLOW);
  const { installed, failed } = installMissing({ run: runClaude, ids: pluginIds(managed), pending });
  for (const id of installed) log(`Installed plugin ${id}`);
  for (const id of failed) console.warn(`warning: could not install plugin ${id}; install it with: claude plugin install ${id}`);
  if (!flowWasInstalled) return;
  const readSha = () => {
    const entry = readJson(path.join(claudeDir, "plugins", "installed_plugins.json"), null)?.plugins?.[FLOW]?.[0];
    return entry?.gitCommitSha?.slice(0, 7) ?? null;
  };
  const { before, after } = refreshPlugin({ run: runClaude, readSha, id: FLOW, marketplace: MARKETPLACE });
  log(before && before === after ? `flow plugin already current (${after})` : `flow plugin updated (${before} -> ${after}); restart running Claude Code sessions`);
}

function claudeMd({ home, claudeDir, stateDir, profile, team, log }) {
  const teamMd = path.join(teamFolder(team), "CLAUDE.md");
  const files = [
    importTarget(path.join(REPO, "template", "CLAUDE.md"), stateDir, "template.md"),
    fs.existsSync(teamMd) ? importTarget(teamMd, stateDir, "team.md") : null,
    profile && fs.existsSync(path.join(profile, "CLAUDE.md")) ? importTarget(path.join(profile, "CLAUDE.md"), stateDir, "profile.md") : null,
    path.join(stateDir, "machine.md"),
  ].filter(Boolean);
  const file = path.join(claudeDir, "CLAUDE.md");
  const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const next = updateManagedBlock(current, files.map((f) => importLine(f, home)));
  if (next === current) return log("CLAUDE.md already up to date");
  fs.writeFileSync(file, next);
  log("CLAUDE.md imports updated");
}

// Warns about placeholder lines of the example profile that the profile's CLAUDE.md still holds.
// Best effort: a file it cannot read skips the check.
function checkProfileClaudeMd(profile) {
  const file = profile && path.join(profile, "CLAUDE.md");
  let lines;
  try {
    const example = fs.readFileSync(path.join(REPO, "profiles", "example", "CLAUDE.md"), "utf8");
    lines = unfilledPlaceholders(fs.readFileSync(file, "utf8"), example);
  } catch {
    return;
  }
  if (lines.length === 0) return;
  const list = lines.map((line) => `  ${line}`).join("\n");
  console.warn(`warning: ${file} still has placeholders of the example; fill them in and run the installer again:\n${list}`);
}

function profileSetup({ profile, stateDir, log }) {
  const script = profile && path.join(profile, "setup.mjs");
  if (!script || !fs.existsSync(script)) return;
  const result = spawnSync(process.execPath, [script, path.join(stateDir, "machine.json")], { cwd: profile, stdio: "inherit" });
  if (result.status === 0) log("Profile setup.mjs done");
  else console.warn(`warning: profile setup.mjs failed (exit ${result.status})`);
}

export function main(argv, { home = os.homedir(), cwd = process.cwd(), log = console.log } = {}) {
  const args = parseArgs(argv);
  if (!args) {
    console.error("usage: install.mjs [--profile <dir>] [--team <dir> | --no-team] [--pull] [--no-plugins]");
    return 2;
  }
  try {
    for (const tool of ["git", ...(args.plugins ? ["claude"] : [])]) {
      if (!onPath(tool)) throw new UserError(missingToolMessage(tool));
    }
    const version = setupVersion(REPO);
    log(`claude-setup ${version ?? "(version unknown)"}`);
    const claudeDir = path.join(home, ".claude");
    const stateDir = path.join(claudeDir, "claude-setup");
    const configFile = path.join(stateDir, "config.json");
    const config = readJson(configFile);
    // Every install writes its imports into CLAUDE.md as its last step, so an install that stopped
    // early still leaves a first install behind.
    const claudeMdFile = path.join(claudeDir, "CLAUDE.md");
    const firstInstall = !(fs.existsSync(claudeMdFile) && hasSetupImports(fs.readFileSync(claudeMdFile, "utf8")));
    const profile = args.profile ? resolveDir(args.profile, cwd) : config.profile ?? null;
    if (profile && !fs.existsSync(profile)) throw new UserError(`The profile ${profile} does not exist. Pass --profile <dir> again.`);
    const team = args.noTeam ? null : args.team ? resolveDir(args.team, cwd) : config.team ?? null;
    if (team && !fs.existsSync(team)) throw new UserError(`The team folder ${team} does not exist. Pass --team <dir> again, or --no-team to install without it.`);
    if (!team && !args.noTeam && process.env.CLAUDE_SETUP_TEAM) {
      throw new UserError(`CLAUDE_SETUP_TEAM is not read any more. Pass the team folder once with --team ${process.env.CLAUDE_SETUP_TEAM}; the installer remembers it.`);
    }
    if (args.pull) {
      pull({ claudeDir, stateDir, profile, team, config, log });
      return 0;
    }
    if (profile !== (config.profile ?? null) || team !== (config.team ?? null)) writeJson(configFile, { ...config, profile, team });

    // Read every settings file before changing anything, so a file that does not parse stops the
    // install before plugins or settings are touched.
    const settingsFile = path.join(claudeDir, "settings.json");
    const user = readSettings(settingsFile);
    layers({ profile, team }, null);

    const backupDir = backup(claudeDir, log);
    const machine = machineFacts(stateDir);
    const { template, profileSettings, machineLines } = layers({ profile, team }, machine);
    log(`Machine: ${machineEnvironmentLine(machine)}`);
    log(toolsLine(machine));
    log(forgesLine(machine));
    const managed = layerSettings(template, profileSettings, machineLines);
    if (args.plugins) plugins({ claudeDir, managed, log });

    const previous = readJson(path.join(stateDir, INSTALLED), null) ?? (firstInstall ? NOTHING_INSTALLED : null);
    const current = dropStaleListEntries(dropStaleProfileKeys(user, previous, managed), previousLists(previous), managed);
    const next = mergeIntoUser(current, keepOwnAutoMode(user, managed, previous));
    const replaced = firstInstall ? replacedValues(user, next) : [];
    if (replaced.length > 0) log(`Replaced your values: ${replaced.join(", ")}. The previous settings.json is in ${backupDir}.`);
    const changed = changedKeys(user, next);
    if (changed.length === 0) log("settings.json already up to date");
    else {
      writeJson(settingsFile, next);
      log(`settings.json updated: ${changed.join(", ")}`);
    }
    writeJson(path.join(stateDir, INSTALLED), { version, repo: REPO, profile, team, keys: Object.keys(profileSettings), values: profileSettings, lists: managedLists(managed), autoMode: managed.autoMode ?? {}, plugins: managed.enabledPlugins ?? {} });
    claudeMd({ home, claudeDir, stateDir, profile, team, log });
    checkProfileClaudeMd(profile);
    profileSetup({ profile, stateDir, log });
    return 0;
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    console.error(error.message);
    return 1;
  }
}

// Real paths on both sides: Node loads a script started through a symlinked folder from its real path.
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
