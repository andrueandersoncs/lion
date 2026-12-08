// Generated from specs/metrics/ops-app-loader.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Single source of truth for loading and composing sharded Lion Mission Control UI modules (`packages/metrics/ops/app.lion.json` + sorted `packages/metrics/ops/tabs/*.lion.json`) for runtime evaluation and AST policy scanners.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export interface OpsAppSourceShard {
  readonly bytes: number;
  readonly path: string;
  readonly text: string;
}

export interface OpsAppSourceBundle {
  readonly combinedText: string;
  readonly files: readonly OpsAppSourceShard[];
  readonly totalBytes: number;
}

export const OPS_APP_ROOT_REL: string = "packages/metrics/ops/app.lion.json";

export const OPS_APP_TABS_DIR_REL: string = "packages/metrics/ops/tabs";

const CACHED_LION_PROGRAMS: Map<string, { readonly sig: string; readonly value: readonly unknown[] }> = new Map();

/** Lists `packages/metrics/ops/app.lion.json` followed by deterministically sorted `packages/metrics/ops/tabs/*.lion.json` shards. */
export const listOpsAppSourceFiles = (repoRoot: string): readonly string[] => {
  const out = [OPS_APP_ROOT_REL] as string[];
  const tabsDir = join(repoRoot, OPS_APP_TABS_DIR_REL);
  if (existsSync(tabsDir)) {
    {
      const tabNames = ((readdirSync(tabsDir)).filter(((f) => f.endsWith(".lion.json")))).sort();
      for (const name of tabNames) {
        out.push(`${OPS_APP_TABS_DIR_REL}/${name}`);
      }
    }
  }
  return out;
};

/** Reads Mission Control's root shell and all tab shards into a combined UTF-8 bundle with exact per-file byte counts. */
export const readOpsAppSourceBundle = (repoRoot: string): OpsAppSourceBundle => {
  const relFiles = listOpsAppSourceFiles(repoRoot);
  const files = [] as OpsAppSourceShard[];
  let totalBytes = 0;
  for (const rel of relFiles) {
    {
      const abs = join(repoRoot, rel);
      if (existsSync(abs)) {
        {
          const text = readFileSync(abs, "utf8");
          const bytes = Buffer.byteLength(text, "utf8");
          totalBytes += bytes;
          files.push({ bytes, "path": rel, text });
        }
      }
    }
  }
  return { "combinedText": (files.map(((f) => f.text))).join("\n"), files, totalBytes };
};

/** Loads and composes `packages/metrics/ops/app.lion.json` with all `packages/metrics/ops/tabs/*.lion.json` shard forms spliced cleanly before the final expression. */
export const loadOpsAppProgram = (repoRoot: string): readonly unknown[] => {
  const relFiles = listOpsAppSourceFiles(repoRoot);
  const sigParts = [] as string[];
  for (const rel of relFiles) {
    {
      const abs = join(repoRoot, rel);
      if (existsSync(abs)) {
        {
          const st = statSync(abs);
          sigParts.push(`${rel}:${st.mtimeMs}:${st.size}`);
        }
      }
    }
  }
  const sig = sigParts.join("|");
  const cached = CACHED_LION_PROGRAMS.get(repoRoot);
  if ((cached !== undefined) && (cached.sig === sig)) {
    return cached.value;
  }
  const rootPath = join(repoRoot, OPS_APP_ROOT_REL);
  const rootProg = JSON.parse(readFileSync(rootPath, "utf8")) as readonly unknown[];
  const tabsDir = join(repoRoot, OPS_APP_TABS_DIR_REL);
  let composed: readonly unknown[] = rootProg;
  if (existsSync(tabsDir) && (rootProg.length >= 2)) {
    {
      const tabNames = ((readdirSync(tabsDir)).filter(((f) => f.endsWith(".lion.json")))).sort();
      if (tabNames.length > 0) {
        {
          const tabForms = [] as unknown[];
          for (const name of tabNames) {
            {
              const tabProg = JSON.parse(readFileSync(join(tabsDir, name), "utf8")) as readonly unknown[];
              if (Array.isArray(tabProg) && (tabProg[0] === "begin")) {
                for (let i = 1; i < tabProg.length; i += 1) {
                  tabForms.push(tabProg[i]);
                }
              }
            }
          }
          const head = rootProg.slice(0, -1);
          const tail = rootProg[(rootProg.length - 1)];
          composed = [...(head), ...(tabForms), tail];
        }
      }
    }
  }
  if (CACHED_LION_PROGRAMS.size >= 8) {
    CACHED_LION_PROGRAMS.clear();
  }
  CACHED_LION_PROGRAMS.set(repoRoot, { sig, "value": composed });
  return composed;
};
