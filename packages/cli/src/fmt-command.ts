/**
 * Standalone canonical formatter command (`lion fmt`) for Lion JSON programs,
 * built directly on `@lionlang/core`'s `formatLionProgram`.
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
import { formatLionProgram, type JsonExpr } from "@lionlang/core";
import { parseExactJson } from "@lionlang/server";
import type { CliCommandDef } from "./cli-parser.ts";

const parse = (source: string): JsonExpr => parseExactJson(source) as JsonExpr;

const formatCanonicalJson = (program: JsonExpr): string => {
  const text = formatLionProgram(program);
  if (JSON.stringify(parse(text)) !== JSON.stringify(program)) {
    throw new Error("Formatter changed the program");
  }
  return text;
};

const replaceSource = (path: string, text: string): void => {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, text, { flag: "wx", mode: statSync(path).mode });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
};

const isAnchorFactForm = (form: unknown): boolean =>
  Array.isArray(form) &&
  form[0] === "fact" &&
  (form[1] === "anchor" || form[1] === "known_anchor");

const splitAnchors = (
  program: JsonExpr
): { readonly evidence: JsonExpr; readonly model: JsonExpr } => {
  if (!Array.isArray(program) || program[0] !== "begin") {
    return { evidence: ["begin"], model: program };
  }
  const modelForms: JsonExpr[] = ["begin"];
  const evidenceForms: JsonExpr[] = ["begin"];
  for (let i = 1; i < program.length; i += 1) {
    const form = program[i] as JsonExpr;
    if (isAnchorFactForm(form)) {
      evidenceForms.push(form);
    } else {
      modelForms.push(form);
    }
  }
  return {
    evidence: evidenceForms,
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

/** Canonically formats Lion JSON programs and optionally separates `evidence.json` anchor files. */
export const runFmtCli = (opts: FmtCliOptions): FmtCliResult => {
  const changed: string[] = [];
  const writtenEvidence: string[] = [];
  for (const filePath of opts.files) {
    const raw = readFileSync(filePath, "utf8");
    const parsed = parse(raw);
    const { model, evidence } = opts.separateEvidence
      ? splitAnchors(parsed)
      : { evidence: null as JsonExpr | null, model: parsed };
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
export const buildFmtCommand = (): CliCommandDef => ({
  args: [
    {
      description: "Paths to Lion JSON program files to format",
      name: "file",
      variadic: true,
    },
  ],
  description:
    "Canonically format Lion JSON programs (and optionally separate evidence.json)",
  flags: [
    {
      default: false,
      description:
        "Dry run: exit non-zero if any file would be changed without modifying disk",
      kind: "boolean",
      name: "check",
    },
    {
      default: false,
      description: "Split anchor facts into sibling evidence.json",
      kind: "boolean",
      name: "separate-evidence",
    },
  ],
  name: "fmt",
  run: ({ args, flags }) => {
    const check = flags.check === true;
    const separateEvidence = flags["separate-evidence"] === true;
    const result = runFmtCli({
      check,
      files: args,
      separateEvidence,
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (check && !result.ok) {
      throw new Error(`${result.changed.length} file(s) need formatting`);
    }
  },
});
