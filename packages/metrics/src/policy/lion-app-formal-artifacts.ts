/**
 * Modular policy extension enforcing every standalone Lion app (app.lion.json) must ship sibling formal-spec.lion.json (proof/prove|proof/smt + proof/valid?) and tla-model.lion.json (proof/invariant|proof/bmc|proof/liveness|proof/refines).
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import type { PolicyExtensionSpec } from "./types.ts";

export interface LionAppFormalGap {
  readonly appPath: string;
  readonly detail: string;
  readonly missingKind: "formal-spec" | "tla-model";
}

export const LION_APP_SCAN_ROOTS: readonly string[] = ["packages", "apps"];

const walkAppLionFiles = (dir: string, out: string[]): void => {
  if (!existsSync(dir)) {
    return;
  }
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const name = ent.name;
    if (name === "node_modules" || name === "dist" || name.startsWith(".")) {
      continue;
    }
    const full = join(dir, name);
    if (ent.isDirectory()) {
      walkAppLionFiles(full, out);
    } else if (ent.isFile() && name === "app.lion.json") {
      out.push(full);
    }
  }
};

const collectJsonStringTokens = (node: unknown, out: Set<string>): void => {
  if (typeof node === "string") {
    out.add(node);
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectJsonStringTokens(item, out);
    }
    return;
  }
  if (
    typeof node === "object" &&
    node !== null &&
    !Array.isArray(node) &&
    !(node === null)
  ) {
    for (const val of Object.values(node as Record<string, unknown>)) {
      collectJsonStringTokens(val, out);
    }
  }
};

/** Audits a Lion app directory containing app.lion.json for sibling formal-spec.lion.json and tla-model.lion.json covering Lion proof and TLA+ primitives. */
export const auditLionAppDirectory = (
  appRelPath: string,
  appDir: string
): readonly LionAppFormalGap[] => {
  const gaps = [] as LionAppFormalGap[];
  const formalPath = join(appDir, "formal-spec.lion.json");
  if (existsSync(formalPath)) {
    try {
      const parsed = JSON.parse(readFileSync(formalPath, "utf8"));
      const tokens = new Set<string>();
      collectJsonStringTokens(parsed, tokens);
      const hasProofOp =
        tokens.has("proof/prove") ||
        tokens.has("proof/smt") ||
        tokens.has("proof/bounds");
      const hasValidCheck = tokens.has("proof/valid?");
      if (!(hasProofOp && hasValidCheck)) {
        gaps.push({
          appPath: appRelPath,
          detail:
            "formal-spec.lion.json must include proof/prove|proof/smt|proof/bounds and proof/valid?",
          missingKind: "formal-spec",
        });
      }
    } catch (_fErr) {
      gaps.push({
        appPath: appRelPath,
        detail: "formal-spec.lion.json is not valid JSON",
        missingKind: "formal-spec",
      });
    }
  } else {
    gaps.push({
      appPath: appRelPath,
      detail: "missing sibling formal-spec.lion.json",
      missingKind: "formal-spec",
    });
  }
  const tlaPath = join(appDir, "tla-model.lion.json");
  if (existsSync(tlaPath)) {
    try {
      const parsed = JSON.parse(readFileSync(tlaPath, "utf8"));
      const tokens = new Set<string>();
      collectJsonStringTokens(parsed, tokens);
      const hasTlaOp =
        tokens.has("proof/invariant") ||
        tokens.has("proof/bmc") ||
        tokens.has("proof/liveness") ||
        tokens.has("proof/refines");
      if (!hasTlaOp) {
        gaps.push({
          appPath: appRelPath,
          detail:
            "tla-model.lion.json must include proof/invariant, proof/bmc, proof/liveness, or proof/refines",
          missingKind: "tla-model",
        });
      }
    } catch (_tErr) {
      gaps.push({
        appPath: appRelPath,
        detail: "tla-model.lion.json is not valid JSON",
        missingKind: "tla-model",
      });
    }
  } else {
    gaps.push({
      appPath: appRelPath,
      detail: "missing sibling tla-model.lion.json",
      missingKind: "tla-model",
    });
  }
  return gaps;
};

/** Collects lion_app_formal_artifact_gap Lion fact atoms across all app.lion.json apps under packages/ and apps/. */
export const collectLionAppFormalArtifactAtoms = (
  repoRoot: string
): readonly unknown[] => {
  const appFiles = [] as string[];
  for (const rootRel of LION_APP_SCAN_ROOTS) {
    walkAppLionFiles(join(repoRoot, rootRel), appFiles);
  }
  appFiles.sort();
  const atoms = [] as unknown[];
  for (const absApp of appFiles) {
    const relApp = relative(repoRoot, absApp).replaceAll("\\", "/");
    for (const g of auditLionAppDirectory(relApp, dirname(absApp))) {
      atoms.push([
        "lion_app_formal_artifact_gap",
        ["quote", g.appPath],
        ["quote", g.missingKind],
        ["quote", g.detail],
      ]);
    }
  }
  return atoms;
};

export const lionAppFormalArtifactsExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot) => collectLionAppFormalArtifactAtoms(repoRoot),
  name: "lion-app-formal-artifacts",
};
