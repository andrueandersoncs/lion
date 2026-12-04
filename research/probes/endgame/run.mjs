#!/usr/bin/env bun
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Effect } from "effect";
import { S3ObjectStore } from "../../../packages/cli/src/s3-object-store.ts";
import {
  MemoryObjectStore,
  ObjectStoreJournalStore,
} from "../../../packages/core/src/logic/object-store.ts";
import {
  fuseRrfLists,
  SearchIndex,
  searchRelation,
} from "../../../packages/core/src/logic/search-index.ts";
import { makeTypeSafeModule } from "../../../packages/typesafe-ai/src/index.ts";

const root = resolve(import.meta.dirname, "../../..");
const readRepo = (rel) => readFileSync(resolve(root, rel), "utf8");

// 1. Audit S3ObjectStore & ObjectStoreJournalStore
const s3 = new S3ObjectStore({
  bucket: "test-bucket",
  region: "us-west-2",
  accessKeyId: "AKIA",
  secretAccessKey: "SECRET",
});
const s3Source = readRepo("packages/cli/src/s3-object-store.ts");
const objStoreSource = readRepo("packages/core/src/logic/object-store.ts");
const storageSource = readRepo("packages/cli/src/storage.ts");

// Simulate an ambiguous network timeout on WAL slot 1:
// The object actually landed in S3, then the client timed out and retried append(entry1).
const memStore = new MemoryObjectStore();
const jstore = new ObjectStoreJournalStore(memStore);
await Effect.runPromise(jstore.claimWriter());
const entry1 = {
  revision: 1,
  timestampMs: 1_796_322_152_000,
  program: ["fact", ["item", "a"]],
};
await Effect.runPromise(jstore.append(entry1));
let spuriousFenceOnAmbiguousRetry = false;
let retryErrorMessage = "";
try {
  await Effect.runPromise(jstore.append(entry1));
} catch (err) {
  retryErrorMessage = err instanceof Error ? err.message : String(err);
  spuriousFenceOnAmbiguousRetry = jstore.fenced;
}

const objectStoreAudit = {
  hasPutIfNotExistsCas: typeof s3.putIfNotExists === "function",
  hasStartupConditionalWriteProbe:
    typeof s3.probeConditionalWrites === "function" ||
    /probe.*If-None-Match|conditional.*probe/i.test(s3Source),
  hasGetRangeMethod:
    typeof s3.getRange === "function" || /\bgetRange\b/.test(objStoreSource),
  hasS3StatOrHeadMethod:
    typeof s3.stat === "function" || /\bHEAD\b/.test(s3Source),
  hasDiskCacheSingleFlightCoalescing: /inflight|singleFlight|coalesc/i.test(
    storageSource
  ),
  hasWriteIdTimeoutDisambiguation: /writeId|write_id/i.test(objStoreSource),
  spuriousFenceOnAmbiguousRetry,
  retryErrorMessage,
};

// 2. Audit SearchIndex & vector/ANN support
const searchSource = readRepo("packages/core/src/logic/search-index.ts");
const ftsSource = readRepo("packages/core/src/logic/fts.ts");
const idx = new SearchIndex();
idx.addDocument("d1", "incremental prolly snapshot storage", { id: "d1" });
idx.addDocument("d2", "totally unrelated banana notes", { id: "d2" });
const bm25Hits = idx.searchBm25("prolly snapshot");
const rrfHits = fuseRrfLists([bm25Hits, [{ id: "d1", row: { id: "d1" } }]]);

const searchAudit = {
  hasBm25AndFuzzyAndRrf:
    typeof SearchIndex === "function" &&
    typeof searchRelation === "function" &&
    bm25Hits.length === 1 &&
    bm25Hits[0]?.id === "d1" &&
    rrfHits.length === 1,
  hasVectorOrAnnIndex:
    /\b(cosine|embedding|vector|ann|rabitq|ivf|hnsw|slab)\b/i.test(
      searchSource
    ) || /\b(cosine|embedding|vector|ann|rabitq|ivf|hnsw)\b/i.test(ftsSource),
  searchRelationRebuildsIndexPerCall: searchSource.includes(
    "const idx = new SearchIndex(analyzer);"
  ),
  hasPersistedObjectStoreSearchSegments:
    /ObjectStore|Prolly/i.test(searchSource) || /ObjectStore/i.test(ftsSource),
};

// 3. Audit @lionlang/typesafe-ai for Jev bindings & Understudy-style graduation proxy
const typesafeSource = readRepo("packages/typesafe-ai/src/index.ts");
const tsMod = makeTypeSafeModule({
  apiKey: "dummy",
  baseUrl: "http://127.0.0.1:8787",
});
const typesafeAudit = {
  hasTypesafeJevBindings:
    typeof tsMod["system-one"] === "function" &&
    typeof tsMod.noul === "function" &&
    typeof tsMod.choice === "function" &&
    typeof tsMod.score === "function",
  acceptsCustomBaseUrlForProxy: typesafeSource.includes("TypeSafeClientConfig"),
  hasLocalShadowGraduationProxy:
    /understudy|graduate|wilson|drift|shadow/i.test(typesafeSource),
};

// 4. Audit ingestion, agent spend caps, proposal queues, grounding, and SalesWorlds eval harness
const ingestSource = readRepo("packages/cli/src/ingest.ts");
const agentRuntimeSource = readRepo("packages/agent/src/runtime.ts");
const agentHarnessSource = readRepo("packages/agent/src/harness.json");
const mcpSource = readRepo("packages/cli/src/mcp.ts");
const metricsFiles = readRepo("package.json");

const pipelineAudit = {
  hasStructuredIngestCompleteness:
    ingestSource.includes("ingest_finding") &&
    ingestSource.includes("LOSS_KINDS"),
  hasProsePassageCitationExtractor:
    /DecisionFloors|passage.*number|code.*attach.*quote|extractFacts/i.test(
      ingestSource
    ),
  hasSentenceEntailmentGrounding:
    /min_grounding|minGrounding|\[\^unsupported\]|entailment/i.test(
      agentRuntimeSource
    ) ||
    /min_grounding|minGrounding|\[\^unsupported\]|entailment/i.test(mcpSource),
  hasFactsSinceWrittenInvalidation:
    /facts_since_written|cooldown.*bypass/i.test(mcpSource) ||
    /facts_since_written/i.test(agentRuntimeSource),
  hasPerWorkloadDailyUsdCaps:
    /extraction_daily_usd|compilation_daily_usd|dailyUsdCap|dailyBudgetUsd/i.test(
      agentRuntimeSource
    ),
  hasHumanGatedProposalQueue:
    /authority.*admit|proposal.*review|review_queue/i.test(
      agentRuntimeSource
    ) || /proposal_queue/i.test(agentHarnessSource),
  hasSalesWorldsEvalAdapter: /salesworlds|SalesWorlds/i.test(
    metricsFiles + agentRuntimeSource
  ),
};

console.log(
  JSON.stringify(
    {
      objectStoreAudit,
      searchAudit,
      typesafeAudit,
      pipelineAudit,
    },
    null,
    2
  )
);
