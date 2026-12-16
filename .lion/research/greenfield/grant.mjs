import invariant from "node:assert/strict";
import { evalLionSync } from "@lionlang/core";
import { evaluate as prototype } from "../../observations/language.mjs";
import { grantClaim, verifyGrant } from "./certificates.mjs";
import { evaluate, program, run } from "./language.mjs";

export const read = (path) => Bun.file(`${import.meta.dir}/${path}`).json();
export async function controls(name, params) {
  const lion = await read(`programs/${name}.lion.json`);
  const observation = await read(`programs/${name}.observation.json`);
  return {
    lion: (x) => evalLionSync([lion, ...params.map((p) => ["quote", x[p]])]),
    observation: (x) => prototype(observation, x),
    candidate: (x) => run(name, x),
  };
}

export async function grants() {
  const systems = await controls("grant", ["worlds"]);
  const initial = await read("grant.input.json");
  const merged = {
    worlds: initial.worlds.map((w) => ({ ...w, reports: ["A"] })),
  };
  const mixed = {
    worlds: initial.worlds.map((w) => ({ ...w, reports: ["A", "B"] })),
  };
  const certificate = (basis) => ({
    basis,
    claim: grantClaim,
    leaves: systems.candidate(basis).leaves,
  });
  const cert = certificate(initial);
  const valid = (basis, c = cert) => verifyGrant(basis, grantClaim, c);
  invariant(valid(initial));
  invariant(!valid(mixed));
  invariant(!valid(initial, { ...cert, leaves: cert.leaves.slice(1) }));
  invariant(!valid(initial, { ...cert, leaves: cert.leaves.toReversed() }));
  invariant(!verifyGrant(initial, "return new source", cert));
  invariant(!valid(merged, certificate(merged)));
  const signature = [initial, merged, mixed]
    .map((x) => Number(systems.candidate(x).must))
    .join("");
  invariant.equal(signature, "100");
  const variants = ["A", "B"].flatMap((source) =>
    [true, false].flatMap((allow) =>
      [[], ["A"], ["B"], ["B", "A"], [source, source]].map((reports) => ({
        source,
        allow,
        reports,
      }))
    )
  );
  const families = [
    [],
    ...variants.map((w) => [w]),
    ...variants.flatMap((w) => variants.map((v) => [w, v])),
  ];
  for (const worlds of families) {
    const x = { worlds },
      result = systems.candidate(x);
    invariant.deepEqual(result, systems.lion(x));
    invariant.deepEqual(result, systems.observation(x));
    invariant.equal(result.must, valid(x, certificate(x)));
    invariant.equal(
      result.may,
      worlds.some((w) => w.allow && w.reports.includes(w.source))
    );
  }
  const emptyGuaranteed = systems.candidate({ worlds: [] }).must;
  invariant.equal(emptyGuaranteed, false);
  invariant.equal(
    evaluate(program("grant"), initial, { budget: 1 }).status,
    "open"
  );
  return {
    signature,
    staleAccepted: valid(mixed),
    emptyGuaranteed,
    families: families.length,
  };
}

// Generate both the interpreter input and an independent direct oracle from bit masks.
const binary = [
  "let",
  [
    "table",
    [
      "fn",
      ["c", "w"],
      [
        "if",
        ["=", "$c", "first"],
        ["get", "$rows", "$w"],
        [
          "if",
          ["get", ["get", "$enabled", "$w"], "$c"],
          ["list", { reply: true, world: "$w" }],
          ["list"],
        ],
      ],
    ],
  ],
  [
    "plan",
    [
      "$interpret",
      "$table",
      [
        "list",
        ["fn", ["h"], { done: false, command: "first" }],
        [
          "fn",
          ["h"],
          { done: false, command: ["get", "$policy", ["get", "$h", 0]] },
        ],
      ],
      ["fn", ["h"], true],
    ],
  ],
  [
    "$map",
    ["list", 0, 1],
    [
      "fn",
      ["w"],
      [
        "let",
        ["ls", ["$plan", ["list"], "$w"]],
        { leaves: "$ls", test: ["$observe", "$ls", ["fn", ["v", "a"], "$a"]] },
      ],
    ],
  ],
];
export function sweep() {
  const bits = [0, 1];
  let binaryPolicies = 0,
    mayErrors = 0,
    mustErrors = 0,
    guarantees = 0;
  for (let first = 0; first < 256; first++) {
    const rows = bits.map((w) =>
      bits.flatMap((reply) =>
        bits.flatMap((world) =>
          first & (1 << (4 * w + 2 * reply + world)) ? [{ reply, world }] : []
        )
      )
    );
    for (let mask = 0; mask < 16; mask++) {
      for (const a of bits) {
        for (const b of bits) {
          const enabled = bits.map((v) =>
            bits.map((c) => !!(mask & (1 << (2 * v + c))))
          );
          const policy = [a, b];
          const out = evaluate(binary, { rows, enabled, policy }).value;
          binaryPolicies++;
          for (const w of bits) {
            const expected = [];
            for (let i = 0; i < 4; i++) {
              if ((first >> (4 * w + i)) & 1) {
                const ok = (mask >> (2 * (i % 2) + (i < 2 ? a : b))) & 1;
                expected.push(
                  ok
                    ? { blocked: false, world: i % 2, answer: true }
                    : { blocked: true }
                );
              }
            }
            if (!expected.length) {
              expected.push({ blocked: true });
            }
            invariant.deepEqual(out[w].leaves, expected);
            mayErrors += Number(
              out[w].test.may !== expected.some((l) => !l.blocked)
            );
            mustErrors += Number(
              out[w].test.must !== expected.every((l) => !l.blocked)
            );
          }
          if (out.every((x) => x.test.must)) {
            guarantees++;
          }
        }
      }
    }
  }
  invariant.deepEqual(
    [binaryPolicies, mayErrors, mustErrors, guarantees],
    [16_384, 0, 0, 2902]
  );
  return { binaryPolicies, mayErrors, mustErrors, guarantees };
}
if (import.meta.main) {
  console.log(JSON.stringify({ ...(await grants()), ...sweep() }));
}
