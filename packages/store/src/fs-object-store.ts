/**
 * Local filesystem ObjectStore adapter using atomic wx (O_CREAT | O_EXCL) creation for putIfNotExists CAS, temp-file rename for put, and verified byte-range clamping from storage-kernel.
 */

import { randomUUID } from "node:crypto";
import type { Dirent } from "node:fs";
import {
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { ConflictError, type LogicError } from "@lionlang/core/errors";
import { type ObjectStore, sliceByteRange } from "@lionlang/core/logic";
import { Effect } from "effect";
import {
  errorCode,
  normalizeObjectKey,
  toLogicError,
} from "./storage-helpers.ts";
import { clampByteRangeEnd, clampByteRangeStart } from "./storage-kernel.ts";

/** Local filesystem `ObjectStore` using atomic `wx` (`O_CREAT | O_EXCL`) creation for `putIfNotExists` CAS and temp-file rename for `put`. */
export class FsObjectStore implements ObjectStore {
  readonly rootDir: string;

  constructor(rootDir: string) {
    this.rootDir = resolve(rootDir);
  }

  private resolvePath(key: string): string {
    const normalized = normalizeObjectKey(key);
    const full = resolve(this.rootDir, normalized);
    if (full !== this.rootDir && !full.startsWith(`${this.rootDir}${sep}`)) {
      throw new Error(`Object key "${key}" escapes root directory.`);
    }
    return full;
  }

  get(path: string): Effect.Effect<Uint8Array | undefined, LogicError> {
    return Effect.tryPromise({
      catch: (error: unknown) =>
        toLogicError(`FsObjectStore.get("${path}")`, error),
      try: async () => {
        try {
          const buf = await readFile(this.resolvePath(path));
          return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
        } catch (error) {
          if (errorCode(error) === "ENOENT") {
            return undefined;
          }
          throw error;
        }
      },
    });
  }

  getRange(
    path: string,
    start: number,
    end?: number
  ): Effect.Effect<Uint8Array | undefined, LogicError> {
    return Effect.gen({ self: this }, function* () {
      yield* sliceByteRange(new Uint8Array(0), start, end);
      return yield* Effect.tryPromise({
        catch: (error: unknown) =>
          toLogicError(`FsObjectStore.getRange("${path}")`, error),
        try: async () => {
          let fh = undefined as Awaited<ReturnType<typeof open>> | undefined;
          try {
            fh = await open(this.resolvePath(path), "r");
          } catch (error) {
            if (errorCode(error) === "ENOENT") {
              return undefined;
            }
            throw error;
          }
          try {
            const info = await fh.stat();
            const size = info.size;
            const lo =
              start < 0 && Math.trunc(start) === 0
                ? size
                : clampByteRangeStart(
                    size,
                    start < 0 ? Math.trunc(start) : Math.floor(start)
                  );
            const hi = clampByteRangeEnd(
              size,
              lo,
              end !== undefined,
              end === undefined ? size : Math.floor(end)
            );
            if (hi <= lo) {
              return new Uint8Array(0);
            }
            const buf = Buffer.alloc(hi - lo);
            const readRes = await fh.read(buf, 0, hi - lo, lo);
            return new Uint8Array(
              buf.buffer,
              buf.byteOffset,
              readRes.bytesRead
            );
          } finally {
            await fh.close();
          }
        },
      });
    });
  }

  put(path: string, data: Uint8Array): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({
      catch: (error: unknown) =>
        toLogicError(`FsObjectStore.put("${path}")`, error),
      try: async () => {
        const target = this.resolvePath(path);
        const parent = dirname(target);
        await mkdir(parent, { recursive: true });
        const tmp = `${target}.${randomUUID()}.tmp`;
        await writeFile(tmp, data);
        return await rename(tmp, target);
      },
    });
  }

  putIfNotExists(
    path: string,
    data: Uint8Array
  ): Effect.Effect<void, ConflictError | LogicError> {
    return Effect.tryPromise({
      catch: (error: unknown) => {
        if (errorCode(error) === "EEXIST") {
          return new ConflictError({
            actual: 1,
            expected: 0,
            message: `Object "${path}" already exists (CAS failed).`,
          });
        }
        return toLogicError(`FsObjectStore.putIfNotExists("${path}")`, error);
      },
      try: async () => {
        const target = this.resolvePath(path);
        await mkdir(dirname(target), { recursive: true });
        return await writeFile(target, data, { flag: "wx" });
      },
    });
  }

  list(prefix: string): Effect.Effect<readonly string[], LogicError> {
    return Effect.tryPromise({
      catch: (error: unknown) =>
        toLogicError(`FsObjectStore.list("${prefix}")`, error),
      try: async () => {
        const normalized = normalizeObjectKey(prefix);
        const lastSlash = normalized.lastIndexOf("/");
        const startSubdir =
          lastSlash >= 0 ? normalized.slice(0, lastSlash) : "";
        const startDir =
          startSubdir === "" ? this.rootDir : this.resolvePath(startSubdir);
        const results = [] as string[];
        await walkFiles(startDir, this.rootDir, results);
        return results.filter((key) => key.startsWith(normalized)).sort();
      },
    });
  }

  delete(path: string): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({
      catch: (error: unknown) =>
        toLogicError(`FsObjectStore.delete("${path}")`, error),
      try: async () => {
        try {
          await unlink(this.resolvePath(path));
        } catch (error) {
          if (errorCode(error) !== "ENOENT") {
            throw error;
          }
        }
      },
    });
  }

  stat(
    path: string
  ): Effect.Effect<
    { readonly modifiedAtMs: number; readonly size: number } | undefined,
    LogicError
  > {
    return Effect.tryPromise({
      catch: (error: unknown) =>
        toLogicError(`FsObjectStore.stat("${path}")`, error),
      try: async () => {
        try {
          const info = await stat(this.resolvePath(path));
          return { modifiedAtMs: info.mtimeMs, size: info.size };
        } catch (error) {
          if (errorCode(error) === "ENOENT") {
            return undefined;
          }
          throw error;
        }
      },
    });
  }
}

const walkFiles = async (
  dir: string,
  root: string,
  out: string[]
): Promise<void> => {
  let entries = [] as readonly Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      return;
    }
    throw error;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkFiles(full, root, out);
    } else if (entry.isFile() && !entry.name.endsWith(".tmp")) {
      const rel = relative(root, full).split(sep).join("/");
      out.push(rel);
    }
  }
};
