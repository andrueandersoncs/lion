import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  auditDomFreeUiSubpathForGlobals,
  auditNodeImportsForDomLeaks,
  classifyBrowserDomSpecifier,
  collectDomBoundaryHygieneAtoms,
  DOM_FREE_UI_SUBPATH_FILES,
  domBoundaryHygieneExtension,
  NODE_ONLY_PACKAGES,
} from "../policy/dom-boundary-hygiene.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, identArb, policyProgram } from "./policy-test-helpers.ts";

const DOM_SPECIFIERS = [
  "@lionlang/ui",
  "@lionlang/ui/dom",
  "@lionlang/ui/browser-runtime",
  "@lionlang/ui/lower-ui",
  "@lionlang/ui/static-viewer.js",
  "@lionlang/repl",
  "../../ui/src/static-viewer.ts",
  "../../ui/src/dom.ts",
  "../../ui/src/lower-ui.ts",
  "../../repl/src/app.ts",
] as const;

const DOM_FREE_SPECIFIERS = [
  "@lionlang/ui/geometry-scene",
  "@lionlang/ui/artifact",
  "@lionlang/ui/bindings",
  "@lionlang/ui/dynamic-document",
  "@lionlang/ui/dynamic-document-kernel",
  "@lionlang/ui/session",
  "@lionlang/ui/ssr",
  "@lionlang/ui/verify",
  "@lionlang/ui/compile",
  "../../ui/src/geometry-scene.ts",
  "../../ui/src/artifact.ts",
  "../../ui/src/dynamic-document.ts",
  "../../ui/src/dynamic-document-kernel.ts",
] as const;

const DOM_GLOBALS = [
  "document",
  "window",
  "HTMLElement",
  "SVGElement",
  "HTMLButtonElement",
  "customElements",
] as const;

const domSpecArb = Arbitrary.schema(Schema.Literals(DOM_SPECIFIERS));
const safeSpecArb = Arbitrary.schema(Schema.Literals(DOM_FREE_SPECIFIERS));
const domGlobalArb = Arbitrary.schema(Schema.Literals(DOM_GLOBALS));
const UI_SRC_PREFIX_RE = /^packages\/ui\/src\//;
const TS_EXT_RE = /\.ts$/;

describe("dom-boundary-hygiene modular policy invariant", () => {
  it.prop(
    "auditNodeImportsForDomLeaks catches static, re-export, and dynamic browser-DOM imports while allowing DOM-free subpaths and plain strings",
    {
      badSpec: domSpecArb,
      fnName: identArb,
      safeSpec: safeSpecArb,
      slug: identArb,
    },
    ({ badSpec, fnName, safeSpec, slug }) => {
      const relPath = `packages/cli/src/${slug}.ts`;
      expect(classifyBrowserDomSpecifier(relPath, badSpec)).toBeDefined();
      expect(classifyBrowserDomSpecifier(relPath, safeSpec)).toBeUndefined();

      const staticLeak = `import { ${fnName} } from "${badSpec}";\nexport const x = ${fnName};`;
      const staticHits = auditNodeImportsForDomLeaks(relPath, staticLeak);
      expect(staticHits.length).toBe(1);
      expect(staticHits[0]?.specifier).toBe(badSpec);

      const reExportLeak = `export { ${fnName} } from "${badSpec}";`;
      expect(auditNodeImportsForDomLeaks(relPath, reExportLeak).length).toBe(1);

      const dynamicLeak = `export const load = () => import("${badSpec}");`;
      expect(auditNodeImportsForDomLeaks(relPath, dynamicLeak).length).toBe(1);

      const cleanFile = `
import { ${fnName} } from "${safeSpec}";
export const note = "string mentioning ${badSpec} is not an import";
export const ref = ${fnName};
`;
      expect(auditNodeImportsForDomLeaks(relPath, cleanFile)).toEqual([]);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "auditDomFreeUiSubpathForGlobals catches bare browser DOM globals and ignores string literals, property names, and shadowed params",
    {
      domGlobal: domGlobalArb,
      fnName: identArb,
      slug: identArb,
    },
    ({ domGlobal, fnName, slug }) => {
      const relPath = `packages/ui/src/${slug}.ts`;
      const leakingExpr = `export const ${fnName} = () => ${domGlobal};`;
      expect(auditDomFreeUiSubpathForGlobals(relPath, leakingExpr)).toEqual([
        { filePath: relPath, globalName: domGlobal },
      ]);

      const leakingType = `export const ${fnName} = (el: ${domGlobal}): unknown => el;`;
      expect(auditDomFreeUiSubpathForGlobals(relPath, leakingType)).toEqual([
        { filePath: relPath, globalName: domGlobal },
      ]);

      const cleanSource = `
export interface SafeRec { readonly ${domGlobal}: string; }
export const ${fnName} = (obj: { readonly ${domGlobal}: string }, ${domGlobal}: string): string => {
  const script = "var x = ${domGlobal};";
  return obj.${domGlobal} + ${domGlobal} + script;
};
`;
      expect(auditDomFreeUiSubpathForGlobals(relPath, cleanSource)).toEqual([]);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "Datalog rules flag both DOM-boundary violation kinds on synthetic facts and pass with zero violations on live repo",
    {
      badSpec: domSpecArb,
      domGlobal: domGlobalArb,
      slug: identArb,
    },
    ({ badSpec, domGlobal, slug }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const nodeFile = `packages/cli/src/${slug}.ts`;
        const uiFile = `packages/ui/src/${slug}.ts`;
        const report = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({
            extraAtoms: [
              [
                "node_imports_browser_dom_module",
                ["quote", nodeFile],
                ["quote", badSpec],
                ["quote", badSpec],
              ],
              [
                "dom_free_ui_subpath_uses_browser_global",
                ["quote", uiFile],
                ["quote", domGlobal],
              ],
            ],
          })
        );
        const importHit = report.violations.find(
          (v) =>
            v.kind === "node-imports-browser-dom-module" &&
            v.subject === nodeFile
        );
        expect(importHit).toBeDefined();
        if (importHit !== undefined) {
          expect(importHit.detail).toContain(badSpec);
          expect(domBoundaryHygieneExtension.formatHint?.(importHit)).toContain(
            "@lionlang/ui/geometry-scene"
          );
        }

        const globalHit = report.violations.find(
          (v) =>
            v.kind === "dom-free-ui-subpath-uses-browser-global" &&
            v.subject === uiFile
        );
        expect(globalHit).toBeDefined();
        if (globalHit !== undefined) {
          expect(globalHit.detail).toContain(domGlobal);
          expect(domBoundaryHygieneExtension.formatHint?.(globalHit)).toContain(
            "static-viewer.ts"
          );
        }

        // Live repository check runs once outside the synthetic property loop
      }),
    { arbitrary: { runs: 3 } }
  );

  it.prop(
    "site-runtime is locked in NODE_ONLY_PACKAGES and collectDomBoundaryHygieneAtoms audits both top-level and src/ files",
    {
      badPkgSpec: Arbitrary.schema(
        Schema.Literals([
          "@lionlang/ui",
          "@lionlang/ui/dom",
          "@lionlang/ui/lower-ui",
          "@lionlang/ui/browser-runtime",
          "../ui/src/lower-ui.ts",
        ] as const)
      ),
      safeSpec: safeSpecArb,
      slug: identArb,
    },
    ({ badPkgSpec, safeSpec, slug }) => {
      expect(NODE_ONLY_PACKAGES).toContain("site-runtime");
      expect(DOM_FREE_UI_SUBPATH_FILES).toContain("packages/ui/src/session.ts");
      expect(DOM_FREE_UI_SUBPATH_FILES).toContain("packages/ui/src/ssr.ts");

      const fakeRepo = mkdtempSync(join(tmpdir(), "lion-dom-hygiene-"));
      try {
        const siteDir = join(fakeRepo, "packages/site-runtime");
        mkdirSync(join(siteDir, "src"), { recursive: true });
        const topFile = `packages/site-runtime/${slug}.ts`;
        const srcFile = `packages/site-runtime/src/${slug}.ts`;
        writeFileSync(
          join(fakeRepo, topFile),
          `import { x } from "${badPkgSpec}";\nexport const y = x;\n`,
          "utf8"
        );
        writeFileSync(
          join(fakeRepo, srcFile),
          `import { z } from "${safeSpec}";\nexport const w = z;\n`,
          "utf8"
        );
        const atoms = collectDomBoundaryHygieneAtoms(fakeRepo);
        expect(atoms.length).toBe(1);
        expect(atoms[0]).toEqual([
          "node_imports_browser_dom_module",
          ["quote", topFile],
          ["quote", badPkgSpec],
          ["quote", classifyBrowserDomSpecifier(topFile, badPkgSpec)],
        ]);
      } finally {
        rmSync(fakeRepo, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "dynamic-document.ts and dynamic-document-kernel.ts are registered in DOM_FREE_UI_SUBPATH_FILES, allowed as DOM-free imports, and audited for browser globals",
    {
      domGlobal: domGlobalArb,
      subpathFile: Arbitrary.schema(
        Schema.Literals([
          "packages/ui/src/dynamic-document.ts",
          "packages/ui/src/dynamic-document-kernel.ts",
        ] as const)
      ),
    },
    ({ domGlobal, subpathFile }) => {
      expect(DOM_FREE_UI_SUBPATH_FILES).toContain(subpathFile);
      const subpathName = subpathFile
        .replace(UI_SRC_PREFIX_RE, "")
        .replace(TS_EXT_RE, "");
      expect(
        classifyBrowserDomSpecifier(
          "packages/cli/src/index.ts",
          `@lionlang/ui/${subpathName}`
        )
      ).toBeUndefined();
      const liveSource = readFileSync(join(REPOSITORY, subpathFile), "utf8");
      expect(auditDomFreeUiSubpathForGlobals(subpathFile, liveSource)).toEqual(
        []
      );
      expect(
        auditDomFreeUiSubpathForGlobals(
          subpathFile,
          `export const leaked = () => ${domGlobal};`
        )
      ).toEqual([{ filePath: subpathFile, globalName: domGlobal }]);
    },
    { arbitrary: { runs: 20 } }
  );

  it("live repository passes dom-boundary-hygiene with zero violations", () => {
    expect(collectDomBoundaryHygieneAtoms(REPOSITORY)).toEqual([]);
  });

  const renderedSpecsGuideline = readFileSync(
    join(REPOSITORY, "guidelines/specs-and-extraction.md"),
    "utf8"
  );
  const guidelinesOntologySource = readFileSync(
    join(REPOSITORY, "docs-model/repo/guidelines.json"),
    "utf8"
  );

  it.prop(
    "guidelines/specs-and-extraction.md and docs-model/repo/guidelines.json dom-boundary-hygiene summary stays in sync with every NODE_ONLY_PACKAGES entry and DOM_FREE_UI_SUBPATH_FILES subpath",
    {
      pkgIdx: Arbitrary.schema(
        Schema.Int.check(
          Schema.isBetween({
            maximum: NODE_ONLY_PACKAGES.length - 1,
            minimum: 0,
          })
        )
      ),
      subpathIdx: Arbitrary.schema(
        Schema.Int.check(
          Schema.isBetween({
            maximum: DOM_FREE_UI_SUBPATH_FILES.length - 1,
            minimum: 0,
          })
        )
      ),
    },
    ({ pkgIdx, subpathIdx }) => {
      const pkg = NODE_ONLY_PACKAGES[pkgIdx];
      const uiFile = DOM_FREE_UI_SUBPATH_FILES[subpathIdx];
      expect(pkg).toBeDefined();
      expect(uiFile).toBeDefined();
      const subpath = `./${(uiFile ?? "").replace(UI_SRC_PREFIX_RE, "").replace(TS_EXT_RE, "")}`;
      const summaryLine = renderedSpecsGuideline
        .split("\n")
        .find((line) =>
          line.includes("policy/invariants/dom-boundary-hygiene.json")
        );
      expect(summaryLine).toBeDefined();
      expect(summaryLine).toContain(`\`${pkg}\``);
      expect(summaryLine).toContain(`\`${subpath}\``);

      const ontologyLine = guidelinesOntologySource
        .split("\n")
        .find((line) =>
          line.includes("policy/invariants/dom-boundary-hygiene.json")
        );
      expect(ontologyLine).toBeDefined();
      expect(ontologyLine).toContain(`\`${pkg}\``);
      expect(ontologyLine).toContain(`\`${subpath}\``);
    },
    { arbitrary: { runs: 60 } }
  );
});
