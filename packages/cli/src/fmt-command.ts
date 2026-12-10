/**
 * Standalone canonical formatter command (`lion fmt`) for Lion JSON programs.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { sortCanonicalValue } from "@lionlang/core/logic/envelope-kernel";
import { formatLionProgram } from "@lionlang/core/logic/snapshot";
import { Console, Effect } from "effect";
import { Argument, CliError, Command, Flag } from "effect/cli";

const COMMUTATIVE_HEADS = new Set([
  "schema",
  "relation",
  "fact",
  "rule",
  "invariant",
]);

const orderRank = (x: unknown): number => {
  if (!Array.isArray(x)) {
    return 9;
  }
  if (x[0] === "schema") {
    return 1;
  }
  if (x[0] === "relation") {
    return 2;
  }
  if (x[0] === "fact") {
    return 3;
  }
  if (x[0] === "rule") {
    return 4;
  }
  if (x[0] === "invariant") {
    return 5;
  }
  return 8;
};

const canonicalizeProgram = (program: unknown): unknown => {
  if (!Array.isArray(program) || program[0] !== "begin") {
    return sortCanonicalValue(program);
  }
  const items = program.slice(1);
  const allDeclarative = items.every(
    (it) =>
      typeof it === "string" ||
      (Array.isArray(it) &&
        typeof it[0] === "string" &&
        COMMUTATIVE_HEADS.has(it[0]))
  );
  const mapped = items.map((form) => {
    const sorted = sortCanonicalValue(form);
    if (Array.isArray(sorted) && sorted[0] === "fact") {
      const rows = sorted.slice(1);
      rows.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
      return ["fact", ...rows];
    }
    return sorted;
  });
  if (allDeclarative) {
    mapped.sort((a, b) => {
      const diff = orderRank(a) - orderRank(b);
      return diff === 0
        ? JSON.stringify(a).localeCompare(JSON.stringify(b))
        : diff;
    });
  }
  return ["begin", ...mapped];
};

const formatCanonicalJson = (program: unknown): string =>
  formatLionProgram(canonicalizeProgram(program), { mode: "canonical" });

const splitAnchors = (
  program: unknown
): { readonly evidence: unknown; readonly model: unknown } => {
  if (!Array.isArray(program) || program[0] !== "begin") {
    return { evidence: ["begin"], model: program };
  }
  const modelForms: unknown[] = ["begin"];
  const evidenceFacts: unknown[] = [];
  for (const form of program.slice(1)) {
    if (Array.isArray(form) && form[0] === "fact") {
      const kept: unknown[] = [];
      for (const atom of form.slice(1)) {
        if (
          Array.isArray(atom) &&
          (atom[0] === "anchor" || atom[0] === "known_anchor")
        ) {
          evidenceFacts.push(atom);
        } else {
          kept.push(atom);
        }
      }
      if (kept.length > 0) {
        modelForms.push(["fact", ...kept]);
      }
    } else {
      modelForms.push(form);
    }
  }
  return {
    evidence:
      evidenceFacts.length > 0
        ? ["begin", ["fact", ...evidenceFacts]]
        : ["begin"],
    model: modelForms,
  };
};

export interface FmtCliOptions {
  readonly check: boolean;
  readonly files: readonly string[];
  readonly separateEvidence: boolean;
}

export interface FmtCliResult {
  readonly changed: readonly string[];
  readonly ok: boolean;
  readonly writtenEvidence: readonly string[];
}

/** Canonically formats Lion JSON programs and optionally separates evidence.json anchor files. */
export const runFmtCli = (opts: FmtCliOptions): FmtCliResult => {
  const changed: string[] = [];
  const writtenEvidence: string[] = [];
  for (const filePath of opts.files) {
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    if (opts.separateEvidence) {
      const split = splitAnchors(parsed);
      const formattedModel = formatCanonicalJson(split.model);
      if (raw !== formattedModel) {
        changed.push(filePath);
        if (!opts.check) {
          writeFileSync(filePath, formattedModel, "utf8");
        }
      }
      const evPath = join(dirname(filePath), "evidence.json");
      const evFormatted = formatCanonicalJson(split.evidence);
      const prevEv = existsSync(evPath) ? readFileSync(evPath, "utf8") : "";
      if (
        Array.isArray(split.evidence) &&
        split.evidence.length > 1 &&
        prevEv !== evFormatted
      ) {
        changed.push(evPath);
        writtenEvidence.push(evPath);
        if (!opts.check) {
          writeFileSync(evPath, evFormatted, "utf8");
        }
      }
    } else {
      const formatted = formatCanonicalJson(parsed);
      if (raw !== formatted) {
        changed.push(filePath);
        if (!opts.check) {
          writeFileSync(filePath, formatted, "utf8");
        }
      }
    }
  }
  return { changed, ok: changed.length === 0, writtenEvidence };
};

/** Builds the `lion fmt` CLI command. */
export const buildFmtCommand = () =>
  Command.make(
    "fmt",
    {
      check: Flag.Boolean("check").pipe(Flag.withDefault(false)),
      files: Argument.String("file").pipe(Argument.atLeast(1)),
      separateEvidence: Flag.Boolean("separate-evidence").pipe(
        Flag.withDescription("Split anchor facts into sibling evidence.json"),
        Flag.withDefault(false)
      ),
    },
    (args) =>
      Effect.suspend(() => {
        const result = runFmtCli({
          check: args.check,
          files: args.files,
          separateEvidence: args.separateEvidence,
        });
        if (args.check && !result.ok) {
          return Console.log(JSON.stringify(result, null, 2)).pipe(
            Effect.flatMap(() =>
              Effect.fail(
                new CliError.UserError({
                  cause: new Error(
                    `${result.changed.length} file(s) need formatting`
                  ),
                })
              )
            )
          );
        }
        return Console.log(JSON.stringify(result, null, 2));
      })
  ).pipe(
    Command.withDescription(
      "Canonically format Lion JSON programs (and optionally separate evidence.json)"
    )
  );
