import { readFileSync } from "node:fs";
import { known } from "../interpretations/cases.mjs";
import { rules as bridge } from "../witnesses/model.mjs";
import { range } from "./mixed.mjs";
export function paths(count, name, grouped = true) {
  const inst = bridge(name);
  const rows = range(count).map((i) => {
    const y = String(i).padStart(3, "0");
    return [
      ["link", "u", y],
      ["badge", "u", y],
      ["open", y],
    ];
  });
  const optional = grouped
    ? rows.flat()
    : [0, 1, 2].flatMap((j) => rows.map((x) => x[j]));
  return {
    name,
    declarations: inst.filter((r) => r[0] === "relation"),
    rules: inst.filter((r) => r[0] === "rule"),
    optional,
    fixed: [],
  };
}
const call = (s) => [s, "?x"];
const rule = (h, ...body) => ["rule", call(h), ...body.map(call)];
const group = (name, rules) => ({
  name,
  optional: ["a", "b", "c"].map((s) => [s, "u"]),
  fixed: [],
  declarations: ["a", "b", "c", "empty", "q", "h"].map((s) => [
    "relation",
    s,
    ["id"],
  ]),
  rules,
});
const repeated = [
  rule("q", "h", "h"),
  rule("q", "a", "c"),
  rule("h", "a", "b", "c"),
  rule("h", "a"),
];
export const table = () => {
  const survey = JSON.parse(
    readFileSync(
      new URL("../interpretations/sealed.json", import.meta.url),
      "utf8"
    )
  );
  const graph = known.find((x) => x.name === "graph");
  return [
    ...[...known, survey].flatMap(({ name, variants, ...rest }) =>
      variants.map((v) => ({ ...rest, ...v, name: [name, v.name].join("/") }))
    ),
    ...["badge", "plain", "independent"].map((n) => paths(2, n)),
    group("separate", repeated),
    group("joined", [...repeated, rule("h", "q", "empty")]),
    group("absorbed", [
      rule("q", "a", "b"),
      rule("q", "a"),
      rule("q", "b", "c"),
    ]),
    {
      name: "return",
      declarations: graph.declarations,
      fixed: graph.fixed,
      optional: [
        ...graph.optional.slice(0, 5),
        ["dep", "mig_job", "pr_418", "return", "warn"],
      ],
      rules: graph.variants[0].rules,
    },
  ];
};
