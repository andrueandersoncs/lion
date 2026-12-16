import { readFileSync } from "node:fs";
import { valid } from "../strategy/check.mjs";
import { changes } from "./changes.mjs";
import { accepts } from "./check.mjs";
import { forest, replay } from "./language.mjs";

function sample(game, answer, index) {
  const { count, depth, nodes, certificate } = answer;
  if (!valid(game, certificate)) {
    throw new Error("Invalid decision table");
  }
  if (!count) {
    return { count: "0", depth, nodes, certificate };
  }
  const program = answer.at(index);
  if (!accepts(game, certificate, program)) {
    throw new Error("Invalid program");
  }
  return {
    count: String(count),
    depth,
    nodes,
    index: String(index),
    program,
    traces: replay(game, program),
    certificate,
  };
}
export function ask(spec, index = 0n) {
  if (!Object.hasOwn(spec, "costs")) {
    return sample(spec, forest(spec), index);
  }
  const { least, choices } = changes(spec);
  return {
    least: least === null ? null : String(least),
    choices: choices.map(({ edits, game, answer }) => ({
      edits,
      ...sample(game, answer, index),
    })),
  };
}
if (import.meta.main) {
  const [, , file, n = "0"] = process.argv;
  const spec = JSON.parse(readFileSync(file, "utf8"));
  console.log(JSON.stringify(ask(spec, BigInt(n)), null, 2));
}
