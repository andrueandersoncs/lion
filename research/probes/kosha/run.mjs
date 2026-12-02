#!/usr/bin/env bun
// Probes Lion's object-store GC, content-hash integrity, CachedBlockStore
// scan resistance, LsmSpine negative-lookup block reads, ReadReplica consistency,
// lion serve auth/admission/error contract, and policy/guarantees coverage
// against Kosha (github.com/decover-tech/kosha) at commit HEAD.
//
//   bun research/probes/kosha/run.mjs <source id>
//
// Writes research/sources/<source id>.txt.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { startLionServer } from "../../../packages/cli/src/server.ts";
import {
  openJournal,
  openReadReplica,
} from "../../../packages/core/src/logic/journal.ts";
import {
  MemoryObjectStore,
  ObjectStoreBlockStore,
  openObjectStoreJournal,
} from "../../../packages/core/src/logic/object-store.ts";
import {
  CachedBlockStore,
  MemoryBlockStore,
} from "../../../packages/core/src/logic/prolly.ts";
import { LsmSpine } from "../../../packages/core/src/logic/spine.ts";
import { safeStdlib } from "../../../packages/core/src/modules/index.ts";

const RE_DISK_CACHE = /DiskCache|ReadThroughCache|NvmeCache|SieveCache|S3Fifo/;
const RE_CONSISTENCY =
  /consistency|maxStaleness|consistencyFallback|manifestLag/;
const RE_MAX_BODY = /maxBodyBytes|payload_too_large|413/;
const RE_FAIR_ADMISSION = /FairSemaphore|deficit|perTenantQueue/;
const RE_SCOPED_KEYS = /scopes|expires_at|tenant_id/;
const RE_POLICY_LIMITS = /retryable|maxBodyBytes|guarantees|benchmark/i;
const RE_NAMED_FAILPOINTS = /fail_point|failpoint|crash_point/;
const RE_OP_FAULT = /FaultyObjectStore/;
const RE_BYTE_CORRUPT = /mutateBytes|corruptBytes|truncateBytes/;

const [id] = process.argv.slice(2);
if (id === undefined) {
  console.error("Usage: bun research/probes/kosha/run.mjs <source id>");
  process.exit(1);
}

const version = (path) => JSON.parse(readFileSync(path, "utf8")).version;
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  encoding: "utf8",
}).trim();
const day = new Date().toISOString().slice(0, 10);

class CountingBlockStore {
  constructor(inner) {
    this.inner = inner;
    this.gets = 0;
  }
  get(hash) {
    this.gets += 1;
    return this.inner.get(hash);
  }
  has(hash) {
    return this.inner.has(hash);
  }
  put(hash, node) {
    return this.inner.put(hash, node);
  }
}

// 1. Content-hash integrity on ObjectStoreBlockStore.get()
const probeBlockIntegrity = async () => {
  const obj = new MemoryObjectStore();
  const store = await Effect.runPromise(openObjectStoreJournal(obj, "t1"));
  const journal = await Effect.runPromise(openJournal(store, safeStdlib));
  await Effect.runPromise(
    journal.commit([
      "begin",
      ["relation", "item", ["k", "v"], { key: ["k"] }],
      ["fact", ["item", "a", 1]],
    ])
  );
  const cp = await Effect.runPromise(journal.compact());
  const rootHash = cp.prollyRoot.hash;
  const blockPath = `blocks/${rootHash}.json`;
  const tamperedNode = {
    entries: [{ key: "tampered", value: "corrupted" }],
    kind: "leaf",
  };
  await Effect.runPromise(
    obj.put(blockPath, new TextEncoder().encode(JSON.stringify(tamperedNode)))
  );
  const reader = new ObjectStoreBlockStore(obj, "blocks/");
  let detectedCorruption = false;
  let returnedTampered = false;
  try {
    const got = await Effect.runPromise(reader.get(rootHash));
    returnedTampered =
      got?.kind === "leaf" && got.entries?.[0]?.key === "tampered";
  } catch {
    detectedCorruption = true;
  }
  return {
    detectedCorruption,
    returnedTampered,
    rootHashPrefix: rootHash.slice(0, 12),
  };
};

// 2. GC grace window & in-flight orphan block deletion
const probeGcGrace = async () => {
  const obj = new MemoryObjectStore();
  const store = await Effect.runPromise(openObjectStoreJournal(obj, "t1"));
  const journal = await Effect.runPromise(openJournal(store, safeStdlib));
  await Effect.runPromise(
    journal.commit([
      "begin",
      ["relation", "item", ["k", "v"], { key: ["k"] }],
      ["fact", ["item", "a", 1]],
    ])
  );
  await Effect.runPromise(journal.compact());
  // Open an unpinned ReadReplica (as openReadReplica does by default)
  const replica = await Effect.runPromise(openReadReplica(store, safeStdlib));
  // Simulate an in-flight compact/upload writing a brand-new Prolly block before manifest CAS
  const inflightHash = "inflightorphan0001";
  await Effect.runPromise(
    obj.put(
      `blocks/${inflightHash}.json`,
      new TextEncoder().encode(JSON.stringify({ entries: [], kind: "leaf" }))
    )
  );
  // Writer commits a second revision, compacts, and runs gc() immediately
  await Effect.runPromise(journal.commit(["fact", ["item", "b", 2]]));
  await Effect.runPromise(journal.compact());
  const gcRes = await Effect.runPromise(store.gc());
  const inflightSurvived =
    (await Effect.runPromise(obj.get(`blocks/${inflightHash}.json`))) !==
    undefined;
  const manifest = await Effect.runPromise(store.readLatestManifest());
  return {
    gcDeletedBlocks: gcRes.deletedBlocks,
    gcDeletedCheckpoints: gcRes.deletedCheckpoints,
    gcDeletedWalObjects: gcRes.deletedWalObjects,
    inflightOrphanBlockSurvivedGc: inflightSurvived,
    replicaOpenPinsCount: manifest.pins.length,
    replicaRevisionBeforeSync: replica.revision,
  };
};

// 3. CachedBlockStore scan resistance & disk cache check
const probeCacheScanResistance = async () => {
  const backing = new MemoryBlockStore();
  const hotCount = 32;
  const cache = new CachedBlockStore(backing, hotCount);
  for (let i = 0; i < hotCount; i += 1) {
    const h = `hot-${i}`;
    await Effect.runPromise(
      cache.put(h, { entries: [{ key: h, value: "v" }], kind: "leaf" })
    );
  }
  // Access every hot block 10 times so they are demonstrably frequent
  for (let round = 0; round < 10; round += 1) {
    for (let i = 0; i < hotCount; i += 1) {
      await Effect.runPromise(cache.get(`hot-${i}`));
    }
  }
  const hitsBeforeScan = cache.stats().hits;
  // Single cold sequential scan touching 32 one-hit blocks
  for (let i = 0; i < hotCount; i += 1) {
    const h = `cold-${i}`;
    await Effect.runPromise(
      backing.put(h, { entries: [{ key: h, value: "c" }], kind: "leaf" })
    );
    await Effect.runPromise(cache.get(h));
  }
  // Probe how many hot blocks remain cached
  let hotHitsAfterScan = 0;
  for (let i = 0; i < hotCount; i += 1) {
    const before = cache.stats().hits;
    await Effect.runPromise(cache.get(`hot-${i}`));
    if (cache.stats().hits > before) {
      hotHitsAfterScan += 1;
    }
  }
  const storageSrc = readFileSync("packages/cli/src/storage.ts", "utf8");
  return {
    evictionsTotal: cache.stats().evictions,
    hasDiskReadThroughCacheForS3: RE_DISK_CACHE.test(storageSrc),
    hitsBeforeScan,
    hotBlocksSurvivingOnePassScan: hotHitsAfterScan,
    hotCount,
  };
};

// 4. LsmSpine negative lookup without Bloom / min-max zone maps
const probeSpineRunSkipping = async () => {
  const mem = new MemoryBlockStore();
  const counting = new CountingBlockStore(mem);
  const spine = new LsmSpine(counting, {
    compactionThreshold: 16,
    maxCachedBlocks: 1,
    memtableLimit: 50,
  });
  for (let r = 0; r < 8; r += 1) {
    const batch = [];
    for (let i = 0; i < 50; i += 1) {
      batch.push({ tuple: [`k_${r}_${i}`, r * 100 + i], weight: 1 });
    }
    await Effect.runPromise(spine.applyBatch(batch));
    await Effect.runPromise(spine.flush());
  }
  const runCount = spine.stats().runCount;
  const getsBefore = counting.gets;
  const weight = await Effect.runPromise(
    spine.weightOf(["missing_key", 99_999])
  );
  const getsForMissingKey = counting.gets - getsBefore;
  return {
    blockGetsForMissingKey: getsForMissingKey,
    missingWeight: weight,
    runCount,
  };
};

// 5. ReadReplica consistency & staleness diagnostics
const probeReplicaConsistency = async () => {
  const obj = new MemoryObjectStore();
  const store = await Effect.runPromise(openObjectStoreJournal(obj, "t1"));
  const writer = await Effect.runPromise(openJournal(store, safeStdlib));
  await Effect.runPromise(
    writer.commit([
      "begin",
      ["relation", "kv", ["k", "v"], { key: ["k"] }],
      ["fact", ["kv", "a", 1]],
    ])
  );
  const replica = await Effect.runPromise(openReadReplica(store, safeStdlib));
  await Effect.runPromise(writer.commit(["fact", ["kv", "b", 2]]));
  const staleBeforeSync = await Effect.runPromise(
    replica.read(["find", "?k", ["kv", "?k", "?_"]])
  );
  await Effect.runPromise(replica.sync());
  const freshAfterSync = await Effect.runPromise(
    replica.read(["find", "?k", ["kv", "?k", "?_"]])
  );
  const serverSrc = readFileSync("packages/cli/src/server.ts", "utf8");
  return {
    replicaSawAfterSync: freshAfterSync,
    replicaSawBeforeSync: staleBeforeSync,
    serverHasConsistencyOrStalenessControls: RE_CONSISTENCY.test(serverSrc),
  };
};

// 6. Server fail-closed auth, body limit, fair admission, and error contract
const probeServerContract = async () => {
  const server = await startLionServer({ multiTenant: true, port: 0 });
  try {
    const healthRes = await fetch(`${server.url}/health`);
    const healthHasRequestId = healthRes.headers.has("x-request-id");
    const notFoundRes = await fetch(`${server.url}/v1/does-not-exist`);
    const notFoundBody = await notFoundRes.json();
    const serverSrc = readFileSync("packages/cli/src/server.ts", "utf8");
    return {
      errorBodyKeys: Object.keys(notFoundBody).sort(),
      errorHasRetryableField: "retryable" in notFoundBody,
      errorHasRetryAfterHeader: notFoundRes.headers.has("retry-after"),
      errorHasStableCodeField: "code" in notFoundBody,
      healthHasRequestIdHeader: healthHasRequestId,
      healthStatus: healthRes.status,
      serverHasFairTenantAdmission: RE_FAIR_ADMISSION.test(serverSrc),
      serverHasMaxBodyBytesCap: RE_MAX_BODY.test(serverSrc),
      serverHasScopedTenantKeys: RE_SCOPED_KEYS.test(serverSrc),
      startedWithoutAuthToken: true,
    };
  } finally {
    await server.close();
  }
};

// 7. Code-checked guarantees & limits page check
const probeGuaranteesAndFuzz = () => {
  const hasGuaranteesDoc =
    existsSync("docs/guarantees.md") ||
    existsSync("docs-model/pages/reference/guarantees.json");
  const policySrc = readFileSync("policy/repo-invariants.json", "utf8");
  const coreChaosSrc = readFileSync(
    "packages/core/src/logic/tests/chaos.test.ts",
    "utf8"
  );
  return {
    hasByteCorruptionProptest: RE_BYTE_CORRUPT.test(coreChaosSrc),
    hasGuaranteesDoc,
    hasNamedFailpoints: RE_NAMED_FAILPOINTS.test(coreChaosSrc),
    hasOpIndexFaultInjection: RE_OP_FAULT.test(coreChaosSrc),
    policyChecksLimitsOrRetryability: RE_POLICY_LIMITS.test(policySrc),
  };
};

const results = {
  blockIntegrity: await probeBlockIntegrity(),
  cacheScanResistance: await probeCacheScanResistance(),
  gcGrace: await probeGcGrace(),
  guaranteesAndFuzz: probeGuaranteesAndFuzz(),
  replicaConsistency: await probeReplicaConsistency(),
  serverContract: await probeServerContract(),
  spineRunSkipping: await probeSpineRunSkipping(),
};

const lines = [
  `Lion host probe for Kosha comparison run with @lionlang/core ${version("packages/core/package.json")} and @lionlang/cli ${version("packages/cli/package.json")} at commit ${commit}, ${day}.`,
  "",
  "== 1. ObjectStoreBlockStore content-hash integrity",
  JSON.stringify(results.blockIntegrity),
  "",
  "== 2. ObjectStoreJournalStore GC grace period & orphan safety",
  JSON.stringify(results.gcGrace),
  "",
  "== 3. CachedBlockStore scan resistance & S3 local disk cache",
  JSON.stringify(results.cacheScanResistance),
  "",
  "== 4. LsmSpine negative lookup run skipping (8 flushed runs)",
  JSON.stringify(results.spineRunSkipping),
  "",
  "== 5. ReadReplica consistency & staleness controls",
  JSON.stringify(results.replicaConsistency),
  "",
  "== 6. lion serve auth, body limits, fair admission & error contract",
  JSON.stringify(results.serverContract),
  "",
  "== 7. Guarantees verification & durability failpoint/fuzz coverage",
  JSON.stringify(results.guaranteesAndFuzz),
  "",
];

writeFileSync(join("research", "sources", `${id}.txt`), lines.join("\n"));
console.log(lines.join("\n"));
