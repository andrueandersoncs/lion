/**
 * `lion worker` gives a page the Lion of the command that checks it. These
 * properties run the worker as a page does, through its messages, and the
 * lion command as an agent does, as a process with `--database`, and check
 * that they answer every program alike against the same saved database.
 */

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import type { Request, Response } from "../worker.ts";

const BIN = join(import.meta.dirname, "..", "bin.ts");

const listeners: ((event: { readonly data: Request }) => void)[] = [];
const waiting = new Map<number, (response: Response) => void>();
Object.assign(globalThis, {
  self: {
    addEventListener: (
      _type: "message",
      listener: (event: { readonly data: Request }) => void
    ) => listeners.push(listener),
    postMessage: (response: Response) => waiting.get(response.id)?.(response),
  },
});
const started = import("../worker.ts");

let nextId = 1;
/** Posts a message to the worker, as a page does, and gives its answer. */
const post = async (
  message:
    | { readonly snapshot: unknown; readonly type: "load" }
    | { readonly program: unknown; readonly type: "run" }
): Promise<Response> => {
  await started;
  const id = nextId;
  nextId += 1;
  return await new Promise<Response>((resolve) => {
    waiting.set(id, resolve);
    for (const listener of listeners) {
      listener({ data: { ...message, id } as Request });
    }
  });
};

type Outcome = { readonly ok: true; readonly value: unknown } | false;

const inWorker = async (
  database: unknown,
  program: unknown
): Promise<Outcome> => {
  const loaded = await post({ snapshot: database, type: "load" });
  expect(loaded.ok).toBe(true);
  const ran = await post({ program, type: "run" });
  return ran.ok ? { ok: true, value: JSON.parse(ran.json) } : false;
};

const inCommand = (database: unknown, program: unknown): Outcome => {
  const folder = mkdtempSync(join(tmpdir(), "lion-worker-"));
  try {
    writeFileSync(join(folder, "model.json"), JSON.stringify(database));
    writeFileSync(join(folder, "program.json"), JSON.stringify(program));
    const run = spawnSync(
      "bun",
      [BIN, "program.json", "--database", "model.json"],
      { cwd: folder, encoding: "utf8" }
    );
    return run.status === 0
      ? { ok: true, value: JSON.parse(run.stdout) }
      : false;
  } finally {
    rmSync(folder, { force: true, recursive: true });
  }
};

const between = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));
const element = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(between(0, items.length - 1), (at) => items[at] as A);
const oneOf = <A>(...choices: readonly Arbitrary.Arbitrary<A>[]) =>
  Arbitrary.flatMap(
    between(0, choices.length - 1),
    (at) => choices[at] as Arbitrary.Arbitrary<A>
  );

const node = between(0, 3);

/**
 * A saved database, as `--database` keeps one: two relations, a few edges,
 * and, sometimes, the transitive closure rules for `reach`.
 */
const database = Arbitrary.map(
  Arbitrary.all({
    edges: Arbitrary.array(Arbitrary.all([node, node]), { maxLength: 6 }),
    rules: Arbitrary.schema(Schema.Boolean),
  }),
  ({ edges, rules }) => [
    "begin",
    ["rel", "edge", ["quote", ["int", "int"]]],
    ["rel", "reach", ["quote", ["int", "int"]]],
    ...edges.map(([from, to]) => ["fact", "edge", from, to]),
    ...(rules
      ? [
          ["rule", "r_base", ["reach", "?x", "?y"], ["edge", "?x", "?y"]],
          [
            "rule",
            "r_step",
            ["reach", "?x", "?z"],
            ["edge", "?x", "?y"],
            ["reach", "?y", "?z"],
          ],
        ]
      : []),
  ]
);

/** A canonical value expression a program can name or compare. */
const value = oneOf<unknown>(
  node,
  element<unknown>([
    true,
    false,
    null,
    ["quote", "yes"],
    ["quote", ""],
    ["quote", [1, 2]],
  ])
);

/**
 * A program a page could ask: a query of the database, a mutation, plain Lisp,
 * lexical shadowing of special form names, non-boolean `if` conditions, and `why`.
 */
const program = oneOf<unknown>(
  Arbitrary.map(node, (from) => ["query", ["edge", from, "?to"]]),
  element<unknown>([
    ["query", ["edge", "?x", "?y"]],
    ["query", ["reach", "?x", "?y"]],
    ["query", ["reach", "?x", "?x"]],
    "nothing-defines-this",
  ]),
  Arbitrary.map(Arbitrary.all([node, node]), ([from, to]) => [
    "why",
    ["reach", from, to],
  ]),
  Arbitrary.map(Arbitrary.all([node, node]), ([from, to]) => [
    "begin",
    ["fact", "edge", from, to],
    ["query", ["reach", from, "?y"]],
  ]),
  Arbitrary.map(Arbitrary.all([value, value]), ([a, b]) => ["+", a, b]),
  Arbitrary.map(
    Arbitrary.all({
      bound: value,
      name: element(["rule", "fact", "query", "rel", "if", "x"]),
    }),
    ({ bound, name }) => ["let", [[name, bound]], name]
  ),
  Arbitrary.map(value, (condition) => [
    "if",
    condition,
    ["quote", "first"],
    ["quote", "otherwise"],
  ])
);

describe("lion worker", () => {
  it.effect.prop(
    "answers every program as the lion command does, against the same saved database",
    { database, program },
    ({ database, program }) =>
      Effect.promise(async () => {
        expect(await inWorker(database, program)).toEqual(
          inCommand(database, program)
        );
      }),
    { arbitrary: { runs: 60 } }
  );
});
