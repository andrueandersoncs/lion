/**
 * Cross-version backward-compatibility (BWC) replay matrix verifying frozen minor-release wire v1, wire DAG v1, snapshot, Prolly Merkle tree, and LCB2 v2 columnar block fixtures plus fail-closed corruption rejection.
 */

import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { run } from "@lionlang/core/evaluation/evaluate";
import {
  decodeWire,
  decodeWireDag,
  encodeWire,
  parseWire,
  parseWireDag,
  stringifyWire,
  stringifyWireDag,
} from "@lionlang/core/evaluation/wire";
import {
  columnarBlockCodec,
  decodeProllyBlock,
  inspectProllyBlock,
  v1BlockCodec,
} from "@lionlang/core/logic/columnar-block-codec";
import { canonicalJson, sha256Hex } from "@lionlang/core/logic/envelope";
import {
  buildProllyTree,
  MemoryBlockStore,
  type ProllyEntry,
  type ProllyLeafNode,
  readProllyEntries,
} from "@lionlang/core/logic/prolly";
import { loadDatabase, saveDatabase } from "@lionlang/core/logic/snapshot";
import { stdlib } from "@lionlang/core/modules";
import { Cause, Effect, Exit } from "effect";
import {
  isBwcFixtureCompatible,
  isValidMaxMsBudget,
} from "./paired-bench-kernel.ts";
import { REPOSITORY } from "./sources.ts";

export interface BwcWireCase {
  readonly name: string;
  readonly wire: unknown;
}

export interface BwcWireDagCase {
  readonly dag: unknown;
  readonly expectedWire: unknown;
  readonly name: string;
}

export interface BwcSnapshotCase {
  readonly expected: unknown;
  readonly name: string;
  readonly query: unknown;
  readonly snapshot: unknown;
}

export interface BwcProllyCase {
  readonly blockBase64?: string;
  readonly entries?: readonly ProllyEntry[];
  readonly expectedCount: number;
  readonly expectedFirstKey?: string;
  readonly expectedHash?: string;
  readonly expectedHeight?: number;
  readonly expectedLastKey?: string;
  readonly expectedSha256?: string;
  readonly kind: "v1-leaf-hash" | "prolly-tree" | "v2-columnar-block";
  readonly minChunkEntries?: number;
  readonly name: string;
  readonly node?: ProllyLeafNode;
  readonly targetChunkEntries?: number;
}

export interface BwcFixture {
  readonly description: string;
  readonly frozenAt: string;
  readonly minor: number;
  readonly prollyCases: readonly BwcProllyCase[];
  readonly snapshotCases: readonly BwcSnapshotCase[];
  readonly version: string;
  readonly wireCases: readonly BwcWireCase[];
  readonly wireDagCases: readonly BwcWireDagCase[];
}

export interface BwcFixtureResult {
  readonly checkedCases: number;
  readonly compatible: boolean;
  readonly errors: readonly string[];
  readonly minor: number;
  readonly version: string;
}

export interface BwcMatrixOptions {
  readonly currentMinor?: number | undefined;
  readonly fixtures?: readonly BwcFixture[] | undefined;
  readonly fixturesDir?: string | undefined;
  readonly maxMs?: number | undefined;
}

export interface BwcMatrixReport {
  readonly corruptionChecksPassed: boolean;
  readonly currentMinor: number;
  readonly fixtureResults: readonly BwcFixtureResult[];
  readonly hygieneErrors: readonly string[];
  readonly ok: boolean;
  readonly totalCases: number;
}

export const DEFAULT_BWC_DIR: string = join(REPOSITORY, "test", "bwc");

export const DEFAULT_CURRENT_MINOR: number = 27;

const formatCause = (cause: Cause.Cause<unknown>): string => {
  const squashed = Cause.squash(cause);
  return squashed instanceof Error ? squashed.message : String(squashed);
};

/** Enforces minor-release BWC fixture hygiene: valid monotonic minor versions <= currentMinor and at most one frozen golden fixture per minor release (honoring caveat dk-c-bench-ci-duration-and-bwc-fixture-churn). */
export const checkBwcFixtureHygiene = (
  fixtures: readonly BwcFixture[],
  currentMinor: number
): readonly string[] => {
  const errors = [] as string[];
  const seenMinors = new Set([] as number[]);
  if (fixtures.length === 0) {
    errors.push(
      "No BWC fixtures found; expected at least one minor-release fixture."
    );
  }
  for (const fixture of fixtures) {
    const minor = fixture.minor;
    if (!Number.isInteger(minor) || minor < 0 || minor > currentMinor) {
      errors.push(
        `Fixture ${fixture.version} has invalid minor version ${minor} for current minor ${currentMinor}.`
      );
    }
    if (seenMinors.has(minor)) {
      errors.push(
        `Duplicate BWC fixture for minor release 0.${minor} (freeze at most one golden fixture per minor release).`
      );
    }
    seenMinors.add(minor);
  }
  return errors;
};

const verifyWireCase = (
  wireCase: BwcWireCase
): Effect.Effect<string | undefined> =>
  Effect.gen(function* () {
    const exit = yield* Effect.exit(
      Effect.gen(function* () {
        const decoded = yield* decodeWire(wireCase.wire);
        const reencoded = encodeWire(decoded);
        const reparsed = yield* parseWire(stringifyWire(decoded));
        const expectedCanon = canonicalJson(wireCase.wire);
        const reencodedCanon = canonicalJson(reencoded);
        const reparsedCanon = canonicalJson(encodeWire(reparsed));
        return (
          expectedCanon === reencodedCanon && expectedCanon === reparsedCanon
        );
      })
    );
    if (Exit.isFailure(exit)) {
      return `wire[${wireCase.name}]: ${formatCause(exit.cause)}`;
    }
    return exit.value
      ? undefined
      : `wire[${wireCase.name}]: canonical round-trip mismatch`;
  });

const verifyWireDagCase = (
  dagCase: BwcWireDagCase
): Effect.Effect<string | undefined> =>
  Effect.gen(function* () {
    const exit = yield* Effect.exit(
      Effect.gen(function* () {
        const decoded = yield* decodeWireDag(dagCase.dag);
        const reparsed = yield* parseWireDag(stringifyWireDag(decoded));
        const expectedCanon = canonicalJson(dagCase.expectedWire);
        const decodedCanon = canonicalJson(encodeWire(decoded));
        const reparsedCanon = canonicalJson(encodeWire(reparsed));
        return (
          expectedCanon === decodedCanon && expectedCanon === reparsedCanon
        );
      })
    );
    if (Exit.isFailure(exit)) {
      return `wireDag[${dagCase.name}]: ${formatCause(exit.cause)}`;
    }
    return exit.value
      ? undefined
      : `wireDag[${dagCase.name}]: DAG round-trip mismatch`;
  });

const verifySnapshotCase = (
  snapCase: BwcSnapshotCase,
  maxMs: number | undefined
): Effect.Effect<string | undefined> =>
  Effect.gen(function* () {
    const runOptsBase =
      maxMs !== undefined && isValidMaxMsBudget(maxMs)
        ? { limits: { maxDurationMs: maxMs } }
        : {};
    const exit = yield* Effect.exit(
      Effect.gen(function* () {
        const db = yield* loadDatabase(snapCase.snapshot, stdlib);
        const firstOut = yield* run(snapCase.query, stdlib, {
          ...runOptsBase,
          database: db,
        });
        const resaved = yield* saveDatabase(db);
        const db2 = yield* loadDatabase(resaved, stdlib);
        const secondOut = yield* run(snapCase.query, stdlib, {
          ...runOptsBase,
          database: db2,
        });
        const expectedCanon = canonicalJson(snapCase.expected);
        const firstCanon = canonicalJson(encodeWire(firstOut));
        const secondCanon = canonicalJson(encodeWire(secondOut));
        return expectedCanon === firstCanon && expectedCanon === secondCanon;
      })
    );
    if (Exit.isFailure(exit)) {
      return `snapshot[${snapCase.name}]: ${formatCause(exit.cause)}`;
    }
    return exit.value
      ? undefined
      : `snapshot[${snapCase.name}]: query result mismatch after snapshot load/save`;
  });

const verifyV1LeafHashCase = (
  prollyCase: BwcProllyCase
): Effect.Effect<string | undefined, unknown> =>
  Effect.gen(function* () {
    const node = prollyCase.node;
    if (node === undefined) {
      return "v1-leaf-hash case missing node payload";
    }
    const hash = yield* sha256Hex(canonicalJson(node));
    if (hash !== prollyCase.expectedSha256) {
      return `hash mismatch expected ${prollyCase.expectedSha256} got ${hash}`;
    }
    const bytes = new TextEncoder().encode(JSON.stringify(node));
    const decoded = yield* columnarBlockCodec.decode(bytes, prollyCase.name);
    if (
      decoded.kind !== "leaf" ||
      decoded.entries.length !== prollyCase.expectedCount
    ) {
      return "decoded v1 leaf entry count mismatch";
    }
    return undefined;
  });

const verifyProllyTreeCase = (
  prollyCase: BwcProllyCase
): Effect.Effect<string | undefined, unknown> =>
  Effect.gen(function* () {
    const entries = prollyCase.entries ?? [];
    const store = new MemoryBlockStore();
    const opts = {
      minChunkEntries: prollyCase.minChunkEntries ?? 4,
      targetChunkEntries: prollyCase.targetChunkEntries ?? 6,
    };
    const root = yield* buildProllyTree(entries, store, opts);
    const readBack = yield* readProllyEntries(root, store);
    if (
      root.hash !== prollyCase.expectedHash ||
      root.count !== prollyCase.expectedCount ||
      root.height !== prollyCase.expectedHeight ||
      readBack.length !== prollyCase.expectedCount
    ) {
      return `Prolly root mismatch got hash=${root.hash} count=${root.count} height=${root.height}`;
    }
    return undefined;
  });

const verifyV2ColumnarCase = (
  prollyCase: BwcProllyCase
): Effect.Effect<string | undefined, unknown> =>
  Effect.gen(function* () {
    const b64 = prollyCase.blockBase64;
    if (b64 === undefined) {
      return "v2-columnar-block case missing blockBase64";
    }
    const rawBuf = Buffer.from(b64, "base64");
    const bytes = new Uint8Array(
      rawBuf.buffer,
      rawBuf.byteOffset,
      rawBuf.byteLength
    );
    const info = inspectProllyBlock(bytes);
    if (info.version !== 2 || !info.compressed) {
      return "expected compressed v2 LCB2 block header";
    }
    const decoded = yield* decodeProllyBlock(bytes, prollyCase.name);
    const decodedViaV1 = yield* v1BlockCodec.decode(bytes, prollyCase.name);
    if (
      decoded.kind !== "leaf" ||
      decodedViaV1.kind !== "leaf" ||
      decoded.entries.length !== prollyCase.expectedCount ||
      decodedViaV1.entries.length !== prollyCase.expectedCount
    ) {
      return "decoded v2 columnar block entry count mismatch";
    }
    const first = decoded.entries[0];
    const last = decoded.entries[decoded.entries.length - 1];
    if (first === undefined || last === undefined) {
      return "decoded v2 columnar block has no entries";
    }
    if (
      (prollyCase.expectedFirstKey !== undefined &&
        first.key !== prollyCase.expectedFirstKey) ||
      (prollyCase.expectedLastKey !== undefined &&
        last.key !== prollyCase.expectedLastKey)
    ) {
      return "decoded v2 columnar block boundary key mismatch";
    }
    return undefined;
  });

const verifyProllyCase = (
  prollyCase: BwcProllyCase
): Effect.Effect<string | undefined> =>
  Effect.gen(function* () {
    const inner =
      prollyCase.kind === "v1-leaf-hash"
        ? verifyV1LeafHashCase(prollyCase)
        : prollyCase.kind === "prolly-tree"
          ? verifyProllyTreeCase(prollyCase)
          : verifyV2ColumnarCase(prollyCase);
    const exit = yield* Effect.exit(inner);
    if (Exit.isFailure(exit)) {
      return `prolly[${prollyCase.name}]: ${formatCause(exit.cause)}`;
    }
    const msg = exit.value;
    return msg === undefined ? undefined : `prolly[${prollyCase.name}]: ${msg}`;
  });

/** Verifies fail-closed rejection on corrupt wire rationals, unknown $lion/dag versions, and tampered LCB2 v2 columnar block bytes. */
export const verifyCorruptionRejection = (): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const badWire = yield* Effect.exit(
      decodeWire({ "$lion/rational": ["1", "0"] })
    );
    const badDag = yield* Effect.exit(
      decodeWireDag({ "$lion/dag": 99, nodes: [], root: 0 })
    );
    const tamperedBytes = new Uint8Array([
      76, 67, 66, 50, 2, 1, 0, 0, 1, 2, 3, 4,
    ]);
    const badBlock = yield* Effect.exit(
      decodeProllyBlock(tamperedBytes, "tampered")
    );
    return (
      Exit.isFailure(badWire) &&
      Exit.isFailure(badDag) &&
      Exit.isFailure(badBlock)
    );
  });

/** Replays a single frozen minor-release BWC fixture across wire v1, wire DAG v1, snapshot, and Prolly/columnar storage checks. */
export const verifyBwcFixture = (
  fixture: BwcFixture,
  currentMinor: number,
  maxMs: number | undefined
): Effect.Effect<BwcFixtureResult> =>
  Effect.gen(function* () {
    const errors = [] as string[];
    let checkedCases = 0;
    for (const wc of fixture.wireCases) {
      checkedCases += 1;
      const err = yield* verifyWireCase(wc);
      if (err !== undefined) {
        errors.push(err);
      }
    }
    for (const dc of fixture.wireDagCases) {
      checkedCases += 1;
      const err = yield* verifyWireDagCase(dc);
      if (err !== undefined) {
        errors.push(err);
      }
    }
    for (const sc of fixture.snapshotCases) {
      checkedCases += 1;
      const err = yield* verifySnapshotCase(sc, maxMs);
      if (err !== undefined) {
        errors.push(err);
      }
    }
    for (const pc of fixture.prollyCases) {
      checkedCases += 1;
      const err = yield* verifyProllyCase(pc);
      if (err !== undefined) {
        errors.push(err);
      }
    }
    const allPassed = errors.length === 0;
    const compatible = isBwcFixtureCompatible(
      fixture.minor,
      currentMinor,
      allPassed,
      allPassed
    );
    return {
      checkedCases,
      compatible,
      errors,
      minor: fixture.minor,
      version: fixture.version,
    };
  });

const loadBwcFixturesAsync = async (
  fixturesDir: string | undefined
): Promise<readonly BwcFixture[]> => {
  const dir = resolve(fixturesDir ?? DEFAULT_BWC_DIR);
  const entries = await readdir(dir);
  const files = entries
    .filter((name) => name.startsWith("bwc-v") && name.endsWith(".json"))
    .sort();
  const out = [] as BwcFixture[];
  for (const file of files) {
    const raw = await readFile(join(dir, file), "utf8");
    out.push(JSON.parse(raw) as BwcFixture);
  }
  return out;
};

/** Loads all frozen minor-release BWC fixtures (bwc-v*.json) sorted deterministically from fixturesDir. */
export const loadBwcFixtures = (
  fixturesDir: string | undefined
): Effect.Effect<readonly BwcFixture[], Error> =>
  Effect.tryPromise({
    catch: (cause) =>
      cause instanceof Error ? cause : new Error(String(cause)),
    try: () => loadBwcFixturesAsync(fixturesDir),
  });

/** Runs the complete cross-version wire/DAG/snapshot/Prolly/columnar-block BWC replay matrix with minor-release hygiene checks and fail-closed corruption rejection. */
export const runBwcMatrix = (
  options: BwcMatrixOptions | undefined
): Effect.Effect<BwcMatrixReport, Error> =>
  Effect.gen(function* () {
    const opts = options ?? {};
    const currentMinor = opts.currentMinor ?? DEFAULT_CURRENT_MINOR;
    const maxMs = opts.maxMs;
    const providedFixtures = opts.fixtures;
    const fixtures =
      providedFixtures === undefined
        ? yield* loadBwcFixtures(opts.fixturesDir)
        : providedFixtures;
    const hygieneErrors = checkBwcFixtureHygiene(fixtures, currentMinor);
    const fixtureResults = [] as BwcFixtureResult[];
    let totalCases = 0;
    for (const fixture of fixtures) {
      const res = yield* verifyBwcFixture(fixture, currentMinor, maxMs);
      totalCases += res.checkedCases;
      fixtureResults.push(res);
    }
    const corruptionChecksPassed = yield* verifyCorruptionRejection();
    const allCompatible = fixtureResults.every((r) => r.compatible);
    return {
      corruptionChecksPassed,
      currentMinor,
      fixtureResults,
      hygieneErrors,
      ok: hygieneErrors.length === 0 && allCompatible && corruptionChecksPassed,
      totalCases,
    };
  });

/** Formats a concise human-readable summary of a BWC matrix run. */
export const formatBwcMatrixReport = (report: BwcMatrixReport): string => {
  const lines = [] as string[];
  lines.push(
    `BWC Matrix (current minor 0.${report.currentMinor}): ${report.ok ? "PASS" : "FAIL"} (${report.fixtureResults.length} fixtures, ${report.totalCases} cases, corruption-fail-closed=${report.corruptionChecksPassed})`
  );
  for (const err of report.hygieneErrors) {
    lines.push(`  [hygiene] ${err}`);
  }
  for (const res of report.fixtureResults) {
    lines.push(
      `  v${res.version}: ${res.compatible ? "ok" : "FAIL"} (${res.checkedCases} cases)`
    );
    for (const err of res.errors) {
      lines.push(`    - ${err}`);
    }
  }
  return lines.join("\n");
};
