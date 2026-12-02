/**
 * Property-based tests for S3-FIFO / SIEVE scan-resistant cache eviction,
 * active-read pinning, per-tenant fairness, and LsmSpine Bloom / zone-map
 * run pruning.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { sha256Hex } from "@/logic/envelope";
import {
  type BlockStore,
  CachedBlockStore,
  MemoryBlockStore,
  type ProllyNode,
} from "@/logic/prolly";
import { LsmSpine } from "@/logic/spine";

class CountingBlockStore implements BlockStore {
  readonly inner = new MemoryBlockStore();
  getCalls = 0;

  get(hash: string) {
    this.getCalls += 1;
    return this.inner.get(hash);
  }

  has(hash: string) {
    return this.inner.has(hash);
  }

  put(hash: string, node: ProllyNode) {
    return this.inner.put(hash, node);
  }
}

const makeLeaf = (key: string): ProllyNode => ({
  entries: [{ key, value: JSON.stringify([key]) }],
  kind: "leaf",
});

const putNode = (store: BlockStore, key: string) =>
  Effect.gen(function* () {
    const node = makeLeaf(key);
    const hash = yield* sha256Hex(JSON.stringify(node));
    yield* store.put(hash, node);
    return hash;
  });

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

describe("S3-FIFO/SIEVE cache eviction and LsmSpine Bloom/zone-map pruning", () => {
  it.effect.prop(
    "S3-FIFO and SIEVE retain hot items across a one-hit-wonder scan flood and honor pin()",
    {
      policy: Arbitrary.schema(Schema.Literals(["s3-fifo", "sieve"])),
      scanCount: intBetween(8, 20),
    },
    ({ policy, scanCount }) =>
      Effect.gen(function* () {
        const backing = new CountingBlockStore();
        const cache = new CachedBlockStore(backing, 8, { policy });

        const hotA = yield* putNode(cache, "hot-a");
        const hotB = yield* putNode(cache, "hot-b");
        yield* cache.get(hotA);
        yield* cache.get(hotA);
        yield* cache.get(hotB);
        yield* cache.get(hotB);

        cache.pin([hotA]);
        for (let i = 0; i < scanCount; i++) {
          const h = yield* putNode(backing, `scan-${i}`);
          yield* cache.get(h);
        }

        const beforeHotRead = backing.getCalls;
        expect(yield* cache.get(hotA)).toBeDefined();
        expect(backing.getCalls).toBe(beforeHotRead);
        cache.unpin([hotA]);

        if (policy === "s3-fifo") {
          const beforeB = backing.getCalls;
          expect(yield* cache.get(hotB)).toBeDefined();
          expect(backing.getCalls).toBe(beforeB);
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "LsmSpine skips non-matching runs via Bloom filters and numeric zone maps with zero backing block reads",
    {
      missingKey: intBetween(10_000, 99_999),
      offset: intBetween(1, 100),
    },
    ({ missingKey, offset }) =>
      Effect.gen(function* () {
        const backing = new CountingBlockStore();
        const spine = new LsmSpine(backing);

        yield* spine.applyBatch([
          { tuple: ["r1-a", offset], weight: 1 },
          { tuple: ["r1-b", offset + 10], weight: 1 },
        ]);
        yield* spine.flush();
        yield* spine.applyBatch([
          { tuple: ["r2-a", offset + 500], weight: 1 },
          { tuple: ["r2-b", offset + 510], weight: 1 },
        ]);
        yield* spine.flush();

        const manifest = yield* spine.saveManifest();
        expect(Object.keys(manifest.runMeta ?? {}).length).toBe(2);

        const reloaded = LsmSpine.loadManifest(manifest, backing);
        const readsBeforePoint = backing.getCalls;
        const outsidePoint = yield* reloaded.lookup([1], [missingKey]);
        expect(outsidePoint).toEqual([]);
        expect(backing.getCalls).toBe(readsBeforePoint);

        const readsBeforeEmptyRange = backing.getCalls;
        const gapRange = yield* reloaded.rangeLookup(
          1,
          offset + 100,
          offset + 200
        );
        expect(gapRange).toEqual([]);
        expect(backing.getCalls).toBe(readsBeforeEmptyRange);

        const run1Range = yield* reloaded.rangeLookup(1, offset, offset + 20);
        expect(run1Range.length).toBe(2);
        expect(run1Range.map((t) => t[0]).sort()).toEqual(["r1-a", "r1-b"]);
      }),
    { arbitrary: { runs: 15 } }
  );
});
