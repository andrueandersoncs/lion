import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PRIM_NAMES, SPECIAL_FORM_NAMES } from "@lionlang/core";
import { BUILTIN_SKILLS } from "@lionlang/ui/skills";
import { UI_KINDS } from "@lionlang/ui/types";
import { ARTIFACT_SPECS } from "./site-catalog.ts";

export interface LiveCapabilityInventory {
  readonly cliCommands: readonly string[];
  readonly coreSourceFiles: readonly string[];
  readonly coreTotalFiles: number;
  readonly coreTotalLoc: number;
  readonly functionalFormCount: number;
  readonly logicFormCount: number;
  readonly policyInvariants: readonly string[];
  readonly primitives: readonly string[];
  readonly proofAndTemporalFormCount: number;
  readonly showcaseExamples: readonly {
    readonly desc: string;
    readonly name: string;
  }[];
  readonly specialForms: readonly string[];
  readonly uiKinds: readonly string[];
  readonly uiSkills: readonly string[];
}

const CLI_REG_RE = /"?name"?:\s*"([a-z0-9-]+)"/g;

const FUNCTIONAL_FORMS = new Set<string>([
  "quote",
  "rat",
  "adt",
  "hole",
  "begin",
  "let",
  "fn",
  "if",
  "match",
  "perform",
  "handle",
  "raise",
  "catch",
  "delay",
  "force",
  "eval",
]);

const LOGIC_FORMS = new Set<string>([
  "rel",
  "fact",
  "retract",
  "rule",
  "query",
  "truth",
  "why",
  "assuming",
]);

const walkTsFiles = (dir: string, relPrefix: string, out: string[]): void => {
  if (!existsSync(dir)) {
    return;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === "tests" ||
      entry.name === "node_modules" ||
      entry.name === "dist"
    ) {
      continue;
    }
    const abs = join(dir, entry.name);
    const rel = `${relPrefix}/${entry.name}`;
    if (entry.isDirectory()) {
      walkTsFiles(abs, rel, out);
    } else if (
      entry.name.endsWith(".ts") &&
      !entry.name.endsWith(".test.ts") &&
      !entry.name.endsWith(".d.ts")
    ) {
      out.push(rel);
    }
  }
};

const parseCliSubcommands = (repository: string): readonly string[] => {
  const indexPath = join(repository, "packages/cli/src/index.ts");
  if (!existsSync(indexPath)) {
    return [];
  }
  const source = readFileSync(indexPath, "utf8");
  const start = source.indexOf("CLI_SUBCOMMAND_REGISTRY");
  const end = start >= 0 ? source.indexOf("] as const;", start) : -1;
  if (start < 0 || end < 0) {
    return [];
  }
  const slice = source.slice(start, end);
  const found: string[] = [];
  for (const match of slice.matchAll(CLI_REG_RE)) {
    const name = match[1];
    if (name) {
      found.push(name);
    }
  }
  return found;
};

export const collectLiveCapabilityInventory = (
  repository: string
): LiveCapabilityInventory => {
  const coreSourceFiles: string[] = [];
  walkTsFiles(
    join(repository, "packages/core/src"),
    "packages/core/src",
    coreSourceFiles
  );
  coreSourceFiles.sort();

  let coreTotalLoc = 0;
  for (const rel of coreSourceFiles) {
    const text = readFileSync(join(repository, rel), "utf8");
    const lines = text.split("\n");
    coreTotalLoc +=
      text.endsWith("\n") && lines.length > 0 ? lines.length - 1 : lines.length;
  }

  const invariantsDir = join(repository, "policy/invariants");
  const policyInvariants = existsSync(invariantsDir)
    ? readdirSync(invariantsDir)
        .filter((f) => f.endsWith(".json"))
        .map((f) => f.slice(0, -5))
        .sort()
    : [];

  const specialForms = [...SPECIAL_FORM_NAMES];
  const functionalFormCount = specialForms.filter((f) =>
    FUNCTIONAL_FORMS.has(f)
  ).length;
  const logicFormCount = specialForms.filter((f) => LOGIC_FORMS.has(f)).length;
  const proofAndTemporalFormCount =
    specialForms.length - functionalFormCount - logicFormCount;

  return {
    cliCommands: parseCliSubcommands(repository),
    coreSourceFiles,
    coreTotalFiles: coreSourceFiles.length,
    coreTotalLoc,
    functionalFormCount,
    logicFormCount,
    policyInvariants,
    primitives: [...PRIM_NAMES],
    proofAndTemporalFormCount,
    showcaseExamples: ARTIFACT_SPECS.map((a) => ({
      desc: a.description,
      name: a.exampleFile,
    })),
    specialForms,
    uiKinds: [...UI_KINDS],
    uiSkills: Object.keys(BUILTIN_SKILLS).sort(),
  };
};

const unwrapQuotedString = (value: unknown): string | undefined => {
  if (typeof value === "string") {
    return value;
  }
  if (
    Array.isArray(value) &&
    value.length === 2 &&
    value[0] === "quote" &&
    typeof value[1] === "string"
  ) {
    return value[1];
  }
  return undefined;
};

const replaceInTree = (
  node: unknown,
  replacer: (value: unknown) => unknown
): unknown => {
  const replaced = replacer(node);
  if (replaced !== node) {
    return replaced;
  }
  if (Array.isArray(node)) {
    return node.map((item) => replaceInTree(item, replacer));
  }
  if (typeof node === "object" && node !== null) {
    const rec = node as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) {
      out[k] = replaceInTree(v, replacer);
    }
    return out;
  }
  return node;
};

export const syncCapabilityAtlasProgram = (
  baseProgram: readonly unknown[],
  inventory: LiveCapabilityInventory
): readonly unknown[] => {
  const cloned = JSON.parse(JSON.stringify(baseProgram)) as unknown[];
  const synced = replaceInTree(cloned, (node) => {
    if (
      Array.isArray(node) &&
      node[0] === "ui/metric" &&
      typeof node[1] === "object" &&
      node[1] !== null &&
      !Array.isArray(node[1])
    ) {
      const props = node[1] as Record<string, unknown>;
      const label = unwrapQuotedString(props.label);
      if (label === "Canonical special forms") {
        return [
          "ui/metric",
          { ...props, value: inventory.specialForms.length },
          ...node.slice(2),
        ];
      }
      if (label === "Canonical primitives") {
        return [
          "ui/metric",
          { ...props, value: inventory.primitives.length },
          ...node.slice(2),
        ];
      }
    }
    return node;
  });
  return synced as readonly unknown[];
};
