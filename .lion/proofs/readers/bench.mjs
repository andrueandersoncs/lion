// Five fresh processes per subject, rotating the order between samples. Wall
// times and process RSS are descriptive. Replay checks the measurements'
// arithmetic, exact code counts, answer controls and cache identities.
import { deepStrictEqual as equal, ok, strictEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { unrelated } from "./phase.mjs";
import { options, variant, withCopy } from "./variants.mjs";

const modes = [
  "current",
  "local",
  "shared",
  "published",
  "selective",
  "candidate",
];
const workload = { rows: 128, queries: 300, previews: 120, writes: 60 };
const emit = (r) => console.log(JSON.stringify(r));

async function timed(folder) {
  const core = await import(`${folder}/src/index.ts`);
  const { read, write } = unrelated(core, workload.rows);
  const s = core.createSession();
  const goal = ["allowed", "alice"],
    badge = ["badge", "alice"];
  s.evalSync([
    "begin",
    ["relation", "badge", ["i"]],
    ["relation", "allowed", ["i"]],
    ["fact", badge],
    ["rule", ["allowed", "?i"], ["badge", "?i"]],
  ]);
  const proof = s.evalSync(["proof/prove", goal]);
  const preview = [
    "assuming",
    ["retract", badge],
    ["proof/valid?", ["quote", proof], ["quote", goal]],
  ];
  let i = 100;
  const batch = (n, work) => {
    const start = performance.now();
    let count = 0;
    for (let t = 0; t < n; t++) {
      count += Number(work());
    }
    return [Number((performance.now() - start).toFixed(3)), count];
  };
  const query = () => read().length === workload.rows;
  const check = () => s.evalSync(preview);
  const change = () => !write(++i);
  for (const f of [query, check, change]) {
    batch(20, f);
  }
  const [queryMs, complete] = batch(workload.queries, query);
  const [previewMs, errors] = batch(workload.previews, check);
  const [writeMs, replaced] = batch(workload.writes, change);
  strictEqual(complete, workload.queries);
  return {
    queryMs,
    previewMs,
    writeMs,
    peakRSSKiB: process.resourceUsage().maxRSS,
    errors,
    replaced,
  };
}

export async function counts() {
  const { default: ts } = await import("typescript");
  const subjects = options.map((m) => variant(m));
  const files = [...new Set(subjects.flatMap((s) => [...s.keys()]))].sort();
  const totals = subjects.map((changes, i) => {
    let lines = 0,
      tokens = 0;
    for (const p of files) {
      const text = changes.get(p) ?? readFileSync(p, "utf8");
      const tree = ts.createSourceFile(p, text, ts.ScriptTarget.Latest, true);
      equal(tree.parseDiagnostics, []);
      const scan = (node) => {
        if (node.kind === ts.SyntaxKind.EndOfFileToken) {
          return;
        }
        if (node.kind <= ts.SyntaxKind.LastToken) {
          tokens++;
          return;
        }
        for (const child of node.getChildren(tree)) {
          scan(child);
        }
      };
      scan(tree);
      lines += text.trimEnd().split("\n").length;
    }
    return { mode: options[i], touched: changes.size, lines, tokens };
  });
  return {
    files,
    totals: totals.map((t) => ({
      ...t,
      deltaLines: t.lines - totals[0].lines,
      deltaTokens: t.tokens - totals[0].tokens,
    })),
  };
}
const ordered = (i, j) => modes[(i + j) % modes.length];
export async function aggregate(samples) {
  strictEqual(samples.length, 5 * modes.length);
  for (const [i, sample] of samples.entries()) {
    strictEqual(
      sample.mode,
      ordered(Math.floor(i / modes.length), i % modes.length)
    );
    for (const k of ["queryMs", "previewMs", "writeMs", "peakRSSKiB"]) {
      ok(Number.isFinite(sample[k]) && sample[k] > 0);
    }
  }
  const median = modes.map((mode) => {
    const rows = samples.filter((r) => r.mode === mode);
    const middle = (key) => rows.map((r) => r[key]).sort((a, b) => a - b)[2];
    for (const { errors, replaced } of rows) {
      strictEqual(errors, mode === "current" ? workload.previews : 0);
      strictEqual(replaced, mode === "published" ? workload.writes : 0);
    }
    return {
      mode,
      ...Object.fromEntries(
        Object.keys(rows[0])
          .slice(1)
          .map((k) => [k, middle(k)])
      ),
    };
  });
  const code = await counts();
  const [, local, shared] = code.totals;
  const cost = {
    sharedSmallerByTokens: shared.deltaTokens < 0,
    discardMoreWork: median[3].replaced > median[2].replaced,
    localHasFewerTouchedFiles: local.touched < shared.touched,
  };
  return { cost, workload, median, code };
}
if (import.meta.main) {
  if (process.argv[2]) {
    emit(await timed(process.argv[2]));
  } else {
    const samples = [];
    for (let i = 0; i < 5; i++) {
      for (let j = 0; j < modes.length; j++) {
        const mode = ordered(i, j);
        const data = withCopy(mode, (temp) =>
          JSON.parse(
            execFileSync("bun", [import.meta.path, temp], { encoding: "utf8" })
          )
        );
        samples.push({ mode, ...data });
      }
    }
    emit(await aggregate(samples));
    emit({ bun: Bun.version, system: process.platform, cpu: process.arch });
    for (const sample of samples) {
      emit(sample);
    }
  }
}
