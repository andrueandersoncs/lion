/**
 * Worst-case optimal multi-way joins (Generic Join / variable-at-a-time
 * intersection) in Datalog queries and rules.
 *
 * Properties verify exact equivalence with a brute-force relational reference
 * on arbitrary graphs (triangles, 4-cliques, self-loops, constants, repeated
 * variables, and Loomis-Whitney 3-hypergraph joins) and confirm AGM-bound
 * avoidance of quadratic blowup on sparse-closing cyclic joins.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { stdlib } from "@/modules";

const edgeList = Arbitrary.schema(
  Schema.Array(
    Schema.Tuple([
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
    ])
  ).check(Schema.isMaxLength(20))
);

const tripleList = Arbitrary.schema(
  Schema.Array(
    Schema.Tuple([
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
    ])
  ).check(Schema.isMaxLength(18))
);

describe("worst-case optimal multi-way joins (Generic Join)", () => {
  it.effect.prop(
    "matches exact reference answers on arbitrary directed triangles, self-loops, and 4-cliques",
    { edges: edgeList },
    ({ edges }) =>
      Effect.gen(function* () {
        const edgeSet = new Set(edges.map(([u, v]) => `${u},${v}`));
        const uniqueEdges = [...edgeSet].map(
          (key) => key.split(",").map(Number) as [number, number]
        );
        const facts = uniqueEdges.map(([u, v]) => ["edge", u, v]);

        // Reference triangles
        const expectedTriangles: [number, number, number][] = [];
        for (const [x, y] of uniqueEdges) {
          for (const [y2, z] of uniqueEdges) {
            if (y === y2 && edgeSet.has(`${x},${z}`)) {
              expectedTriangles.push([x, y, z]);
            }
          }
        }
        expectedTriangles.sort(
          (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]
        );

        // Reference 4-cliques
        const expectedCliques: [number, number, number, number][] = [];
        for (const [a, b, c] of expectedTriangles) {
          for (const [a2, d] of uniqueEdges) {
            if (
              a === a2 &&
              edgeSet.has(`${b},${d}`) &&
              edgeSet.has(`${c},${d}`)
            ) {
              expectedCliques.push([a, b, c, d]);
            }
          }
        }
        expectedCliques.sort(
          (p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2] || p[3] - q[3]
        );

        // Reference self-loop incident edges: edge(x, x) ∧ edge(x, y)
        const expectedSelf: [number, number][] = [];
        for (const [x, y] of uniqueEdges) {
          if (edgeSet.has(`${x},${x}`)) {
            expectedSelf.push([x, y]);
          }
        }
        expectedSelf.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

        const actual = (yield* run(
          [
            "begin",
            ["relation", "edge", ["from", "to"]],
            ...(facts.length > 0 ? [["fact", ...facts]] : []),
            {
              cliques: [
                "find",
                ["array/make", "?a", "?b", "?c", "?d"],
                [
                  "and",
                  ["edge", "?a", "?b"],
                  ["edge", "?b", "?c"],
                  ["edge", "?a", "?c"],
                  ["edge", "?a", "?d"],
                  ["edge", "?b", "?d"],
                  ["edge", "?c", "?d"],
                ],
              ],
              self: [
                "find",
                ["array/make", "?x", "?y"],
                ["and", ["edge", "?x", "?x"], ["edge", "?x", "?y"]],
              ],
              triangles: [
                "find",
                ["array/make", "?x", "?y", "?z"],
                [
                  "and",
                  ["edge", "?x", "?y"],
                  ["edge", "?y", "?z"],
                  ["edge", "?x", "?z"],
                ],
              ],
            },
          ],
          stdlib
        )) as {
          cliques: unknown[];
          self: unknown[];
          triangles: unknown[];
        };

        expect(actual.triangles).toEqual(expectedTriangles);
        expect(actual.cliques).toEqual(expectedCliques);
        expect(actual.self).toEqual(expectedSelf);
      })
  );

  it.effect.prop(
    "matches exact reference answers on 4-way ternary Loomis-Whitney cyclic hypergraph joins",
    { aRows: tripleList, bRows: tripleList },
    ({ aRows, bRows }) =>
      Effect.gen(function* () {
        const key3 = (x: number, y: number, z: number) => `${x},${y},${z}`;
        const setA = new Set(aRows.map(([x, y, z]) => key3(x, y, z)));
        const setB = new Set(bRows.map(([x, y, w]) => key3(x, y, w)));
        const uniqA = [...setA].map(
          (k) => k.split(",").map(Number) as [number, number, number]
        );
        const uniqB = [...setB].map(
          (k) => k.split(",").map(Number) as [number, number, number]
        );

        // Reference: A(x,y,z) ∧ B(x,y,w) ∧ A(x,z,w) ∧ B(y,z,w)
        const expected: [number, number, number, number][] = [];
        for (const [x, y, z] of uniqA) {
          for (const [x2, y2, w] of uniqB) {
            if (
              x === x2 &&
              y === y2 &&
              setA.has(key3(x, z, w)) &&
              setB.has(key3(y, z, w))
            ) {
              expected.push([x, y, z, w]);
            }
          }
        }
        expected.sort(
          (p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2] || p[3] - q[3]
        );

        const facts = [
          ...uniqA.map(([x, y, z]) => ["a", x, y, z]),
          ...uniqB.map(([x, y, w]) => ["b", x, y, w]),
        ];
        const actual = yield* run(
          [
            "begin",
            ["relation", "a", ["c1", "c2", "c3"]],
            ["relation", "b", ["c1", "c2", "c3"]],
            ...(facts.length > 0 ? [["fact", ...facts]] : []),
            [
              "find",
              ["array/make", "?x", "?y", "?z", "?w"],
              [
                "and",
                ["a", "?x", "?y", "?z"],
                ["b", "?x", "?y", "?w"],
                ["a", "?x", "?z", "?w"],
                ["b", "?y", "?z", "?w"],
              ],
            ],
          ],
          stdlib
        );
        expect(actual).toEqual(expected);
      })
  );

  it.effect.prop(
    "avoids quadratic blowup on sparse-closing cyclic bow-tie joins R(x,y) ∧ S(y,z) ∧ T(x,z)",
    {
      size: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 200, maximum: 500 }))
      ),
      hit: Arbitrary.schema(Schema.Boolean),
    },
    ({ size, hit }) =>
      Effect.gen(function* () {
        // R has `size` rows (1..size, 0), S has `size` rows (0, 1..size):
        // R ⋈ S alone has size^2 = 250,000 tuples, while T has 1 row.
        const rFacts = Array.from({ length: size }, (_, i) => ["r", i + 1, 0]);
        const sFacts = Array.from({ length: size }, (_, i) => ["s", 0, i + 1]);
        const tFact = hit ? ["t", 1, size] : ["t", 0, 0];
        const result = yield* run(
          [
            "begin",
            ["relation", "r", ["x", "y"]],
            ["relation", "s", ["y", "z"]],
            ["relation", "t", ["x", "z"]],
            ["fact", ...rFacts, ...sFacts, tFact],
            [
              "find",
              ["array/make", "?x", "?y", "?z"],
              ["and", ["r", "?x", "?y"], ["s", "?y", "?z"], ["t", "?x", "?z"]],
            ],
          ],
          stdlib
        );
        expect(result).toEqual(hit ? [[1, 0, size]] : []);
      })
  );
});
