// Generated from specs/metrics/typed-ingest-collectors.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Typed @lionlang/cli lion ingest and lion ossie collectors for repository research inbox, policy friction ledgers, and Project DB ontology export/round-trip verification.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { exportOssieBundle, importOssieBundle, ingestInMemory, type IngestionManifest, type IngestionReport, type IngestionSourceSpec, OSSIE_EXPORT_FILES, type OssieBundle } from "@lionlang/cli/runtime";
import type { LogicDatabase } from "@lionlang/core/logic/database";
import { Effect } from "effect";
import { decideIngestCollectVerdict } from "./proof-envelope-attestation-kernel.ts";

export interface TypedCollectorIngestResult {
  readonly findingCount: number;
  readonly lionProgram: readonly unknown[];
  readonly lossCount: number;
  readonly ok: boolean;
  readonly rejectCount: number;
  readonly report: IngestionReport;
  readonly rowCount: number;
  readonly verdict: "clean" | "accepted-with-rejects" | "failed-loss" | "failed-rejects";
}

export interface OssieRoundTripResult {
  readonly bundle: OssieBundle;
  readonly importedFormCount: number;
  readonly ok: boolean;
  readonly outputDir?: string | undefined;
  readonly writtenFiles: readonly string[];
}

/** Summarizes a typed IngestionReport through kernel-proved decideIngestCollectVerdict. */
export const summarizeCollectorIngestReport = (report: IngestionReport, allowRejects = true): TypedCollectorIngestResult => {
  const verdict = decideIngestCollectVerdict(report.lossCount, report.rejectCount, allowRejects);
  return { "findingCount": report.findings.length, "lionProgram": report.lionProgram, "lossCount": report.lossCount, "ok": ((verdict === "clean") || (verdict === "accepted-with-rejects")), "rejectCount": report.rejectCount, report, "rowCount": report.rows.length, verdict };
};

/** Normalizes Lion friction_lesson fact programs ([begin, [fact, [friction_lesson, ...]]]) or plain-JSON friction lesson records from policy/friction.json and policy/friction/*.json without throwing. */
const extractFrictionRecordsFromDoc = (parsed: unknown): readonly Record<string, unknown>[] => {
  if (Array.isArray(parsed)) {
    {
      if ((parsed.length > 0) && (parsed[0] === "begin")) {
        {
          const out: Record<string, unknown>[] = [];
          for (const stmt of parsed.slice(1)) {
            {
              if (!(Array.isArray(stmt)) || (stmt[0] !== "fact")) {
                continue;
              }
              for (const atom of stmt.slice(1)) {
                if (Array.isArray(atom) && (atom[0] === "friction_lesson") && (atom.length > 5) && ((typeof atom[1]) === "string")) {
                  out.push({ "category": atom[3], "id": atom[1], "source": atom[2], "status": atom[4], "surface": atom[5] });
                }
              }
            }
          }
          return out;
        }
      }
      return parsed.filter(((item) => (item !== null) && ((typeof item) === "object") && !(Array.isArray(item)))) as readonly Record<string, unknown>[];
    }
  }
  if ((parsed === null) || ((typeof parsed) !== "object")) {
    return [];
  }
  const rec = parsed as Record<string, unknown>;
  if (Array.isArray(rec.lessons)) {
    return rec.lessons as readonly Record<string, unknown>[];
  }
  if ((typeof rec.id) === "string") {
    return [rec];
  }
  return [];
};

/** Ingests research/inbox.json (or provided JSON payload) through @lionlang/cli ingestInMemory with typed columns, primary key uniqueness, and non-aborting ingest_reject diagnostics. */
export const ingestResearchInboxWithLion = (repoRoot: string, rawInboxJson: string | undefined = undefined, allowRejects = true): Effect.Effect<TypedCollectorIngestResult, unknown> => {
  const inboxPath = join(repoRoot, "research/inbox.json");
  const sourceText = rawInboxJson !== undefined ? rawInboxJson : (existsSync(inboxPath) ? readFileSync(inboxPath, "utf8") : "{\"items\":[]}");
  let itemsJson = "[]";
  try {
    {
      const parsed = JSON.parse(sourceText) as unknown;
      if (Array.isArray(parsed)) {
        itemsJson = JSON.stringify(parsed);
      } else if ((parsed !== null) && ((typeof parsed) === "object") && Array.isArray(((parsed as Record<string, unknown>)).items)) {
        itemsJson = JSON.stringify(((parsed as Record<string, unknown>)).items);
      } else {
        itemsJson = sourceText;
      }
    }
  } catch (parseErr) {
    itemsJson = sourceText;
  }
  const manifest: IngestionManifest = { "columns": ["id", "url", "title", "status", "domain"], "key": ["id"], "relation": "research_inbox_item", "requiredColumns": ["id", "url"], "sources": [{ "format": "json", "path": "research/inbox.json", "reader": "research-inbox-collector" }] };
  const files: Record<string, string> = {  };
  files["research/inbox.json"] = itemsJson;
  return Effect.map(ingestInMemory(manifest, files), ((rep) => summarizeCollectorIngestReport(rep, allowRejects)));
};

/** Ingests policy/friction/*.json files through @lionlang/cli ingestInMemory to produce typed Datalog policy_friction_record facts and queryable ingest_reject rows. */
export const ingestFrictionLedgersWithLion = (repoRoot: string, allowRejects = true): Effect.Effect<TypedCollectorIngestResult, unknown> => {
  const legacyFrictionPath = join(repoRoot, "policy/friction.json");
  const frictionDir = join(repoRoot, "policy/friction");
  const sources: IngestionSourceSpec[] = [];
  const files: Record<string, string> = {  };
  if (existsSync(legacyFrictionPath)) {
    {
      const legacyRaw = readFileSync(legacyFrictionPath, "utf8");
      let legacyRecords: readonly Record<string, unknown>[] = [];
      try {
        legacyRecords = extractFrictionRecordsFromDoc(JSON.parse(legacyRaw));
      } catch (err) {
        legacyRecords = [];
      }
      files["policy/friction.json"] = JSON.stringify(legacyRecords);
      sources.push({ "format": "json", "path": "policy/friction.json", "reader": "policy-friction-collector" });
    }
  }
  if (existsSync(frictionDir)) {
    for (const entry of ((readdirSync(frictionDir)).filter(((f) => f.endsWith(".json")))).sort()) {
      {
        const relPath = `policy/friction/${entry}`;
        const raw = readFileSync(join(frictionDir, entry), "utf8");
        let records: readonly Record<string, unknown>[] = [];
        try {
          records = extractFrictionRecordsFromDoc(JSON.parse(raw));
        } catch (err) {
          records = [];
        }
        files[relPath] = JSON.stringify(records);
        sources.push({ "format": "json", "path": relPath, "reader": "policy-friction-collector" });
      }
    }
  }
  const manifest: IngestionManifest = { "columns": ["id", "source", "category", "status", "surface"], "key": ["id"], "relation": "policy_friction_record", "requiredColumns": ["id"], sources };
  return Effect.map(ingestInMemory(manifest, files), ((rep) => summarizeCollectorIngestReport(rep, allowRejects)));
};

/** Exports the Unified Project Database as an OSSIE YAML bundle via @lionlang/cli exportOssieBundle, round-trip validates it with importOssieBundle, and optionally writes it to outputDir. */
export const exportAndVerifyProjectOssie = (session: { readonly database: LogicDatabase }, outputDir: string | undefined = undefined): OssieRoundTripResult => {
  const bundle = exportOssieBundle(session.database, { "includeInferredFks": true, "modelName": "Lion Unified Project Database & Agent Ontology" });
  const imported = importOssieBundle(bundle);
  const importedFormCount = Array.isArray(imported.program) ? imported.program.length : 0;
  const writtenFiles: string[] = [];
  if (outputDir !== undefined) {
    {
      mkdirSync(outputDir, { "recursive": true });
      for (const file of OSSIE_EXPORT_FILES) {
        {
          const targetPath = join(outputDir, file);
          writeFileSync(targetPath, bundle[file], "utf8");
          writtenFiles.push(targetPath);
        }
      }
    }
  }
  return { bundle, importedFormCount, "ok": (((bundle["semantic_model.yaml"]).length > 0) && (importedFormCount > 0)), outputDir, writtenFiles };
};
