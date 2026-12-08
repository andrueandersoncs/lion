// Generated from specs/cli/hook-install.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Ownership-safe multi-host agent hook installation, drift check, and uninstall for Claude Code (.claude/settings.json), Codex (.codex/hooks.json), and Antigravity (.agents/hooks.json using Antigravity's named-hook schema and tool matchers), preserving all foreign user hooks.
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

export const ANTIGRAVITY_LION_HOOK_NAME: string = "lion";

export const MONOREPO_WORKTREE_HOOK_PREFIX: string = "sh -c 'if [ -f packages/cli/dist/hook.mjs ]; then exec bun packages/cli/dist/hook.mjs \"$@\"; fi; unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR; R=$(git rev-parse --show-toplevel 2>/dev/null || pwd); G=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true); B=\"$R/packages/cli/dist/hook.mjs\"; [ -f \"$B\" ] || B=\"${G%/.git}/packages/cli/dist/hook.mjs\"; [ -f \"$B\" ] || B=\"$R/packages/cli/dist/bin.mjs\"; [ -f \"$B\" ] || B=\"${G%/.git}/packages/cli/dist/bin.mjs\"; if [ -f \"$B\" ]; then exec bun \"$B\" \"$@\"; fi; exec lion \"$@\"' --";

export const ANTIGRAVITY_PRETOOL_MATCHER: string = "edit_file|write_file|replace_file_content|multi_replace_file_content";

export const ANTIGRAVITY_POSTTOOL_MATCHER: string = "edit_file|write_file|replace_file_content|multi_replace_file_content";

const HOST_CONFIG_RELATIVE_PATH_TABLE: Readonly<Record<string, string>> = {
  "claude": ".claude/settings.json",
  "codex": ".codex/hooks.json",
};

/** Returns the canonical repository-relative hook config path for a given agent host. */
export const hostConfigRelativePath = (host: HookHost): string =>
  HOST_CONFIG_RELATIVE_PATH_TABLE[host] ?? ".agents/hooks.json";

/** Resolves the Lion hook CLI invocation prefix: worktree-safe monorepo dist binary resolver when packages/cli/package.json exists, else `lion`. */
export const resolveDefaultCommandPrefix = (cwd: string): string => {
  const localCliPkg = join(resolve(cwd), "packages", "cli", "package.json");
  if (existsSync(localCliPkg)) {
    return MONOREPO_WORKTREE_HOOK_PREFIX;
  }
  return "lion";
};

/** Returns the ordered list of lifecycle hook events installed for the given host. */
export const managedEventsForHost = (host: HookHost): readonly HookEvent[] =>
  host === "antigravity" ? ["SessionStart", "PreInvocation", "PreToolUse", "PostToolUse", "Stop"] : ["SessionStart", "PreToolUse", "PostToolUse", "Stop", "SubagentStop"];

/** Builds the canonical Lion-owned hook entries keyed by lifecycle event for a target host (flat handler arrays for Antigravity non-tool events, grouped matcher objects for tool events and Claude/Codex). */
export const buildDesiredHostHooks = (host: HookHost, commandPrefix: string): Record<string, readonly unknown[]> => {
  const out = {  } as Record<string, readonly unknown[]>;
  const events = managedEventsForHost(host);
  for (const ev of events) {
    {
      const cmd = `${commandPrefix} hook --host ${host} ${ev}`;
      const entry = { "command": cmd, "timeout": HOOK_HOST_TIMEOUT_SECONDS, "type": ("command" as "command") };
      const isPreTool = ev === "PreToolUse";
      const isPostTool = ev === "PostToolUse";
      const isTool = isPreTool || isPostTool;
      if (host === "antigravity") {
        if (isTool) {
          out[ev] = [{ "hooks": [entry], "matcher": (isPreTool ? ANTIGRAVITY_PRETOOL_MATCHER : ANTIGRAVITY_POSTTOOL_MATCHER) }];
        } else {
          out[ev] = [entry];
        }
      } else {
        const group = isPreTool ? { "hooks": [entry], "matcher": "Write|Edit" } : (isPostTool ? { "hooks": [entry], "matcher": "Write|Edit" } : { "hooks": [entry] });
        out[ev] = [group];
      }
    }
  }
  return out;
};

const stripOwnHookEntriesFromList = (rawItems: unknown): { readonly foreignCount: number; readonly items: Record<string, unknown>[] } => {
  const kept = [] as Record<string, unknown>[];
  let foreignCount = 0;
  if (!(Array.isArray(rawItems))) {
    return { "foreignCount": 0, "items": kept };
  }
  for (const rawItem of rawItems) {
    {
      if (((typeof rawItem) !== "object") || (rawItem === null)) {
        continue;
      }
      const obj = rawItem as Record<string, unknown>;
      const rawHooks = obj.hooks;
      if (Array.isArray(rawHooks)) {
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
          kept.push({ ...(obj), "hooks": keptHooks });
        }
        continue;
      }
      const flatCmd = (typeof obj.command) === "string" ? (obj.command as string) : "";
      if ((flatCmd.length > 0) && isOwnLionHookCommand(flatCmd)) {
        continue;
      }
      foreignCount += 1;
      kept.push(obj);
    }
  }
  return { foreignCount, "items": kept };
};

const stripOwnFromEventMap = (eventMap: Record<string, unknown>): { readonly cleaned: Record<string, unknown>; readonly foreignCount: number; readonly hasRemaining: boolean } => {
  const next = {  } as Record<string, unknown>;
  let foreignCount = 0;
  let hasRemaining = false;
  for (const ev of Object.keys(eventMap)) {
    {
      const val = eventMap[ev];
      if (!(Array.isArray(val))) {
        next[ev] = val;
        hasRemaining = true;
        continue;
      }
      const stripped = stripOwnHookEntriesFromList(val);
      foreignCount += stripped.foreignCount;
      if (stripped.items.length > 0) {
        next[ev] = stripped.items;
        hasRemaining = true;
      }
    }
  }
  return { "cleaned": next, foreignCount, hasRemaining };
};

/** Ownership-safely merges Lion hooks into an existing host settings object: writes Antigravity's named `lion` hook schema for antigravity (migrating legacy `hooks` Lion entries cleanly) and `hooks` map for claude/codex while preserving all foreign hooks and unrelated settings keys. */
export const mergeHostHookSettings = (existing: Record<string, unknown>, host: HookHost, commandPrefix: string): { readonly merged: Record<string, unknown>; readonly preservedForeignHooks: number } => {
  const desired = buildDesiredHostHooks(host, commandPrefix);
  if (host === "antigravity") {
    const merged = {  } as Record<string, unknown>;
    let preservedForeignHooks = 0;
    for (const topKey of Object.keys(existing)) {
      {
        if (topKey === ANTIGRAVITY_LION_HOOK_NAME) {
          continue;
        }
        const val = existing[topKey];
        if (((typeof val) === "object") && (val !== null) && !(Array.isArray(val))) {
          const res = stripOwnFromEventMap((val as Record<string, unknown>));
          preservedForeignHooks += res.foreignCount;
          if (res.hasRemaining) {
            merged[topKey] = res.cleaned;
          }
          continue;
        }
        merged[topKey] = val;
      }
    }
    const existingLion = existing[ANTIGRAVITY_LION_HOOK_NAME];
    if (((typeof existingLion) === "object") && (existingLion !== null) && !(Array.isArray(existingLion))) {
      const lionRes = stripOwnFromEventMap((existingLion as Record<string, unknown>));
      preservedForeignHooks += lionRes.foreignCount;
      const nextLion = {  } as Record<string, unknown>;
      for (const k of Object.keys(lionRes.cleaned)) {
        nextLion[k] = lionRes.cleaned[k];
      }
      for (const ev of Object.keys(desired)) {
        {
          const prevEv = nextLion[ev];
          const prevArr = Array.isArray(prevEv) ? prevEv : [];
          nextLion[ev] = [...(prevArr), ...((desired[ev] ?? []))];
        }
      }
      merged[ANTIGRAVITY_LION_HOOK_NAME] = nextLion;
    } else {
      merged[ANTIGRAVITY_LION_HOOK_NAME] = desired;
    }
    return { merged, preservedForeignHooks };
  }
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
      const stripped = stripOwnHookEntriesFromList(existingHooks[ev]);
      preservedForeignHooks += stripped.foreignCount;
      const ownGroups = desired[ev] ?? [];
      const combined = [...(stripped.items), ...(ownGroups)];
      if (combined.length > 0) {
        nextHooks[ev] = combined;
      }
    }
  }
  const merged = { ...(existing), "hooks": nextHooks };
  return { merged, preservedForeignHooks };
};

/** Removes ONLY Lion-owned hook entries (`isOwnLionHookCommand`) from a host settings object (both Claude/Codex `hooks` and Antigravity named hook blocks) while preserving all foreign hooks and unrelated settings keys. */
export const uninstallHostHookSettings = (existing: Record<string, unknown>, host: HookHost | undefined = undefined): { readonly cleaned: Record<string, unknown>; readonly preservedForeignHooks: number } => {
  if ((host === "antigravity") || ((host === undefined) && !(((existing[ANTIGRAVITY_LION_HOOK_NAME]) === undefined)))) {
    const cleaned = {  } as Record<string, unknown>;
    let preservedForeignHooks = 0;
    for (const topKey of Object.keys(existing)) {
      {
        const val = existing[topKey];
        if (((typeof val) === "object") && (val !== null) && !(Array.isArray(val))) {
          const res = stripOwnFromEventMap((val as Record<string, unknown>));
          preservedForeignHooks += res.foreignCount;
          if (res.hasRemaining) {
            cleaned[topKey] = res.cleaned;
          }
          continue;
        }
        cleaned[topKey] = val;
      }
    }
    return { cleaned, preservedForeignHooks };
  }
  const rawHooksObj = existing.hooks;
  if (((typeof rawHooksObj) !== "object") || (rawHooksObj === null) || Array.isArray(rawHooksObj)) {
    return { "cleaned": existing, "preservedForeignHooks": 0 };
  }
  const existingHooks = rawHooksObj as Record<string, unknown>;
  const nextHooks = {  } as Record<string, unknown>;
  let preservedForeignHooks = 0;
  for (const ev of Object.keys(existingHooks)) {
    {
      const stripped = stripOwnHookEntriesFromList(existingHooks[ev]);
      preservedForeignHooks += stripped.foreignCount;
      if (stripped.items.length > 0) {
        nextHooks[ev] = stripped.items;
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
      const containerKey = host === "antigravity" ? ANTIGRAVITY_LION_HOOK_NAME : "hooks";
      const rawActual = loaded.value[containerKey];
      const actualHooks = ((typeof rawActual) === "object") && (rawActual !== null) && !(Array.isArray(rawActual)) ? (rawActual as Record<string, unknown>) : {  };
      const expectedHooks = mergedRes.merged[containerKey] as Record<string, unknown>;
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
      if ((host === "antigravity") && !(((loaded.value.hooks) === undefined))) {
        driftedEvents.push("legacy:hooks");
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
      const res = uninstallHostHookSettings(loaded.value, host);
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
