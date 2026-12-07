// The research model's evidence that a later change to Lion made stale, plus
// native Lion `proof/sensitivity` fragility analysis and `why` provenance:
// the sources a probe wrote, each with the commit it ran at, whose files
// changed since, and the answers of the model that rest on them now.
//
//   node research/probes/stale.mjs          from the repository's root
//   node research/probes/stale.mjs --json
//
// A probe's source names the commit it ran at in its first line ("built at
// commit 7d623a7"). A Lion program a probe ran depends on Lion's core and
// command line; a run of Lion's own tools depends on all its packages. A
// source is stale when what it depends on changed since its commit, in a
// commit or in the working tree. The model is asked, assuming those
// sources are stale and changing nothing, which of its present answers rest
// on them, `why` those stale answers hold, and `proof/sensitivity` cut-set
// resilience over corroborated findings. Run `replay.mjs` first, so model.json
// holds every step.
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SOURCES = join("research", "sources");
const BUILT = /built at commit ([0-9a-f]{7,40})/;
const PROGRAMS = ["packages/core/src", "packages/cli/src"];
const TOOLS = ["packages"];
const MAX_SENSITIVITY_SAMPLES = 20;
const MAX_WHY_SAMPLES = 10;

/** What a source's probe depends on: Lion, for programs; every package, for tools. */
const dependsOn = (id) => (id.startsWith("lion-host-") ? TOOLS : PROGRAMS);

const stale = readdirSync(SOURCES)
  .filter((file) => file.endsWith(".txt"))
  .sort()
  .flatMap((file) => {
    const first =
      readFileSync(join(SOURCES, file), "utf8").split("\n")[0] ?? "";
    const commit = BUILT.exec(first)?.[1];
    if (commit === undefined) {
      return [];
    }
    const id = file.slice(0, -".txt".length);
    const changed = spawnSync(
      "git",
      ["diff", "--quiet", commit, "--", ...dependsOn(id)],
      { encoding: "utf8" }
    ).status;
    return changed === 1 ? [{ commit, id }] : [];
  });

const staleFacts =
  stale.length === 0
    ? []
    : [
        [
          "fact",
          ...stale.map(({ commit, id }) => [
            "stale_source",
            ["quote", id],
            ["quote", commit],
          ]),
        ],
      ];

// Query stale answers, `why` provenance for a bounded sample of stale answers,
// and `proof/sensitivity` minimal-cut resilience across corroborated findings.
const program = [
  "begin",
  [
    "define",
    "stale_rows",
    [
      "assuming",
      ...staleFacts,
      [
        "find",
        ["array/make", "?s", "?q", "?v"],
        ["stale_answer", "?q", "?v", "?s"],
      ],
    ],
  ],
  [
    "define",
    "why_rows",
    [
      "assuming",
      ...staleFacts,
      [
        "array/map",
        ["array/slice", "stale_rows", 0, MAX_WHY_SAMPLES],
        [
          "lambda",
          ["row"],
          {
            question: ["array/at", "row", 1],
            source: ["array/at", "row", 0],
            value: ["array/at", "row", 2],
            why: [
              "why",
              [
                "stale_answer",
                ["array/at", "row", 1],
                ["array/at", "row", 2],
                ["array/at", "row", 0],
              ],
            ],
          },
        ],
      ],
    ],
  ],
  [
    "define",
    "corroborated_rows",
    [
      "array/slice",
      ["find", ["array/make", "?q", "?v"], ["stated", "?q", "?v"]],
      0,
      MAX_SENSITIVITY_SAMPLES,
    ],
  ],
  [
    "define",
    "sensitivity_rows",
    [
      "array/map",
      "corroborated_rows",
      [
        "lambda",
        ["row"],
        [
          "begin",
          [
            "define",
            "sens",
            [
              "proof/sensitivity",
              ["stated", ["array/at", "row", 0], ["array/at", "row", 1]],
            ],
          ],
          {
            criticalCount: [
              "array/length",
              ["object/get", "sens", ["quote", "critical"]],
            ],
            holds: ["object/get", "sens", ["quote", "holds"]],
            minCutSize: ["object/get", "sens", ["quote", "minCutSize"]],
            question: ["array/at", "row", 0],
            resilient: ["object/get", "sens", ["quote", "resilient"]],
            value: ["array/at", "row", 1],
          },
        ],
      ],
    ],
  ],
  {
    answers: "stale_rows",
    sensitivity: "sensitivity_rows",
    why: "why_rows",
  },
];

// The program is asked of a copy of the model, so the model stays as the
// replay built it.
const scratch = mkdtempSync(join(tmpdir(), "lion-stale-"));
const asking = join(scratch, "stale.json");
const copy = join(scratch, "model.json");
writeFileSync(asking, JSON.stringify(program));
writeFileSync(copy, readFileSync(join("research", "model.json")));
let asked;
try {
  asked = execFileSync(
    "bun",
    ["packages/cli/dist/bin.mjs", asking, "--database", copy],
    { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }
  );
} finally {
  rmSync(scratch, { force: true, recursive: true });
}
const payload = JSON.parse(asked);
const answers = payload.answers ?? [];
const sensitivity = payload.sensitivity ?? [];
const why = payload.why ?? [];
const fragileCount = sensitivity.filter(
  (entry) => entry.holds && !entry.resilient
).length;
const resting = new Map();
for (const [source, question, value] of answers) {
  resting.set(source, [...(resting.get(source) ?? []), { question, value }]);
}
if (process.argv.includes("--json")) {
  console.log(
    JSON.stringify({ answers, fragileCount, sensitivity, stale, why }, null, 2)
  );
} else {
  console.log(
    [
      `stale probe sources, research: ${stale.length}`,
      `answers resting on stale probes, research: ${answers.length}`,
      `fragile stated answers (proof/sensitivity minCutSize <= 1), research: ${fragileCount}/${sensitivity.length}`,
      ...stale.map(
        ({ commit, id }) =>
          `  ${id}, run at ${commit}: ${(resting.get(id) ?? []).length} answers rest on it`
      ),
    ].join("\n")
  );
}
