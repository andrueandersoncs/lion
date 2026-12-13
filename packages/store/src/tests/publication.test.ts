import { readdirSync, statSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as tick } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import {
  FsObjectStore,
  openObjectStoreFromSpec,
  openStoreFromSpec,
  SqliteObjectStore,
} from "../storage.ts";

const byte = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 254 }))
);
const runs = { arbitrary: { runs: 6 } };
const temporary = (fn: (dir: string) => Promise<void>) =>
  Effect.promise(async () => {
    const dir = await mkdtemp(join(tmpdir(), "lion-dispatch-"));
    try {
      await fn(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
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
        const racers = Promise.all(
          writes.map((payload) =>
            Effect.runPromiseExit(store.putIfNotExists("winner", payload))
          )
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
        const exits = await results;
        const winner = exits.findIndex(Exit.isSuccess);
        expect(exits.filter(Exit.isSuccess)).toHaveLength(1);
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
        const raced = Effect.runPromiseExit(
          store.putIfNotExists("target", data),
          { signal: controller.signal }
        ).finally(() => {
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
          i++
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
          expect(
            Exit.isFailure(
              await Effect.runPromiseExit(openObjectStoreFromSpec(spec))
            )
          ).toBe(true);
          for (const replica of [false, true]) {
            expect(
              Exit.isFailure(
                await Effect.runPromiseExit(
                  openStoreFromSpec(spec, { replica })
                )
              )
            ).toBe(true);
          }
        }
        for (const spec of [
          dir,
          pathToFileURL(dir).href,
          "sqlite://:memory:",
        ]) {
          const opened = await Effect.runPromise(openStoreFromSpec(spec));
          try {
            expect(opened.objectStore).toBeInstanceOf(
              spec.startsWith("sqlite:") ? SqliteObjectStore : FsObjectStore
            );
            expect(opened.prefix).toBe("");
            expect(opened.journalStore.writerEpoch).toBeGreaterThan(0);
            const key = `test-${value}`;
            const bytes = Uint8Array.of(value);
            await Effect.runPromise(
              opened.objectStore.putIfNotExists(key, bytes)
            );
            expect(
              Exit.isFailure(
                await Effect.runPromiseExit(
                  opened.objectStore.putIfNotExists(key, bytes)
                )
              )
            ).toBe(true);
            expect(
              await Effect.runPromise(opened.objectStore.get(key))
            ).toEqual(bytes);
            await Effect.runPromise(opened.objectStore.delete(key));
          } finally {
            opened.close?.();
          }
        }
      }),
    runs
  );
});
