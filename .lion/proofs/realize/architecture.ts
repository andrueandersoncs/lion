/** Independent graph check. Transpile to JavaScript, read actual imports,
 * and use Kahn's topological order criterion for every permitted subset. */
import { strict as ensure } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import ts from "typescript";
import { walkRepoFiles } from "../../../packages/metrics/src/quality-analysis-helpers.ts";
import { projectExtractions } from "../../../packages/metrics/src/realize-imports.ts";
import permissions from "./extractions.json";

const scan = new Bun.Transpiler({ loader: "js" });
const links = new Map<string, string[]>();
const src = "packages/core/src/";
function acyclic(tree: Map<string, string>) {
  const deps = new Map<string, Set<string>>();
  for (const [name, code] of tree) {
    if (
      name.includes("/tests/") ||
      name.endsWith(".test.ts") ||
      name.endsWith(".d.ts")
    ) {
      continue;
    }
    if (!links.has(code)) {
      const js = ts.transpileModule(code, {
        compilerOptions: {
          target: ts.ScriptTarget.ESNext,
          module: ts.ModuleKind.ESNext,
          verbatimModuleSyntax: true,
        },
      }).outputText;
      links.set(
        code,
        scan
          .scanImports(js)
          .filter((e) => e.kind === "import-statement")
          .map((e) => e.path)
      );
    }
    const out = new Set<string>();
    const imports = links.get(code);
    ensure(imports);
    for (const path of imports) {
      const local = path.startsWith("@/")
        ? src + path.slice(2)
        : path.startsWith(".")
          ? join(dirname(name), path)
          : null;
      if (!local || local.endsWith(".json")) {
        continue;
      }
      const dest = [local, `${local}.ts`, `${local}/index.ts`].find((file) =>
        tree.has(file)
      );
      ensure(dest, path);
      out.add(dest);
    }
    deps.set(name, out);
  }
  while (deps.size) {
    const leaves = [...deps].filter(([, d]) => !d.size).map(([f]) => f);
    if (!leaves.length) {
      return false;
    }
    for (const leaf of leaves) {
      deps.delete(leaf);
    }
    for (const d of deps.values()) {
      for (const leaf of leaves) {
        d.delete(leaf);
      }
    }
  }
  return true;
}
export function enumerate(root: string) {
  const base = new Map(
    walkRepoFiles(root, src)
      .filter((f) => f.endsWith(".ts"))
      .map((f) => [f, readFileSync(join(root, f), "utf8")])
  );
  const edits = permissions.flatMap((p) => p.roots);
  const ok: { mask: number; cost: number }[] = [];
  for (let m = 0; m < 2 ** edits.length; m++) {
    const flags = edits.map((_, i) => Boolean(m & (1 << i)));
    const { tree } = projectExtractions(base, permissions, flags);
    if (acyclic(tree)) {
      ok.push({
        mask: m,
        cost: edits.reduce((c, a, i) => c + (flags[i] ? a.cost : 0), 0),
      });
    }
  }
  const min = Math.min(...ok.map((r) => r.cost));
  ensure(ok.length && min > 0);
  console.log(
    JSON.stringify({ examined: 2 ** edits.length, acyclic: ok, min })
  );
  return min;
}
if (import.meta.main) {
  enumerate(process.argv[2] ?? ".");
}
