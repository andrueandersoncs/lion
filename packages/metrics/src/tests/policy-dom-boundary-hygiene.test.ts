import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  auditDomFreeUiSubpathForGlobals,
  auditNodeImportsForDomLeaks,
  classifyBrowserDomSpecifier,
  collectDomBoundaryHygieneAtoms,
  domBoundaryHygieneExtension,
} from "../policy/dom-boundary-hygiene.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, identArb, policyProgram } from "./policy-test-helpers.ts";

const DOM_SPECIFIERS = [
  "@lionlang/ui",
  "@lionlang/ui/dom",
  "@lionlang/ui/browser-runtime",
  "@lionlang/ui/static-viewer.js",
  "@lionlang/repl",
  "../../ui/src/static-viewer.ts",
  "../../ui/src/dom.ts",
  "../../repl/src/app.ts",
] as const;

const DOM_FREE_SPECIFIERS = [
  "@lionlang/ui/geometry-scene",
  "@lionlang/ui/artifact",
  "@lionlang/ui/verify",
  "@lionlang/ui/compile",
  "../../ui/src/geometry-scene.ts",
  "../../ui/src/artifact.ts",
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

  it("live repository passes dom-boundary-hygiene with zero violations", () => {
    expect(collectDomBoundaryHygieneAtoms(REPOSITORY)).toEqual([]);
  });
});
