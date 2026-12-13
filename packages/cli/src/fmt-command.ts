/**
 * Standalone canonical formatter command (`lion fmt`) for Lion JSON programs.
 */

import { randomUUID } from "node:crypto";
import {
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { readJson } from "@lionlang/core/evaluation";
import { formatLionProgram } from "@lionlang/core/logic";
import { Console, Effect } from "effect";
import { Argument, CliError, Command, Flag } from "effect/cli";

// Array and object order can affect executable programs. Only whitespace
// changes here. Parsing the candidate before replacement also checks exact data.
const parse = (source: string) => Effect.runSync(readJson(source));
const formatCanonicalJson = (program: unknown) => {
  const text = formatLionProgram(program, { mode: "canonical" });
  if (JSON.stringify(parse(text)) !== JSON.stringify(program)) {
    throw new Error("Formatter changed the program");
  }
  return text;
};
const replaceSource = (path: string, text: string) => {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, text, { flag: "wx", mode: statSync(path).mode });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
};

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
    const parsed = parse(raw);
    const { model, evidence } = opts.separateEvidence
      ? splitAnchors(parsed)
      : { model: parsed, evidence: null };
    const formatted = formatCanonicalJson(model);
    if (Array.isArray(evidence) && evidence.length > 1) {
      const target = join(dirname(filePath), "evidence.json");
      const text = formatCanonicalJson(evidence);
      if (existsSync(target)) {
        if (readFileSync(target, "utf8") !== text || filePath === target) {
          throw new Error(`Refusing to replace existing evidence at ${target}`);
        }
      } else {
        writtenEvidence.push(target);
        changed.push(target);
        if (!opts.check) {
          writeFileSync(target, text, { flag: "wx" });
        }
      }
    }
    if (raw !== formatted) {
      changed.push(filePath);
      if (!opts.check) {
        replaceSource(filePath, formatted);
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
