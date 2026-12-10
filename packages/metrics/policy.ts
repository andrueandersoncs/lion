/**
 * CLI entrypoint for evaluating Lion declarative repository policy invariants and --budget ceiling headroom.
 */

import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Effect } from "effect";
import { cleanGitEnv } from "./src/git-env.ts";
import {
  readPolicyFiresSafe,
  recordIterationTimingSafe,
  recordPolicyFiresSafe,
} from "./src/iteration-speed-telemetry.ts";
import { load } from "./src/lion.ts";
import { collectOuterHostBoundaryAtoms } from "./src/policy/outer-host-boundary.ts";
import { collectToolingFileSizeMeasurements } from "./src/policy/tooling-file-size-ceiling.ts";
import {
  collectRepoFacts,
  createPolicyProofEnvelope,
  diffRepoPolicy,
  evaluateRepoPolicy,
  formatPolicyHint,
  loadPolicyProgram,
} from "./src/policy.ts";
import {
  retireFloorEntryWithDecision,
  writeOrAppendRatchetSnapshots,
} from "./src/ratchet-retire-cli.ts";
import { assertKnownFlags, readArguments, table } from "./src/report.ts";
import { CORE, REPOSITORY } from "./src/sources.ts";

interface CeilingBudgetRow {
  readonly actual: number;
  readonly ceiling: number;
  readonly kind: "host-loc" | "legacy-file" | "tooling-file";
  readonly pct: number;
  readonly remaining: number;
  readonly subject: string;
}

const readHostLocCeilings = (repoRoot: string): ReadonlyMap<string, number> => {
  const invRaw = JSON.parse(
    readFileSync(
      join(repoRoot, "policy/invariants/outer-host-boundary.json"),
      "utf8"
    )
  ) as readonly unknown[];
  const locCeilings = new Map<string, number>();
  for (const form of invRaw.slice(1)) {
    if (!Array.isArray(form) || form[0] !== "fact") {
      continue;
    }
    for (const item of form.slice(1)) {
      if (
        Array.isArray(item) &&
        item[0] === "package_host_loc_ceiling" &&
        typeof item[1] === "string" &&
        typeof item[2] === "number"
      ) {
        locCeilings.set(item[1], item[2]);
      }
    }
  }
  return locCeilings;
};

const collectCeilingBudgetRows = (
  repoRoot: string
): readonly CeilingBudgetRow[] => {
  const rows = [] as CeilingBudgetRow[];
  const locCeilings = readHostLocCeilings(repoRoot);
  for (const atom of collectOuterHostBoundaryAtoms(repoRoot)) {
    if (!Array.isArray(atom) || atom[0] !== "package_host_loc") {
      continue;
    }
    const pkg = Array.isArray(atom[1]) ? String(atom[1][1]) : String(atom[1]);
    const actual = Number(atom[2]);
    const ceiling = locCeilings.get(pkg) ?? 0;
    if (ceiling > 0) {
      rows.push({
        actual,
        ceiling,
        kind: "host-loc",
        pct: Math.round((actual / ceiling) * 1000) / 10,
        remaining: ceiling - actual,
        subject: `packages/${pkg} (host LOC)`,
      });
    }
  }
  for (const m of collectToolingFileSizeMeasurements(repoRoot)) {
    const pct = Math.round((m.actual / m.ceiling) * 1000) / 10;
    if (pct >= 75 || m.isLegacy) {
      rows.push({
        actual: m.actual,
        ceiling: m.ceiling,
        kind: m.isLegacy ? "legacy-file" : "tooling-file",
        pct,
        remaining: m.ceiling - m.actual,
        subject: m.path,
      });
    }
  }
  return rows.sort(
    (a, b) => b.pct - a.pct || a.subject.localeCompare(b.subject)
  );
};

const printCeilingBudget = (rows: readonly CeilingBudgetRow[]): void => {
  console.log("\nCeiling Headroom Budget (packages + tooling files >= 75%):");
  console.log(
    table([
      ["Subject", "Kind", "Actual / Ceiling", "Remaining", "% Used"],
      ...rows.map((r) => [
        r.subject,
        r.kind,
        `${r.actual} / ${r.ceiling}`,
        String(r.remaining),
        `${r.pct.toFixed(1)}%`,
      ]),
    ])
  );
};

/** Prints how many recorded policy runs each invariant file's violation kinds fired in, and lists invariants that never fired (HIGH-GENIUS-REVIEW.md #2: delete what never catches anything). */
const printPolicyFireLedger = (repoRoot: string): void => {
  const fires = readPolicyFiresSafe(repoRoot);
  const byKind = new Map<string, number>(
    fires.map((r) => [r.kind, r.fires] as [string, number])
  );
  const runs = byKind.get("*") ?? 0;
  const dir = join(repoRoot, "policy/invariants");
  const never = [] as string[];
  let firedCount = 0;
  for (const file of readdirSync(dir).sort()) {
    if (!file.endsWith(".json")) {
      continue;
    }
    const text = readFileSync(join(dir, file), "utf8");
    const kinds = Array.from(
      text.matchAll(/"policy_violation",\s*"([^"]+)"/g)
    ).map((m) => m.at(1) ?? "");
    const total = kinds.reduce((acc, k) => acc + (byKind.get(k) ?? 0), 0);
    if (total > 0) {
      firedCount += 1;
      continue;
    }
    never.push(file.replace(".json", ""));
  }
  console.log(
    `\nPolicy fire ledger: ${String(runs)} recorded run(s); ${String(firedCount)} invariant file(s) have caught something, ${String(never.length)} never have:`
  );
  for (const name of never) {
    console.log(`  never fired: ${name}`);
  }
};

/** Resolves the primary checkout (parent of the shared git common dir) that a linked worktree such as a merge-queue batch worktree was created from, or undefined when unavailable. */
const resolvePrimaryCheckoutRoot = (repoRoot: string): string | undefined => {
  const res = spawnSync(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    { cwd: repoRoot, encoding: "utf8", env: cleanGitEnv() }
  );
  if (res.status !== 0) {
    return undefined;
  }
  const commonDir = String(res.stdout ?? "").trim();
  if (commonDir.length === 0) {
    return undefined;
  }
  return resolve(dirname(commonDir));
};

const main = Effect.gen(function* () {
  const policyT0 = Date.now();
  const args = readArguments(process.argv.slice(2), [
    "attest",
    "retire-floor",
    "reason",
    "topic",
  ]);
  assertKnownFlags("policy", args, [
    "attest",
    "budget",
    "json",
    "new-only",
    "ratchet-snapshot",
    "retire-floor",
    "reason",
    "topic",
  ]);
  const retireFloorId = args.option("retire-floor");
  if (retireFloorId !== undefined) {
    const reason = args.option("reason") ?? "";
    if (reason.trim().length === 0) {
      console.error(
        'Usage: bun run policy --retire-floor <id> --reason "<why>" [--topic <slug>]'
      );
      process.exitCode = 1;
      return;
    }
    const res = retireFloorEntryWithDecision(
      REPOSITORY,
      retireFloorId,
      reason,
      args.option("topic"),
      undefined
    );
    console.log(
      `${"Created decision note "}${res.notePath}${" and appended SHA-256 override "}${res.snapshotId}${" to "}${res.floorPath}`
    );
    return;
  }
  if (args.flag("ratchet-snapshot")) {
    const snapRes = writeOrAppendRatchetSnapshots(REPOSITORY, undefined);
    if (!snapRes.ok) {
      console.error(
        "Ratchet snapshot REFUSED (widening or tampering detected):"
      );
      for (const msg of snapRes.violations) {
        console.error(`${"  "}${msg}`);
      }
      process.exitCode = 1;
      return;
    }
    console.log(
      `${"Updated SHA-256 ledgers "}${snapRes.baselinePath}${" & "}${snapRes.floorPath}${" ("}${String(snapRes.ceilingCount)}${" ceilings/floors, "}${String(snapRes.policyRuleCount)}${" verified policy rules)"}`
    );
    return;
  }
  const showBudget = args.flag("budget");
  const showJson = args.flag("json");
  const lion = yield* load(join(REPOSITORY, CORE));
  const policyProgram = loadPolicyProgram(REPOSITORY);
  const facts = collectRepoFacts(REPOSITORY, lion);
  const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
  if (args.flag("new-only")) {
    const baseRoot = resolvePrimaryCheckoutRoot(REPOSITORY);
    if (baseRoot !== undefined && baseRoot !== resolve(REPOSITORY)) {
      const baseFacts = collectRepoFacts(baseRoot, lion);
      const diff = yield* diffRepoPolicy(lion, policyProgram, baseFacts, facts);
      const tolerated =
        diff.current.violations.length - diff.newViolations.length;
      if (diff.newViolations.length === 0) {
        console.log(
          `Lion repo policy RATCHET PASSED (0 new violations vs ${baseRoot}; ${tolerated} pre-existing tolerated, ${diff.resolvedViolations.length} resolved)`
        );
      } else {
        console.error(
          `Lion repo policy RATCHET FAILED (${diff.newViolations.length} new violation(s) vs ${baseRoot}):`
        );
        for (const nv of diff.newViolations) {
          console.error(`  [${nv.kind}] ${nv.subject} — ${nv.detail}`);
          const nvHint = formatPolicyHint(nv);
          if (nvHint !== undefined) {
            console.error(`    hint: ${nvHint}`);
          }
        }
        process.exitCode = 1;
      }
      recordPolicyFiresSafe(diff.newViolations.map((v) => v.kind));
      recordIterationTimingSafe({
        detail: "bun run policy --new-only",
        durationMs: Date.now() - policyT0,
        loopKind: "merge_queue",
        ok: diff.newViolations.length === 0,
        phase: "policy",
        source: "policy-cli",
      });
      return;
    }
  }
  const budgetRows = collectCeilingBudgetRows(REPOSITORY);
  const tightRows = budgetRows.filter((r) => r.pct >= 95);
  if (showJson) {
    console.log(
      JSON.stringify(
        showBudget ? { ...report, budget: budgetRows } : report,
        null,
        2
      )
    );
  } else if (report.ok) {
    console.log(
      `Lion repo policy PASSED (${report.factCount} facts checked, 0 violations)`
    );
    if (showBudget) {
      printCeilingBudget(budgetRows);
      printPolicyFireLedger(REPOSITORY);
    } else if (tightRows.length > 0) {
      console.log(
        `  headroom advisory: ${tightRows.length} ceiling(s) >= 95% full (tightest: ${tightRows[0]?.subject} at ${tightRows[0]?.pct.toFixed(1)}%) — run \`bun run policy --budget\``
      );
    }
  } else {
    console.error(
      `Lion repo policy FAILED (${report.violations.length} violation(s) across ${report.factCount} facts):`
    );
    for (const v of report.violations) {
      console.error(
        `  [${v.kind}] ${v.subject} — ${v.detail} (proof/valid?: ${v.proofValid})`
      );
      const hint = formatPolicyHint(v);
      if (hint !== undefined) {
        console.error(`    hint: ${hint}`);
      }
    }
    if (showBudget) {
      printCeilingBudget(budgetRows);
      printPolicyFireLedger(REPOSITORY);
    }
  }
  const attestDir = args.option("attest");
  if (attestDir !== undefined) {
    const att = yield* createPolicyProofEnvelope(report, {
      writeDir: attestDir,
    });
    if (!att.bundle.ok) {
      process.exitCode = 1;
    }
  }
  recordPolicyFiresSafe(report.violations.map((v) => v.kind));
  recordIterationTimingSafe({
    detail: "bun run policy",
    durationMs: Date.now() - policyT0,
    loopKind: "inner_loop",
    ok: report.ok,
    phase: "policy",
    source: "policy-cli",
  });
  if (!report.ok) {
    process.exitCode = 1;
  }
});

Effect.runPromise(main);
