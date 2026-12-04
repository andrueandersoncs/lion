import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { copyOf, LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Exit, Schema } from "effect";

interface BareBindingFinding {
  readonly name: string;
  readonly where: string;
}

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");

const { bareBindingsIn } = (await import(
  resolve(REPO_ROOT, "skills/lion-research/scripts/build-explorer.mjs")
)) as {
  readonly bareBindingsIn: (
    page: unknown,
    database: unknown
  ) => readonly BareBindingFinding[];
};

const relNameArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z_]{2,10}$/))
);

const loadResearchBaseDb = (): LogicDatabase => {
  const db = new LogicDatabase();
  const core = JSON.parse(
    readFileSync(resolve(REPO_ROOT, "research/steps/00-core.json"), "utf8")
  );
  const frame = JSON.parse(
    readFileSync(resolve(REPO_ROOT, "research/steps/01-frame.json"), "utf8")
  );
  Effect.runSync(run(core, stdlib, { database: db }));
  Effect.runSync(run(frame, stdlib, { database: db }));
  return db;
};

describe("research friction structural guards", () => {
  it.prop(
    "bareBindingsIn catches unquoted relation/schema names in value positions and ignores quoted, shadowed, and call-head uses",
    { relName: relNameArb, techVar: relNameArb },
    ({ relName, techVar }) => {
      const db = ["begin", ["relation", relName, ["x"]]];

      // 1. Bare relation name in value position (= RHS and words/count arg) MUST be caught
      const badPage = {
        summary: ["words/count", 1, relName, `${relName}s`],
        title: "test",
        views: [
          {
            blocks: [
              {
                query: [
                  "query",
                  ["and", [relName, "?x"], ["=", "?role", relName]],
                  { order: relName },
                ],
                title: "tbl",
                type: "table",
              },
            ],
            name: "v",
          },
        ],
      };
      const badFindings = bareBindingsIn(badPage, db);
      expect(badFindings.length).toBe(2);
      expect(badFindings.every((f) => f.name === relName)).toBe(true);

      // 2. Quoted literals, call heads, options records, ?vars, and lambda-shadowed params produce 0 findings
      const goodPage = {
        summary: ["words/count", 1, ["quote", relName], `${relName}s`],
        title: "test",
        views: [
          {
            blocks: [
              {
                choose: {
                  [relName]: {
                    label: "pick",
                    options: ["find", "?x", [relName, "?x"]],
                  },
                },
                example: { [relName]: "v1" },
                query: [
                  "lambda",
                  [relName],
                  [
                    "query",
                    [
                      "and",
                      [relName, "?x"],
                      ["=", "?role", ["quote", relName]],
                      ["=", "?v", relName],
                    ],
                    { order: relName },
                  ],
                ],
                title: "lk",
                type: "lookup",
              },
            ],
            name: `v-${techVar}`,
          },
        ],
      };
      expect(bareBindingsIn(goodPage, db)).toEqual([]);
    }
  );

  const baseDb = loadResearchBaseDb();

  it.effect.prop(
    "01-frame inverted_concern_claim invariant rejects concern_meta claims with covers:true and accepts covers:false",
    { concernSlug: relNameArb, techSlug: relNameArb },
    ({ concernSlug, techSlug }) =>
      Effect.gen(function* () {
        const concernId = `prop-c-${concernSlug}`;
        const techName = `tech-${techSlug}`;
        const setup = [
          "begin",
          [
            "fact",
            [
              "source",
              "prop-src",
              "https://example.test",
              "T",
              "P",
              "primary",
              20_261_204,
            ],
            ["concern", concernId],
            ["concern_meta", concernId, "gateable_tradeoff", "always_on"],
          ],
        ];

        // Inverted polarity (is: true) MUST fail the invariant
        const dbBad = copyOf(baseDb, [], true);
        yield* run(setup, stdlib, { database: dbBad });
        const badExit = yield* Effect.exit(
          run(
            [
              "fact",
              [
                "claim",
                "prop-c1",
                "prop-src",
                "q",
                ["quote", { by: techName, covers: concernId, is: true }],
              ],
            ],
            stdlib,
            { database: dbBad }
          )
        );
        expect(Exit.isFailure(badExit)).toBe(true);

        // Correct polarity (is: false) MUST succeed and derive answer
        const dbGood = copyOf(baseDb, [], true);
        yield* run(setup, stdlib, { database: dbGood });
        const goodExit = yield* Effect.exit(
          run(
            [
              "fact",
              [
                "claim",
                "prop-c1",
                "prop-src",
                "q",
                ["quote", { by: techName, covers: concernId, is: false }],
              ],
            ],
            stdlib,
            { database: dbGood }
          )
        );
        expect(Exit.isSuccess(goodExit)).toBe(true);
      }),
    { arbitrary: { runs: 25 } }
  );
});
