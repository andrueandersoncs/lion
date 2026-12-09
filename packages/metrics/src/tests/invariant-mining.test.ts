/**
 * Properties of the invariant miner in `packages/metrics/src/invariant-mining.lion.json`:
 * what it proposes holds, a counterexample breaks it and `why` names that
 * counterexample, retracting a fact never breaks a denial-shaped candidate,
 * and every key, functional dependency, and inclusion that holds is proposed
 * or implied. Each is checked against a plain TypeScript model of the rows.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { evaluate, load } from "../lion.ts";
import { collectRepoFacts, loadPolicyProgram } from "../policy.ts";
import { factsToLionAtoms } from "../policy-atoms.ts";
import { CORE, REPOSITORY } from "../sources.ts";

const LIBRARY: unknown = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "../invariant-mining.lion.json"),
    "utf8"
  )
);

type Value = string | number;
type Row = readonly Value[];

interface Relation {
  readonly columns: readonly string[];
  readonly name: string;
  readonly rows: readonly Row[];
}

interface Candidate {
  readonly column?: string;
  readonly columns?: readonly string[];
  readonly counterexample: unknown;
  readonly dependent?: string;
  readonly falsifiable: boolean;
  readonly holds: boolean;
  readonly id: string;
  readonly kind: "fd" | "ind" | "key";
  readonly relation: string;
  readonly support: number;
  readonly target?: { readonly column: string; readonly relation: string };
  readonly whyBroken: unknown;
  readonly whyHeld: unknown;
}

const valueSchema = Schema.Literals(["a", "b", 1]);
const relationSchema = Schema.Struct({
  arity: Schema.Literals([1, 2, 3]),
  rows: Schema.Array(
    Schema.Tuple([valueSchema, valueSchema, valueSchema])
  ).check(Schema.isMaxLength(7)),
});
const databaseArb = Arbitrary.schema(
  Schema.Array(relationSchema).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(3)
  )
);

const toRelations = (
  specs: readonly { readonly arity: 1 | 2 | 3; readonly rows: readonly Row[] }[]
): Relation[] =>
  specs.map((spec, r) => {
    const seen = new Map<string, Row>();
    for (const row of spec.rows) {
      const cut = row.slice(0, spec.arity);
      seen.set(JSON.stringify(cut), cut);
    }
    return {
      columns: Array.from({ length: spec.arity }, (_, k) => `c${k}`),
      name: `r${r}`,
      rows: [...seen.values()],
    };
  });

const quoted = (v: unknown) => ["quote", v];
const factOf = (rel: Relation, row: Row) => [rel.name, ...row.map(quoted)];

const setup = (relations: readonly Relation[]): unknown[] => {
  const rows = relations.flatMap((rel) =>
    rel.rows.map((row) => factOf(rel, row))
  );
  return [
    LIBRARY,
    ...relations.map((rel) => ["relation", rel.name, rel.columns]),
    ...(rows.length > 0 ? [["fact", ...rows]] : []),
    [
      "define",
      "cs",
      ["mine-invariants", quoted(relations.map((rel) => rel.name)), 1],
    ],
  ];
};

const described = [
  "array/map",
  "cs",
  [
    "lambda",
    ["c"],
    [
      "object/merge",
      ["object/remove", "c", quoted("rules")],
      {
        falsifiable: ["mine-falsifiable?", "c"],
        holds: ["mine-holds?", "c", quoted([])],
        whyBroken: [
          "cond",
          [
            ["mine-falsifiable?", "c"],
            [
              "mine-why",
              "c",
              ["array/make", ["object/get", "c", quoted("counterexample")]],
            ],
          ],
          ["else", null],
        ],
        whyHeld: ["mine-why", "c", quoted([])],
      },
    ],
  ],
];

const mine = (relations: readonly Relation[]) =>
  Effect.gen(function* () {
    const lion = yield* load(join(REPOSITORY, CORE));
    const out = yield* evaluate(lion, [
      "begin",
      ...setup(relations),
      described,
    ]);
    if (!out.ok) {
      throw new Error(out.error);
    }
    return out.value as Candidate[];
  });

const relationOf = (relations: readonly Relation[], name: string): Relation => {
  const rel = relations.find((r) => r.name === name);
  if (rel === undefined) {
    throw new Error(`no relation ${name}`);
  }
  return rel;
};
const at = (rel: Relation, column: string) => rel.columns.indexOf(column);
const project = (row: Row, ks: readonly number[]) =>
  JSON.stringify(ks.map((k) => row[k]));
const values = (rel: Relation, k: number) =>
  new Set(rel.rows.map((row) => JSON.stringify(row[k])));

/** The plain model: whether a candidate holds over these rows. */
const holdsIn = (relations: readonly Relation[], c: Candidate): boolean => {
  const rel = relationOf(relations, c.relation);
  if (c.kind === "ind") {
    const target = relationOf(relations, c.target?.relation ?? "");
    const into = values(target, at(target, c.target?.column ?? ""));
    return [...values(rel, at(rel, c.column ?? ""))].every((v) => into.has(v));
  }
  const ks = (c.columns ?? []).map((name) => at(rel, name));
  const dependents =
    c.kind === "key"
      ? rel.columns.map((_, k) => k).filter((k) => !ks.includes(k))
      : [at(rel, c.dependent ?? "")];
  const seen = new Map<string, string>();
  for (const row of rel.rows) {
    const key = project(row, ks);
    const dep = project(row, dependents);
    if ((seen.get(key) ?? dep) !== dep) {
      return false;
    }
    seen.set(key, dep);
  }
  return true;
};

const without = (
  relations: readonly Relation[],
  name: string,
  gone: Row
): Relation[] =>
  relations.map((rel) =>
    rel.name === name
      ? {
          ...rel,
          rows: rel.rows.filter(
            (row) => JSON.stringify(row) !== JSON.stringify(gone)
          ),
        }
      : rel
  );

const allStrings = (rel: Relation, k: number) =>
  rel.rows.length > 0 && rel.rows.every((row) => typeof row[k] === "string");

describe("invariant mining", () => {
  it.effect.prop(
    "every proposed candidate holds by the miner's own rules and by a plain model of the rows",
    { specs: databaseArb },
    ({ specs }) =>
      Effect.gen(function* () {
        const relations = toRelations(specs);
        const candidates = yield* mine(relations);
        for (const c of candidates) {
          expect(c.holds, c.id).toBe(true);
          expect(holdsIn(relations, c), c.id).toBe(true);
          expect(c.support, c.id).toBeGreaterThanOrEqual(1);
          expect(
            (c.whyHeld as { absent?: unknown }).absent,
            c.id
          ).toBeDefined();
        }
      }),
    { arbitrary: { runs: 60 } }
  );

  it.effect.prop(
    "assuming a candidate's counterexample breaks it, and why names that counterexample",
    { specs: databaseArb },
    ({ specs }) =>
      Effect.gen(function* () {
        const relations = toRelations(specs);
        for (const c of yield* mine(relations)) {
          // No relation here declares a key, so nothing replaces the counterexample.
          expect(c.falsifiable, c.id).toBe(true);
          const fact = (c.counterexample as unknown[])[1] as unknown[];
          const plain = [
            fact[0],
            ...fact.slice(1).map((v) => (v as unknown[])[1]),
          ];
          expect(JSON.stringify(c.whyBroken), c.id).toContain(
            JSON.stringify(plain)
          );
        }
      }),
    { arbitrary: { runs: 60 } }
  );

  it.effect.prop(
    "retracting a supporting fact via assuming never breaks a held key or dependency, nor an inclusion from its included side",
    { specs: databaseArb },
    ({ specs }) =>
      Effect.gen(function* () {
        const relations = toRelations(specs);
        const lion = yield* load(join(REPOSITORY, CORE));
        const retractions = relations.flatMap((rel) =>
          rel.rows.map((row) => ({
            fact: factOf(rel, row),
            relation: rel.name,
            row,
          }))
        );
        const out = yield* evaluate(lion, [
          "begin",
          ...setup(relations),
          [
            "array/flat-map",
            "cs",
            [
              "lambda",
              ["c"],
              [
                "array/map",
                quoted(retractions),
                [
                  "lambda",
                  ["r"],
                  {
                    holds: [
                      "mine-holds?",
                      "c",
                      [
                        "array/make",
                        [
                          "array/make",
                          quoted("retract"),
                          ["object/get", "r", quoted("fact")],
                        ],
                      ],
                    ],
                    id: ["object/get", "c", quoted("id")],
                  },
                ],
              ],
            ],
          ],
        ]);
        if (!out.ok) {
          throw new Error(out.error);
        }
        const candidates = yield* mine(relations);
        const answers = out.value as { holds: boolean; id: string }[];
        let index = 0;
        for (const c of candidates) {
          for (const r of retractions) {
            const answer = answers[index];
            index += 1;
            expect(answer?.id).toBe(c.id);
            const after = without(relations, r.relation, r.row);
            expect(
              answer?.holds,
              `${c.id} without ${JSON.stringify(r.fact)}`
            ).toBe(holdsIn(after, c));
            const includingSide =
              c.kind === "ind" && c.target?.relation === r.relation;
            if (!includingSide) {
              expect(
                answer?.holds,
                `${c.id} without ${JSON.stringify(r.fact)}`
              ).toBe(true);
            }
          }
        }
      }),
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "every single-column key, single-column dependency, and inclusion between text columns that holds is proposed or implied",
    { specs: databaseArb },
    ({ specs }) =>
      Effect.gen(function* () {
        const relations = toRelations(specs);
        const candidates = yield* mine(relations);
        const ids = new Set(candidates.map((c) => c.id));
        const edges = new Map<string, string[]>();
        for (const c of candidates) {
          if (c.kind === "ind") {
            const from = `${c.relation}.${c.column}`;
            edges.set(from, [
              ...(edges.get(from) ?? []),
              `${c.target?.relation}.${c.target?.column}`,
            ]);
          }
        }
        const reaches = (from: string, to: string): boolean => {
          const seen = new Set([from]);
          const todo = [from];
          while (todo.length > 0) {
            for (const next of edges.get(todo.pop() ?? "") ?? []) {
              if (!seen.has(next)) {
                seen.add(next);
                todo.push(next);
              }
            }
          }
          return seen.has(to);
        };
        for (const rel of relations) {
          const n = rel.columns.length;
          for (let k = 0; k < n; k += 1) {
            const distinct = values(rel, k).size;
            if (
              n >= 2 &&
              rel.rows.length >= 2 &&
              distinct === rel.rows.length
            ) {
              expect(
                ids.has(`key:${rel.name}:c${k}`),
                `key ${rel.name}.c${k}`
              ).toBe(true);
            }
            for (let c = 0; c < n; c += 1) {
              const fd: Candidate = {
                columns: [`c${k}`],
                counterexample: null,
                dependent: `c${c}`,
                falsifiable: true,
                holds: true,
                id: `fd:${rel.name}:c${k}->c${c}`,
                kind: "fd",
                relation: rel.name,
                support: rel.rows.length - distinct,
                whyBroken: null,
                whyHeld: null,
              };
              if (
                c !== k &&
                fd.support >= 1 &&
                values(rel, c).size > 1 &&
                holdsIn(relations, fd)
              ) {
                expect(ids.has(fd.id), fd.id).toBe(true);
              }
            }
            for (const other of relations) {
              for (let j = 0; j < other.columns.length; j += 1) {
                const same = other.name === rel.name && j === k;
                if (!same && allStrings(rel, k) && allStrings(other, j)) {
                  const into = values(other, j);
                  if ([...values(rel, k)].every((v) => into.has(v))) {
                    expect(
                      reaches(`${rel.name}.c${k}`, `${other.name}.c${j}`),
                      `${rel.name}.c${k} <= ${other.name}.c${j}`
                    ).toBe(true);
                  }
                }
              }
            }
          }
        }
      }),
    { arbitrary: { runs: 60 } }
  );

  it.effect(
    "on the live repo's policy facts, every mined candidate holds and no declared key or reference is broken",
    () =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const atoms = factsToLionAtoms(
          collectRepoFacts(REPOSITORY, lion)
        ) as unknown[][];
        const forms: unknown[] = [];
        const collect = (form: unknown) => {
          if (Array.isArray(form) && form[0] === "relation") {
            forms.push(form);
          } else if (Array.isArray(form) && form[0] === "begin") {
            form.slice(1).forEach(collect);
          }
        };
        collect(loadPolicyProgram(REPOSITORY));
        const names = [
          ...new Set(atoms.map((atom) => atom[0] as string)),
        ].sort();
        const out = yield* evaluate(lion, [
          "begin",
          LIBRARY,
          ...forms,
          ["fact", ...atoms],
          ["define", "mined", ["mine-invariants", quoted(names), 1]],
          [
            "define",
            "report",
            ["mine-compare", "mined", ["mine-declared", quoted(forms)]],
          ],
          {
            broken: [
              "array/filter",
              ["object/get", "report", quoted("declared")],
              [
                "lambda",
                ["d"],
                [
                  "value/equals?",
                  ["object/get", "d", quoted("status")],
                  quoted("broken"),
                ],
              ],
            ],
            failing: [
              "array/filter",
              "mined",
              [
                "lambda",
                ["c"],
                ["boolean/not", ["mine-holds?", "c", quoted([])]],
              ],
            ],
            mined: ["array/length", "mined"],
          },
        ]);
        if (!out.ok) {
          throw new Error(out.error);
        }
        const value = out.value as {
          broken: unknown[];
          failing: unknown[];
          mined: number;
        };
        expect(value.mined).toBeGreaterThan(0);
        expect(value.failing).toEqual([]);
        expect(value.broken).toEqual([]);
      })
  );
});
