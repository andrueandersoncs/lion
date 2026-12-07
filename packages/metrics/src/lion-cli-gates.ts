// Generated from specs/metrics/lion-cli-gates.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Repo-wide canonical Lion CLI gates (lion fmt --check ratchet, full lion check static lint, lion verify formal/TLA+ verification) with native Lion quantity/* dimensioned throughput and budget metrics.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] lion_gates_pass_fail_closed (proved: true, proof/valid?: true)
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { lint } from "@lionlang/core/analysis/lint";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { formatCanonicalLionJson } from "../../cli/src/arch-ops.ts";
import { verifyProgramFile } from "../../cli/src/ast-tools.ts";

export interface LionGateIssue {
  readonly detail: string;
  readonly file: string;
  readonly gate: "fmt" | "check" | "verify";
}

export interface LionQuantityMetrics {
  readonly budgetRatio: number;
  readonly filesPerSecond: number;
  readonly msPerFile: number;
  readonly unit: "ms/file";
}

export interface LionCliGatesSummary {
  readonly checkedFiles: number;
  readonly elapsedMs: number;
  readonly fmtFiles: number;
  readonly issues: readonly LionGateIssue[];
  readonly ok: boolean;
  readonly quantity: LionQuantityMetrics;
  readonly verifiedFiles: number;
}

export interface LionCliGatesOptions {
  readonly check?: boolean | undefined;
  readonly fmt?: boolean | undefined;
  readonly verify?: boolean | undefined;
}

export const CANONICAL_FMT_FILES: readonly string[] = [".lion/model.json", ".lion/evidence.json"];

export const CANONICAL_VERIFY_FILES: readonly string[] = ["packages/metrics/ops/formal-spec.lion.json", "packages/metrics/ops/tla-model.lion.json", "packages/metrics/ops/proofs/lion-cli-gates.formal.lion.json", "packages/metrics/ops/proofs/lion-cli-gates.tla.lion.json"];

export const DEFAULT_GATES_BUDGET_MS: number = 15_000;

/** Fail-closed predicate returning true iff fmt, check, and verify issue counts are all zero. */
export const isLionGatesPass = (fmtIssues: number, checkIssues: number, verifyIssues: number): boolean =>
  (fmtIssues === 0) && (checkIssues === 0) && (verifyIssues === 0);

/** Computes dimensioned gate latency (ms/file), throughput (files/s), and dimensionless budget ratio inside Lion using native quantity/* arithmetic. */
export const evaluateLionGateMetricsWithQuantity = (fileCount: number, totalMs: number, budgetMs: number = DEFAULT_GATES_BUDGET_MS): LionQuantityMetrics => {
  const safeFiles = fileCount > 0 ? fileCount : 1;
  const safeMs = totalMs > 0 ? totalMs : 1;
  const safeBudget = budgetMs > 0 ? budgetMs : DEFAULT_GATES_BUDGET_MS;
  const program = ["begin", ["define", "files", { "unit": { "file": 1 }, "value": safeFiles }], ["define", "elapsed_ms", { "unit": { "ms": 1 }, "value": safeMs }], ["define", "budget_ms", { "unit": { "ms": 1 }, "value": safeBudget }], ["define", "elapsed_s", ["quantity/divide", "elapsed_ms", { "unit": { "ms": 1, "s": -1 }, "value": 1000 }]], ["define", "ms_per_file", ["quantity/divide", "elapsed_ms", "files"]], ["define", "files_per_s", ["quantity/divide", "files", "elapsed_s"]], ["define", "budget_ratio", ["quantity/divide", "elapsed_ms", "budget_ms"]], { "budgetRatio": ["quantity/in", "budget_ratio", {  }], "filesPerSecond": ["quantity/in", "files_per_s", { "file": 1, "s": -1 }], "msPerFile": ["quantity/in", "ms_per_file", { "file": -1, "ms": 1 }] }];
  const raw = Effect.runSync(run((program as never), stdlib)) as Record<string, unknown>;
  const toNum = (v: unknown) => {
  if ((typeof v) === "number") {
    return v as number;
  }
  if (((typeof v) === "object") && (v !== null)) {
    return Number(((v as { n: bigint; d: bigint })).n) / Number(((v as { n: bigint; d: bigint })).d);
  }
  return Number(v);
};
  return { "budgetRatio": (Math.round((toNum(raw.budgetRatio) * 10_000)) / 10_000), "filesPerSecond": (Math.round((toNum(raw.filesPerSecond) * 100)) / 100), "msPerFile": (Math.round((toNum(raw.msPerFile) * 100)) / 100), "unit": "ms/file" };
};

/** Collects ratcheted canonical Lion model files checked by full static `lion check` (honoring caveat df-c-fmt-churn-and-legacy-step-compat). */
export const collectCanonicalLionCheckFiles = (repoRoot: string): readonly string[] => {
  const fixed = [".lion/model.json", "packages/history/src/plan-rules.json", "policy/invariants/lion-cli-gates.json", "packages/metrics/ops/proofs/lion-cli-gates.formal.lion.json", "packages/metrics/ops/proofs/lion-cli-gates.tla.lion.json"];
  return fixed.filter(((rel) => existsSync(join(repoRoot, rel))));
};

/** Checks ratcheted canonical Lion models against deterministic `lion fmt --check` formatting. */
export const auditCanonicalLionFmt = (repoRoot: string, files: readonly string[] = CANONICAL_FMT_FILES): readonly LionGateIssue[] => {
  const issues = [] as LionGateIssue[];
  for (const rel of files) {
    {
      const abs = join(repoRoot, rel);
      if (!(existsSync(abs))) {
        continue;
      }
      try {
        {
          const raw = readFileSync(abs, "utf8");
          const parsed = JSON.parse(raw);
          const canon = formatCanonicalLionJson(parsed);
          if (raw !== canon) {
            issues.push({ "detail": "file is not canonically formatted by lion fmt", "file": rel, "gate": "fmt" });
          }
        }
      } catch (err) {
        issues.push({ "detail": (err instanceof Error ? err.message : String(err)), "file": rel, "gate": "fmt" });
      }
    }
  }
  return issues;
};

/** Runs full static Lion `lint()` (backing `lion check`) over canonical Lion models. */
export const auditCanonicalLionCheck = (repoRoot: string, files: readonly string[] | undefined): readonly LionGateIssue[] => {
  const targets = files ?? collectCanonicalLionCheckFiles(repoRoot);
  const issues = [] as LionGateIssue[];
  for (const rel of targets) {
    {
      const abs = join(repoRoot, rel);
      if (!(existsSync(abs))) {
        continue;
      }
      try {
        {
          const parsed = JSON.parse(readFileSync(abs, "utf8"));
          const warnings = Effect.runSync(lint(parsed));
          for (const w of warnings) {
            issues.push({ "detail": `${w.at}: ${w.warning}`, "file": rel, "gate": "check" });
          }
        }
      } catch (err) {
        issues.push({ "detail": (err instanceof Error ? err.message : String(err)), "file": rel, "gate": "check" });
      }
    }
  }
  return issues;
};

/** Runs `lion verify` (verifyProgramFile) over canonical standalone formal-spec and TLA+ proof programs. */
export const auditCanonicalLionVerify = async (repoRoot: string, files: readonly string[] = CANONICAL_VERIFY_FILES): Promise<readonly LionGateIssue[]> => {
  const issues = [] as LionGateIssue[];
  for (const rel of files) {
    {
      const abs = join(repoRoot, rel);
      if (!(existsSync(abs))) {
        continue;
      }
      try {
        {
          const res = await Effect.runPromise(verifyProgramFile(abs, {  }));
          if (!(res.ok)) {
            issues.push({ "detail": "lion verify reported unverified or failing definition(s)", "file": rel, "gate": "verify" });
          }
        }
      } catch (err) {
        issues.push({ "detail": (err instanceof Error ? err.message : String(err)), "file": rel, "gate": "verify" });
      }
    }
  }
  return issues;
};

/** Executes selected canonical Lion CLI gates (fmt, check, verify) and attaches native Lion quantity/* timing metrics. */
export const runAllLionCliGates = async (repoRoot: string, options: LionCliGatesOptions = {  }): Promise<LionCliGatesSummary> => {
  const started = performance.now();
  const anySelected = (options.fmt === true) || (options.check === true) || (options.verify === true);
  const runFmt = anySelected ? (options.fmt === true) : true;
  const runCheck = anySelected ? (options.check === true) : true;
  const runVerify = anySelected ? (options.verify === true) : true;
  const checkTargets = runCheck ? collectCanonicalLionCheckFiles(repoRoot) : [];
  const fmtIssues = runFmt ? auditCanonicalLionFmt(repoRoot, CANONICAL_FMT_FILES) : [];
  const checkIssues = runCheck ? auditCanonicalLionCheck(repoRoot, checkTargets) : [];
  const verifyIssues = runVerify ? (await auditCanonicalLionVerify(repoRoot, CANONICAL_VERIFY_FILES)) : [];
  const issues = [...(fmtIssues), ...(checkIssues), ...(verifyIssues)];
  const elapsedMs = Math.max(1, Math.round((performance.now() - started)));
  const fmtCount = runFmt ? CANONICAL_FMT_FILES.length : 0;
  const verifyCount = runVerify ? CANONICAL_VERIFY_FILES.length : 0;
  const totalFiles = fmtCount + checkTargets.length + verifyCount;
  const quantity = evaluateLionGateMetricsWithQuantity(totalFiles, elapsedMs, DEFAULT_GATES_BUDGET_MS);
  return { "checkedFiles": checkTargets.length, elapsedMs, "fmtFiles": fmtCount, issues, "ok": isLionGatesPass(fmtIssues.length, checkIssues.length, verifyIssues.length), quantity, "verifiedFiles": verifyCount };
};
