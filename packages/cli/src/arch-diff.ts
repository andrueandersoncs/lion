// Generated from specs/cli/arch-diff.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Baseline-graph ArchitectureDiff blast-radius classifier powered by @lionlang/core native schema/includes? directional compatibility with reader-default normalization and explicit schemaUnknown reporting.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { run } from "@lionlang/core/evaluation/evaluate";
import { isPlainObject } from "@lionlang/core/logic/terms";
import { safeStdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { type ArchImpactKind, classifyArchImpactKind, classifySchemaCompatDirection, isBreakingArchImpact, normalizeCompatStrategy, type SchemaCompatStrategy, type SchemaCompatVerdict } from "./arch-diff-kernel.ts";
import { type ContractIngestReport, convertAvroToLionSchema, convertJsonSchemaToLionSchema } from "./contract-ingest.ts";

export interface ArchCatalogMessage {
  readonly consumers: readonly string[];
  readonly id: string;
  readonly ownerTeam?: string | undefined;
  readonly producers: readonly string[];
  readonly rawSchema?: Record<string, unknown> | undefined;
}

export interface ArchCatalogSnapshot {
  readonly messages: readonly ArchCatalogMessage[];
  readonly serviceOwners?: Readonly<Record<string, string>> | undefined;
}

export interface SchemaCompatCheckResult {
  readonly breaking: boolean | null;
  readonly newSubOld: boolean;
  readonly oldSubNew: boolean;
  readonly schemaUnknown: boolean;
  readonly strategy: SchemaCompatStrategy;
  readonly verdict: SchemaCompatVerdict;
}

export interface ArchDiffChangeRecord {
  readonly breaking: boolean | null;
  readonly detail: string;
  readonly impactedConsumers: readonly string[];
  readonly impactedTeams: readonly string[];
  readonly kind: ArchImpactKind;
  readonly messageId: string;
  readonly schemaUnknown?: boolean | undefined;
}

export interface ArchitectureDiffBlastRadiusReport {
  readonly breakingCount: number;
  readonly changes: readonly ArchDiffChangeRecord[];
  readonly impactedConsumers: readonly string[];
  readonly impactedTeams: readonly string[];
  readonly strategy: SchemaCompatStrategy;
  readonly unknownSchemaCount: number;
}

/** Normalizes JSON Schema or Avro schemas into Lion schema ASTs while relaxing required fields that carry explicit reader defaults (caveat even-c-schema-default-value-semantics) before invoking @lionlang/core schema/includes?. */
export const normalizeSchemaForCompat = (rawSchema: unknown): { readonly known: boolean; readonly lionSchema: unknown } => {
  if (!(isPlainObject(rawSchema))) {
    return { "known": false, "lionSchema": undefined };
  }
  const rec = rawSchema as Record<string, unknown>;
  if ((rec["type"] === "record") && Array.isArray(rec["fields"])) {
    {
      const shape = {  } as Record<string, unknown>;
      for (const f of rec["fields"] as unknown[]) {
        if (isPlainObject(f)) {
          {
            const fr = f as Record<string, unknown>;
            const fn = String((fr["name"] ?? ""));
            if (fn.length === 0) {
              continue;
            }
            const inner = convertAvroToLionSchema(fr["type"]);
            const hasDefault = Object.hasOwn(fr, "default");
            shape[fn] = hasDefault ? ["schema/optional", inner] : inner;
          }
        }
      }
      return { "known": true, "lionSchema": shape };
    }
  }
  if (isPlainObject(rec["properties"]) || ((typeof rec["type"]) === "string") || Array.isArray(rec["enum"])) {
    {
      if (!(isPlainObject(rec["properties"]))) {
        return { "known": true, "lionSchema": convertJsonSchemaToLionSchema(rec) };
      }
      const props = rec["properties"] as Record<string, unknown>;
      const reqArr = rec["required"];
      const reqSet = new Set<string>();
      if (Array.isArray(reqArr)) {
        for (const rq of reqArr) {
          reqSet.add(String(rq));
        }
      }
      const shape = {  } as Record<string, unknown>;
      for (const entry of Object.entries(props)) {
        {
          const k = entry[0];
          const v = entry[1];
          const sub = convertJsonSchemaToLionSchema(v);
          const hasDefault = isPlainObject(v) && Object.hasOwn((v as Record<string, unknown>), "default");
          shape[k] = reqSet.has(k) && !(hasDefault) ? sub : ["schema/optional", sub];
        }
      }
      return { "known": true, "lionSchema": shape };
    }
  }
  return { "known": false, "lionSchema": undefined };
};

/** Evaluates directional BACKWARD/FORWARD/FULL/NONE schema compatibility directly via @lionlang/core native schema/includes? after reader-default normalization. */
export const checkDirectionalSchemaCompat = (oldSchema: unknown, newSchema: unknown, strategyRaw: string = "BACKWARD"): SchemaCompatCheckResult => {
  const strategy = normalizeCompatStrategy(strategyRaw);
  if (strategy === "NONE") {
    return { "breaking": false, "newSubOld": true, "oldSubNew": true, "schemaUnknown": false, strategy, "verdict": "compatible" };
  }
  const oldNorm = normalizeSchemaForCompat(oldSchema);
  const newNorm = normalizeSchemaForCompat(newSchema);
  const known = oldNorm.known && newNorm.known;
  if (!(known)) {
    return { "breaking": null, "newSubOld": false, "oldSubNew": false, "schemaUnknown": true, strategy, "verdict": "unknown" };
  }
  try {
    {
      const prog = ["begin", ["schema", "OldContract", oldNorm.lionSchema], ["schema", "NewContract", newNorm.lionSchema], { "newSubOld": ["schema/includes?", "NewContract", "OldContract"], "oldSubNew": ["schema/includes?", "OldContract", "NewContract"] }];
      const res = Effect.runSync(run(prog, safeStdlib)) as { readonly newSubOld: boolean; readonly oldSubNew: boolean };
      const oldSubNew = res.oldSubNew === true;
      const newSubOld = res.newSubOld === true;
      const verdict = classifySchemaCompatDirection(oldSubNew, newSubOld, true, strategy);
      return { "breaking": (verdict === "breaking"), newSubOld, oldSubNew, "schemaUnknown": false, strategy, verdict };
    }
  } catch (evalErr) {
    return { "breaking": null, "newSubOld": false, "oldSubNew": false, "schemaUnknown": true, strategy, "verdict": "unknown" };
  }
};

/** Computes a baseline-graph ArchitectureDiff blast-radius report classifying schema_breaking_change, message_removed, producer_removed, and consumer_removed with impacted consumers and owning teams. */
export const computeArchitectureDiffBlastRadius = (baseline: ArchCatalogSnapshot, proposed: ArchCatalogSnapshot, strategyRaw: string = "BACKWARD"): ArchitectureDiffBlastRadiusReport => {
  const strategy = normalizeCompatStrategy(strategyRaw);
  const owners = baseline.serviceOwners ?? {  };
  const teamsFor = (svcs: readonly string[]) => {
  const ts = new Set<string>();
  for (const sv of svcs) {
    {
      const tm = owners[sv];
      if ((tm !== undefined) && (tm.length > 0)) {
        ts.add(tm);
      }
    }
  }
  return (Array.from(ts)).sort();
};
  const baseMap = new Map<string, ArchCatalogMessage>();
  for (const m of baseline.messages) {
    baseMap.set(m.id, m);
  }
  const propMap = new Map<string, ArchCatalogMessage>();
  for (const m of proposed.messages) {
    propMap.set(m.id, m);
  }
  const changes = [] as ArchDiffChangeRecord[];
  const allConsumers = new Set<string>();
  const allTeams = new Set<string>();
  let breakingCount: number = 0;
  let unknownSchemaCount: number = 0;
  const sortedBaseIds = (Array.from(baseMap.keys())).sort();
  for (const mid of sortedBaseIds) {
    {
      const bm = baseMap.get(mid);
      if (bm === undefined) {
        continue;
      }
      const pm = propMap.get(mid);
      const baseConsumers = (bm.consumers.slice()).sort();
      const baseTeams = teamsFor(baseConsumers);
      if (pm === undefined) {
        {
          const k = classifyArchImpactKind("message_removed");
          if (isBreakingArchImpact(k)) {
            breakingCount += 1;
          }
          for (const c of baseConsumers) {
            allConsumers.add(c);
          }
          for (const t of baseTeams) {
            allTeams.add(t);
          }
          changes.push({ "breaking": true, "detail": `Message \`${mid}\` removed from catalog`, "impactedConsumers": baseConsumers, "impactedTeams": baseTeams, "kind": k, "messageId": mid });
          continue;
        }
      }
      const propProdSet = new Set<string>(pm.producers);
      for (const prod of bm.producers) {
        if (!(propProdSet.has(prod))) {
          {
            const k = classifyArchImpactKind("producer_removed");
            breakingCount += 1;
            for (const c of baseConsumers) {
              allConsumers.add(c);
            }
            for (const t of baseTeams) {
              allTeams.add(t);
            }
            changes.push({ "breaking": true, "detail": `Producer \`${prod}\` removed from \`${mid}\``, "impactedConsumers": baseConsumers, "impactedTeams": baseTeams, "kind": k, "messageId": mid });
          }
        }
      }
      const propConsSet = new Set<string>(pm.consumers);
      for (const cons of bm.consumers) {
        if (!(propConsSet.has(cons))) {
          {
            const k = classifyArchImpactKind("consumer_removed");
            const cTeams = teamsFor([cons]);
            breakingCount += 1;
            allConsumers.add(cons);
            for (const t of cTeams) {
              allTeams.add(t);
            }
            changes.push({ "breaking": true, "detail": `Consumer \`${cons}\` removed from \`${mid}\``, "impactedConsumers": [cons], "impactedTeams": cTeams, "kind": k, "messageId": mid });
          }
        }
      }
      if ((bm.rawSchema !== undefined) || (pm.rawSchema !== undefined)) {
        {
          const compat = checkDirectionalSchemaCompat(bm.rawSchema, pm.rawSchema, strategy);
          if (compat.schemaUnknown) {
            {
              unknownSchemaCount += 1;
              changes.push({ "breaking": null, "detail": `Schema for \`${mid}\` could not be parsed cleanly (breaking=null)`, "impactedConsumers": baseConsumers, "impactedTeams": baseTeams, "kind": "non_breaking", "messageId": mid, "schemaUnknown": true });
            }
          } else if (compat.breaking === true) {
            {
              const k = classifyArchImpactKind("schema_breaking_change");
              breakingCount += 1;
              for (const c of baseConsumers) {
                allConsumers.add(c);
              }
              for (const t of baseTeams) {
                allTeams.add(t);
              }
              changes.push({ "breaking": true, "detail": `Breaking ${strategy} schema change on \`${mid}\` (Old<=New=${compat.oldSubNew}, New<=Old=${compat.newSubOld})`, "impactedConsumers": baseConsumers, "impactedTeams": baseTeams, "kind": k, "messageId": mid, "schemaUnknown": false });
            }
          }
        }
      }
    }
  }
  return { breakingCount, changes, "impactedConsumers": (Array.from(allConsumers)).sort(), "impactedTeams": (Array.from(allTeams)).sort(), strategy, unknownSchemaCount };
};

/** Renders a concise PR Markdown blast-radius report from computeArchitectureDiffBlastRadius. */
export const renderArchitectureDiffMarkdown = (report: ArchitectureDiffBlastRadiusReport): string => {
  const lines = [`## Architecture Diff Blast Radius (${report.strategy})`, "", `- **Breaking changes:** ${report.breakingCount} | **Unknown schemas:** ${report.unknownSchemaCount} | **Impacted consumers:** ${report.impactedConsumers.length} | **Impacted teams:** ${report.impactedTeams.length}`];
  if (report.changes.length > 0) {
    {
      lines.push("", "| Message | Impact | Breaking | Impacted Consumers | Detail |", "|---|---|---|---|---|");
      for (const c of report.changes) {
        lines.push(`| \`${c.messageId}\` | \`${c.kind}\` | ${c.breaking === null ? "unknown" : (c.breaking ? "yes" : "no")} | ${c.impactedConsumers.join(", ")} | ${c.detail} |`);
      }
    }
  }
  return `${lines.join("\n")}\n`;
};

/** Projects a ContractIngestReport (AsyncAPI, OpenAPI, Avro, or JSON Schema) into an ArchCatalogSnapshot ready for computeArchitectureDiffBlastRadius. */
export const contractReportToCatalogSnapshot = (report: ContractIngestReport): ArchCatalogSnapshot => {
  const serviceOwners = {  } as Record<string, string>;
  for (const s of report.services) {
    serviceOwners[s.id] = s.owner;
  }
  const channelProducers = new Map<string, Set<string>>();
  const channelConsumers = new Map<string, Set<string>>();
  for (const e of report.edges) {
    {
      if (e.role === "receive") {
        {
          const cs = channelConsumers.get(e.channel) ?? new Set<string>();
          cs.add(e.to);
          channelConsumers.set(e.channel, cs);
        }
      } else {
        {
          const ps = channelProducers.get(e.channel) ?? new Set<string>();
          ps.add(e.from);
          channelProducers.set(e.channel, ps);
        }
      }
    }
  }
  const messages = [] as ArchCatalogMessage[];
  for (const m of report.messages) {
    {
      const prods = new Set<string>(channelProducers.get(m.channel));
      prods.add(m.serviceId);
      const cons = new Set<string>(channelConsumers.get(m.channel));
      messages.push({ "consumers": (Array.from(cons)).sort(), "id": m.id, "producers": (Array.from(prods)).sort(), "rawSchema": m.rawSchema });
    }
  }
  return { messages, serviceOwners };
};
