import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  auditPackageTsdownAssetExports,
  collectTsdownAssetExportsAtoms,
  tsdownAssetExportsExtension,
} from "../policy/tsdown-asset-exports.ts";
import { evaluateRepoPolicy, loadPolicyProgram } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  isNonTsAssetSubpath,
  tsdownExportsPreservesAsset,
} from "../tsdown-asset-exports-kernel.ts";

const SLUG_RE = /^[a-z][a-z0-9-]{1,10}$/;

const pkgArb = Arbitrary.schema(Schema.String.check(Schema.isPattern(SLUG_RE)));
const assetNameArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(SLUG_RE))
);
const assetExtArb = Arbitrary.schema(
  Schema.Literals([".css", ".json", ".svg", ".wasm", ".txt", ".html"])
);

describe("tsdown-asset-exports modular policy invariant", () => {
  it.prop(
    "auditPackageTsdownAssetExports flags bare tsdown exports: true stripping non-TS asset subpaths and accepts customExports or exports: false",
    {
      assetName: assetNameArb,
      ext: assetExtArb,
      pkg: pkgArb,
    },
    ({ assetName, ext, pkg }) => {
      const subpath = `./${assetName}${ext}`;
      expect(isNonTsAssetSubpath(subpath)).toBe(true);
      expect(isNonTsAssetSubpath("./package.json")).toBe(false);
      expect(tsdownExportsPreservesAsset(true, false)).toBe(false);
      expect(tsdownExportsPreservesAsset(true, true)).toBe(true);
      expect(tsdownExportsPreservesAsset(false, false)).toBe(true);

      const pkgJson = JSON.stringify({
        exports: {
          ".": "./dist/index.mjs",
          "./package.json": "./package.json",
          [subpath]: `./src/${assetName}${ext}`,
        },
        name: `@lionlang/${pkg}`,
      });

      const bareAuto = "export default defineConfig({ exports: true });\n";
      const bareAudits = auditPackageTsdownAssetExports(
        pkg,
        pkgJson,
        bareAuto,
        []
      );
      expect(bareAudits).toEqual([{ pkg, preserved: false, subpath }]);

      const withCustom = `export default defineConfig({ exports: { customExports(p) { p["${subpath}"] = "./src/${assetName}${ext}"; return p; } } });\n`;
      const preservedAudits = auditPackageTsdownAssetExports(
        pkg,
        pkgJson,
        withCustom,
        []
      );
      expect(preservedAudits).toEqual([{ pkg, preserved: true, subpath }]);

      const disabledAuto = "export default defineConfig({ exports: false });\n";
      const disabledAudits = auditPackageTsdownAssetExports(
        pkg,
        pkgJson,
        disabledAuto,
        []
      );
      expect(disabledAudits).toEqual([{ pkg, preserved: true, subpath }]);
    },
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "Datalog rule flags tsdown-unpreserved-asset-export on synthetic unpreserved facts and passes cleanly on live repo",
    {
      assetName: assetNameArb,
      ext: assetExtArb,
      pkg: pkgArb,
    },
    ({ assetName, ext, pkg }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const policyProgram = loadPolicyProgram(REPOSITORY);
        const subpath = `./${assetName}${ext}`;
        const report = yield* evaluateRepoPolicy(lion, policyProgram, {
          arityEntries: [],
          coreExports: [],
          coreModules: [],
          extraAtoms: [
            ["tsdown_asset_export", ["quote", pkg], ["quote", subpath], false],
          ],
          fileImports: [],
          sourceFiles: [],
          stdlibFns: [],
          versionSources: [],
          workspaceDeps: [],
          workspacePkgs: [],
        });
        const hit = report.violations.find(
          (v) =>
            v.kind === "tsdown-unpreserved-asset-export" && v.subject === pkg
        );
        expect(hit).toBeDefined();
        if (hit !== undefined) {
          expect(hit.detail).toContain(subpath);
          expect(tsdownAssetExportsExtension.formatHint?.(hit)).toContain(
            "customExports"
          );
        }

        const liveAtoms = collectTsdownAssetExportsAtoms(REPOSITORY);
        expect(liveAtoms.length).toBeGreaterThanOrEqual(1);
        for (const atom of liveAtoms) {
          const tuple = atom as readonly unknown[];
          expect(tuple[0]).toBe("tsdown_asset_export");
          expect(tuple[3]).toBe(true);
        }
      }),
    { arbitrary: { runs: 5 } }
  );
});
