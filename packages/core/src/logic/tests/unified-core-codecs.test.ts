import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { stringifyLionJson, writeJson } from "@/evaluation/reading";
import { decodeWire } from "@/evaluation/wire";
import { LogicDatabase } from "@/logic/database";
import {
  canonicalJson,
  canonicalSortedJson,
  canonicalWireJson,
  createProofEnvelope,
  type ProofEnvelope,
  sha256Hex,
  verifyProofEnvelope,
} from "@/logic/envelope";
import { selectEnvelopeHashMode } from "@/logic/envelope-kernel";
import {
  MemoryObjectStore,
  ObjectStoreBlockStore,
  verifyCommitMarker,
  writeCommitMarker,
} from "@/logic/object-store";
import {
  hashProllyNode,
  loadDatabaseFromProlly,
  MemoryBlockStore,
  type ProllyNode,
  readProllyEntries,
  snapshotDatabaseToProlly,
  verifyProllyBlock,
} from "@/logic/prolly";
import { formatLionProgram, formatSnapshot } from "@/logic/snapshot";
import {
  createReleaseCertificate,
  verifyReleaseCertificate,
} from "@/logic/verify";
import { selectReleaseCertHashMode } from "@/logic/verify-kernel";
import { safeStdlib } from "@/modules";
import {
  bytesToHex,
  sha256Bytes,
  sha256HexBytes,
  sha256Sync,
  sha256Utf8,
} from "@/modules/lib/encoding";
import { Exact, fromRational, ratio } from "@/numbers/exact";

const byteArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }))
);

const smallIntArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 }))
);

const posIntArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 30 }))
);

const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,8}$/))
);

const legacyFnv64ForTest = (text: string): string => {
  let h1 = 2_166_136_261;
  let h2 = 3_735_928_559;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = (h1 * 131 + ch) % 4_294_967_291;
    h2 = (h2 * 137 + (ch + i)) % 4_294_967_279;
  }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
};

describe("unified @lionlang/core codecs and byte-safe SHA-256", () => {
  it.effect.prop(
    "sha256Bytes/sha256HexBytes matches Web Crypto on arbitrary binary bytes (including non-UTF-8 and subarray views)",
    {
      bytes: Arbitrary.array(byteArb, { maxLength: 96, minLength: 0 }),
      pad: Arbitrary.array(byteArb, { maxLength: 8, minLength: 1 }),
    },
    ({ bytes, pad }) =>
      Effect.gen(function* () {
        const backing = new Uint8Array(pad.length + bytes.length + pad.length);
        backing.set(pad, 0);
        backing.set(bytes, pad.length);
        backing.set(pad, pad.length + bytes.length);
        const view = backing.subarray(pad.length, pad.length + bytes.length);

        const raw = sha256Bytes(view);
        expect(raw.byteLength).toBe(32);
        const hex = sha256HexBytes(view);
        expect(hex).toBe(bytesToHex(raw));
        expect(hex.length).toBe(64);
        expect(yield* sha256Hex(view)).toBe(hex);

        const subtle = yield* Effect.promise(async () => {
          const copy = new Uint8Array(view);
          const digest = await globalThis.crypto.subtle.digest("SHA-256", copy);
          return bytesToHex(new Uint8Array(digest));
        });
        expect(hex).toBe(subtle);
      }),
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "ObjectStore commit markers hash raw binary bytes and reject invalid-UTF-8 byte tampering",
    {
      a: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0x80, maximum: 0xfe }))
      ),
      b: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0x80, maximum: 0xfe }))
      ),
    },
    ({ a, b }) =>
      Effect.gen(function* () {
        const store = new MemoryObjectStore();
        const original = new Uint8Array([a, b, 0xff, 0xfe]);
        const tampered = new Uint8Array([
          a === 0xfe ? 0x80 : a + 1,
          b === 0xfe ? 0x80 : b + 1,
          0xfd,
          0xfc,
        ]);
        yield* store.put("p/blob.bin", original);
        const marker = yield* writeCommitMarker(store, "p/", ["blob.bin"]);
        expect(marker.files[0]?.sha256).toBe(sha256HexBytes(original));
        expect(yield* verifyCommitMarker(store, "p/")).toBe(true);

        yield* store.put("p/blob.bin", tampered);
        expect(yield* verifyCommitMarker(store, "p/")).toBe(false);
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "Prolly single-pass canonicalWireJson preserves Exact rationals without double-encodeWire and sorts fact record keys canonically",
    {
      den: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 3, maximum: 29 }))
      ),
      num: smallIntArb,
      valA: smallIntArb,
      valB: smallIntArb,
    },
    ({ den, num, valA, valB }) =>
      Effect.gen(function* () {
        const q = fromRational(ratio(BigInt(num), BigInt(den)));
        const wireText = canonicalWireJson(q);
        expect(wireText).toBe(canonicalJson(q));
        expect(wireText.includes("$lion/escaped")).toBe(false);
        const decodedQ = yield* decodeWire(JSON.parse(wireText));
        if (decodedQ instanceof Exact) {
          expect(decodedQ.toString()).toBe(q.toString());
        } else {
          expect(Number(decodedQ)).toBe(Number(num) / Number(den));
        }

        const dbA = new LogicDatabase();
        const dbB = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "item", ["id", "meta"]],
            ["define", "third", ["number/divide", 1, 3], { persist: true }],
            ["fact", ["item", "k1", { b: valB, a: valA }]],
          ],
          safeStdlib,
          { database: dbA }
        );
        yield* run(
          [
            "begin",
            ["relation", "item", ["id", "meta"]],
            ["define", "third", ["number/divide", 1, 3], { persist: true }],
            ["fact", ["item", "k1", { a: valA, b: valB }]],
          ],
          safeStdlib,
          { database: dbB }
        );
        const store = new MemoryBlockStore();
        const rootA = yield* snapshotDatabaseToProlly(dbA, store);
        const rootB = yield* snapshotDatabaseToProlly(dbB, store);
        expect(rootA.hash).toBe(rootB.hash);

        const entries = yield* readProllyEntries(rootA, store);
        expect(entries.some((e) => e.value.includes("$lion/escaped"))).toBe(
          false
        );
        const reloaded = yield* loadDatabaseFromProlly(
          rootA,
          store,
          safeStdlib
        );
        const rows = yield* run(["query", ["item", "?id", "?m"]], safeStdlib, {
          database: reloaded,
        });
        expect(rows).toEqual([{ id: "k1", m: { a: valA, b: valB } }]);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "hashProllyNode and verifyProllyBlock unify Prolly block integrity across MemoryBlockStore and ObjectStoreBlockStore",
    {
      key: identArb,
      val: smallIntArb,
    },
    ({ key, val }) =>
      Effect.gen(function* () {
        const node: ProllyNode = {
          entries: [{ key, value: JSON.stringify(val) }],
          kind: "leaf",
        };
        const hash = hashProllyNode(node);
        expect(hash).toBe(sha256Utf8(JSON.stringify(node)));
        expect(sha256Sync(key)).toBe(sha256Utf8(key));

        const verified = yield* verifyProllyBlock(hash, node);
        expect(verified).toEqual(node);

        const tamperedNode: ProllyNode = {
          entries: [{ key, value: JSON.stringify(val + 1) }],
          kind: "leaf",
        };
        const directExit = yield* Effect.exit(
          verifyProllyBlock(hash, tamperedNode)
        );
        expect(Exit.isFailure(directExit)).toBe(true);

        const backing = new MemoryObjectStore();
        const objBlocks = new ObjectStoreBlockStore(backing, "b/");
        yield* objBlocks.put(hash, node);
        yield* backing.put(
          `b/${hash}.json`,
          new TextEncoder().encode(JSON.stringify(tamperedNode))
        );
        const freshReader = new ObjectStoreBlockStore(backing, "b/");
        const storeExit = yield* Effect.exit(freshReader.get(hash));
        expect(Exit.isFailure(storeExit)).toBe(true);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "ProofEnvelope v2 and release certificates v2 use SHA-256 while preserving v1 read compatibility and failing closed on unsupported versions",
    {
      badVersion: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 3, maximum: 99 }))
      ),
      payload: identArb,
      val: posIntArb,
    },
    ({ badVersion, payload, val }) =>
      Effect.gen(function* () {
        expect(selectEnvelopeHashMode(2)).toBe("v2-single-pass");
        expect(selectEnvelopeHashMode(1)).toBe("v1-compat");
        expect(selectEnvelopeHashMode(badVersion)).toBe("unsupported");

        expect(selectReleaseCertHashMode(2)).toBe("sha256");
        expect(selectReleaseCertHashMode(1)).toBe("legacy-v1");
        expect(selectReleaseCertHashMode(badVersion)).toBe("unsupported");

        const database = new LogicDatabase();
        const q = fromRational(ratio(1n, 3n));
        const v2Env = yield* createProofEnvelope({
          database,
          issuer: payload,
          query: ["number/divide", 1, 3],
          result: q,
          timestampMs: val * 1000,
        });
        expect(v2Env.version).toBe(2);
        expect(v2Env.payloadHash).toBe(
          sha256Utf8(canonicalSortedJson(v2Env.payload))
        );
        expect((yield* verifyProofEnvelope(v2Env)).valid).toBe(true);

        const v1Env: ProofEnvelope = {
          ...v2Env,
          payloadHash: sha256Utf8(canonicalWireJson(v2Env.payload)),
          version: 1,
        };
        expect((yield* verifyProofEnvelope(v1Env)).valid).toBe(true);

        const badEnv = {
          ...v2Env,
          version: badVersion as 1 | 2,
        };
        expect((yield* verifyProofEnvelope(badEnv)).valid).toBe(false);

        const text = JSON.stringify({ id: payload, val });
        const v2Cert = createReleaseCertificate(text, [
          {
            codeHash: "aaaa1111",
            interfaceHash: "bbbb2222",
            name: payload,
            proof: { kind: "trivial", value: true },
            verdict: "proven",
          },
        ]);
        expect(v2Cert.version).toBe(2);
        expect(v2Cert.hashAlgorithm).toBe("sha256");
        expect(v2Cert.artifactHash).toBe(sha256Utf8(text));
        expect(verifyReleaseCertificate(v2Cert, text).valid).toBe(true);
        expect(verifyReleaseCertificate(v2Cert, `${text}!`).valid).toBe(false);

        const v1Cert = {
          artifactHash: legacyFnv64ForTest(text),
          entries: v2Cert.entries,
          kind: "lion-release-certificate",
          version: 1,
        };
        expect(verifyReleaseCertificate(v1Cert, text).valid).toBe(true);
        expect(verifyReleaseCertificate(v1Cert, `${text}!`).valid).toBe(false);

        const badCert = { ...v2Cert, version: badVersion };
        expect(verifyReleaseCertificate(badCert, text).valid).toBe(false);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "stringifyLionJson unifies writeJson and object/json-stringify, and formatLionProgram preserves snapshot & canonical layouts",
    {
      a: smallIntArb,
      b: smallIntArb,
      name: identArb,
    },
    ({ a, b, name }) =>
      Effect.gen(function* () {
        const obj = { a, b, name };
        expect(yield* writeJson(obj)).toBe(yield* stringifyLionJson(obj));
        expect(
          yield* run(["object/json-stringify", ["quote", obj]], safeStdlib)
        ).toBe(yield* writeJson(obj));

        const prog = [
          "begin",
          ["relation", name, ["k", "v"]],
          ["fact", [name, "x", a], [name, "y", b]],
        ];
        const snap = formatSnapshot(prog);
        expect(snap).toBe(formatLionProgram(prog, { mode: "snapshot" }));
        expect(JSON.parse(snap)).toEqual(prog);

        const canon = formatLionProgram(prog, { mode: "canonical" });
        expect(JSON.parse(canon)).toEqual(prog);
        expect(
          formatLionProgram(JSON.parse(canon), { mode: "canonical" })
        ).toBe(canon);
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect(
    "TLA+ behavioral model certifies versioned codec migration safety, injected-bug BMC counterexample, and liveness under weak fairness",
    () =>
      Effect.gen(function* () {
        const result = (yield* run(
          [
            "begin",
            // 1. Inductive Safety Invariant (proof/invariant):
            // Byte-safe SHA-256 verification across v1 -> v2 migration never accepts a tampered payload (acceptedTamper == 0).
            [
              "define",
              "invRes",
              [
                "proof/prove",
                {
                  init: [
                    "lambda",
                    ["s"],
                    [
                      "and",
                      ["=", ["object/get", "s", "phase"], 1],
                      ["=", ["object/get", "s", "acceptedTamper"], 0],
                    ],
                  ],
                  invariant: [
                    "lambda",
                    ["s"],
                    [
                      "and",
                      ["=", ["object/get", "s", "acceptedTamper"], 0],
                      [
                        "number/greaterThanOrEqualTo",
                        ["object/get", "s", "phase"],
                        1,
                      ],
                      [
                        "number/lessThanOrEqualTo",
                        ["object/get", "s", "phase"],
                        2,
                      ],
                    ],
                  ],
                  next: [
                    "lambda",
                    ["s", "s2"],
                    [
                      "or",
                      [
                        "and",
                        ["=", ["object/get", "s", "phase"], 1],
                        ["=", ["object/get", "s2", "phase"], 2],
                        [
                          "=",
                          ["object/get", "s2", "acceptedTamper"],
                          ["object/get", "s", "acceptedTamper"],
                        ],
                      ],
                      [
                        "and",
                        ["=", ["object/get", "s", "phase"], 2],
                        ["=", ["object/get", "s2", "phase"], 2],
                        ["=", ["object/get", "s2", "acceptedTamper"], 0],
                      ],
                    ],
                  ],
                  vars: {
                    acceptedTamper: "value/integer?",
                    phase: "value/integer?",
                  },
                },
              ],
            ],
            // 2. Bounded Model Checking (proof/bmc) with injected UTF-8 decode bug:
            // Decoding arbitrary binary bytes via TextDecoder allows acceptedTamper == 1 at depth 1.
            [
              "define",
              "bmcRes",
              [
                "proof/prove",
                {
                  depth: 3,
                  init: [
                    "lambda",
                    ["s"],
                    [
                      "and",
                      ["=", ["object/get", "s", "phase"], 1],
                      ["=", ["object/get", "s", "acceptedTamper"], 0],
                    ],
                  ],
                  next: [
                    "lambda",
                    ["s", "s2"],
                    [
                      "and",
                      ["=", ["object/get", "s", "phase"], 1],
                      ["=", ["object/get", "s2", "phase"], 1],
                      ["=", ["object/get", "s2", "acceptedTamper"], 1],
                    ],
                  ],
                  property: [
                    "lambda",
                    ["s"],
                    ["=", ["object/get", "s", "acceptedTamper"], 0],
                  ],
                  vars: {
                    acceptedTamper: "value/integer?",
                    phase: "value/integer?",
                  },
                },
              ],
            ],
            // 3. Liveness under Weak Fairness (proof/liveness):
            // v1 (0) -> migrateV2 (1) -> verifiedV2 (2)
            [
              "define",
              "codec_step",
              [
                "lambda",
                ["phase", "act"],
                [
                  "cond",
                  [
                    [
                      "boolean/and",
                      ["=", "act", "migrate_v2"],
                      ["=", "phase", 0],
                    ],
                    1,
                  ],
                  [
                    [
                      "boolean/and",
                      ["=", "act", "verify_v2"],
                      ["=", "phase", 1],
                    ],
                    2,
                  ],
                  ["else", "phase"],
                ],
              ],
            ],
            [
              "define",
              "liveRes",
              [
                "proof/liveness",
                {
                  actions: ["array/make", "migrate_v2", "verify_v2"],
                  init: ["array/make", 0],
                  p: 0,
                  q: 2,
                  step: "codec_step",
                  wf: ["array/make", "migrate_v2", "verify_v2"],
                },
              ],
            ],
            {
              bmcProved: ["object/get", "bmcRes", "proved"],
              bmcTrace: ["object/get", "bmcRes", "trace"],
              invProved: ["object/get", "invRes", "proved"],
              invValid: ["proof/valid?", "invRes"],
              liveProved: ["object/get", "liveRes", "proved"],
              liveValid: ["proof/valid?", "liveRes"],
            },
          ],
          safeStdlib
        )) as {
          readonly bmcProved: boolean;
          readonly bmcTrace: readonly unknown[];
          readonly invProved: boolean;
          readonly invValid: boolean;
          readonly liveProved: boolean;
          readonly liveValid: boolean;
        };

        expect(result.invProved).toBe(true);
        expect(result.invValid).toBe(true);
        expect(result.bmcProved).toBe(false);
        expect(result.bmcTrace.length).toBeGreaterThan(0);
        expect(result.liveProved).toBe(true);
        expect(result.liveValid).toBe(true);
      })
  );
});
