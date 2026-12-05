// Generated from specs/metrics/policy-composite-vitest-tsconfig.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension checking that any workspace package whose `vitest.config.ts` imports `vitest.shared` and whose `tsconfig.json` enables `composite: true` includes `../../vitest.shared.ts` whenever `vitest.config.ts` falls under `tsconfig.json`'s `include` patterns (preventing `TS6307`).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput, WorkspacePackageLike } from "./types.ts";

interface TsConfigLike {
  readonly compilerOptions?: { readonly composite?: boolean };
  readonly exclude?: readonly string[];
  readonly include?: readonly string[];
}

const TRAILING_COMMA_RE = /,\s*([}\]])/g;

const LEADING_DOT_SLASH_RE = /^\.\//;

const lineEndIndex = (text: string, start: number): number => {
  const nl = text.indexOf("\n", start);
  return nl === -1 ? text.length : nl;
};

const stripJsonCommentsAndTrailingCommas = (text: string): string => {
  let out = "";
  let inString = false;
  let i = 0;
  while (i < text.length) {
    {
      const ch = text[i] ?? "";
      if (inString) {
        {
          if ((ch === "\\") && ((i + 1) < text.length)) {
            {
              out += text.slice(i, (i + 2));
              i += 2;
              continue;
            }
          }
          if (ch === "\"") {
            {
              inString = false;
            }
          }
          out += ch;
          i += 1;
          continue;
        }
      }
      if (ch === "\"") {
        {
          inString = true;
          out += ch;
          i += 1;
          continue;
        }
      }
      if ((ch === "/") && (text[(i + 1)] === "/")) {
        {
          i = lineEndIndex(text, (i + 2));
          continue;
        }
      }
      out += ch;
      i += 1;
    }
  }
  return out.replace(TRAILING_COMMA_RE, "$1");
};

const patternMatchesVitestConfig = (pattern: string): boolean => {
  const normalized = pattern.replace(LEADING_DOT_SLASH_RE, "");
  return (((normalized === "vitest.config.ts") || (normalized === "*.config.ts")) || (normalized === "*.ts")) || (normalized === "**/*.ts");
};

export const checkCompositeVitestTsconfig = (pkgDir: string): boolean => {
  const vitestPath = join(pkgDir, "vitest.config.ts");
  const tsconfigPath = join(pkgDir, "tsconfig.json");
  if (!((existsSync(vitestPath) && existsSync(tsconfigPath)))) {
    {
      return false;
    }
  }
  const vitestSource = readFileSync(vitestPath, "utf8");
  if (!(vitestSource.includes("vitest.shared"))) {
    {
      return false;
    }
  }
  let parsed: TsConfigLike;
  try {
    {
      parsed = JSON.parse(stripJsonCommentsAndTrailingCommas(readFileSync(tsconfigPath, "utf8"))) as TsConfigLike;
    }
  } catch (_err) {
    {
      return false;
    }
  }
  if (parsed.compilerOptions?.composite !== true) {
    {
      return false;
    }
  }
  const includes = parsed.include ?? [];
  const excludes = parsed.exclude ?? [];
  if (excludes.some(patternMatchesVitestConfig)) {
    {
      return false;
    }
  }
  const coversVitestConfig = (includes.length === 0) || includes.some(patternMatchesVitestConfig);
  if (!(coversVitestConfig)) {
    {
      return false;
    }
  }
  return !(includes.some(((entry) => entry.includes("vitest.shared"))));
};

export const compositeVitestTsconfigExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot: string, workspacePkgs: readonly WorkspacePackageLike[]) => workspacePkgs.map(((pkg) => ["workspace_vitest_tsconfig", ["quote", pkg.name], ["quote", pkg.dir], checkCompositeVitestTsconfig(join(repoRoot, pkg.dir))]))), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "composite-tsconfig-missing-vitest-shared" ? `add "../../vitest.shared.ts" to "include" in ${violation.detail} (or exclude "vitest.config.ts") to prevent TS6307` : undefined), "name": "composite-vitest-tsconfig" };
