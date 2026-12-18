/**
 * Layer 4: Layer-B Storage Algebras (`StorageAlgebras.lean`), zero runtime dependencies:
 *  1. Pure FIPS 180-4 SHA-256 (`sha256Hex`) — portable across Bun, Node, and browsers
 *  2. Bitemporal `(tx, valid)` log with `sliceTx`/`sliceValid` commutation, history immutability,
 *     and audit-preserving physical excision (`excise`)
 *  3. History-independent, recursive value-canonical Prolly / Merkle tree root (`prollyRoot`)
 *  4. 3-way explicit-conflict KV merge (`mergeKv3`) + CALM Z-set merge (`zMerge3`)
 *  5. OCC revision-guarded commits (`VersionedStore`) & non-mutating speculative `OverlayStore`.
 */
import {
  canonFields,
  canonVal,
  keyCmp,
  type Val,
  valEq,
  valKey,
} from "./value.ts";
import { type ZSet, zAdd, zSingle, zZero } from "./zset.ts";

export { zMerge3 } from "./zset.ts";

/* ── 1. Pure Zero-Dependency FIPS 180-4 SHA-256 ────────────────────────── */

const SHA256_K = new Uint32Array([
  0x42_8a_2f_98, 0x71_37_44_91, 0xb5_c0_fb_cf, 0xe9_b5_db_a5, 0x39_56_c2_5b,
  0x59_f1_11_f1, 0x92_3f_82_a4, 0xab_1c_5e_d5, 0xd8_07_aa_98, 0x12_83_5b_01,
  0x24_31_85_be, 0x55_0c_7d_c3, 0x72_be_5d_74, 0x80_de_b1_fe, 0x9b_dc_06_a7,
  0xc1_9b_f1_74, 0xe4_9b_69_c1, 0xef_be_47_86, 0x0f_c1_9d_c6, 0x24_0c_a1_cc,
  0x2d_e9_2c_6f, 0x4a_74_84_aa, 0x5c_b0_a9_dc, 0x76_f9_88_da, 0x98_3e_51_52,
  0xa8_31_c6_6d, 0xb0_03_27_c8, 0xbf_59_7f_c7, 0xc6_e0_0b_f3, 0xd5_a7_91_47,
  0x06_ca_63_51, 0x14_29_29_67, 0x27_b7_0a_85, 0x2e_1b_21_38, 0x4d_2c_6d_fc,
  0x53_38_0d_13, 0x65_0a_73_54, 0x76_6a_0a_bb, 0x81_c2_c9_2e, 0x92_72_2c_85,
  0xa2_bf_e8_a1, 0xa8_1a_66_4b, 0xc2_4b_8b_70, 0xc7_6c_51_a3, 0xd1_92_e8_19,
  0xd6_99_06_24, 0xf4_0e_35_85, 0x10_6a_a0_70, 0x19_a4_c1_16, 0x1e_37_6c_08,
  0x27_48_77_4c, 0x34_b0_bc_b5, 0x39_1c_0c_b3, 0x4e_d8_aa_4a, 0x5b_9c_ca_4f,
  0x68_2e_6f_f3, 0x74_8f_82_ee, 0x78_a5_63_6f, 0x84_c8_78_14, 0x8c_c7_02_08,
  0x90_be_ff_fa, 0xa4_50_6c_eb, 0xbe_f9_a3_f7, 0xc6_71_78_f2,
]);

const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n));

export const sha256Hex = (input: string): string => {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x1_00_00_00_00), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a_09_e6_67;
  let h1 = 0xbb_67_ae_85;
  let h2 = 0x3c_6e_f3_72;
  let h3 = 0xa5_4f_f5_3a;
  let h4 = 0x51_0e_52_7f;
  let h5 = 0x9b_05_68_8c;
  let h6 = 0x1f_83_d9_ab;
  let h7 = 0x5b_e0_cd_19;
  const w = new Uint32Array(64);

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(off + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const w15 = w[i - 15] as number;
      const w2 = w[i - 2] as number;
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      w[i] = ((w[i - 16] as number) + s0 + (w[i - 7] as number) + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 =
        (h + s1 + ch + (SHA256_K[i] as number) + (w[i] as number)) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((x) => x.toString(16).padStart(8, "0"))
    .join("");
};

/* ── 2. Bitemporal (tx, valid) Log & Audit-Preserving Physical Excision ── */

export interface BiRecord {
  readonly key: string;
  readonly tx: bigint;
  readonly val: Val;
  readonly validFrom: bigint;
  /** Exclusive upper bound, or `null` for open-ended future validity `[validFrom, +∞)`. */
  readonly validTo: bigint | null;
  readonly weight: bigint;
}

export interface ExcisionReceipt {
  readonly atTx: bigint;
  readonly excisedKeyHash: string;
  readonly reason: string;
  readonly removedCount: number;
}

export class BitemporalStore {
  readonly records: readonly BiRecord[];
  readonly auditLog: readonly ExcisionReceipt[];

  constructor(
    records: readonly BiRecord[] = [],
    auditLog: readonly ExcisionReceipt[] = []
  ) {
    this.records = records;
    this.auditLog = auditLog;
  }

  append(record: BiRecord): BitemporalStore {
    if (record.validTo !== null && record.validFrom > record.validTo) {
      throw new RangeError(
        `BitemporalStore.append: validFrom (${record.validFrom}) must be <= validTo (${record.validTo})`
      );
    }
    return new BitemporalStore(
      [...this.records, { ...record, val: canonVal(record.val) }],
      this.auditLog
    );
  }

  /** Slice by transaction time `tx <= txMax` (commutes identically with `sliceValid`). */
  sliceTx(txMax: bigint): BitemporalStore {
    return new BitemporalStore(
      this.records.filter((r) => r.tx <= txMax),
      this.auditLog
    );
  }

  /** Slice by valid time `validFrom <= vt < validTo` (or `validTo === null` for open-ended intervals). */
  sliceValid(vt: bigint): BitemporalStore {
    return new BitemporalStore(
      this.records.filter(
        (r) => r.validFrom <= vt && (r.validTo === null || vt < r.validTo)
      ),
      this.auditLog
    );
  }

  /** Aggregate active Z-set at coordinate `(txMax, vt)` over `(key, valKey)`. */
  queryAt(txMax: bigint, vt: bigint): ZSet<string> {
    const sliced = this.sliceTx(txMax).sliceValid(vt);
    let acc: ZSet<string> = zZero();
    for (const r of sliced.records) {
      acc = zAdd(acc, zSingle(`${r.key}=${valKey(r.val)}`, r.weight));
    }
    return acc;
  }

  /** Look up all positive-weight values for `key` at `(txMax, vt)`. */
  valuesForKey(key: string, txMax: bigint, vt: bigint): readonly Val[] {
    const sliced = this.sliceTx(txMax).sliceValid(vt);
    const weights = new Map<string, { val: Val; w: bigint }>();
    for (const r of sliced.records) {
      if (r.key !== key) {
        continue;
      }
      const vk = valKey(r.val);
      const prev = weights.get(vk);
      weights.set(vk, { val: r.val, w: (prev?.w ?? 0n) + r.weight });
    }
    const out: Val[] = [];
    for (const { val, w } of weights.values()) {
      if (w > 0n) {
        out.push(val);
      }
    }
    return out;
  }

  /**
   * Cryptographic physical excision (`StorageAlgebras.excise`):
   * Removes EVERY record for `key` across ALL past/present/future `(tx, valid)` views,
   * leaves every other key untouched, and appends an immutable hashed audit receipt.
   */
  excise(key: string, reason: string, atTx: bigint): BitemporalStore {
    const kept: BiRecord[] = [];
    let removedCount = 0;
    for (const r of this.records) {
      if (r.key === key) {
        removedCount += 1;
      } else {
        kept.push(r);
      }
    }
    const receipt: ExcisionReceipt = {
      atTx,
      excisedKeyHash: sha256Hex(key),
      reason,
      removedCount,
    };
    return new BitemporalStore(kept, [...this.auditLog, receipt]);
  }
}

/* ── 3. History-Independent Value-Canonical Prolly / Merkle Root ───────── */

const chunkLevel = (items: readonly string[]): readonly string[] => {
  if (items.length <= 1) {
    return items;
  }
  const chunks: string[] = [];
  let cur: string[] = [];
  for (let i = 0; i < items.length; i++) {
    const h = items[i] as string;
    cur.push(h);
    // Require min chunk size >= 2 before content-defined boundary -> strictly shrinking O(log N) height!
    const boundary =
      (cur.length >= 2 && Number.parseInt(h.slice(0, 2), 16) < 64) ||
      cur.length >= 8;
    if (boundary || i === items.length - 1) {
      chunks.push(sha256Hex(`node:${cur.join("|")}`));
      cur = [];
    }
  }
  return chunks;
};

/**
 * Computes a history-independent, recursive value-canonical Prolly / Merkle SHA-256 root.
 * Uses first-write-wins canonical deduplication matching `ProllyMerge.lean` & `canonFields`.
 */
export const prollyRoot = (
  entries: readonly (readonly [string, Val])[]
): string => {
  const sorted = canonFields(
    entries.map(([k, v]) => [k, canonVal(v)] as const)
  );
  if (sorted.length === 0) {
    return sha256Hex("prolly:empty");
  }
  let level: readonly string[] = sorted.map(([k, v]) =>
    sha256Hex(`leaf:${JSON.stringify(k)}=${valKey(v)}`)
  );
  while (level.length > 1) {
    level = chunkLevel(level);
  }
  return level[0] as string;
};

/* ── 4. 3-Way Explicit-Conflict KV Merge ───────────────────────────────── */

export interface KvConflict {
  readonly base: Val | undefined;
  readonly key: string;
  readonly left: Val | undefined;
  readonly right: Val | undefined;
}

export interface KvMergeResult {
  readonly conflicts: readonly KvConflict[];
  readonly merged: ReadonlyMap<string, Val>;
}

const optValEq = (a: Val | undefined, b: Val | undefined): boolean => {
  if (a === undefined && b === undefined) {
    return true;
  }
  if (a === undefined || b === undefined) {
    return false;
  }
  return valEq(a, b);
};

/** Commutative 3-way KV merge: disjoint & convergent edits merge cleanly; divergent edits surface explicit conflicts. */
export const mergeKv3 = (
  base: ReadonlyMap<string, Val>,
  left: ReadonlyMap<string, Val>,
  right: ReadonlyMap<string, Val>
): KvMergeResult => {
  const keys = new Set<string>([
    ...base.keys(),
    ...left.keys(),
    ...right.keys(),
  ]);
  const sortedKeys = [...keys].sort(keyCmp);
  const merged = new Map<string, Val>();
  const conflicts: KvConflict[] = [];

  for (const k of sortedKeys) {
    const bv = base.get(k);
    const lv = left.get(k);
    const rv = right.get(k);
    if (optValEq(lv, rv)) {
      if (lv !== undefined) {
        merged.set(k, canonVal(lv));
      }
    } else if (optValEq(lv, bv)) {
      if (rv !== undefined) {
        merged.set(k, canonVal(rv));
      }
    } else if (optValEq(rv, bv)) {
      if (lv !== undefined) {
        merged.set(k, canonVal(lv));
      }
    } else {
      conflicts.push({ key: k, base: bv, left: lv, right: rv });
    }
  }
  return { merged, conflicts };
};

/* ── 5. OCC Revision Guards & Non-Mutating Speculative Overlays ────────── */

export type CommitResult =
  | { readonly ok: true; readonly store: VersionedStore }
  | { readonly ok: false; readonly actual: bigint; readonly expected: bigint };

export class VersionedStore {
  readonly data: ReadonlyMap<string, Val>;
  readonly rev: bigint;

  constructor(data: ReadonlyMap<string, Val> = new Map(), rev = 0n) {
    this.data = data;
    this.rev = rev;
  }

  get(key: string): Val | undefined {
    return this.data.get(key);
  }

  root(): string {
    return prollyRoot([...this.data.entries()]);
  }

  /** Optimistic concurrency control commit: succeeds iff `expectedRev === this.rev`. */
  commit(
    expectedRev: bigint,
    writes: readonly (readonly [string, Val | undefined])[]
  ): CommitResult {
    if (expectedRev !== this.rev) {
      return { ok: false, expected: expectedRev, actual: this.rev };
    }
    const next = new Map<string, Val>(this.data);
    for (const [k, v] of writes) {
      if (v === undefined) {
        next.delete(k);
      } else {
        next.set(k, canonVal(v));
      }
    }
    return { ok: true, store: new VersionedStore(next, this.rev + 1n) };
  }
}

/** Non-mutating speculative overlay (powers `assuming` & counterfactual branching). */
export class OverlayStore {
  private readonly base: ReadonlyMap<string, Val>;
  private readonly writes = new Map<string, Val | undefined>();

  constructor(base: ReadonlyMap<string, Val>) {
    this.base = base;
  }

  get(key: string): Val | undefined {
    if (this.writes.has(key)) {
      return this.writes.get(key);
    }
    return this.base.get(key);
  }

  set(key: string, val: Val): void {
    this.writes.set(key, canonVal(val));
  }

  delete(key: string): void {
    this.writes.set(key, undefined);
  }

  snapshot(): Map<string, Val> {
    const out = new Map<string, Val>(this.base);
    for (const [k, v] of this.writes) {
      if (v === undefined) {
        out.delete(k);
      } else {
        out.set(k, v);
      }
    }
    return out;
  }
}
