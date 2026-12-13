/**
 * High-level API for comparing AsyncAPI 3.0, OpenAPI 3.1, Avro 1.12, and JSON Schema contracts
 * using `@lionlang/core` semantic schema subtyping (`schema/includes?`) plus Datalog blast-radius
 * rules with `why` provenance explanations.
 */

import { run } from "@lionlang/core/evaluation";
import { LogicDatabase } from "@lionlang/core/logic";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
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
  type ContractIngestFinding,
  ingestContractSpecDocument,
  ingestContractSpecFile,
  ingestContractSpecText,
} from "./contract-ingest.ts";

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
  readonly why: unknown;
}

export interface ContractDiffResult extends ArchitectureDiffBlastRadiusReport {
  readonly findings: readonly ContractIngestFinding[];
  readonly impacts: readonly ContractImpactTrace[];
  readonly markdown: string;
  readonly ok: boolean;
}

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
 * Compares two contracts (`before` and `after`) and evaluates a Datalog blast-radius
 * model returning impacted services alongside their `why` provenance proofs.
 */
export const diffContracts = (
  before: unknown,
  after: unknown,
  options: DiffContractsOptions = {}
): Effect.Effect<ContractDiffResult, unknown> =>
  Effect.gen(function* () {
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

    const db = new LogicDatabase();
    const facts: unknown[] = [];
    const owners = beforeSnap.serviceOwners ?? {};
    for (const [svc, team] of Object.entries(owners)) {
      facts.push(["service_owner", svc, team]);
    }
    for (const msg of beforeSnap.messages) {
      for (const consumer of msg.consumers) {
        facts.push(["contract_consumer", consumer, msg.id]);
      }
      for (const producer of msg.producers) {
        facts.push(["contract_producer", producer, msg.id]);
      }
    }
    for (const ch of report.changes) {
      facts.push([
        "contract_change",
        ch.messageId,
        ch.kind,
        ch.breaking,
        ch.detail,
      ]);
      if (ch.impactedConsumers.length === 0) {
        facts.push(["contract_consumer", "unassigned", ch.messageId]);
      }
    }

    const program = [
      "begin",
      ["relation", "service_owner", ["service", "team"]],
      ["relation", "contract_consumer", ["service", "message"]],
      ["relation", "contract_producer", ["service", "message"]],
      [
        "relation",
        "contract_change",
        ["message", "kind", "breaking", "detail"],
      ],
      [
        "relation",
        "impacted_service",
        ["service", "message", "kind", "breaking", "detail"],
      ],
      [
        "rule",
        ["impacted_service", "?svc", "?mid", "?kind", "?breaking", "?detail"],
        ["contract_change", "?mid", "?kind", "?breaking", "?detail"],
        ["contract_consumer", "?svc", "?mid"],
      ],
      ...(facts.length > 0 ? [["fact", ...facts]] : []),
      [
        "query",
        ["impacted_service", "?svc", "?mid", "?kind", "?breaking", "?detail"],
      ],
    ];
    const rows = (yield* run(program, stdlib, {
      database: db,
    })) as readonly Record<string, unknown>[];

    const impacts: ContractImpactTrace[] = [];
    for (const row of rows) {
      const service = String(row.svc ?? "");
      const messageId = String(row.mid ?? "");
      const kind = String(row.kind ?? "");
      const breaking = row.breaking === null ? null : row.breaking === true;
      const detail = String(row.detail ?? "");
      const why = yield* run(
        [
          "why",
          ["impacted_service", service, messageId, kind, breaking, detail],
        ],
        stdlib,
        { database: db }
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
  });
