import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import {
  createKernel,
  encodeWire,
  type JsonExpr,
  type Val,
} from "@lionlang/core";
import { Schema } from "effect";
import { vi } from "vitest";
import { auditBlocks } from "../audit-transport.ts";
import { requireCoverage } from "../coverage.ts";
import {
  computeAuditCacheKey,
  filterAuditDiff,
  runDecisionAudit,
} from "../decision-audit.ts";
import { loadDecisionLedger } from "../decision-schema.ts";
import { evidenceSites } from "../policy/evidence-coverage.ts";
import { REPOSITORY } from "../sources.ts";

const patch = (name: string, body: string) =>
  `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -1 +1 @@\n+${body}\n`;
it.prop(
  "retains a late change and invalidates its verdict even after a huge first line",
  { n: Schema.Int },
  ({ n }) => {
    const start = patch(
      "first file.ts",
      "🦁".repeat(70_000 + Math.abs(n % 80))
    );
    const late = patch(
      "last.ts",
      `const changed = ${n}; // Binary files are text here`
    );
    const f = filterAuditDiff(start + late);
    expect(f.files).toEqual(["first file.ts", "last.ts"]);
    expect(f.diff === start + late).toBe(true);
    const key = (diff: string) =>
      computeAuditCacheKey({
        diff,
        model: "m",
        intent: "",
        decisionsJson: "[]",
      });
    expect(key(f.diff)).not.toBe(
      key(filterAuditDiff(`${start}${late}+tail\n`).diff)
    );
  },
  { arbitrary: { runs: 3 } }
);

const rules = JSON.parse(
  readFileSync(
    join(REPOSITORY, "policy/invariants/evidence-coverage.json"),
    "utf8"
  )
) as JsonExpr[];
it.prop(
  "Lion denies unowned evidence loss across packages and forbids failed inventories even with an anchor",
  { n: Schema.Int },
  ({ n }) => {
    const file = `packages/another-${n}/src/run.ts`;
    const code = `const selected=diff.slice(0,${Math.abs(n) + 1})`;
    const classify = (src: string, anchors: unknown[][] = []): string[] => {
      const kernel = createKernel();
      const outcome = kernel.eval([
        "begin",
        ["rel", "policy_violation", ["quote", ["str", "str", "str"]]],
        ["rel", "policy_hint", ["quote", ["str", "str"]]],
        ...rules.slice(1),
        ...evidenceSites(file, src).map((row) => ["fact", ...row] as JsonExpr),
        ...anchors.map((row) => ["fact", ...row] as JsonExpr),
        ["query", ["policy_violation", "?kind", "?_", "?_"]],
      ]);
      if (outcome.tag !== "ok") {
        throw new Error(outcome.tag === "err" ? outcome.error : outcome.tag);
      }
      const rows = encodeWire(outcome.value as Val) as readonly Record<
        string,
        string
      >[];
      return rows.map((row) => row["?kind"] ?? "");
    };
    expect(classify(code)).toContain("unowned-evidence-selection");
    expect(
      classify("const part=section.slice(0, remaining); let truncated=true;")
    ).toContain("unowned-evidence-selection");
    const fallback = 'diffRes.ok ? diffRes.stdout : ""';
    expect(
      classify(fallback, [
        ["evidence_anchor", ["quote", file], ["quote", fallback]],
      ])
    ).toContain("missing-evidence-as-empty");
    expect(
      classify(
        code,
        evidenceSites(file, code).map(([, path, expression]) => [
          "evidence_anchor",
          path,
          expression,
        ])
      )
    ).toEqual([]);
    expect(
      evidenceSites(file, `// ${code}\nconst next=diff.slice(1);`)
    ).toEqual([]);
  },
  { arbitrary: { runs: 3 } }
);

it.prop(
  "every expected position must be covered, including gaps in a sparse array",
  { n: Schema.Int },
  ({ n }) => {
    const rows = ["a", String(n), "b"];
    requireCoverage("complete", rows, [...rows]);
    for (const actual of [
      rows.slice(1),
      ["a", "b", String(n)],
      ["a", "a", "b"],
      new Array<string>(3),
    ]) {
      expect(() => requireCoverage("partial", rows, actual)).toThrow();
    }
    const text = `\n${"🐈".repeat(40_000)}${n}\n`;
    const pieces = auditBlocks(text);
    expect(pieces.join("") === text).toBe(true);
    expect(pieces.every((piece) => Buffer.byteLength(piece) <= 131_072)).toBe(
      true
    );
  },
  { arbitrary: { runs: 4 } }
);

const worker = `#!/usr/bin/env bun
const lines = (await Bun.stdin.text()).trim().split("\\n");
const model=process.argv[process.argv.indexOf("--model")+1];
for(const [i,line] of lines.entries()){
 const text=JSON.parse(line).message.content;
 const final=i===lines.length-1;
 if(model==="missing"&&i===0)continue;
 const receipt=model==="cut"&&i===0?"wrong":text.trim().split(" ").at(-1);
 const findings=final&&text.includes("TAIL_BLOCKER")?[{category:"omitted_decision",severity:"blocker",file:"last.test.ts",diff_excerpt:"TAIL_BLOCKER",explanation:"present",symbol_or_line:"last"}]:[];
 const structured_output={receipt,reviewed:final&&model!=="ack",summary:"audited",observed_in_diff:[],findings:model==="invalid"?null:findings};
 console.log(JSON.stringify({event:"result",result:{status:"SUCCESS",structured_output,conversation_id:model==="mix"?String(i):"a"}}));
}`;
it.prop(
  "uses complete streamed receipts, preserves blockers in late tests, and never reuses partial, stale or corrupt evidence",
  { n: Schema.Int },
  ({ n }) => {
    const root = mkdtempSync(join(tmpdir(), "audit-coverage-"));
    const cache = join(root, ".git/lion-decision-audit-cache.json");
    try {
      mkdirSync(join(root, ".git"));
      const ledger = join(root, ".lion/decisions");
      mkdirSync(ledger, { recursive: true });
      writeFileSync(join(ledger, "bad.json"), "{}");
      expect(() => loadDecisionLedger(root)).toThrow();
      writeFileSync(join(root, "agy"), worker, { mode: 0o755 });
      vi.stubEnv("PATH", `${root}:${process.env.PATH}`);
      const base = {
        intent: "r".repeat(135_000),
        decisions: [],
        repoRoot: root,
        rawDiff:
          patch("big.ts", "x".repeat(155_000)) +
          patch("last.test.ts", `TAIL_BLOCKER ${n}`),
        recordTelemetry: false,
      };
      for (const model of ["cut", "missing", "mix", "ack", "invalid"]) {
        expect(() => runDecisionAudit({ ...base, model })).toThrow();
      }
      expect(() =>
        runDecisionAudit({
          ...base,
          checkFresh: () => {
            throw new Error("changed");
          },
        })
      ).toThrow("changed");
      expect(existsSync(cache)).toBe(false);
      const cold = runDecisionAudit(base);
      expect(cold.cacheHit).toBe(false);
      expect(cold.blockers).toHaveLength(1);
      expect(cold.coverage.reduce((sum, v) => v.bytes + sum, 0)).toBe(
        Buffer.byteLength(base.rawDiff)
      );
      expect(runDecisionAudit(base).cacheHit).toBe(true);
      const entries = JSON.parse(readFileSync(cache, "utf8"));
      entries[cold.cacheKey].deliveries.pop();
      writeFileSync(cache, JSON.stringify(entries));
      expect(runDecisionAudit(base).cacheHit).toBe(false);
      const changed = runDecisionAudit({
        ...base,
        rawDiff: base.rawDiff.replace("TAIL_BLOCKER", "CLEAN"),
      });
      expect(changed.blockers).toEqual([]);
      expect(changed.cacheHit).toBe(false);
    } finally {
      vi.unstubAllEnvs();
      rmSync(root, { recursive: true, force: true });
    }
  },
  { arbitrary: { runs: 2 } }
);
