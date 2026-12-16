import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { evalLionSync } from "../../../packages/core/src/index.ts";
import { evaluate } from "../../observations/language.mjs";
import { run } from "../greenfield/language.mjs";
import { grantGame } from "../strategy/grant.mjs";
import { domain, grants } from "./grant.mjs";
import { replay } from "./language.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const name = Schema.Literals(["A", "B"]);
const reports = Arbitrary.array(Arbitrary.schema(name), { maxLength: 5 });
const rows = Arbitrary.array(
  Arbitrary.all([
    Arbitrary.schema(name),
    Arbitrary.schema(Schema.Boolean),
    reports,
  ]),
  { maxLength: 4 }
);
const program = (kind) =>
  JSON.parse(
    readFileSync(
      new URL(`../greenfield/programs/grant.${kind}.json`, import.meta.url),
      "utf8"
    )
  );
const lion = program("lion");
const observation = program("observation");

it.prop(
  "the same questions cover shared and individual answers, hypothetical removal and ordered outcomes",
  { rows },
  ({ rows }) => {
    const worlds = rows.map(([source, allow, reports]) => ({
      source,
      allow,
      reports,
    }));
    const { result, traces, plans } = grants(worlds);
    for (const free of [false, true]) {
      expect(domain(worlds, free).game).toEqual(grantGame(worlds, free));
    }
    expect(result).toEqual(evalLionSync([lion, ["quote", worlds]]));
    expect(result).toEqual(evaluate(observation, { worlds }));
    expect(result).toEqual(run("grant", { worlds }));
    expect(plans?.count ?? 0n).toBe(result.must ? 1n : 0n);
    expect(traces.map(([i, replies]) => [i, replies])).toEqual(
      worlds.flatMap(({ source, allow, reports }, i) =>
        reports.length
          ? reports.map((r) => [
              i,
              [Number(r === "B"), ...(r === source && allow ? [0] : [])],
            ])
          : [[i, []]]
      )
    );
  },
  options
);

it.prop(
  "denied revocations can erase ownership from the game while both source queries still distinguish it",
  { reports },
  ({ reports }) => {
    const pair = ["A", "B"].map((source) => [
      { source, reports, allow: false },
    ]);
    expect(grantGame(pair[0])).toEqual(grantGame(pair[1]));
    const [a, b] = pair.map((ws) => grants(ws).result);
    expect(a.leaves).toEqual(b.leaves);
    expect([a.common, b.common]).toEqual([["A"], ["B"]]);
    expect([a.after, b.after]).toEqual([[null], ["B"]]);
    expect(grants(pair.flat()).result).toMatchObject({
      each: true,
      common: [],
      must: false,
    });
  },
  options
);

it.prop(
  "a duplicated report needs only one live continuation but every occurrence in the replay",
  {
    source: name,
    copies: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 6 })),
  },
  ({ source, copies }) => {
    const worlds = [
      { source, allow: true, reports: new Array(copies).fill(source) },
    ];
    const game = grantGame(worlds);
    const { plans, traces } = grants(worlds);
    expect(plans.count).toBe(1n);
    const policy = plans.at(0n);
    expect(policy[1]).toHaveLength(1);
    expect(replay(game, policy)).toEqual(traces);
    expect(traces).toHaveLength(copies);
    // Lose the one response case. Every previously successful path blocks.
    expect(replay(game, [0, []]).map((t) => t[3])).toEqual(
      new Array(copies).fill(null)
    );
  },
  options
);
