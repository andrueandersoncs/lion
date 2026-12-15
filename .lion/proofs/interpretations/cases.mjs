// Plain relational projections. Validation compares the graph projection
// with the full declarations and fixed node facts in the source example.
import { readFileSync } from "node:fs";
import { path } from "../symbolic/worlds.mjs";

const sources = ["group", "A", "B", "C"];
const permissionRule = (names) => [
  "rule",
  ["can_access", "?u"],
  ...names.map((x) => ["source", "?u", x]),
];
const common = [
  ["group", "A"],
  ["group", "B"],
].map(permissionRule);
const grants = {
  name: "permissions",
  declarations: [
    ["relation", "source", ["id", "name"]],
    ["relation", "can_access", ["id"]],
  ],
  fixed: [],
  optional: sources.map((name) => ["source", "user", name]),
  variants: [
    { name: "independent", rules: [...common, permissionRule(["C"])] },
    { name: "group_for_c", rules: [...common, permissionRule(["group", "C"])] },
  ],
};
const source = JSON.parse(readFileSync(path, "utf8"));
const deps = source[4].slice(1).filter((f) => f[0] === "dep");
const shortcut = source[8][2][2].find((x) => x[1] === "edges")[2][1][1][1][1];
const [first, recursive] = source.slice(6, 8);
const twoHops = structuredClone(recursive);
twoHops[3] = ["dep", "?b", "?c", "?_r", "?_t"];
const graph = {
  name: "graph",
  declarations: [source[2].slice(0, 3), source[5]],
  fixed: deps.slice(0, 1),
  optional: [
    ...deps.slice(1),
    shortcut,
    ["dep", "pr_418", "checkout_svc", "DIRECT", "warn"],
    ["dep", "pr_418", "rel_24", "DIRECT", "warn"],
  ],
  variants: [
    { name: "closure", rules: [first, recursive] },
    { name: "two_hops", rules: [first, twoHops] },
  ],
};
export const fullGraph = {
  declarations: [...source.slice(1, 4), source[5]],
  fixed: source[4].slice(1).filter((f) => !graph.optional.includes(f)),
};
const loop = {
  name: "control",
  declarations: [
    "seed",
    "noise",
    "back",
    "left_side",
    "right_side",
    "repeated",
  ].map((n) => ["relation", n, ["id"]]),
  fixed: [],
  optional: [
    ["seed", "row"],
    ["noise", "row"],
    ["back", "row"],
  ],
  variants: [
    {
      name: "cycle",
      rules: [
        ["rule", ["left_side", "?i"], ["seed", "?i"]],
        ["rule", ["left_side", "?i"], ["seed", "?i"], ["noise", "?i"]],
        ["rule", ["right_side", "?i"], ["left_side", "?i"]],
        ["rule", ["left_side", "?i"], ["right_side", "?i"], ["back", "?i"]],
        ["rule", ["repeated", "?i"], ["left_side", "?i"], ["left_side", "?i"]],
      ],
    },
  ],
};
export const known = [grants, graph, loop];
