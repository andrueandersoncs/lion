// Generated from specs/metrics/mutate-cli.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/metrics/mutate.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { checkedOf, pick } from "./src/affected.ts";
import { copyWorkingTree, removeCheckout } from "./src/checkout.ts";
import { load } from "./src/lion.ts";
import { applyReanchorsToMutationsSpec, applyReanchorsToSource, checkAll, DEFAULT_TESTS, mutated, type Mutation, type MutationCandidateSuggestion, type MutationReanchorPlan, planMutationReanchors, suggestMutationCandidates, summarizeMutationVerdicts, type Verdict } from "./src/mutation.ts";
import { MUTATIONS } from "./src/mutations.ts";
import { readMap } from "./src/reach.ts";
import { readArguments } from "./src/report.ts";
import { CORE, gitLines as git, REPOSITORY } from "./src/sources.ts";

export interface MutateCliOptions {
  readonly affected: boolean;
  readonly against: string | undefined;
  readonly file: string | undefined;
  readonly find: string | undefined;
  readonly ignoreStale: boolean;
  readonly inFiles: string | undefined;
  readonly jobs: string | undefined;
  readonly list: boolean;
  readonly reanchor: boolean;
  readonly replace: string | undefined;
  readonly rest: readonly string[];
  readonly suggest: boolean;
  readonly tests: string | undefined;
  readonly unknownFlags?: readonly string[] | undefined;
  readonly write: boolean;
}

const KNOWN_MUTATE_FLAGS = ["affected", "ignore-stale", "list", "reanchor", "suggest", "write"] as const;

const HINTS: Readonly<Record<Verdict, string>> = { "caught": "", "missed": "no test fails on this break: add a property that does", "stale": "its text is not in the file exactly once: point it at the new code" };

export const parseMutateArgs = (argv: readonly string[]): MutateCliOptions => {
  const parsed = readArguments(argv, ["against", "file", "find", "in", "jobs", "replace", "tests"]);
  const inValues = parsed.optionAll("in");
  return { "affected": parsed.flag("affected"), "against": parsed.option("against"), "file": parsed.option("file"), "find": parsed.option("find"), "ignoreStale": parsed.flag("ignore-stale"), "inFiles": (inValues.length > 0 ? inValues.join(",") : undefined), "jobs": parsed.option("jobs"), "list": parsed.flag("list"), "reanchor": parsed.flag("reanchor"), "replace": parsed.option("replace"), "rest": parsed.rest, "suggest": parsed.flag("suggest"), "tests": parsed.option("tests"), "unknownFlags": parsed.unknownFlags(KNOWN_MUTATE_FLAGS), "write": parsed.flag("write") };
};

const formatManualReanchorLines = (manual: MutationReanchorPlan["manual"], suggestions?: ReadonlyMap<string, readonly MutationCandidateSuggestion[]>): string[] => {
  const byFile = new Map<string, {
      readonly items: MutationReanchorPlan["manual"][number][];
      readonly spec?: string;
    }>();
  for (const item of manual) {
    {
      const existing = byFile.get(item.file);
      if (existing === undefined) {
        {
          byFile.set(item.file, { "items": [item], ...((item.spec === undefined ? {  } : { "spec": item.spec })) });
        }
      } else {
        {
          existing.items.push(item);
        }
      }
    }
  }
  const lines: string[] = ["\nStructurally refactored (manual re-anchor needed):"];
  for (const __item0 of ([...(byFile.entries())]).sort(((a, b) => b[1].items.length - a[1].items.length))) {
    {
      const file = __item0[0];
      const group = __item0[1];
      const specNote = group.spec === undefined ? "" : ` (from ${group.spec})`;
      lines.push(`  ${file}${specNote} [${group.items.length} stale]:`);
      for (const item of group.items) {
        {
          const preview = ((item.find.replace(/\s+/g, " ")).trim()).slice(0, 72);
          lines.push(`    - ${item.name} :: ${JSON.stringify(preview)}`);
          for (const cand of suggestions?.get(item.name) ?? []) {
            {
              lines.push(`        L${cand.line} (${Math.round((cand.score * 100))}%): ${cand.text.slice(0, 96)}`);
            }
          }
        }
      }
    }
  }
  return lines;
};

export const formatReanchorReport = (plan: MutationReanchorPlan, suggestions?: ReadonlyMap<string, readonly MutationCandidateSuggestion[]>): string[] => {
  const lines: string[] = [`Stale mutation re-anchor audit: ${plan.recoverable.length} auto-recoverable, ${plan.manual.length} manual.`];
  if (plan.recoverable.length > 0) {
    {
      lines.push("\nAuto-recoverable (re-run with --reanchor --write to apply):");
      for (const item of plan.recoverable) {
        {
          lines.push(`  [AUTO] ${item.file}: ${item.name}`);
        }
      }
    }
  }
  if (plan.manual.length > 0) {
    {
      lines.push(...(formatManualReanchorLines(plan.manual, suggestions)));
    }
  }
  return lines;
};

const ownMutation = (options: MutateCliOptions): Mutation | undefined => {
  const __d1 = options;
  const file = __d1.file;
  const find = __d1.find;
  const replace = __d1.replace;
  if (((file === undefined) || (find === undefined)) || (replace === undefined)) {
    {
      return undefined;
    }
  }
  const tests = options.tests?.split(",") ?? DEFAULT_TESTS;
  return { file, find, "name": `${find} becomes ${replace}`, replace, tests };
};

const affected = async (options: MutateCliOptions): Promise<Set<string> | undefined> => {
  if (!(options.affected)) {
    {
      return;
    }
  }
  const map = readMap();
  if (map === undefined) {
    {
      throw new Error("There is no reach map. Make one with: bun run affected --map");
    }
  }
  const ref = options.against ?? "HEAD";
  const files = [...(new Set([...(git("diff", "--name-only", ref)), ...(git("ls-files", "--others", "--exclude-standard"))]))];
  const lion = await Effect.runPromise(load(join(REPOSITORY, CORE)));
  const picked = await Effect.runPromise(pick(lion, map, [{ files, "id": "now" }], MUTATIONS.map(checkedOf)));
  return new Set((picked.mutations.now ?? []));
};

const applies = (mutation: Mutation) =>
  mutated(readFileSync(join(REPOSITORY, mutation.file), "utf8"), mutation) !== undefined;

const report = (mutation: Mutation, verdict: Verdict) => {
  const hint = HINTS[verdict];
  return console.log(`${(verdict.toUpperCase()).padEnd(6)}  ${mutation.name}${hint === "" ? "" : `\n        ${hint}`}`);
};

const run = async (chosen: readonly Mutation[], options: MutateCliOptions) => {
  const jobs = Math.max(1, Math.min(Number((options.jobs ?? "4")), chosen.length));
  const build = chosen.some(((mutation) => (mutation.package === "history") || (mutation.package === "cli"))) ? ["@lionlang/core"] : [];
  const copies: string[] = [] as string[];
  const clear = () => {
  for (const copy of copies.splice(0)) {
    {
      removeCheckout(copy);
    }
  }
};
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    {
      process.on(signal, (() => {
  clear();
  return process.exit(1);
}));
    }
  }
  try {
    {
      for (let job = 0; job < jobs; job += 1) {
        {
          copies.push(copyWorkingTree(`mutate-${process.pid}-${job}`, build));
        }
      }
      const verdicts = await checkAll(chosen, copies, report);
      const summary = summarizeMutationVerdicts(verdicts, options.ignoreStale);
      console.log(`\n${summary.caught} of ${summary.total} mutations caught (${summary.missed} missed, ${summary.stale} stale).`);
      for (const __item2 of verdicts.entries()) {
        {
          const at = __item2[0];
          const verdict = __item2[1];
          if (verdict !== "caught") {
            {
              console.log(`  ${verdict}: ${chosen[at]?.name}`);
            }
          }
        }
      }
      if (!(summary.passed)) {
        {
          process.exitCode = 1;
        }
      }
    }
  } finally {
    {
      clear();
    }
  }
};

const writeRecoverableReanchors = (recoverable: ReturnType<typeof planMutationReanchors>["recoverable"]) => {
  const specPath = join(REPOSITORY, "specs/metrics/mutations.lion.json");
  if (existsSync(specPath)) {
    {
      const specText = readFileSync(specPath, "utf8");
      const __d3 = applyReanchorsToMutationsSpec(specText, recoverable);
      const applied = __d3.applied;
      const updated = __d3.updated;
      if (applied === 0) {
        {
          return;
        }
      }
      writeFileSync(specPath, updated);
      const extracted = spawnSync("bun", ["run", "extract", "--spec", "specs/metrics/mutations.lion.json"], { "cwd": REPOSITORY, "stdio": "inherit" });
      if (extracted.status !== 0) {
        {
          process.exitCode = extracted.status ?? 1;
        }
      }
      console.log(`\nApplied ${applied} re-anchored mutation(s) to specs/metrics/mutations.lion.json.`);
      return;
    }
  }
  const mutsPath = join(REPOSITORY, "packages/metrics/src/mutations.ts");
  const source = readFileSync(mutsPath, "utf8");
  const __d4 = applyReanchorsToSource(source, recoverable);
  const applied = __d4.applied;
  const updated = __d4.updated;
  if (applied > 0) {
    {
      writeFileSync(mutsPath, updated);
      console.log(`\nApplied ${applied} re-anchored mutation(s) to packages/metrics/src/mutations.ts.`);
    }
  }
};

const runReanchor = (chosen: readonly Mutation[], options: MutateCliOptions) => {
  const plan = planMutationReanchors(chosen, REPOSITORY);
  let suggestions: | Map<string, readonly MutationCandidateSuggestion[]>
    | undefined;
  if (options.suggest && (plan.manual.length > 0)) {
    {
      suggestions = new Map();
      const cache = new Map<string, string>();
      for (const item of plan.manual) {
        {
          let text = cache.get(item.file);
          if (text === undefined) {
            {
              text = readFileSync(join(REPOSITORY, item.file), "utf8");
              cache.set(item.file, text);
            }
          }
          suggestions.set(item.name, suggestMutationCandidates(text, item, 2));
        }
      }
    }
  }
  for (const line of formatReanchorReport(plan, suggestions)) {
    {
      console.log(line);
    }
  }
  if (options.write && (plan.recoverable.length > 0)) {
    {
      writeRecoverableReanchors(plan.recoverable);
    }
  }
};

const main = async (options: MutateCliOptions) => {
  if ((options.unknownFlags?.length ?? 0) > 0) {
    {
      console.error(`Unknown flag(s) for mutate: ${(((options.unknownFlags ?? [])).map(((f) => `--${f}`))).join(", ")}`);
      process.exitCode = 1;
      return;
    }
  }
  const own = ownMutation(options);
  const reached = await affected(options);
  const chosen = own === undefined ? MUTATIONS.filter(((__p0) => {
  const file = __p0.file;
  const name = __p0.name;
  return (((reached === undefined) || reached.has(name)) && ((options.rest.length === 0) || options.rest.some(((word) => name.includes(word))))) && ((options.inFiles?.split(",") ?? [""])).some(((word) => file.includes(word)));
})) : [own];
  if (options.reanchor) {
    {
      runReanchor(chosen, options);
    }
  } else if (options.list) {
    {
      for (const mutation of chosen) {
        {
          console.log(`${applies(mutation) ? "applies" : "STALE  "}  ${mutation.name}`);
        }
      }
    }
  } else {
    {
      await run(chosen, options);
    }
  }
};

if (import.meta.main) {
  {
    await main(parseMutateArgs(process.argv.slice(2)));
  }
}
