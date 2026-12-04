import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  isBundledAssetUrlSafe,
  isRelativeAssetUrl,
  relativeUrlFirstSegment,
} from "../bundled-asset-path-kernel.ts";
import { load } from "../lion.ts";
import {
  auditPackageBundledAssetUrls,
  bundledAssetPathsExtension,
  collectBundledAssetPathsAtoms,
  extractCopiedTargetsFromTsdown,
} from "../policy/bundled-asset-paths.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, policyProgram } from "./policy-test-helpers.ts";

const SLUG_RE = /^[a-z][a-z0-9-]{1,10}$/;

const pkgArb = Arbitrary.schema(Schema.String.check(Schema.isPattern(SLUG_RE)));
const assetArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(SLUG_RE))
);
const extArb = Arbitrary.schema(
  Schema.Literals([".json", ".css", ".txt", ".sql", ".md"])
);

describe("bundled-asset-paths modular policy invariant", () => {
  it.prop(
    "auditPackageBundledAssetUrls flags unbundled relative new URL(..., import.meta.url) references and accepts copied targets, ../dist/, and static JSON imports",
    {
      asset: assetArb,
      copiedDir: assetArb,
      ext: extArb,
      multiline: Schema.Boolean,
      pkg: pkgArb,
    },
    ({ asset, copiedDir, ext, multiline, pkg }) => {
      const siblingUrl = `./${asset}${ext}`;
      const copiedUrl = `./${copiedDir}/index.html`;
      const distUrl = `../dist/${asset}.js`;
      expect(isRelativeAssetUrl(siblingUrl)).toBe(true);
      expect(isRelativeAssetUrl("https://example.com/data.json")).toBe(false);
      expect(relativeUrlFirstSegment(copiedUrl)).toBe(copiedDir);
      expect(isBundledAssetUrlSafe(siblingUrl, [])).toBe(false);
      expect(isBundledAssetUrlSafe(copiedUrl, [copiedDir])).toBe(true);
      expect(isBundledAssetUrlSafe(distUrl, [])).toBe(true);

      const tsdownNoCopy =
        'import { defineConfig } from "tsdown";\nexport default defineConfig({ entry: ["src/index.ts"] });\n';
      const tsdownWithCopy = `import { defineConfig } from "tsdown";\nexport default defineConfig({ copy: [{ from: "../other/dist", to: "dist", rename: "${copiedDir}" }] });\n`;
      expect(extractCopiedTargetsFromTsdown(tsdownNoCopy)).toEqual([]);
      expect(extractCopiedTargetsFromTsdown(tsdownWithCopy)).toEqual([
        copiedDir,
      ]);

      const badCall = multiline
        ? `readFileSync(\n  new URL(\n    "${siblingUrl}",\n    import.meta.url\n  ),\n  "utf8"\n);`
        : `readFileSync(new URL("${siblingUrl}", import.meta.url), "utf8");`;
      const filePath = `packages/${pkg}/src/loader.ts`;
      const badAudits = auditPackageBundledAssetUrls(
        pkg,
        [{ path: filePath, source: badCall }],
        tsdownNoCopy
      );
      expect(badAudits).toEqual([
        { file: filePath, pkg, safe: false, urlSpec: siblingUrl },
      ]);

      const staticJsonImport = `import data from "./${asset}.json" with { type: "json" };\nexport const x = data;\n`;
      expect(
        auditPackageBundledAssetUrls(
          pkg,
          [{ path: filePath, source: staticJsonImport }],
          tsdownNoCopy
        )
      ).toEqual([]);

      const safeSource = `const a = new URL("${copiedUrl}", import.meta.url);\nconst b = new URL("${distUrl}", import.meta.url);\n`;
      const safeAudits = auditPackageBundledAssetUrls(
        pkg,
        [{ path: filePath, source: safeSource }],
        tsdownWithCopy
      );
      expect(safeAudits.every((a) => a.safe)).toBe(true);
      expect(safeAudits.length).toBe(2);
    },
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "Datalog rule flags unbundled-import-meta-url on synthetic unsafe facts with verified proof and live repo has zero unsafe URLs",
    {
      asset: assetArb,
      ext: extArb,
      pkg: pkgArb,
    },
    ({ asset, ext, pkg }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const file = `packages/${pkg}/src/loader.ts`;
        const urlSpec = `./${asset}${ext}`;
        const report = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({
            extraAtoms: [
              [
                "bundled_asset_url",
                ["quote", pkg],
                ["quote", file],
                ["quote", urlSpec],
                false,
              ],
            ],
          })
        );
        const hit = report.violations.find(
          (v) => v.kind === "unbundled-import-meta-url" && v.subject === file
        );
        expect(hit).toBeDefined();
        if (hit !== undefined) {
          expect(hit.proofValid).toBe(true);
          expect(hit.detail).toContain(urlSpec);
          expect(bundledAssetPathsExtension.formatHint?.(hit)).toContain(
            'with { type: "json" }'
          );
        }

        const liveAtoms = collectBundledAssetPathsAtoms(REPOSITORY);
        expect(liveAtoms.length).toBeGreaterThanOrEqual(1);
        for (const atom of liveAtoms) {
          const tuple = atom as readonly unknown[];
          expect(tuple[0]).toBe("bundled_asset_url");
          expect(tuple[4]).toBe(true);
        }
      }),
    { arbitrary: { runs: 5 } }
  );
});
