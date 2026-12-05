// Generated from specs/cli/hook-install.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Ownership-safe multi-host agent hook installation, drift check, and uninstall for Claude Code (.claude/settings.json), Codex (.codex/hooks.json), and Antigravity (.agents/hooks.json), preserving all foreign user hooks.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { HOOK_HOST_TIMEOUT_SECONDS, type HookEvent, type HookHost, isOwnLionHookCommand } from "./hook-kernel.ts";

export interface HookCommandEntry {
  readonly command: string;
  readonly timeout?: number | undefined;
  readonly type: "command";
}

export interface HookMatcherGroup {
  readonly hooks: readonly HookCommandEntry[];
  readonly matcher?: string | undefined;
}

export interface HostHookDriftReport {
  readonly configPath: string;
  readonly driftedEvents: readonly string[];
  readonly exists: boolean;
  readonly host: HookHost;
  readonly inSync: boolean;
  readonly missingEvents: readonly string[];
  readonly preservedForeignHooks: number;
}

export interface InstallHooksOptions {
  readonly commandPrefix?: string;
  readonly cwd: string;
  readonly dryRun?: boolean;
  readonly hosts?: readonly HookHost[];
}

export interface InstallHooksHostResult {
  readonly changed: boolean;
  readonly configPath: string;
  readonly host: HookHost;
  readonly preservedForeignHooks: number;
  readonly written: boolean;
}

export interface InstallHooksResult {
  readonly commandPrefix: string;
  readonly dryRun: boolean;
  readonly results: readonly InstallHooksHostResult[];
}

export const ALL_HOOK_HOSTS: readonly HookHost[] = ["claude", "codex", "antigravity"];

const HOST_CONFIG_RELATIVE_PATH_TABLE: Readonly<Record<string, string>> = {
  "claude": ".claude/settings.json",
  "codex": ".codex/hooks.json",
};

/** Returns the canonical repository-relative hook config path for a given agent host. */
export const hostConfigRelativePath = (host: HookHost): string =>
  HOST_CONFIG_RELATIVE_PATH_TABLE[host] ?? ".agents/hooks.json";

/** Resolves the Lion hook CLI invocation prefix: local monorepo dist binary when present, else `lion`. */
export const resolveDefaultCommandPrefix = (cwd: string): string => {
  const localCliPkg = join(resolve(cwd), "packages", "cli", "package.json");
  if (existsSync(localCliPkg)) {
    return "bun packages/cli/dist/bin.mjs";
  }
  return "lion";
};

/** Returns the ordered list of lifecycle hook events installed for the given host. */
export const managedEventsForHost = (host: HookHost): readonly HookEvent[] =>
  host === "antigravity" ? ["SessionStart", "PreInvocation", "PreToolUse", "PostToolUse", "Stop", "SubagentStop"] : ["SessionStart", "PreToolUse", "PostToolUse", "Stop", "SubagentStop"];

/** Builds the canonical Lion-owned hook matcher groups keyed by lifecycle event for a target host. */
export const buildDesiredHostHooks = (host: HookHost, commandPrefix: string): Record<string, readonly HookMatcherGroup[]> => {
  const out = {  } as Record<string, readonly HookMatcherGroup[]>;
  const events = managedEventsForHost(host);
  for (const ev of events) {
    {
      const cmd = `${commandPrefix} hook --host ${host} ${ev}`;
      const entry = { "command": cmd, "timeout": HOOK_HOST_TIMEOUT_SECONDS, "type": ("command" as "command") };
      const isTool = (ev === "PreToolUse") || (ev === "PostToolUse");
      const group = isTool ? { "hooks": [entry], "matcher": "Write|Edit" } : { "hooks": [entry] };
      out[ev] = [group];
    }
  }
  return out;
};

const stripOwnHookEntriesFromGroups = (rawGroups: unknown): { readonly foreignCount: number; readonly groups: Record<string, unknown>[] } => {
  const kept = [] as Record<string, unknown>[];
  let foreignCount = 0;
  if (!(Array.isArray(rawGroups))) {
    return { "foreignCount": 0, "groups": kept };
  }
  for (const rawGroup of rawGroups) {
    {
      if (((typeof rawGroup) !== "object") || (rawGroup === null)) {
        continue;
      }
      const grp = rawGroup as Record<string, unknown>;
      const rawHooks = grp.hooks;
      if (!(Array.isArray(rawHooks))) {
        kept.push(grp);
        continue;
      }
      const keptHooks = [] as unknown[];
      for (const rawEntry of rawHooks) {
        {
          const cmd = ((typeof rawEntry) === "object") && (rawEntry !== null) && ((typeof ((rawEntry as Record<string, unknown>)).command) === "string") ? (((rawEntry as Record<string, unknown>)).command as string) : "";
          if ((cmd.length > 0) && isOwnLionHookCommand(cmd)) {
            continue;
          }
          foreignCount += 1;
          keptHooks.push(rawEntry);
        }
      }
      if (keptHooks.length > 0) {
        kept.push({ ...(grp), "hooks": keptHooks });
      }
    }
  }
  return { foreignCount, "groups": kept };
};

/** Ownership-safely merges Lion hooks into an existing host settings object: replaces only Lion-owned entries (`isOwnLionHookCommand`) while preserving all foreign hooks and unrelated settings keys. */
export const mergeHostHookSettings = (existing: Record<string, unknown>, host: HookHost, commandPrefix: string): { readonly merged: Record<string, unknown>; readonly preservedForeignHooks: number } => {
  const desired = buildDesiredHostHooks(host, commandPrefix);
  const rawHooksObj = existing.hooks;
  const existingHooks = ((typeof rawHooksObj) === "object") && (rawHooksObj !== null) && !(Array.isArray(rawHooksObj)) ? (rawHooksObj as Record<string, unknown>) : {  };
  const allEventNames = [] as string[];
  for (const k of Object.keys(existingHooks)) {
    if (!(allEventNames.includes(k))) {
      allEventNames.push(k);
    }
  }
  for (const k of Object.keys(desired)) {
    if (!(allEventNames.includes(k))) {
      allEventNames.push(k);
    }
  }
  const nextHooks = {  } as Record<string, unknown>;
  let preservedForeignHooks = 0;
  for (const ev of allEventNames) {
    {
      const stripped = stripOwnHookEntriesFromGroups(existingHooks[ev]);
      preservedForeignHooks += stripped.foreignCount;
      const ownGroups = desired[ev] ?? [];
      const combined = [...(stripped.groups), ...(ownGroups)];
      if (combined.length > 0) {
        nextHooks[ev] = combined;
      }
    }
  }
  const merged = { ...(existing), "hooks": nextHooks };
  return { merged, preservedForeignHooks };
};

/** Removes ONLY Lion-owned hook entries (`isOwnLionHookCommand`) from a host settings object while preserving all foreign hooks and unrelated settings keys. */
export const uninstallHostHookSettings = (existing: Record<string, unknown>): { readonly cleaned: Record<string, unknown>; readonly preservedForeignHooks: number } => {
  const rawHooksObj = existing.hooks;
  if (((typeof rawHooksObj) !== "object") || (rawHooksObj === null) || Array.isArray(rawHooksObj)) {
    return { "cleaned": existing, "preservedForeignHooks": 0 };
  }
  const existingHooks = rawHooksObj as Record<string, unknown>;
  const nextHooks = {  } as Record<string, unknown>;
  let preservedForeignHooks = 0;
  for (const ev of Object.keys(existingHooks)) {
    {
      const stripped = stripOwnHookEntriesFromGroups(existingHooks[ev]);
      preservedForeignHooks += stripped.foreignCount;
      if (stripped.groups.length > 0) {
        nextHooks[ev] = stripped.groups;
      }
    }
  }
  const cleaned = { ...(existing), "hooks": nextHooks };
  return { cleaned, preservedForeignHooks };
};

const readSettingsObject = (filePath: string): { readonly exists: boolean; readonly raw: string; readonly value: Record<string, unknown> } => {
  if (!(existsSync(filePath))) {
    return { "exists": false, "raw": "", "value": {  } };
  }
  const raw = readFileSync(filePath, "utf8");
  const parsed = JSON.parse(raw);
  const value = ((typeof parsed) === "object") && (parsed !== null) && !(Array.isArray(parsed)) ? (parsed as Record<string, unknown>) : {  };
  return { "exists": true, raw, value };
};

/** Installs Lion's composable multi-host hooks into Claude Code (.claude/settings.json), Codex (.codex/hooks.json), and/or Antigravity (.agents/hooks.json) with ownership-safe merging. */
export const installHooks = (options: InstallHooksOptions): InstallHooksResult => {
  const cwd = resolve(options.cwd);
  const hosts = options.hosts ?? ALL_HOOK_HOSTS;
  const dryRun = options.dryRun === true;
  const prefix = options.commandPrefix ?? resolveDefaultCommandPrefix(cwd);
  const results = [] as InstallHooksHostResult[];
  for (const host of hosts) {
    {
      const rel = hostConfigRelativePath(host);
      const abs = join(cwd, rel);
      const loaded = readSettingsObject(abs);
      const res = mergeHostHookSettings(loaded.value, host, prefix);
      const nextJson = `${JSON.stringify(res.merged, null, 2)}\n`;
      const changed = !(loaded.exists) || (loaded.raw !== nextJson);
      if (changed && !(dryRun)) {
        mkdirSync(dirname(abs), { "recursive": true });
        writeFileSync(abs, nextJson, "utf8");
      }
      results.push({ changed, "configPath": rel, host, "preservedForeignHooks": res.preservedForeignHooks, "written": (changed && !(dryRun)) });
    }
  }
  return { "commandPrefix": prefix, dryRun, results };
};

/** Checks Claude Code, Codex, and/or Antigravity hook configurations for missing or drifted Lion hook entries without modifying disk. */
export const checkHooks = (options: Omit<InstallHooksOptions, "dryRun">): { readonly inSync: boolean; readonly reports: readonly HostHookDriftReport[] } => {
  const cwd = resolve(options.cwd);
  const hosts = options.hosts ?? ALL_HOOK_HOSTS;
  const prefix = options.commandPrefix ?? resolveDefaultCommandPrefix(cwd);
  const reports = [] as HostHookDriftReport[];
  let allInSync = true;
  for (const host of hosts) {
    {
      const rel = hostConfigRelativePath(host);
      const abs = join(cwd, rel);
      const loaded = readSettingsObject(abs);
      const mergedRes = mergeHostHookSettings(loaded.value, host, prefix);
      const expectedEvents = managedEventsForHost(host);
      const actualHooks = ((typeof loaded.value.hooks) === "object") && (loaded.value.hooks !== null) ? (loaded.value.hooks as Record<string, unknown>) : {  };
      const expectedHooks = mergedRes.merged.hooks as Record<string, unknown>;
      const missingEvents = [] as string[];
      const driftedEvents = [] as string[];
      for (const ev of expectedEvents) {
        {
          const cur = actualHooks[ev];
          const exp = expectedHooks[ev];
          if ((cur) === undefined) {
            missingEvents.push(ev);
          } else if (JSON.stringify(cur) !== JSON.stringify(exp)) {
            driftedEvents.push(ev);
          }
        }
      }
      const inSync = loaded.exists && (missingEvents.length === 0) && (driftedEvents.length === 0);
      if (!(inSync)) {
        allInSync = false;
      }
      reports.push({ "configPath": rel, driftedEvents, "exists": loaded.exists, host, inSync, missingEvents, "preservedForeignHooks": mergedRes.preservedForeignHooks });
    }
  }
  return { "inSync": allInSync, reports };
};

/** Removes ONLY Lion-owned hooks from Claude Code, Codex, and/or Antigravity configs, leaving all foreign user hooks untouched. */
export const uninstallHooks = (options: Omit<InstallHooksOptions, "commandPrefix">): { readonly dryRun: boolean; readonly results: readonly InstallHooksHostResult[] } => {
  const cwd = resolve(options.cwd);
  const hosts = options.hosts ?? ALL_HOOK_HOSTS;
  const dryRun = options.dryRun === true;
  const results = [] as InstallHooksHostResult[];
  for (const host of hosts) {
    {
      const rel = hostConfigRelativePath(host);
      const abs = join(cwd, rel);
      const loaded = readSettingsObject(abs);
      if (!(loaded.exists)) {
        results.push({ "changed": false, "configPath": rel, host, "preservedForeignHooks": 0, "written": false });
        continue;
      }
      const res = uninstallHostHookSettings(loaded.value);
      const nextJson = `${JSON.stringify(res.cleaned, null, 2)}\n`;
      const changed = loaded.raw !== nextJson;
      if (changed && !(dryRun)) {
        writeFileSync(abs, nextJson, "utf8");
      }
      results.push({ changed, "configPath": rel, host, "preservedForeignHooks": res.preservedForeignHooks, "written": (changed && !(dryRun)) });
    }
  }
  return { dryRun, results };
};
