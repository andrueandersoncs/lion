/**
 * Read local Lion user events only (Codex JSONL + Antigravity SQLite).
 * Never publish raw chat contents or worker prompts: hashes and archives
 * payloads privately under `<git-common-dir>/lion-integration/messages/`.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export interface KnowledgeSourceEvent {
  readonly annotations: readonly Record<string, unknown>[];
  readonly content: unknown;
  readonly id: string;
  readonly session: string;
  readonly turn: string;
}

export interface ParsedAntigravityStep {
  readonly notes: readonly {
    readonly annotation: string;
    readonly text: string;
  }[];
  readonly parts: readonly string[];
  readonly raw: string;
}

interface ReadOnlySqliteDb {
  close(): void;
  prepare?(sql: string): { all(): unknown[] };
  query?(sql: string): { all(): unknown[] };
}

const CODEX_SKIP_PREFIXES = [
  "# AGENTS.md instructions",
  "<environment_context>",
  "<image name=",
  "</image>",
  "<codex_internal_context ",
] as const;

const LION_TEMP_CWD_RE = /^lion-(smoke|factory-wt)-[a-zA-Z0-9]+$/u;
const SIDE_QUESTION_RE = /side_question_cascade_ids:\s*"([a-f0-9-]+)"/gu;
const PASTED_TEXT_RE = /\/Users\/\S+\/pasted-text-\d+\.txt/gu;
const TEXT_DECODER = new TextDecoder();

/** Deterministic JSON serialization matching Python `json.dumps(v, sort_keys=True, ensure_ascii=False, separators=(',',':'))`. */
export const canonicalJson = (value: unknown): string => {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
    .join(",")}}`;
};

const sha256Hex = (data: Uint8Array | string): string =>
  createHash("sha256").update(data).digest("hex");

/** Decodes length-delimited and scalar protobuf fields in observed Antigravity step payloads. */
export const decodeProtoFields = (
  data: Uint8Array
): readonly (readonly [number, number | Uint8Array])[] => {
  const out: [number, number | Uint8Array][] = [];
  let pos = 0;
  const readVarint = (): number => {
    let val = 0n;
    let shift = 0n;
    for (let bits = 0; bits < 70; bits += 7) {
      if (pos >= data.length) {
        throw new Error("truncated varint");
      }
      const byte = data[pos] as number;
      pos += 1;
      val |= BigInt(byte & 127) << shift;
      if (byte < 128) {
        return Number(val);
      }
      shift += 7n;
    }
    throw new Error("invalid varint");
  };
  while (pos < data.length) {
    const tag = readVarint();
    const wire = tag & 7;
    const fieldNum = tag >>> 3;
    if (wire === 0) {
      out.push([fieldNum, readVarint()]);
      continue;
    }
    let size: number;
    if (wire === 2) {
      size = readVarint();
    } else if (wire === 1) {
      size = 8;
    } else if (wire === 5) {
      size = 4;
    } else {
      throw new Error(`unsupported protobuf wire type ${String(wire)}`);
    }
    if (pos + size > data.length) {
      throw new Error("truncated field");
    }
    out.push([fieldNum, data.subarray(pos, pos + size)]);
    pos += size;
  }
  return out;
};

/** Parses an Antigravity `step_type = 14` protobuf payload; returns `undefined` for non-text/empty system steps. */
export const parseAntigravityStepPayload = (
  blob: Uint8Array,
  session: string,
  idx: number
): ParsedAntigravityStep | undefined => {
  const topMap = new Map(decodeProtoFields(blob));
  const field19 = topMap.get(19);
  if (!(field19 instanceof Uint8Array)) {
    return undefined;
  }
  const body = decodeProtoFields(field19);
  const bodyMap = new Map(body);
  const parts: string[] = [];
  const rawNotes: { text: string }[] = [];
  for (const [k, value] of body) {
    if (k !== 3 || !(value instanceof Uint8Array)) {
      continue;
    }
    for (const [j, part] of decodeProtoFields(value)) {
      if (j === 1 && part instanceof Uint8Array) {
        parts.push(TEXT_DECODER.decode(part));
      } else if (j === 2 && part instanceof Uint8Array) {
        const field11 = new Map(decodeProtoFields(part)).get(11);
        if (field11 instanceof Uint8Array) {
          const field1 = new Map(decodeProtoFields(field11)).get(1);
          if (field1 instanceof Uint8Array) {
            rawNotes.push({ text: TEXT_DECODER.decode(field1) });
          }
        }
      }
    }
  }
  const rawBytes = bodyMap.get(2);
  const raw =
    rawBytes instanceof Uint8Array ? TEXT_DECODER.decode(rawBytes) : "";
  if (!raw && parts.length === 0) {
    return undefined;
  }
  const quoteCount = raw.split("@[Quote]").length - 1;
  if (quoteCount !== rawNotes.length) {
    throw new Error(`unparsed message ${session}/${String(idx)}`);
  }
  const notes = rawNotes.map((n) => ({ annotation: raw, text: n.text }));
  return { notes, parts, raw };
};

const openReadOnlySqlite = (dbPath: string): ReadOnlySqliteDb => {
  const isBun =
    typeof (globalThis as { readonly Bun?: unknown }).Bun !== "undefined";
  const modName = isBun ? "bun:sqlite" : "node:sqlite";
  const req = createRequire(import.meta.url);
  const uri = `${pathToFileURL(dbPath).href}?mode=ro&immutable=1`;
  if (isBun) {
    const mod = req(modName) as {
      readonly Database: new (
        path: string,
        opts: { readonly readonly: boolean }
      ) => ReadOnlySqliteDb;
    };
    return new mod.Database(uri, { readonly: true });
  }
  const mod = req(modName) as {
    readonly DatabaseSync: new (
      path: string,
      opts: { readonly readOnly: boolean }
    ) => ReadOnlySqliteDb;
  };
  return new mod.DatabaseSync(uri, { readOnly: true });
};

const queryAll = <T>(db: ReadOnlySqliteDb, sql: string): readonly T[] =>
  (db.query ? db.query(sql).all() : (db.prepare?.(sql).all() ?? [])) as T[];

const walkJsonlFiles = (dir: string, out: string[] = []): string[] => {
  if (!existsSync(dir)) {
    return out;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkJsonlFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
      out.push(full);
    }
  }
  return out;
};

export const collectCodexSessionFile = (
  filePath: string,
  cwdReal: string,
  add: (event: KnowledgeSourceEvent) => void
): void => {
  const lines = readFileSync(filePath, "utf8")
    .split("\n")
    .filter((l) => l.length > 0);
  if (lines.length === 0) {
    return;
  }
  const meta = (
    JSON.parse(lines[0] as string) as {
      readonly payload: {
        readonly cwd: string;
        readonly git?: { readonly repository_url?: string };
        readonly id: string;
        readonly source?: unknown;
      };
    }
  ).payload;
  if (meta.source !== null && typeof meta.source === "object") {
    return;
  }
  const origin = (meta.git?.repository_url ?? "").replace(/\.git$/u, "");
  let cwdMatches = false;
  try {
    cwdMatches = realpathSync(meta.cwd) === cwdReal;
  } catch {
    cwdMatches = false;
  }
  if (
    !(
      origin.endsWith("andrueandersoncs/lion") ||
      cwdMatches ||
      LION_TEMP_CWD_RE.test(basename(meta.cwd))
    )
  ) {
    return;
  }
  const pending: string[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const event = JSON.parse(lines[i] as string) as {
      readonly payload?: {
        readonly content?: readonly { readonly text?: string }[];
        readonly item?: {
          readonly content: readonly { readonly text?: string }[];
          readonly id: string;
          readonly type: string;
        };
        readonly role?: string;
        readonly turn_id?: string;
        readonly type?: string;
      };
      readonly type?: string;
    };
    const p = event.payload;
    if (event.type === "response_item" && p?.role === "user") {
      for (const item of p.content ?? []) {
        const text = item.text ?? "";
        if (
          text.length > 0 &&
          !CODEX_SKIP_PREFIXES.some((pre) => text.startsWith(pre))
        ) {
          pending.push(text);
        }
      }
    }
    if (event.type !== "event_msg" || p?.type !== "item_completed") {
      continue;
    }
    const item = p.item;
    if (item?.type !== "UserMessage") {
      continue;
    }
    const notes: Record<string, unknown>[] = [];
    for (const part of item.content) {
      const text = part.text ?? "";
      const idx = pending.indexOf(text);
      if (idx >= 0) {
        pending.splice(idx, 1);
      }
      if (text.includes("<response-annotations>")) {
        const raw =
          text
            .split("<response-annotations>")[1]
            ?.split("</response-annotations>")[0] ?? "[]";
        notes.push(...(JSON.parse(raw) as Record<string, unknown>[]));
      }
    }
    add({
      annotations: notes,
      content: item.content,
      id: item.id,
      session: meta.id,
      turn: String(p.turn_id ?? ""),
    });
  }
  if (pending.length > 0) {
    throw new Error(
      `${meta.id} has ${String(pending.length)} unpaired user inputs`
    );
  }
};

export const collectAntigravitySources = (
  base: string,
  add: (event: KnowledgeSourceEvent) => void
): void => {
  const catalogPath = join(base, "conversation_summaries.db");
  if (!existsSync(catalogPath)) {
    return;
  }
  const selected = new Set<string>();
  const catalog = openReadOnlySqlite(catalogPath);
  try {
    const rows = queryAll<{
      readonly conversation_id: string;
      readonly workspace_uris: string;
    }>(
      catalog,
      "select conversation_id, workspace_uris from conversation_summaries where last_modified_time >= '2026-12-12' and workspace_uris like '%lion%' and nesting_depth=0 and source=''"
    );
    for (const row of rows) {
      const uris = JSON.parse(row.workspace_uris) as readonly string[];
      if (!uris.some((u) => `${u.replace(/\/+$/u, "")}/`.includes("/lion/"))) {
        continue;
      }
      selected.add(row.conversation_id);
      const annPath = join(base, "annotations", `${row.conversation_id}.pbtxt`);
      if (existsSync(annPath)) {
        const annText = readFileSync(annPath, "utf8");
        for (const match of annText.matchAll(SIDE_QUESTION_RE)) {
          if (match[1] !== undefined) {
            selected.add(match[1]);
          }
        }
      }
    }
  } finally {
    catalog.close();
  }
  for (const session of [...selected].sort()) {
    const dbPath = join(base, "conversations", `${session}.db`);
    if (!existsSync(dbPath)) {
      continue;
    }
    const conn = openReadOnlySqlite(dbPath);
    try {
      const steps = queryAll<{
        readonly idx: number;
        readonly step_payload: Uint8Array;
      }>(
        conn,
        "select idx, step_payload from steps where step_type=14 order by idx"
      );
      for (const step of steps) {
        const parsed = parseAntigravityStepPayload(
          step.step_payload,
          session,
          step.idx
        );
        if (parsed === undefined) {
          continue;
        }
        add({
          annotations: parsed.notes,
          content: { parts: parsed.parts, raw: parsed.raw },
          id: `${session}/${String(step.idx)}`,
          session,
          turn: String(step.idx),
        });
      }
    } finally {
      conn.close();
    }
  }
};

export type KnowledgeSourceRow = readonly [
  session: string,
  id: string,
  turn: string,
  messageHash: string,
  annotationHashes: readonly string[],
];

/** Collects and privately archives local Lion user events, returning hash rows only. */
export const collectKnowledgeSources = (opts?: {
  readonly antigravityRoot?: string;
  readonly archiveDir?: string;
  readonly codexRoot?: string;
  readonly cwd?: string;
}): readonly KnowledgeSourceRow[] => {
  const home = homedir();
  const codexRoot = opts?.codexRoot ?? join(home, ".codex");
  const antigravityRoot =
    opts?.antigravityRoot ?? join(home, ".gemini", "antigravity");
  const cwdReal = realpathSync(opts?.cwd ?? process.cwd());
  const archiveDir =
    opts?.archiveDir ??
    (() => {
      const commonDir = execFileSync(
        "git",
        ["rev-parse", "--path-format=absolute", "--git-common-dir"],
        { encoding: "utf8" }
      ).trim();
      const privateDir = join(commonDir, "lion-integration");
      mkdirSync(privateDir, { mode: 0o700, recursive: true });
      return join(privateDir, "messages");
    })();

  const events = new Map<string, KnowledgeSourceEvent>();
  const add = (ev: KnowledgeSourceEvent): void => {
    if (events.has(ev.id)) {
      throw new Error(`duplicate event ${ev.id}`);
    }
    events.set(ev.id, ev);
  };

  for (const folder of ["sessions", "archived_sessions"]) {
    for (const filePath of walkJsonlFiles(join(codexRoot, folder)).sort()) {
      collectCodexSessionFile(filePath, cwdReal, add);
    }
  }
  collectAntigravitySources(antigravityRoot, add);

  if (events.size === 0) {
    throw new Error("No local sources available");
  }
  mkdirSync(archiveDir, { mode: 0o700, recursive: true });

  const store = (data: Buffer, digest: string): string => {
    const outPath = join(archiveDir, digest);
    if (!existsSync(outPath)) {
      writeFileSync(outPath, data, { mode: 0o600 });
      chmodSync(outPath, 0o600);
    }
    if (!readFileSync(outPath).equals(data)) {
      throw new Error("archive integrity failure");
    }
    return digest;
  };
  const save = (value: unknown): string => {
    const data = Buffer.from(canonicalJson(value), "utf8");
    return store(data, sha256Hex(data));
  };

  const result: KnowledgeSourceRow[] = [];
  for (const key of [...events.keys()].sort()) {
    const ev = events.get(key) as KnowledgeSourceEvent;
    const attachments: string[] = [];
    if (Array.isArray(ev.content)) {
      for (const part of ev.content as readonly {
        readonly path?: string;
        readonly text?: string;
        readonly type?: string;
      }[]) {
        const paths: string[] = [];
        for (const m of (part.text ?? "").matchAll(PASTED_TEXT_RE)) {
          paths.push(m[0]);
        }
        if (part.type === "local_image" && typeof part.path === "string") {
          paths.push(part.path);
        }
        for (const p of paths) {
          const data = readFileSync(p);
          attachments.push(store(data, sha256Hex(data)));
        }
      }
    }
    const payload = { ...ev, attachments };
    result.push([
      ev.session,
      key,
      ev.turn,
      save(payload),
      ev.annotations.map((n) => save(n)),
    ]);
  }
  return result;
};

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  console.log(JSON.stringify(collectKnowledgeSources()));
}
