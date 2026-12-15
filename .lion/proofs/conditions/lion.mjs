import { readFileSync } from "node:fs";
import { evalLionSync } from "../../../packages/core/src/index.ts";

const quote = (value) => ["quote", value];
const form = (name) =>
  JSON.parse(
    readFileSync(new URL(`${name}.lion.json`, import.meta.url), "utf8")
  );
export function ask(fields, paths, old, questions) {
  const rows = paths.map(({ when, value }) => ({
    value,
    when: fields.flatMap((field, i) =>
      when[i] === "?" ? [] : [[field, when[i] === "1"]]
    ),
  }));
  const data = questions.map((alternatives) =>
    alternatives.map((id) =>
      Object.fromEntries(
        fields.flatMap((f, i) => (id[i] === "?" ? [] : [[f, id[i] === "1"]]))
      )
    )
  );
  const answers = [];
  for (let i = 0; i < data.length; i += 128) {
    answers.push(
      ...evalLionSync([
        "begin",
        ["define", "possible", form("possible")],
        ["define", "decide", form("decide")],
        ["define", "cases", quote(rows)],
        ["define", "old", quote(old)],
        [
          "array/map",
          quote(data.slice(i, i + 128)),
          [
            "lambda",
            ["states"],
            [
              [
                "lambda",
                ["values"],
                { values: "values", decision: ["decide", "values", "old"] },
              ],
              ["possible", "cases", "states"],
            ],
          ],
        ],
      ])
    );
  }
  return answers;
}
