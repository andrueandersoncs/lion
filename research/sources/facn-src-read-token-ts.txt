// Read tokens (RFD0008, "Reads"): what a caller sends so that it reads its own writes, and gets
// back with every answer.
//
// A token names the caller's session, the highest key time it has seen (its own writes, and the
// watermarks it read at), the latest watermark it read at, and the partitions that may hold its
// writes above that watermark. On the wire it is "rw1." and base64url JSON. A client that runs
// calls at once merges the tokens they return: two tokens of one session merge into one that has
// seen what both saw.

import { isRecord, parsed, rejected, type ParseResult } from "./result.js";

declare const readTokenBrand: unique symbol;
export type ReadToken = string & { readonly [readTokenBrand]: "ReadToken" };

export type ReadTokenState = Readonly<{
  session: string;
  /** The highest key time the session has seen. */
  after: number;
  /**
   * The latest watermark the session has read at. Its reads take no older manifest, though an
   * isolate may hold one: so they never go back in time, and the session's writes in partitions
   * the token no longer names stay visible.
   */
  watermark: number;
  /** Partitions that may hold the session's writes above `watermark`, ascending. */
  partitions: readonly number[];
}>;

const PREFIX = "rw1.";
const SESSION = /^[A-Za-z0-9_-]{8,64}$/;
export const MAX_READ_TOKEN_LENGTH = 4_096;
/** Maximum opt-in manifest staleness (5 minutes) a reader may accept for stale-while-revalidate reads. */
export const MAX_STALENESS_MS = 300_000;

/**
 * How fresh a read is. "own-writes" (the default): the graph's latest watermark, plus the caller's
 * own writes above it. "snapshot": the watermark alone, once it has passed the caller's writes.
 */
export type Consistency = "own-writes" | "snapshot";

export function parseConsistency(input: unknown, path = "consistency"): ParseResult<Consistency> {
  if (input === undefined) return parsed("own-writes");
  if (input !== "own-writes" && input !== "snapshot") return rejected(path, "consistency must be own-writes or snapshot");
  return parsed(input);
}

export function parseMaxStalenessMs(input: unknown, path = "maxStalenessMs"): ParseResult<number | undefined> {
  if (input === undefined) return parsed(undefined);
  if (typeof input !== "number" || !Number.isSafeInteger(input) || input < 0 || input > MAX_STALENESS_MS) {
    return rejected(path, `maxStalenessMs must be an integer between 0 and ${MAX_STALENESS_MS}`);
  }
  return parsed(input);
}

/** A new session: 16 random bytes, base64url. */
export function newSession(): string {
  return base64url(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
}

export function newReadToken(session: string = newSession()): ReadTokenState {
  if (!SESSION.test(session)) throw new RangeError("a read token session is 8 to 64 base64url characters");
  return Object.freeze({ session, after: 0, watermark: 0, partitions: Object.freeze([]) });
}

function isEncodedReadToken(value: string): value is ReadToken {
  return value.startsWith(PREFIX);
}

export function encodeReadToken(state: ReadTokenState): ReadToken {
  const encoded = `${PREFIX}${base64url(JSON.stringify({ s: state.session, a: state.after, w: state.watermark, p: state.partitions }))}`;
  if (!isEncodedReadToken(encoded)) throw new Error("encoded read token missing prefix");
  return encoded;
}

/** A token's fields, as the caller sent them; the graph checks its partitions against its own count. */
export function parseReadToken(input: unknown, path = "readToken"): ParseResult<ReadTokenState> {
  if (typeof input !== "string" || !input.startsWith(PREFIX) || input.length > MAX_READ_TOKEN_LENGTH) {
    return rejected(path, "expected a read token from an earlier answer");
  }
  let raw: unknown;
  try {
    const b64 = input.slice(PREFIX.length).replaceAll("-", "+").replaceAll("_", "/");
    raw = JSON.parse(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)));
  } catch {
    return rejected(path, "read token is not valid base64url JSON");
  }
  if (!isRecord(raw)) return rejected(path, "read token is not an object");
  const { s, a, w, p } = raw;
  if (typeof s !== "string" || !SESSION.test(s)) return rejected(path, "read token session is invalid");
  if (typeof a !== "number" || !Number.isSafeInteger(a) || a < 0) return rejected(path, "read token clock is invalid");
  if (typeof w !== "number" || !Number.isSafeInteger(w) || w < 0) return rejected(path, "read token watermark is invalid");
  if (!Array.isArray(p)) return rejected(path, "read token partitions are invalid");
  const partitions = new Set<number>();
  for (const n of p) {
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) return rejected(path, "read token partitions are invalid");
    partitions.add(n);
  }
  return parsed(Object.freeze({ session: s, after: a, watermark: w, partitions: Object.freeze([...partitions].sort((x, y) => x - y)) }));
}

/** What a session has seen, from two of its tokens: the later clock and watermark, and every partition either names. */
export function mergeReadTokens(a: ReadTokenState, b: ReadTokenState): ReadTokenState {
  if (a.session !== b.session) throw new RangeError("read tokens of different sessions cannot be merged");
  return Object.freeze({
    session: a.session,
    after: Math.max(a.after, b.after),
    watermark: Math.max(a.watermark, b.watermark),
    partitions: Object.freeze([...new Set([...a.partitions, ...b.partitions])].sort((x, y) => x - y)),
  });
}

function base64url(binary: string): string {
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
