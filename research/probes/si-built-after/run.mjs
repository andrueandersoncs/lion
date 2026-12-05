// Runs what the self-improvement branch built after the research run weighed
// it (si-built ran at 7d623a7), and the searches that show what is still not, and saves what each printed as the text of a source, so
// a claim about Lion's own tools quotes their real output.
//
//   node research/probes/si-built-after/run.mjs <source id>
//
// Run it from the repository root after `bunx turbo build --filter=@lionlang/cli`
// and `bun run affected --map`, which writes the reach map that
// `affected --check` reads. It writes research/sources/<source id>.txt: a
// first line naming the commit and the versions it ran on, then each command
// and what it gave. To see the tools again after they change, run it under a
// new source id and record what the new text says.
import { runToolSurvey } from "../safe-runner.mjs";

/** Each command, with what it shows, in the order a reader would ask. */
const COMMANDS = [
  {
    shows:
      "the solver checked against plain code at decimals, a fraction, and past 2^53 (M5)",
    run: ["bun", "run", "oracle"],
  },
  {
    shows:
      "what picking tests by the functions a change touches would have run for the last 30 commits (M3)",
    run: ["bun", "run", "affected", "--replay", "30"],
  },
  {
    shows:
      "the agents' run of the corpus on 2026-11-21, graded again, with its failed tries counted by cause (M4, M6)",
    run: [
      "bun",
      "run",
      "capability",
      "--graded",
      "out/capability/agents/2026-11-21T22-59-43-613Z",
    ],
  },
  {
    shows:
      "the corpus graded by its reference programs, with the outside suites from OpenRuleBench and SV-COMP beside it (M4)",
    run: ["bun", "run", "capability"],
  },
  {
    shows:
      "the lints of lion check asked of every Lion program the repository holds, for the known mistake agents made most (M6)",
    run: ["bun", "run", "variants"],
  },
  {
    shows:
      "the rules of the project record put at risk by the changes since the stale-evidence commit, from the paths their probes read (M2)",
    run: ["bun", "run", "affected", "--against", "8176b7c"],
  },
  {
    shows:
      "the research model's probe sources a later change to what they ran on made stale, and the answers resting on them (M9)",
    run: ["bun", "run", "stale"],
  },
];

/**
 * Each search of the repository, with what it shows: the lines that match
 * `pattern` in the files under `paths`, counted, and the files that hold them.
 */
const SEARCHES = [
  {
    shows:
      "a line of the metrics that writes down a check the commit hook ran, its time, and its outcome (M8)",
    label: "lines that log a check",
    pattern: /logCheck\(/,
    paths: ["packages/metrics/affected.ts", "packages/metrics/loop.ts"],
  },
  {
    shows: "a rule that names the constraints a change puts at risk (M2)",
    label: "lines that name a constraint at risk",
    pattern: /at_risk|atRisk/,
    paths: [
      "history/research/steps",
      "packages/metrics/src",
      "improvement/notes",
    ],
  },
  {
    shows:
      "a relation of the research model that lists a probe's evidence as out of date (M9)",
    label: "lines that declare a relation of stale evidence",
    pattern: /\["relation",\s*"(stale|out_of_date)"/,
    paths: ["research/steps"],
  },
];

runToolSurvey("research/probes/si-built-after/run.mjs", COMMANDS, SEARCHES);
