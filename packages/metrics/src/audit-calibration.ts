import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { sha256 } from "./audit-transport.ts";
import { resolveGitCommonDir } from "./decision-audit.ts";
import { type BenchCase, comparisonCases } from "./decision-calibration.ts";
import { REPOSITORY } from "./sources.ts";

const inputs = [
  "decision-audit.ts",
  "src/decision-audit.ts",
  "src/decision-calibration.ts",
  "src/audit-calibration.ts",
  "src/audit-transport.ts",
  "src/decision-schema.ts",
  "src/coverage.ts",
  "suites/decision-audit.json",
];

export const calibrationDigest = (root: string, model: string) => {
  const version = execFileSync("agy", ["--version"], {
    encoding: "utf8",
  }).trim();
  if (!(version && model)) {
    throw new Error("Missing auditor identity");
  }
  return sha256(
    JSON.stringify([
      model,
      version,
      inputs.map((path) => [
        path,
        sha256(readFileSync(join(root, "packages/metrics", path), "utf8")),
      ]),
    ])
  );
};

export const validateCalibration = (
  receipt: unknown,
  digest: string,
  ids: readonly string[]
) => {
  if (
    !(
      receipt &&
      typeof receipt === "object" &&
      "digest" in receipt &&
      receipt.digest === digest &&
      "results" in receipt &&
      Array.isArray(receipt.results) &&
      ids.length &&
      new Set(ids).size === ids.length &&
      receipt.results.length === ids.length &&
      receipt.results.every(
        (row, i) => row?.id === ids[i] && row.passed === true
      )
    )
  ) {
    throw new Error(
      "Missing, failed or stale calibration. Run bun run decisions:bench --no-cache --json"
    );
  }
};

interface BenchSuiteFile {
  readonly cases: readonly BenchCase[];
  readonly version: string;
}

export const auditCalibration = (auditModel: string) => {
  const digest = calibrationDigest(REPOSITORY, auditModel);
  const path = join(
    resolveGitCommonDir(REPOSITORY),
    "lion-calibration",
    `${digest}.json`
  );
  const suitePath = join(
    REPOSITORY,
    "packages",
    "metrics",
    "suites",
    "decision-audit.json"
  );
  const suite = JSON.parse(readFileSync(suitePath, "utf8")) as BenchSuiteFile;
  const cases = [...suite.cases, ...comparisonCases(suite.cases)];
  for (const kind of [
    "omitted_decision",
    "incidental_laundering",
    "clean_negative",
    "singleton",
    "padding",
    "unsupported_stop",
  ]) {
    if (!cases.some((c) => c.kind === kind)) {
      throw new Error(`Missing calibration class ${kind}`);
    }
  }
  const ids = cases.map((c) => c.id);
  const requireFresh = () => {
    const receipt = existsSync(path)
      ? JSON.parse(readFileSync(path, "utf8"))
      : null;
    validateCalibration(receipt, digest, ids);
    if (digest !== calibrationDigest(REPOSITORY, auditModel)) {
      throw new Error("Calibration inputs changed during review");
    }
  };
  return { digest, path, cases, ids, requireFresh };
};
