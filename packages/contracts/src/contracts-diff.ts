/**
 * High-level synchronous API for comparing AsyncAPI 3.0, OpenAPI 3.1, Avro 1.12,
 * and JSON Schema contracts using `@lionlang/core` semantic schema subtyping
 * (`schemaIncludes`) plus WFS `DatalogEngine` blast-radius rules with `why`
 * provenance explanations.
 */

import {
  DatalogEngine,
  type LogicArg,
  type Schema,
  V_NULL,
  vBool,
  vStr,
  type WhyExplanation,
} from "@lionlang/core";
import {
  type ArchCatalogSnapshot,
  type ArchitectureDiffBlastRadiusReport,
  computeArchitectureDiffBlastRadius,
  contractReportToCatalogSnapshot,
  renderArchitectureDiffMarkdown,
} from "./arch-diff.ts";
import {
  normalizeCompatStrategy,
  type SchemaCompatStrategy,
} from "./arch-diff-kernel.ts";
import {
  ingestContractSpecDocument,
  ingestContractSpecFile,
  ingestContractSpecText,
} from "./contract-ingest.ts";
import type { ContractIngestFinding } from "./ref-resolver.ts";

export interface DiffContractsOptions {
  readonly afterSnapshot?: Partial<ArchCatalogSnapshot>;
  readonly beforeSnapshot?: Partial<ArchCatalogSnapshot>;
  readonly rootDir?: string;
  readonly sourceUriAfter?: string;
  readonly sourceUriBefore?: string;
  readonly strategy?: SchemaCompatStrategy | string;
}

export interface ContractImpactTrace {
  readonly breaking: boolean | null;
  readonly detail: string;
  readonly kind: string;
  readonly messageId: string;
  readonly service: string;
  readonly team: string | null;
  readonly why: WhyExplanation;
}

export interface ContractDiffResult extends ArchitectureDiffBlastRadiusReport {
  readonly findings: readonly ContractIngestFinding[];
  readonly impacts: readonly ContractImpactTrace[];
  readonly markdown: string;
  readonly ok: boolean;
}

const STR_SCHEMA: Schema = { tag: "str" };
const BOOL_OR_NULL_SCHEMA: Schema = {
  tag: "or",
  left: { tag: "bool" },
  right: { tag: "null" },
};

const lVar = (name: string): LogicArg => ({ tag: "var", name });

const ingestContractInput = (
  input: unknown,
  sourceUri: string,
  rootDir?: string
) => {
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (
      !(
        trimmed.startsWith("{") ||
        trimmed.startsWith("[") ||
        trimmed.includes("\n") ||
        trimmed.includes(": ")
      ) &&
      (trimmed.endsWith(".json") ||
        trimmed.endsWith(".yaml") ||
        trimmed.endsWith(".yml") ||
        trimmed.endsWith(".avsc"))
    ) {
      return ingestContractSpecFile(trimmed, rootDir);
    }
    return ingestContractSpecText(input, sourceUri);
  }
  return ingestContractSpecDocument(input, sourceUri);
};

const mergeSnapshot = (
  base: ArchCatalogSnapshot,
  override?: Partial<ArchCatalogSnapshot>
): ArchCatalogSnapshot => {
  if (override === undefined) {
    return base;
  }
  return {
    messages: override.messages ?? base.messages,
    ...(override.serviceOwners === undefined
      ? base.serviceOwners === undefined
        ? {}
        : { serviceOwners: base.serviceOwners }
      : { serviceOwners: override.serviceOwners }),
  };
};

/**
 * Compares two contracts (`before` and `after`) synchronously and evaluates a
 * `@lionlang/core` `DatalogEngine` blast-radius model returning impacted
 * services alongside their causal `why` provenance proofs.
 */
export const diffContracts = (
  before: unknown,
  after: unknown,
  options: DiffContractsOptions = {}
): ContractDiffResult => {
  const strategy = normalizeCompatStrategy(options.strategy ?? "BACKWARD");
  const beforeReport = ingestContractInput(
    before,
    options.sourceUriBefore ?? "inline://before.json",
    options.rootDir
  );
  const afterReport = ingestContractInput(
    after,
    options.sourceUriAfter ?? "inline://after.json",
    options.rootDir
  );
  const beforeSnap = mergeSnapshot(
    contractReportToCatalogSnapshot(beforeReport),
    options.beforeSnapshot
  );
  const afterSnap = mergeSnapshot(
    contractReportToCatalogSnapshot(afterReport),
    options.afterSnapshot
  );
  const report = computeArchitectureDiffBlastRadius(
    beforeSnap,
    afterSnap,
    strategy
  );

  const db = new DatalogEngine();
  db.declareRelation("service_owner", [STR_SCHEMA, STR_SCHEMA]);
  db.declareRelation("contract_consumer", [STR_SCHEMA, STR_SCHEMA]);
  db.declareRelation("contract_producer", [STR_SCHEMA, STR_SCHEMA]);
  db.declareRelation("contract_change", [
    STR_SCHEMA,
    STR_SCHEMA,
    BOOL_OR_NULL_SCHEMA,
    STR_SCHEMA,
  ]);
  db.declareRelation("impacted_service", [
    STR_SCHEMA,
    STR_SCHEMA,
    STR_SCHEMA,
    BOOL_OR_NULL_SCHEMA,
    STR_SCHEMA,
  ]);

  const owners = beforeSnap.serviceOwners ?? {};
  for (const [svc, team] of Object.entries(owners)) {
    db.assertFact("service_owner", [vStr(svc), vStr(team)]);
  }
  for (const msg of beforeSnap.messages) {
    for (const consumer of msg.consumers) {
      db.assertFact("contract_consumer", [vStr(consumer), vStr(msg.id)]);
    }
    for (const producer of msg.producers) {
      db.assertFact("contract_producer", [vStr(producer), vStr(msg.id)]);
    }
  }
  for (const ch of report.changes) {
    db.assertFact("contract_change", [
      vStr(ch.messageId),
      vStr(ch.kind),
      ch.breaking === null ? V_NULL : vBool(ch.breaking),
      vStr(ch.detail),
    ]);
    if (ch.impactedConsumers.length === 0) {
      db.assertFact("contract_consumer", [
        vStr("unassigned"),
        vStr(ch.messageId),
      ]);
    }
  }

  db.addRule({
    id: "impacted_service_from_change",
    head: {
      rel: "impacted_service",
      args: [
        lVar("?svc"),
        lVar("?mid"),
        lVar("?kind"),
        lVar("?breaking"),
        lVar("?detail"),
      ],
    },
    body: [
      {
        tag: "pos",
        goal: {
          rel: "contract_change",
          args: [
            lVar("?mid"),
            lVar("?kind"),
            lVar("?breaking"),
            lVar("?detail"),
          ],
        },
      },
      {
        tag: "pos",
        goal: {
          rel: "contract_consumer",
          args: [lVar("?svc"), lVar("?mid")],
        },
      },
    ],
  });

  const snap = db.evaluateWFS();
  const rows = db.query(
    {
      rel: "impacted_service",
      args: [
        lVar("?svc"),
        lVar("?mid"),
        lVar("?kind"),
        lVar("?breaking"),
        lVar("?detail"),
      ],
    },
    snap
  );

  const impacts: ContractImpactTrace[] = [];
  for (const row of rows) {
    const svcVal = row.get("?svc");
    const midVal = row.get("?mid");
    const kindVal = row.get("?kind");
    const breakingVal = row.get("?breaking");
    const detailVal = row.get("?detail");
    if (
      svcVal?.tag !== "str" ||
      midVal?.tag !== "str" ||
      kindVal?.tag !== "str" ||
      detailVal?.tag !== "str" ||
      (breakingVal?.tag !== "bool" && breakingVal?.tag !== "null")
    ) {
      continue;
    }
    const service = svcVal.value;
    const messageId = midVal.value;
    const kind = kindVal.value;
    const breaking = breakingVal.tag === "null" ? null : breakingVal.value;
    const detail = detailVal.value;
    const why = db.why(
      "impacted_service",
      [svcVal, midVal, kindVal, breakingVal, detailVal],
      snap
    );
    impacts.push({
      breaking,
      detail,
      kind,
      messageId,
      service,
      team: owners[service] ?? null,
      why,
    });
  }

  return {
    ...report,
    findings: [...beforeReport.findings, ...afterReport.findings],
    impacts,
    markdown: renderArchitectureDiffMarkdown(report),
    ok:
      report.breakingCount === 0 &&
      report.unknownSchemaCount === 0 &&
      beforeReport.findings.length === 0 &&
      afterReport.findings.length === 0 &&
      beforeReport.kind === afterReport.kind &&
      beforeReport.kind !== "unknown",
  };
};
