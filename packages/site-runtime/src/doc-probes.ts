// Generated from specs/site-runtime/doc-probes.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/site-runtime/src/doc-probes.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface DocProbeEntry {
  readonly case?: string;
  readonly feature?: string;
  readonly program: unknown;
}

export interface AffectedDocProbes {
  readonly path: string;
  readonly probes: readonly string[];
}

export const DOC_PROBE_FILE_OPS = ["repo/exports", "repo/files", "repo/json", "repo/read", "repo/read-closure"] as const;

const REPO_FILE_CALLS = new Set<string>(DOC_PROBE_FILE_OPS);

const TRAILING_SLASH_RE = /\/+$/;

const REGEX_META_RE = /[.+^${}()|[\]\\]/g;

const unwrapStringLiteral = (node: unknown): string | undefined => {
  if ((typeof node) === "string") {
    {
      return node;
    }
  }
  if (((Array.isArray(node) && (node.length === 2)) && (node[0] === "quote")) && ((typeof node[1]) === "string")) {
    {
      return node[1];
    }
  }
  return undefined;
};

export const extractRepoTargets = (program: unknown): readonly string[] => {
  const targets = new Set<string>();
  const visit = (node: unknown) => {
  if (Array.isArray(node)) {
    {
      if (((node.length >= 2) && ((typeof node[0]) === "string")) && REPO_FILE_CALLS.has(node[0])) {
        {
          const target = unwrapStringLiteral(node[1]);
          if ((target !== undefined) && (target.length > 0)) {
            {
              targets.add(target);
            }
          }
        }
      }
      for (const child of node) {
        {
          visit(child);
        }
      }
      return;
    }
  }
  if (((typeof node) === "object") && (node !== null)) {
    {
      for (const value of Object.values(node)) {
        {
          visit(value);
        }
      }
    }
  }
};
  visit(program);
  return ([...(targets)]).sort();
};

const globToRegExp = (pattern: string): RegExp => {
  let out = "^";
  for (let i = 0; i < pattern.length; i += 1) {
    {
      const ch = pattern[i] ?? "";
      if (ch === "*") {
        {
          if (pattern[(i + 1)] === "*") {
            {
              out += ".*";
              i += 1;
            }
          } else {
            {
              out += "[^/]*";
            }
          }
        }
      } else if (ch === "?") {
        {
          out += "[^/]";
        }
      } else {
        {
          out += ch.replace(REGEX_META_RE, "\\$&");
        }
      }
    }
  }
  out += "$";
  return new RegExp(out);
};

export const targetMatchesDocPath = (target: string, docPath: string): boolean => {
  const cleanTarget = target.replace(TRAILING_SLASH_RE, "");
  if (cleanTarget === docPath) {
    {
      return true;
    }
  }
  if (cleanTarget.includes("*") || cleanTarget.includes("?")) {
    {
      return (globToRegExp(cleanTarget)).test(docPath);
    }
  }
  return docPath.startsWith(`${cleanTarget}/`);
};

const probeNameOf = (probe: DocProbeEntry): string | undefined => {
  if (((typeof probe.case) === "string") && (probe.case.length > 0)) {
    {
      return probe.case;
    }
  }
  if (((typeof probe.feature) === "string") && (probe.feature.length > 0)) {
    {
      return probe.feature;
    }
  }
  return undefined;
};

export const findDocProbes = (probes: readonly DocProbeEntry[], changedPaths: readonly string[]): readonly AffectedDocProbes[] => {
  const uniquePaths = ([...(new Set(changedPaths))]).sort();
  const parsed = probes.flatMap(((probe) => {
  const name = probeNameOf(probe);
  if (name === undefined) {
    {
      return [];
    }
  }
  return [{ name, "targets": extractRepoTargets(probe.program) }];
}));
  const results = [] as AffectedDocProbes[];
  for (const path of uniquePaths) {
    {
      const matched = new Set<string>();
      for (const entry of parsed) {
        {
          if (entry.targets.some(((target) => targetMatchesDocPath(target, path)))) {
            {
              matched.add(entry.name);
            }
          }
        }
      }
      if (matched.size > 0) {
        {
          results.push({ path, "probes": ([...(matched)]).sort() });
        }
      }
    }
  }
  return results;
};

export const formatDocProbeNotice = (matches: readonly AffectedDocProbes[]): readonly string[] =>
  matches.map(((__p0) => {
  const path = __p0.path;
  const probes = __p0.probes;
  return `Note: ${path} is read by ${probes.length} history probe(s): ${probes.join(", ")}. Verify with \`bun run history check\`.`;
}));

export const readRepoDocProbes = (repoRoot: string): DocProbeEntry[] => {
  const out = [] as DocProbeEntry[];
  const dir = join(repoRoot, "history/research/probes");
  if (existsSync(dir)) {
    {
      const files = ((readdirSync(dir)).filter(((name) => name.endsWith(".json")))).sort();
      for (const file of files) {
        {
          const parsed = JSON.parse(readFileSync(join(dir, file), "utf8")) as unknown;
          if (Array.isArray(parsed)) {
            {
              out.push(...((parsed as DocProbeEntry[])));
            }
          }
        }
      }
    }
  }
  return out;
};
