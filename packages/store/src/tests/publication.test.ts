import { readdirSync, statSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as tick } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { vStr } from "@lionlang/core";
import { Arbitrary, Effect, Schema } from "effect";
import { ConflictError, StoreError } from "../object-store.ts";
import {
  FsObjectStore,
  openObjectStoreFromSpec,
  openStoreFromSpec,
  SqliteObjectStore,
} from "../storage.ts";

const byte = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 254, minimum: 1 }))
);
const runs = { arbitrary: { runs: 6 } };

const temporary = (fn: (dir: string) => Promise<void>) =>
  Effect.promise(async () => {
    const dir = await mkdtemp(join(tmpdir(), "lion-dispatch-"));
    try {
      await fn(dir);
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });

describe("store selection and conditional publication", () => {
  it.effect.prop(
    "readers see absence or all of exactly one racing create",
    { value: byte },
    ({ value }) =>
      temporary(async (dir) => {
        const store = new FsObjectStore(dir);
        const path = join(dir, "winner");
        const size = 4 * 1024 * 1024;
        const writes = [value, value + 1].map((n) => Buffer.alloc(size, n));
        const racers = Promise.allSettled(
          writes.map((payload) => store.putIfAbsent("winner", payload))
        );
        let done = false;
        const results = racers.finally(() => {
          done = true;
        });
        let first: number | undefined;
        while (!done && first === undefined) {
          first = statSync(path, { throwIfNoEntry: false })?.size;
          await tick();
        }
        const outcomes = await results;
        const winner = outcomes.findIndex((o) => o.status === "fulfilled");
        expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(
          1
        );
        const loser = outcomes.find((o) => o.status === "rejected");
        expect(loser?.status === "rejected" && loser.reason).toBeInstanceOf(
          ConflictError
        );
        expect(first ?? size).toBe(size);
        expect((await readFile(path)).equals(writes[winner] as Buffer)).toBe(
          true
        );
        expect(await readdir(dir)).toEqual(["winner"]);
      }),
    runs
  );

  it.effect.prop(
    "interrupting during staging never exposes a partial target and cleans temporary names",
    { value: byte },
    ({ value }) =>
      temporary(async (dir) => {
        const store = new FsObjectStore(dir);
        const target = join(dir, "target");
        const data = Buffer.alloc(8 * 1024 * 1024, value);
        const controller = new AbortController();
        let finished = false;
        const raced = store
          .putIfAbsent("target", data, { signal: controller.signal })
          .then(
            () => "ok" as const,
            () => "err" as const
          )
          .finally(() => {
            finished = true;
          });
        while (!finished && readdirSync(dir).length === 0) {
          await tick();
        }
        controller.abort();
        const observed = statSync(target, { throwIfNoEntry: false })?.size;
        await raced;
        for (
          let i = 0;
          i < 1000 && (await readdir(dir)).some((key) => key.endsWith(".tmp"));
          i += 1
        ) {
          await tick();
        }
        expect(observed === undefined || observed === data.byteLength).toBe(
          true
        );
        expect(
          (await readdir(dir)).filter((name) => name !== "target")
        ).toEqual([]);
        if (statSync(target, { throwIfNoEntry: false })) {
          expect((await readFile(target)).equals(data)).toBe(true);
        }
      }),
    runs
  );

  it.effect.prop(
    "rejects unsupported and malformed specs before any local directory or writer claim",
    { value: byte },
    ({ value }) =>
      temporary(async (dir) => {
        for (const spec of [
          `https://example.invalid/${value}`,
          `unknown${value}://x`,
          "z://not-local",
          "s3:///missing-bucket",
          "s3://user@bucket/a",
          "s3://bucket/../x",
          "s3://bucket/x?query",
          "sqlite://",
          "file:host",
          "",
        ]) {
          await expect(openObjectStoreFromSpec(spec)).rejects.toThrow(
            StoreError
          );
          for (const replica of [false, true]) {
            await expect(openStoreFromSpec(spec, { replica })).rejects.toThrow(
              StoreError
            );
          }
        }
        for (const spec of [
          dir,
          pathToFileURL(dir).href,
          "sqlite://:memory:",
        ]) {
          const opened = await openStoreFromSpec(spec);
          try {
            expect(opened.objectStore).toBeInstanceOf(
              spec.startsWith("sqlite:") ? SqliteObjectStore : FsObjectStore
            );
            expect(opened.prefix).toBe("");
            const key = `test-${value}`;
            const bytes = Uint8Array.of(value);
            await opened.objectStore.putIfAbsent(key, bytes);
            await expect(
              opened.objectStore.putIfAbsent(key, bytes)
            ).rejects.toThrow(ConflictError);
            expect(await opened.objectStore.get(key)).toEqual(bytes);
            await opened.objectStore.delete(key);

            // End-to-end DistributedStore commit & snapshot reload.
            const commit = await opened.distributed.commit("main", [
              "begin",
              ["rel", "kv", ["quote", ["str", "int"]]],
              ["fact", "kv", ["quote", "k"], value],
            ]);
            const reloaded = await opened.distributed.loadSnapshot(
              commit.commitId
            );
            const rows = reloaded.query({
              args: [
                { tag: "val", value: vStr("k") },
                { name: "?v", tag: "var" },
              ],
              rel: "kv",
            });
            expect(rows).toHaveLength(1);
            expect(rows[0]?.get("?v")).toEqual({
              tag: "rat",
              value: { den: 1n, num: BigInt(value) },
            });
          } finally {
            opened.close?.();
          }
        }
      }),
    runs
  );
});
