import { describe, expect, it } from "@effect/vitest";
import {
  canonicalSortedJson,
  encodeWire,
  sha256Hex,
  vStr,
} from "@lionlang/core";
import { Arbitrary, Effect, Schema } from "effect";
import {
  ConflictError as BrowserConflictError,
  IndexedDBObjectStore as BrowserIndexedDBObjectStore,
  MemoryObjectStore as BrowserMemoryObjectStore,
  S3ObjectStore as BrowserS3ObjectStore,
  StoreError as BrowserStoreError,
  openDistributedStore as browserOpenDistributedStore,
  signAwsV4Request as browserSignAwsV4Request,
  sliceByteRange as browserSliceByteRange,
} from "../browser.ts";
import { openDistributedStore } from "../distributed-store.ts";
import {
  ConflictError,
  MemoryObjectStore,
  probeObjectStoreConditionalWrites,
  StoreError,
  sliceByteRange,
} from "../object-store.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

const keyTokenArb = Arbitrary.schema(
  Schema.Literals(["alpha", "beta", "gamma", "delta", "omega"])
);

describe("MemoryObjectStore CAS, byte-range, list, and AbortSignal invariants", () => {
  it.effect.prop(
    "enforces putIfAbsent CAS, defensive copies, range slicing, prefix listing, and path-traversal rejection",
    {
      bytes: Arbitrary.array(intBetween(0, 255), {
        maxLength: 100,
        minLength: 4,
      }),
      prefix: keyTokenArb,
      start: intBetween(-20, 80),
    },
    ({ bytes, prefix, start }) =>
      Effect.promise(async () => {
        const store = new MemoryObjectStore();
        const input = new Uint8Array(bytes);
        const putRes = await store.putIfAbsent(`${prefix}/doc.bin`, input);
        expect(putRes.size).toBe(input.byteLength);

        // External mutation must never corrupt stored bytes.
        const snapshot = new Uint8Array(input);
        input[0] = ((input[0] as number) + 1) & 0xff;
        expect(await store.get(`${prefix}/doc.bin`)).toEqual(snapshot);

        // Duplicate putIfAbsent throws ConflictError.
        await expect(
          store.putIfAbsent(`${prefix}/doc.bin`, snapshot)
        ).rejects.toThrow(ConflictError);

        // Range read agrees with sliceByteRange.
        expect(await store.getRange(`${prefix}/doc.bin`, start)).toEqual(
          sliceByteRange(snapshot, start)
        );

        // Prefix list + stat + delete + CAS probe.
        await store.put("other/x.bin", snapshot);
        expect(await store.list(`${prefix}/`)).toEqual([`${prefix}/doc.bin`]);
        expect((await store.stat(`${prefix}/doc.bin`))?.size).toBe(
          snapshot.byteLength
        );
        expect((await probeObjectStoreConditionalWrites(store)).supported).toBe(
          true
        );

        // Path traversal rejected.
        await expect(store.get("../secret")).rejects.toThrow(StoreError);

        // Aborted signal rejects cleanly.
        const ac = new AbortController();
        ac.abort();
        await expect(
          store.get(`${prefix}/doc.bin`, { signal: ac.signal })
        ).rejects.toThrow();

        await store.delete(`${prefix}/doc.bin`);
        expect(await store.get(`${prefix}/doc.bin`)).toBeUndefined();
      }),
    { arbitrary: { runs: 25 } }
  );
});

describe("DistributedStore commit, branch, OCC, diff, 3-way merge, audit, and GC properties", () => {
  it.effect.prop(
    "commits with OCC + idempotencyKey, branches (including /), semantic diff, and clean 3-way mergeKv3",
    {
      a: intBetween(1, 500),
      b: intBetween(501, 1000),
      c: intBetween(1001, 1500),
    },
    ({ a, b, c }) =>
      Effect.promise(async () => {
        let clock = 1_700_000_000_000;
        const dis = openDistributedStore(new MemoryObjectStore(), {
          now: () => {
            clock += 1000;
            return clock;
          },
          prefix: "repo/",
        });

        // 1. Base commit on main with exact rational + declarative rule + when rule.
        const baseProg = [
          "begin",
          ["rel", "score", ["quote", ["str", "rat"]]],
          ["fact", "score", ["quote", "base"], ["rat", a, 3]],
          ["rule", "passing", ["passing", "?k"], ["score", "?k", "?v"]],
        ];
        const c1 = await dis.commit("main", baseProg, {
          expectedParent: null,
          idempotencyKey: "init-1",
          message: "initial",
        });

        // Idempotent retry succeeds even after main moved past null!
        const c1Retry = await dis.commit("main", baseProg, {
          expectedParent: null,
          idempotencyKey: "init-1",
        });
        expect(c1Retry.commitId).toBe(c1.commitId);

        // Reusing same idempotencyKey with different payload rejects with ConflictError.
        await expect(
          dis.commit(
            "main",
            [
              "begin",
              ["rel", "score", ["quote", ["str", "rat"]]],
              ["fact", "score", ["quote", "other"], ["rat", b, 3]],
            ],
            { idempotencyKey: "init-1" }
          )
        ).rejects.toThrow(ConflictError);

        // Stale expectedParent rejects with ConflictError.
        await expect(
          dis.commit("main", baseProg, { expectedParent: "wrong-parent" })
        ).rejects.toThrow(ConflictError);

        // 2. Branch with nested slash name `feature/left` and `feature/right`.
        await dis.createBranch("feature/left", "main");
        await dis.createBranch("feature/right", "main");
        await expect(dis.createBranch("feature/left", "main")).rejects.toThrow(
          ConflictError
        );
        expect((await dis.listBranches()).map((x) => x.branch)).toEqual([
          "feature/left",
          "feature/right",
          "main",
        ]);

        // Divergent disjoint edits on feature/left and feature/right.
        const leftCommit = await dis.commit(
          "feature/left",
          [
            "begin",
            ["rel", "score", ["quote", ["str", "rat"]]],
            ["fact", "score", ["quote", "base"], ["rat", a, 3]],
            ["fact", "score", ["quote", "left"], ["rat", b, 5]],
            ["rule", "passing", ["passing", "?k"], ["score", "?k", "?v"]],
          ],
          { expectedParent: c1.commitId }
        );
        await dis.commit(
          "feature/right",
          [
            "begin",
            ["rel", "score", ["quote", ["str", "rat"]]],
            ["fact", "score", ["quote", "base"], ["rat", a, 3]],
            ["fact", "score", ["quote", "right"], ["rat", c, 7]],
            ["rule", "passing", ["passing", "?k"], ["score", "?k", "?v"]],
          ],
          { expectedParent: c1.commitId }
        );

        // Semantic diff detects exact added facts.
        const diffLR = await dis.diff("feature/left", "feature/right");
        expect(diffLR.identical).toBe(false);
        expect(diffLR.factsAdded.map((f) => f.args[0])).toEqual(["right"]);
        expect(diffLR.factsRemoved.map((f) => f.args[0])).toEqual(["left"]);

        // Fast-forward main to feature/left.
        const ff = await dis.merge("main", "feature/left");
        expect(ff.status).toBe("fast-forward");
        expect(ff.commit?.commitId).toBe(leftCommit.commitId);

        // 3-way merge of feature/right into main combines both branches cleanly!
        const merged = await dis.merge("main", "feature/right");
        expect(merged.status).toBe("merged");
        expect(merged.baseCommitId).toBe(c1.commitId);
        expect(merged.commit?.parents).toHaveLength(2);
        const mergedDb = await dis.loadSnapshot("main");
        const keys = mergedDb
          .query({
            args: [
              { name: "?k", tag: "var" },
              { name: "?v", tag: "var" },
            ],
            rel: "score",
          })
          .map((m) => encodeWire(m.get("?k") ?? vStr("")))
          .sort();
        expect(keys).toEqual(["base", "left", "right"]);

        // Deep audit passes across entire merge DAG.
        const auditOk = await dis.audit("main", { deep: true });
        expect(auditOk.ok).toBe(true);
        expect(auditOk.checkedCommits).toBe(4);
        expect(auditOk.issues).toEqual([]);

        // Re-merging already merged branch is up-to-date.
        expect((await dis.merge("main", "feature/right")).status).toBe(
          "up-to-date"
        );
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "detects 3-way schema/rule conflicts, catches commit/snapshot tampering in audit(), and honors GcRootsStore pins during gc()",
    { n: intBetween(1, 500) },
    ({ n }) =>
      Effect.promise(async () => {
        const mem = new MemoryObjectStore();
        const dis = openDistributedStore(mem);

        // Create conflicting schema edits on two branches.
        const c0 = await dis.commit("main", [
          "begin",
          ["rel", "cfg", ["quote", ["str", "int"]]],
          ["fact", "cfg", ["quote", "v"], n],
        ]);
        await dis.createBranch("b1", "main");
        await dis.createBranch("b2", "main");

        await dis.commit("b1", [
          "begin",
          ["rel", "cfg", ["quote", ["str", "rat"]]],
          ["fact", "cfg", ["quote", "v"], ["rat", n, 2]],
        ]);
        await dis.commit("b2", [
          "begin",
          ["rel", "cfg", ["quote", ["str", "str"]]],
          ["fact", "cfg", ["quote", "v"], ["quote", `v-${n}`]],
        ]);

        // Default conflictStrategy = "fail" surfaces structured relation conflict without mutating b1.
        const conflict = await dis.merge("b1", "b2");
        expect(conflict.status).toBe("conflict");
        expect(conflict.conflicts).toHaveLength(1);
        expect(conflict.conflicts[0]?.kind).toBe("relation");
        expect(conflict.conflicts[0]?.key).toBe("cfg");

        // Conflict resolution with "ours" commits cleanly.
        const ours = await dis.merge("b1", "b2", {
          conflictStrategy: "ours",
        });
        expect(ours.status).toBe("merged");

        // Advance main twice, pin c0 durably in GcRootsStore, delete b2, and test GC.
        const c1 = await dis.commit("main", [
          "begin",
          ["rel", "cfg", ["quote", ["str", "int"]]],
          ["fact", "cfg", ["quote", "v"], n + 1],
        ]);
        const c2 = await dis.commit("main", [
          "begin",
          ["rel", "cfg", ["quote", ["str", "int"]]],
          ["fact", "cfg", ["quote", "v"], n + 2],
        ]);
        await dis.gcRoots.pin("keep-origin", c0.commitId, {
          reason: "release tag",
        });
        expect((await dis.gcRoots.get("keep-origin"))?.commitId).toBe(
          c0.commitId
        );
        await dis.deleteBranch("b1");
        await dis.deleteBranch("b2");

        // Dry run with maxHistoryDepth=0 keeps c2 (main head) + c0 (pinned), plans to delete c1 + deleted branch commits.
        const preview = await dis.gc({ dryRun: true, maxHistoryDepth: 0 });
        expect(preview.dryRun).toBe(true);
        expect(preview.deletedCommits).toContain(c1.commitId);
        expect(preview.deletedCommits).not.toContain(c0.commitId);
        expect(preview.deletedCommits).not.toContain(c2.commitId);
        expect(await dis.getCommit(c1.commitId)).toBeDefined();

        // Real GC deletes unreachable commits/snapshots while preserving pinned c0 and live c2!
        const applied = await dis.gc({ maxHistoryDepth: 0 });
        expect(applied.deletedCommits).toEqual(preview.deletedCommits);
        expect(await dis.getCommit(c1.commitId)).toBeUndefined();
        expect(await dis.getCommit(c0.commitId)).toBeDefined();
        expect(await dis.getCommit(c2.commitId)).toBeDefined();
        expect(await dis.loadSnapshot(c0.commitId)).toBeDefined();

        // Tampering with snapshot bytes directly in ObjectStore is caught immediately by audit(deep: true)!
        const snapKey = `snapshots/${c2.snapshotHash}.json`;
        await mem.put(
          snapKey,
          new TextEncoder().encode(
            JSON.stringify({ format: "lion-snapshot-v2", program: ["begin"] })
          )
        );
        const tamperedReport = await dis.audit(c2.commitId, { deep: true });
        expect(tamperedReport.ok).toBe(false);
        expect(
          tamperedReport.issues.some((i) => i.kind === "SNAPSHOT_HASH_MISMATCH")
        ).toBe(true);

        // Corrupt non-UTF-8 snapshot bytes produce SNAPSHOT_CORRUPT cleanly without throwing!
        await mem.put(snapKey, new Uint8Array([0xff, 0xfe, 0xfd]));
        const corruptUtf8Report = await dis.audit(c2.commitId, { deep: true });
        expect(corruptUtf8Report.ok).toBe(false);
        expect(
          corruptUtf8Report.issues.some((i) => i.kind === "SNAPSHOT_CORRUPT")
        ).toBe(true);

        // Re-audit B4: forged merkleRoot on parent commit sharing snapshotHash is caught even when child shares the snapshot,
        // and malformed commit JSON (parents: null) reports CID_MISMATCH without throwing.
        const cGood = await dis.commit("main", [
          "begin",
          ["rel", "cfg", ["quote", ["str", "int"]]],
          ["fact", "cfg", ["quote", "v"], n + 99],
        ]);
        const fakeParentBody = {
          baseFactCount: cGood.baseFactCount,
          branch: "main",
          merkleRoot:
            "000000000000000000000000000000000000000000000000000000000000dead",
          parents: [] as string[],
          relations: cGood.relations,
          ruleCount: cGood.ruleCount,
          snapshotHash: cGood.snapshotHash,
          timestampMs: cGood.timestampMs - 1,
        };
        const fakeParentCid = sha256Hex(canonicalSortedJson(fakeParentBody));
        await mem.put(
          `commits/${fakeParentCid}.json`,
          new TextEncoder().encode(
            canonicalSortedJson({ ...fakeParentBody, commitId: fakeParentCid })
          )
        );
        const childBody = {
          baseFactCount: cGood.baseFactCount,
          branch: "main",
          merkleRoot: cGood.merkleRoot,
          parents: [fakeParentCid],
          relations: cGood.relations,
          ruleCount: cGood.ruleCount,
          snapshotHash: cGood.snapshotHash,
          timestampMs: cGood.timestampMs + 1,
        };
        const childCid = sha256Hex(canonicalSortedJson(childBody));
        await mem.put(
          `commits/${childCid}.json`,
          new TextEncoder().encode(
            canonicalSortedJson({ ...childBody, commitId: childCid })
          )
        );
        const sharedSnapAudit = await dis.audit(childCid, { deep: true });
        expect(sharedSnapAudit.ok).toBe(false);
        expect(
          sharedSnapAudit.issues.some(
            (i) =>
              i.kind === "MERKLE_ROOT_MISMATCH" && i.commitId === fakeParentCid
          )
        ).toBe(true);

        await mem.put(
          "commits/malformed-cid.json",
          new TextEncoder().encode(
            JSON.stringify({ commitId: "malformed-cid", parents: null })
          )
        );
        const malformedAudit = await dis.audit("malformed-cid", { deep: true });
        expect(malformedAudit.ok).toBe(false);
        expect(
          malformedAudit.issues.some((i) => i.kind === "CID_MISMATCH")
        ).toBe(true);

        // Round-2 re-audit B6: path-traversal snapshotHash and parents report structured issues without throwing StoreError.
        const travBody = {
          baseFactCount: 0,
          branch: "main",
          merkleRoot: cGood.merkleRoot,
          parents: ["../evil-parent"],
          relations: [],
          ruleCount: 0,
          snapshotHash: "../evil-snap",
          timestampMs: cGood.timestampMs + 2,
        };
        const travCid = sha256Hex(canonicalSortedJson(travBody));
        await mem.put(
          `commits/${travCid}.json`,
          new TextEncoder().encode(
            canonicalSortedJson({ ...travBody, commitId: travCid })
          )
        );
        const travAudit = await dis.audit(travCid, { deep: true });
        expect(travAudit.ok).toBe(false);
        expect(
          travAudit.issues.some((i) => i.kind === "SNAPSHOT_CORRUPT")
        ).toBe(true);
        expect(
          travAudit.issues.some(
            (i) => i.kind === "CID_MISMATCH" && i.commitId === "../evil-parent"
          )
        ).toBe(true);

        // Round-3 re-audit W6: direct audit(commitId) on corrupt/bogus commit JSON returns structured CID_MISMATCH without throwing.
        await mem.put(
          "commits/corrupt-json-cid.json",
          new TextEncoder().encode("{not valid json")
        );
        const directCorrupt = await dis.audit("corrupt-json-cid", {
          deep: true,
        });
        expect(directCorrupt.ok).toBe(false);
        expect(
          directCorrupt.issues.some((i) => i.kind === "CID_MISMATCH")
        ).toBe(true);

        await mem.put(
          "commits/bogus-obj-cid.json",
          new TextEncoder().encode(JSON.stringify({ bogus: 1 }))
        );
        const directBogus = await dis.audit("bogus-obj-cid", { deep: true });
        expect(directBogus.ok).toBe(false);
        expect(directBogus.issues.some((i) => i.kind === "CID_MISMATCH")).toBe(
          true
        );

        // Round-4 re-audit W4: corrupt branch metadata throws CORRUPT_DATA (not NOT_FOUND),
        // and snapshot missing lion-snapshot-v2 format envelope fails deep audit as SNAPSHOT_CORRUPT.
        await mem.put(
          "refs/heads/corrupt-branch.json",
          new TextEncoder().encode(JSON.stringify({ bogus: 1 }))
        );
        await expect(dis.audit("corrupt-branch")).rejects.toMatchObject({
          code: "CORRUPT_DATA",
        });

        const badSnapText = JSON.stringify({
          format: "NOT-LION",
          program: ["begin"],
        });
        const badSnapHash = sha256Hex(badSnapText);
        await mem.put(
          `snapshots/${badSnapHash}.json`,
          new TextEncoder().encode(badSnapText)
        );
        const badEnvPayload = {
          baseFactCount: 0,
          branch: "bad-env",
          merkleRoot: c0.merkleRoot,
          parents: [] as string[],
          relations: [] as string[],
          ruleCount: 0,
          snapshotHash: badSnapHash,
          timestampMs: 1,
        };
        const badEnvCid = sha256Hex(canonicalSortedJson(badEnvPayload));
        await mem.put(
          `commits/${badEnvCid}.json`,
          new TextEncoder().encode(
            canonicalSortedJson({ ...badEnvPayload, commitId: badEnvCid })
          )
        );
        const badEnvAudit = await dis.audit(badEnvCid, { deep: true });
        expect(badEnvAudit.ok).toBe(false);
        expect(
          badEnvAudit.issues.some((i) => i.kind === "SNAPSHOT_CORRUPT")
        ).toBe(true);

        // Round-5 re-audit W2: JSON null branch ref and invalid UTF-8 snapshot throw CORRUPT_DATA (not raw TypeError).
        await mem.put(
          "refs/heads/null-branch.json",
          new TextEncoder().encode("null")
        );
        await expect(dis.audit("null-branch")).rejects.toMatchObject({
          code: "CORRUPT_DATA",
        });

        await mem.put(
          `snapshots/${c0.snapshotHash}.json`,
          new Uint8Array([0xff, 0xfe, 0xfd])
        );
        await expect(dis.loadSnapshot(c0.commitId)).rejects.toMatchObject({
          code: "CORRUPT_DATA",
        });

        // Round-6 re-audit W2: malformed BranchRef/CommitRecord/IdempotencyRecord/GcRootPin objects throw CORRUPT_DATA (never raw TypeError).
        const mem2 = new MemoryObjectStore();
        const dis2 = openDistributedStore(mem2);
        await mem2.put(
          "refs/heads/bogus-obj.json",
          new TextEncoder().encode(JSON.stringify({ bogus: 1 }))
        );
        await expect(dis2.listBranches()).rejects.toMatchObject({
          code: "CORRUPT_DATA",
        });
        await expect(dis2.resolveRef("bogus-obj")).rejects.toMatchObject({
          code: "CORRUPT_DATA",
        });
        await mem2.put(
          "refs/heads/num-head.json",
          new TextEncoder().encode(
            JSON.stringify({
              branch: "num-head",
              epoch: 1,
              headCommitId: 123,
              updatedAtMs: 1,
            })
          )
        );
        await expect(dis2.loadSnapshot("num-head")).rejects.toMatchObject({
          code: "CORRUPT_DATA",
        });
        await mem2.put("commits/bad-c.json", new TextEncoder().encode("null"));
        await expect(dis2.getCommit("bad-c")).rejects.toMatchObject({
          code: "CORRUPT_DATA",
        });
        await mem2.put(
          "gc/roots/bad-pin.json",
          new TextEncoder().encode("null")
        );
        await expect(dis2.gcRoots.list()).rejects.toMatchObject({
          code: "CORRUPT_DATA",
        });
        const idempKey = `idempotency/main/${sha256Hex("k1")}.json`;
        await mem2.put(idempKey, new TextEncoder().encode("null"));
        await expect(
          dis2.commit("main", ["begin"], { idempotencyKey: "k1" })
        ).rejects.toMatchObject({ code: "CORRUPT_DATA" });

        // Round-7 re-audit N1: decodeBranchRef rejects empty headCommitId and invalid branch names.
        await mem2.put(
          "refs/heads/empty-head.json",
          new TextEncoder().encode(
            JSON.stringify({
              branch: "empty-head",
              epoch: 1,
              headCommitId: "",
              updatedAtMs: 1,
            })
          )
        );
        await expect(dis2.loadSnapshot("empty-head")).rejects.toMatchObject({
          code: "CORRUPT_DATA",
        });
        await mem2.put(
          "refs/heads/bad-name.json",
          new TextEncoder().encode(
            JSON.stringify({
              branch: "../evil",
              epoch: 1,
              headCommitId: null,
              updatedAtMs: 1,
            })
          )
        );
        await expect(dis2.getBranchHead("bad-name")).rejects.toMatchObject({
          code: "CORRUPT_DATA",
        });

        // Browser entrypoint exports the required browser-safe surface cleanly.
        expect(BrowserMemoryObjectStore).toBe(MemoryObjectStore);
        expect(BrowserStoreError).toBe(StoreError);
        expect(BrowserConflictError).toBe(ConflictError);
        expect(browserSliceByteRange).toBe(sliceByteRange);
        expect(browserOpenDistributedStore).toBe(openDistributedStore);
        expect(typeof BrowserIndexedDBObjectStore).toBe("function");
        expect(typeof BrowserS3ObjectStore).toBe("function");
        expect(typeof browserSignAwsV4Request).toBe("function");
      }),
    { arbitrary: { runs: 10 } }
  );
});
