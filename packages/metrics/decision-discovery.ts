/** Inventory the current checkout, including untracked source, without executing it. */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createKernel,
  type DatalogEngine,
  decodeWire,
  encodeWire,
  type JsonExpr,
  type WfsSnapshot,
} from "@lionlang/core";
import { auditCalibration } from "./src/audit-calibration.ts";
import { DEFAULT_AUDIT_MODEL } from "./src/decision-audit.ts";
import {
  loadDecisionLedger,
  validateDecisionRecords,
} from "./src/decision-schema.ts";
import { assess, verifyAssessments } from "./src/discovery/assess.ts";
import {
  calibrateDiscovery,
  checkWithheld,
  verifyDiscovery,
} from "./src/discovery/calibrate.ts";
import { decisionProgram, fact } from "./src/discovery/collect.ts";
import { reviewAnchors, reviewFacts } from "./src/discovery/review.ts";
import { cleanGitEnv } from "./src/git-env.ts";
import { runMetricsCli } from "./src/report.ts";
import { isMeasured, REPOSITORY } from "./src/sources.ts";

const unwrapQuote = (value: unknown): unknown =>
  Array.isArray(value) && value.length === 2 && value[0] === "quote"
    ? value[1]
    : value;

const loadDiscoveryDb = (program: readonly unknown[]): DatalogEngine => {
  const kernel = createKernel({ fuelBudget: 500_000 });
  const decls: JsonExpr[] = [];
  const factForms: (readonly unknown[])[] = [];
  for (const form of program.slice(1)) {
    if (Array.isArray(form) && form[0] === "fact") {
      factForms.push(form);
    } else {
      decls.push(form as JsonExpr);
    }
  }
  const init = kernel.eval(["begin", ...decls]);
  if (init.tag !== "ok") {
    throw new Error(
      `Failed to load discovery model: ${init.tag === "err" ? init.error : init.tag}`
    );
  }
  const db = kernel.state.db;
  for (const f of factForms) {
    if (typeof f[1] !== "string") {
      throw new Error(`Malformed discovery fact: ${JSON.stringify(f)}`);
    }
    const res = db.assertFact(
      f[1],
      f.slice(2).map((a) => decodeWire(unwrapQuote(a)))
    );
    if (res.tag !== "ok") {
      throw new Error(
        `Failed to assert discovery fact ${f[1]}: ${res.tag === "err" ? res.error : res.tag}`
      );
    }
  }
  return db;
};

const queryRows = (
  db: DatalogEngine,
  rel: string,
  cols: readonly string[],
  snap: WfsSnapshot
): Record<string, unknown>[] => {
  const rows = db.query(
    { rel, args: cols.map((c) => ({ tag: "var", name: `?${c}` })) },
    snap
  );
  return rows.map((env) => {
    const out: Record<string, unknown> = {};
    for (const c of cols) {
      const v = env.get(`?${c}`);
      out[c] = v === undefined ? undefined : encodeWire(v);
    }
    return out;
  });
};

const args = runMetricsCli(
  { name: "decision-discovery", knownFlags: ["database", "check"] },
  process.argv.slice(2)
);
if (args.rest.length || (args.flag("database") && args.flag("check"))) {
  throw new Error("Usage: bun run decisions:discover [--database | --check]");
}
const decode = (bytes: Buffer) =>
  new TextDecoder("utf8", { fatal: true }).decode(bytes);
const deletedFiles = new Set(
  decode(
    execFileSync(
      "git",
      ["ls-files", "-z", "--deleted", "--", "packages", "policy/invariants"],
      { cwd: REPOSITORY, env: cleanGitEnv() }
    )
  ).split("\0")
);
const files = decode(
  execFileSync(
    "git",
    [
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      "packages",
      "policy/invariants",
    ],
    { cwd: REPOSITORY, env: cleanGitEnv() }
  )
)
  .split("\0")
  .filter(
    (path) =>
      !deletedFiles.has(path) &&
      (/^policy\/invariants\/.*\.json$/.test(path) ||
        (/^packages\/[^/]+\/(?:src\/.*|[^/]+)\.(?:tsx?|json)$/.test(path) &&
          !path.endsWith(".d.ts") &&
          !/\.(?:test|spec)\./.test(path) &&
          (isMeasured(path) ||
            (/\/src\/.*\.json$/.test(path) && !path.includes("/tests/")))))
  )
  .sort();
const sources = files.map((path) => {
  const file = join(REPOSITORY, path);
  if (!lstatSync(file).isFile()) {
    throw new Error(`Not a regular file: ${path}`);
  }
  return { path, text: decode(readFileSync(file)) };
});
const records = loadDecisionLedger(REPOSITORY);
const issues = validateDecisionRecords(records);
if (!records.length || issues.length) {
  throw new Error(
    `Invalid or missing decision ledger: ${JSON.stringify(issues)}`
  );
}
const program = decisionProgram(sources, records);
const db = loadDiscoveryDb(program);
const snap = db.evaluateWFS();
const statuses = queryRows(
  db,
  "decision_status",
  ["file", "kind", "expression", "state"],
  snap
);
const counts: Record<string, number> = {};
for (const { state } of statuses) {
  const key = String(state);
  counts[key] = (counts[key] ?? 0) + 1;
}
const reviews = reviewAnchors(sources, records);
const anchorCounts = Object.fromEntries(
  Object.entries(Object.groupBy(reviews, (r) => r.state)).map(([key, rows]) => [
    key,
    rows?.length,
  ])
);
if (
  reviews.some((r) => r.state === "missing") ||
  new Set(reviews.map((r) => r.id)).size !==
    records.filter((r) => r.status === "active").length
) {
  throw new Error("Missing active anchor evidence");
}

const maskedDb = loadDiscoveryDb(decisionProgram(sources, []));
const maskedSnap = maskedDb.evaluateWFS();
const withheld = checkWithheld(
  statuses,
  queryRows(
    maskedDb,
    "decision_status",
    ["file", "kind", "expression", "state"],
    maskedSnap
  ),
  records
);
const positions = queryRows(
  db,
  "decision_site",
  ["file", "kind", "expression", "position"],
  snap
);
const unmatched = new Set(
  statuses
    .filter((s) => s.state === "unmatched")
    .map((s) => JSON.stringify([s.file, s.kind, s.expression]))
);
const assessments = assess(
  sources,
  positions.filter((s) =>
    unmatched.has(JSON.stringify([s.file, s.kind, s.expression]))
  )
);
const calibration = calibrateDiscovery();
const auditorFact = () => {
  const model = process.env.LION_AUDIT_MODEL ?? DEFAULT_AUDIT_MODEL;
  let digest = "";
  try {
    const current = auditCalibration(model);
    digest = current.digest;
    current.requireFresh();
    return fact(
      "decision_auditor",
      model,
      digest,
      "fresh",
      `${current.ids.length} cases passed`
    );
  } catch (error) {
    return fact("decision_auditor", model, digest, "unknown", String(error));
  }
};
if (args.flag("database")) {
  console.log(
    JSON.stringify([
      ...program,
      ...reviewFacts(records, reviews),
      ...assessments.map((a) =>
        fact(
          "decision_assessment",
          a.file,
          a.kind,
          a.expression,
          a.position,
          a.context,
          a.observation,
          a.probe,
          a.verdict
        )
      ),
      auditorFact(),
      [
        "fact",
        "decision_measurement",
        ["quote", "controls_found"],
        calibration.hits,
        calibration.positives,
      ],
      [
        "fact",
        "decision_measurement",
        ["quote", "false_alarms"],
        calibration.falseAlarms,
        0,
      ],
      [
        "fact",
        "decision_measurement",
        ["quote", "links_recovered"],
        withheld.recovered,
        withheld.linked,
      ],
      [
        "fact",
        "decision_measurement",
        ["quote", "records_reviewed"],
        new Set(reviews.map((r) => r.id)).size,
        withheld.activeRecords,
      ],
    ])
  );
} else if (args.flag("check")) {
  const inputs = queryRows(db, "decision_input", ["file", "digest"], snap);
  const digests = new Map(inputs.map((row) => [row.file, row.digest]));
  if (
    inputs.length !== sources.length ||
    sources.some(
      (s) =>
        digests.get(s.path) !==
        createHash("sha256").update(s.text).digest("hex")
    )
  ) {
    throw new Error("Discovery source inventory mismatch");
  }
  verifyAssessments(sources, records, assessments);
  verifyDiscovery(statuses, positions, records, calibration);
  const { withoutExactSite, ...coverage } = withheld;
  console.log(
    JSON.stringify({
      files: files.length,
      sites: positions.length,
      counts,
      assessedLocations: assessments.length,
      anchorCounts,
      coverage,
      calibration,
    })
  );
} else {
  const owners = queryRows(
    db,
    "decision_link",
    ["file", "kind", "expression", "record"],
    snap
  );
  const key = (row: Record<string, unknown>) =>
    JSON.stringify([row.file, row.kind, row.expression]);
  const locations = Map.groupBy(positions, key);
  const links = Map.groupBy(owners, key);
  const candidates = statuses.map((row) => ({
    ...row,
    positions: locations.get(key(row))?.map((s) => s.position),
    records: links.get(key(row))?.map((s) => s.record) ?? [],
  }));
  console.log(
    JSON.stringify({
      files: files.length,
      sites: positions.length,
      counts,
      withheld,
      calibration,
      candidates,
      assessments,
      reviews,
    })
  );
}
