// Generated from specs/metrics/policy-probe-path-existence.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension checking that every static `repo/read`, `repo/json`, or `repo/exports` file path in `history/research/probes/*.json` (tracking lexical `lambda`/`define`/`let`/`let*` bindings via `probe-ast.ts` and ignoring `..` path-traversal security probes) exists on disk, catching moved/deleted files during `bun run policy` in under a second with kernel-verified `why` proofs.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { extractStaticProbeCalls } from "../probe-ast.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface ProbeFileRefFact {
  readonly exists: boolean;
  readonly path: string;
  readonly probe: string;
}

const STATIC_FILE_OPS = new Set(["repo/exports", "repo/json", "repo/read", "repo/read-closure"]);

const isTraversalTestPath = (path: string): boolean =>
  path.startsWith("..") || path.startsWith("/");

export const extractStaticProbeFilePaths = (program: unknown): readonly string[] => {
  const found = new Set<string>();
  for (const call of extractStaticProbeCalls(program, STATIC_FILE_OPS)) {
    {
      if ((call.arg !== undefined) && !(isTraversalTestPath(call.arg))) {
        {
          found.add(call.arg);
        }
      }
    }
  }
  return ([...(found)]).sort();
};

const probeLabelOf = (fileName: string, entry: Record<string, unknown>): string => {
  if ((typeof entry.case) === "string") {
    {
      return `${fileName}:${entry.case}`;
    }
  }
  if ((typeof entry.feature) === "string") {
    {
      return `${fileName}:${entry.feature}`;
    }
  }
  return `${fileName}:unknown`;
};

export const collectProbeFileRefs = (repoRoot: string): readonly ProbeFileRefFact[] => {
  const probesDir = join(repoRoot, "history/research/probes");
  if (!(existsSync(probesDir))) {
    {
      return [];
    }
  }
  const seen = new Set<string>();
  const facts = [] as ProbeFileRefFact[];
  for (const name of ((readdirSync(probesDir)).filter(((file) => file.endsWith(".json")))).sort()) {
    {
      const parsed = JSON.parse(readFileSync(join(probesDir, name), "utf8")) as unknown;
      if (!(Array.isArray(parsed))) {
        {
          continue;
        }
      }
      for (const entry of parsed) {
        {
          if (((typeof entry) !== "object") || (entry === null)) {
            {
              continue;
            }
          }
          const record = entry as Record<string, unknown>;
          const probe = probeLabelOf(name, record);
          for (const path of extractStaticProbeFilePaths(record.program)) {
            {
              const key = `${probe}\u0000${path}`;
              if (!(seen.has(key))) {
                {
                  seen.add(key);
                  facts.push({ "exists": existsSync(join(repoRoot, path)), path, probe });
                }
              }
            }
          }
        }
      }
    }
  }
  return facts;
};

export const probePathExistenceExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot: string) => (collectProbeFileRefs(repoRoot)).map(((fact) => ["probe_file_ref", ["quote", fact.probe], ["quote", fact.path], fact.exists]))), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "dead-probe-file-ref" ? `update or remove stale static repo/read, repo/json, or repo/exports path ${violation.detail} in probe ${violation.subject}` : undefined), "name": "probe-path-existence" };
