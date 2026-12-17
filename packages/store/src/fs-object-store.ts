/**
 * Local filesystem `ObjectStore` with same-directory atomic staging,
 * `link(2)` conditional create (`putIfAbsent`), and verified byte-range reads.
 */

import { randomUUID } from "node:crypto";
import type { Dirent } from "node:fs";
import {
  link,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  stat,
  unlink,
} from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import {
  ConflictError,
  normalizeObjectKey,
  type ObjectStat,
  type ObjectStore,
  type ObjectStoreOpOptions,
  type ObjectStorePutResult,
  resolveByteRange,
  StoreError,
  toStoreError,
} from "./object-store.ts";
import { errorCode } from "./storage-helpers.ts";

/** Publish a complete inode via `link` (conditional create) or `rename` (replacement). */
export class FsObjectStore implements ObjectStore {
  readonly rootDir: string;

  constructor(rootDir: string) {
    this.rootDir = resolve(rootDir);
  }

  private resolvePath(key: string): string {
    const normalized = normalizeObjectKey(key);
    const full = resolve(this.rootDir, normalized);
    if (full !== this.rootDir && !full.startsWith(`${this.rootDir}${sep}`)) {
      throw new StoreError(
        `Object key "${key}" escapes root directory.`,
        "INVALID_KEY"
      );
    }
    return full;
  }

  async get(
    path: string,
    opts?: ObjectStoreOpOptions
  ): Promise<Uint8Array | undefined> {
    try {
      opts?.signal?.throwIfAborted();
      const buf = await readFile(
        this.resolvePath(path),
        opts?.signal === undefined ? undefined : { signal: opts.signal }
      );
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    } catch (error) {
      if (errorCode(error) === "ENOENT") {
        return undefined;
      }
      throw toStoreError(`FsObjectStore.get("${path}")`, error);
    }
  }

  async getRange(
    path: string,
    start: number,
    end?: number,
    opts?: ObjectStoreOpOptions
  ): Promise<Uint8Array | undefined> {
    try {
      opts?.signal?.throwIfAborted();
      resolveByteRange(0, start, end);
      let fh: Awaited<ReturnType<typeof open>>;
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
        const { lo, hi } = resolveByteRange(info.size, start, end);
        if (hi <= lo) {
          return new Uint8Array(0);
        }
        const buf = Buffer.alloc(hi - lo);
        const readRes = await fh.read(buf, 0, hi - lo, lo);
        return new Uint8Array(buf.buffer, buf.byteOffset, readRes.bytesRead);
      } finally {
        await fh.close();
      }
    } catch (error) {
      throw toStoreError(`FsObjectStore.getRange("${path}")`, error);
    }
  }

  private async publish(
    path: string,
    data: Uint8Array,
    exclusive: boolean,
    signal?: AbortSignal
  ): Promise<ObjectStorePutResult> {
    const target = this.resolvePath(path);
    const parent = dirname(target);
    await mkdir(parent, { recursive: true });
    signal?.throwIfAborted();
    const tmp = join(parent, `.${randomUUID()}.tmp`);
    const file = await open(tmp, "wx");
    let moved = false;
    try {
      try {
        await file.writeFile(
          data,
          signal === undefined ? undefined : { signal }
        );
      } finally {
        await file.close();
      }
      signal?.throwIfAborted();
      if (exclusive) {
        await link(tmp, target);
      } else {
        await rename(tmp, target);
        moved = true;
      }
      return { size: data.byteLength };
    } finally {
      if (!moved) {
        await unlink(tmp);
      }
    }
  }

  async put(
    path: string,
    data: Uint8Array,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStorePutResult> {
    try {
      return await this.publish(path, data, false, opts?.signal);
    } catch (error) {
      throw toStoreError(`FsObjectStore.put("${path}")`, error);
    }
  }

  async putIfAbsent(
    path: string,
    data: Uint8Array,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStorePutResult> {
    try {
      return await this.publish(path, data, true, opts?.signal);
    } catch (error) {
      if (errorCode(error) === "EEXIST") {
        throw new ConflictError(
          `Object "${path}" already exists (CAS failed).`,
          { actual: 1, expected: 0 }
        );
      }
      throw toStoreError(`FsObjectStore.putIfAbsent("${path}")`, error);
    }
  }

  async list(
    prefix: string,
    opts?: ObjectStoreOpOptions
  ): Promise<readonly string[]> {
    try {
      opts?.signal?.throwIfAborted();
      const normalized = normalizeObjectKey(prefix);
      const lastSlash = normalized.lastIndexOf("/");
      const startSubdir = lastSlash >= 0 ? normalized.slice(0, lastSlash) : "";
      const startDir =
        startSubdir === "" ? this.rootDir : this.resolvePath(startSubdir);
      const results: string[] = [];
      await walkFiles(startDir, this.rootDir, results);
      return results.filter((key) => key.startsWith(normalized)).sort();
    } catch (error) {
      throw toStoreError(`FsObjectStore.list("${prefix}")`, error);
    }
  }

  async delete(path: string, opts?: ObjectStoreOpOptions): Promise<void> {
    try {
      opts?.signal?.throwIfAborted();
      await unlink(this.resolvePath(path));
    } catch (error) {
      if (errorCode(error) === "ENOENT") {
        return;
      }
      throw toStoreError(`FsObjectStore.delete("${path}")`, error);
    }
  }

  async stat(
    path: string,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStat | undefined> {
    try {
      opts?.signal?.throwIfAborted();
      const info = await stat(this.resolvePath(path));
      return { modifiedAtMs: info.mtimeMs, size: info.size };
    } catch (error) {
      if (errorCode(error) === "ENOENT") {
        return undefined;
      }
      throw toStoreError(`FsObjectStore.stat("${path}")`, error);
    }
  }
}

const walkFiles = async (
  dir: string,
  root: string,
  out: string[]
): Promise<void> => {
  let entries: readonly Dirent[] = [];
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
