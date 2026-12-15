/**
 * Modular policy collector enforcing Track 1 of Lion's Agent Decision
 * Documentation Protocol:
 * - Validates `factory/project.json` schema invariants (including hard-blocking `origin: "incidental"`).
 * - Verifies every decision's verbatim `{ file, snippet }` anchor exists in the repository.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import {
  type DecisionRecord,
  type LionDatabaseResearchIndex,
  PROJECT_DATABASE,
  readProjectDecisions,
  validateDecisionRecords,
  verifyResearchRefInIndex,
} from "../decision-schema.ts";
import { researchProblems } from "./research-basis.ts";
import type { PolicyExtensionSpec } from "./types.ts";

const isPopulatedResearchRef = (
  ref:
    | {
        readonly database?: unknown;
        readonly id?: unknown;
        readonly relation?: unknown;
      }
    | null
    | undefined
): ref is {
  readonly database: string;
  readonly id: string;
  readonly relation: string;
} =>
  typeof ref?.database === "string" &&
  ref.database.trim().length > 0 &&
  typeof ref?.relation === "string" &&
  ref.relation.trim().length > 0 &&
  typeof ref?.id === "string" &&
  ref.id.trim().length > 0;

const verifyDecisionResearchRefs = (
  index: LionDatabaseResearchIndex,
  allRecords: readonly DecisionRecord[],
  atoms: unknown[]
): void => {
  for (const record of allRecords) {
    if (record.status !== "active" || !Array.isArray(record.research_refs)) {
      continue;
    }
    for (const ref of record.research_refs) {
      if (!isPopulatedResearchRef(ref)) {
        continue;
      }
      if (ref.database !== PROJECT_DATABASE) {
        atoms.push([
          "decision_research_problem",
          ["quote", record.id],
          ["quote", ref.database],
          ["quote", `Research database must be ${PROJECT_DATABASE}`],
        ]);
        continue;
      }
      const err = verifyResearchRefInIndex(
        {
          database: ref.database.trim(),
          id: ref.id.trim(),
          relation: ref.relation.trim(),
        },
        index
      );
      if (err !== null) {
        atoms.push([
          "decision_research_problem",
          ["quote", record.id],
          ["quote", ref.database],
          ["quote", err],
        ]);
      }
    }
  }
};

// Keep the independent check data-only. A candidate checkpoint can replace
// its rules, attest its own aliases, or attempt to whitelist new ordinary words.
// This digest pins the reviewed meanings and scoped notation, not the database.
const reviewedVocabulary =
  "77eb81b119d3280973fc00658e9a1c2a7d71fa209dbb3b35fe66d5634074a3a8";
const digestText = (text: string) =>
  createHash("sha256").update(text).digest("hex");
const digest = (fields: readonly unknown[]) =>
  digestText(JSON.stringify(fields));
const projectTokens = (vocabulary: ReadonlyMap<string, string>) => {
  const phrases = [...vocabulary]
    .filter(([word, id]) => id && !/^\p{L}[\p{L}\p{M}\p{N}]*$/u.test(word))
    .map(([word]) => word.replaceAll(/[.*+?^$()|[\]\\{}]/gu, "\\$&"))
    .sort()
    .reverse()
    .join("|");
  return new RegExp(
    String.raw`\b([0-9a-f]{40}|[0-9a-f]{64})\b|(?<![\p{L}\p{M}\p{N}])(${phrases})(?![\p{L}\p{M}\p{N}])|("(?:id|summary|method|techniques|tradeoff|tradeoffs|positive_checks|negative_checks|positive_indicators|negative_indicators)":|https?://[^\s"<>]+|(?:/users/|packages/|specs/|factory/|docs-model/|guidelines/|\.lion/|seen/)[\w/.@-]*|\b[\w-]+\.(?:ts|mjs|cljc|md|txt|json|jsonl|html?)\b|\b(?:dh|rf|src|clm|obs|dec|c)_[\w-]+|\bdec-[a-z0-9-]+-\d+\b)|\p{L}[\p{L}\p{M}\p{N}]*`,
    "gu"
  );
};

const projectProse = ([relation, id, ...args]: readonly unknown[]) => {
  const field = (value: unknown, name: string) =>
    value && typeof value === "object" ? Reflect.get(value, name) : undefined;
  const values = (value: unknown, skip: string[] = []) =>
    JSON.stringify(
      Object.entries(value ?? {})
        .filter(([key]) => !skip.includes(key))
        .map(([, v]) => v)
    );
  const record = (kind: string, text: unknown, key = id) => ({
    kind,
    id: String(key),
    text: String(text ?? ""),
  });
  const goal = (text: unknown) => record("goal", text);
  switch (relation) {
    case "project_text":
      return [record(String(id), args[1], args[0])];
    case "project_item":
      return [
        "goal",
        "decision",
        "methodology",
        "task",
        "research",
        "specification",
        "check",
        "cell",
      ].includes(String(id))
        ? [
            record(
              String(id),
              [args[1], args[3], JSON.stringify(args[4])].join(" "),
              args[0]
            ),
          ]
        : [];
    case "goal":
      return [goal(args[0])];
    case "intent_record":
      return args[8] === false ? [goal(args[4])] : [];
    case "decision": {
      const body = args[1];
      return [
        goal(field(body, "goal")),
        record(
          "decision",
          [
            field(body, "title"),
            field(body, "chosen"),
            values(body, [
              "anchors",
              "research_refs",
              "chosen_option",
              "origin",
              "status",
              "reversibility",
            ]),
          ].join(" ")
        ),
      ];
    }
    case "task":
      return [
        goal(field(args[0], "goal")),
        record(
          "task",
          [field(args[0], "title"), field(args[0], "goal")].join(" ")
        ),
      ];
    case "specification":
      return [
        record("specification", [args[2], args[3], values(args[4])].join(" ")),
      ];
    case "specification_check":
      return [
        record(
          "check",
          ["Verification check", args[0], args[1]].join(" "),
          `TEST/${id}`
        ),
      ];
    case "assessment_answer":
      return [record("cell", args[0])];
    case "methodology": {
      const scope = field(args[2], "scope");
      const result = [
        record(
          "methodology",
          [field(args[2], "title") ?? args[1], args[1]].join(" ")
        ),
      ];
      if (scope) {
        result.push(record("methodology", scope));
      }
      if (["goal", "objective"].includes(field(args[2], "kind"))) {
        result.push(goal(args[1]));
      }
      return result;
    }
    case "source":
      return [record("research", args[1])];
    case "observed":
      return [
        record(
          "research",
          `Datahike integration check · ${Object.keys(args[2] ?? {}).join(", ")} ${JSON.stringify(args[3])}`
        ),
      ];
    case "datahike_source":
      return [
        record(
          "research",
          `The research team ${args[0]} the following source during the comparison of Lion and Datahike. ${args[1]}`
        ),
      ];
    case "datahike_decision":
      return [
        record(
          "decision",
          `${args[0]} ${args[3]} ${JSON.stringify([args[1], args[2], args[4]])}`
        ),
      ];
    case "comparison":
      return [
        record(
          "research",
          `Datahike and Lion compared for ${args[0]} · ${id} The comparison favors ${args[1]}. The evidence below describes each database and the severity of the gap. ${JSON.stringify(args.slice(2))}`
        ),
      ];
    case "finding":
      return [record("research", `${args[0]} ${args[1]}`)];
    case "claim":
      return [record("research", `${args[1]} ${values(args[2])}`)];
    default:
      return [];
  }
};

const definitionProblems = (rows: readonly (readonly unknown[])[]) => {
  const problems: string[] = [];
  const definitions = new Map<string, readonly unknown[]>();
  const examples = new Map<string, readonly unknown[]>();
  const vocabulary = new Map<string, string>();
  const groups = new Map<string, readonly unknown[]>();
  const reviews = new Map<string, string>();
  const notation = new Map<string, Set<unknown>>();
  const signatures: string[] = [];
  const text = (s: unknown) =>
    typeof s === "string" ? s.trim().toLowerCase() : "";
  for (const [relation, id, a, b, c, e] of rows) {
    if (typeof id !== "string") {
      continue;
    }
    if (relation === "project_vocabulary_review") {
      if (reviews.has(id) || typeof a !== "string") {
        problems.push(`Invalid vocabulary review for ${id}`);
      } else {
        reviews.set(id, a);
        signatures.push(a);
      }
    }
    if (relation === "project_notation") {
      if (!Array.isArray(c) || e !== digest([id, a, b, c])) {
        problems.push(`Invalid notation review for ${id}/${a}`);
      } else {
        notation.set(JSON.stringify([id, a, b]), new Set(c));
        signatures.push(e);
      }
    }
    if (
      relation === "project_word" ||
      relation === "project_meaning" ||
      relation === "project_phrases" ||
      relation === "project_pattern" ||
      relation === "project_canonical" ||
      relation === "project_vocabulary_digest" ||
      relation === "project_notation_word" ||
      relation === "project_token" ||
      (relation === "project_link" && b === "definition" && id !== "definition")
    ) {
      problems.push(
        `Derived definition facts cannot be asserted directly: ${relation}`
      );
    }
    if (relation === "project_vocabulary") {
      if (!(Array.isArray(a) && a.length) || groups.has(id)) {
        problems.push(`Invalid vocabulary for ${id}`);
        continue;
      }
      groups.set(id, a);
      for (const word of a) {
        if (
          typeof word !== "string" ||
          !word ||
          word !== text(word) ||
          vocabulary.has(word)
        ) {
          problems.push(`Invalid or duplicate project word in ${id}`);
        } else {
          vocabulary.set(word, id);
        }
      }
    }
    if (relation !== "definition" && relation !== "definition_example") {
      continue;
    }
    const seen = relation === "definition" ? definitions : examples;
    if (
      !text(id) ||
      seen.has(id) ||
      text(a) === text(b) ||
      [a, b].some(
        (v) =>
          !text(v) ||
          /^(?:none|n\/a|todo|tbd|unknown|placeholder|[-.?!]+)$/u.test(text(v))
      )
    ) {
      problems.push(`Invalid or duplicate ${relation} for ${id}`);
    }
    seen.set(id, relation === "definition" ? [a, b, c] : [a, b]);
  }
  if (!(definitions.size && vocabulary.size)) {
    problems.push("Missing project definitions or vocabulary");
  }
  if (digest(signatures.sort()) !== reviewedVocabulary) {
    problems.push(
      "Vocabulary approvals changed. Review the affected spellings, meanings, examples and notation."
    );
  }
  for (const [id, definition] of definitions) {
    const spelling = text(definition[0]);
    const pair = examples.get(id);
    if (!pair || pair.some((v) => text(v) === text(definition[1]))) {
      problems.push(`Missing or invalid definition_example for ${id}`);
    }
    if (vocabulary.get(spelling) !== id) {
      problems.push(`Canonical spelling ${spelling} must resolve to ${id}`);
    }
  }
  for (const id of new Set([
    ...examples.keys(),
    ...groups.keys(),
    ...reviews.keys(),
  ])) {
    const def = definitions.get(id);
    if (id && !def) {
      problems.push(`Missing definition for ${id}`);
    }
    const words = groups.get(id);
    if (reviews.has(id)) {
      if (
        !words ||
        reviews.get(id) !==
          digest([id, words, ...(def ?? []), ...(examples.get(id) ?? [])])
      ) {
        problems.push(`Stale vocabulary review for ${id || "ordinary words"}`);
      }
    } else if (
      words &&
      !(def && words.length === 1 && words[0] === text(def[0]))
    ) {
      problems.push(`Unreviewed vocabulary for ${id || "ordinary words"}`);
    }
  }
  const pattern = projectTokens(vocabulary);
  const records = new Map<string, { linked: boolean; missing: Set<string> }>();
  for (const { kind, id, text: prose } of rows.flatMap(projectProse)) {
    const key = `${kind}/${id}`;
    const state = records.get(key) ?? {
      linked: false,
      missing: new Set<string>(),
    };
    records.set(key, state);
    if (
      /^(?:please +)?(?:\p{L}+ +)?(?:it|them|this|those|that|these)(?: +again)?[.?!]*$/iu.test(
        prose.trim()
      )
    ) {
      state.missing.add("name the object instead of using a pronoun");
    }
    const scoped = notation.get(JSON.stringify([kind, id, digestText(prose)]));
    for (const [token, hash] of prose.toLowerCase().matchAll(pattern)) {
      if (token.startsWith('"')) {
        continue;
      }
      const word = hash ? "hash" : token;
      const ref = vocabulary.get(word);
      if (ref === undefined && !scoped?.has(word)) {
        state.missing.add(word);
      } else if (ref && definitions.has(ref)) {
        state.linked = true;
      }
    }
  }
  for (const [key, { linked, missing }] of records) {
    if (!linked) {
      missing.add("no defined object");
    }
    if (missing.size) {
      problems.push(`${key} needs definitions for ${[...missing].join(", ")}`);
    }
  }
  return problems;
};

// Fast check for reflexive equality. The behavioral gate separately
// detects ineffective assertions even when source text differs.
export function selfComparison(source: string, title?: string) {
  const tree = ts.createSourceFile(
    "test.ts",
    source,
    ts.ScriptTarget.Latest,
    true
  );
  function visit(node: ts.Node): true | undefined {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression)
    ) {
      const { expression: call, name } = node.expression;
      if (
        [
          "toBe",
          "toEqual",
          "toStrictEqual",
          "toContain",
          "toContainEqual",
          "toMatchObject",
        ].includes(name.text) &&
        ts.isCallExpression(call) &&
        call.expression.getText(tree) === "expect"
      ) {
        const actual = call.arguments[0];
        const expected = node.arguments[0];
        if (actual && expected) {
          const text = actual.getText(tree);
          let target: ts.Expression = expected;
          while (
            ts.isElementAccessExpression(target) ||
            ts.isPropertyAccessExpression(target) ||
            ts.isParenthesizedExpression(target)
          ) {
            if (target.getText(tree) === text) {
              return true;
            }
            target = target.expression;
          }
          if (target.getText(tree) === text) {
            return true;
          }
        }
      }
    }
    return ts.forEachChild(node, visit);
  }
  if (title === undefined) {
    return Boolean(visit(tree));
  }
  const matches: ts.CallExpression[] = [];
  function locate(node: ts.Node) {
    if (ts.isCallExpression(node)) {
      const first = node.arguments[0];
      if (first && ts.isStringLiteral(first) && first.text === title) {
        matches.push(node);
      }
    }
    ts.forEachChild(node, locate);
  }
  locate(tree);
  return matches.length !== 1 || matches.some(visit);
}

export const collectDecisionProtocolAtoms = (
  repoRoot: string
): readonly unknown[] => {
  const atoms: unknown[] = [];
  let project: ReturnType<typeof readProjectDecisions>;
  try {
    project = readProjectDecisions(repoRoot);
  } catch (err) {
    return [
      [
        "decision_schema_problem",
        ["quote", PROJECT_DATABASE],
        ["quote", String(err)],
      ],
    ];
  }
  const allRecords = project.decisions;
  for (const [relation, , file, title] of project.facts) {
    if (relation !== "application_check") {
      continue;
    }
    if (
      typeof file !== "string" ||
      !/^packages\/[a-z-]+\/src\/tests\/[a-z-]+\.test\.ts$/u.test(file) ||
      !existsSync(join(repoRoot, file)) ||
      typeof title !== "string" ||
      selfComparison(readFileSync(join(repoRoot, file), "utf8"), title)
    ) {
      atoms.push([
        "decision_schema_problem",
        ["quote", PROJECT_DATABASE],
        ["quote", `Missing property or self-comparison in ${String(file)}`],
      ]);
    }
  }
  for (const problem of [
    ...definitionProblems(project.facts),
    ...researchProblems(project.facts),
  ]) {
    atoms.push([
      "decision_schema_problem",
      ["quote", PROJECT_DATABASE],
      ["quote", problem],
    ]);
  }

  for (const issue of validateDecisionRecords(allRecords)) {
    atoms.push([
      "decision_schema_problem",
      ["quote", issue.id],
      ["quote", issue.message],
    ]);
  }

  const fileContentCache = new Map<string, string | null>();
  for (const record of allRecords) {
    if (record.status !== "active" || !Array.isArray(record.anchors)) {
      continue;
    }
    for (const anchor of record.anchors) {
      if (
        typeof anchor?.file !== "string" ||
        anchor.file.trim().length === 0 ||
        typeof anchor?.snippet !== "string" ||
        anchor.snippet.trim().length === 0
      ) {
        continue;
      }
      let content = fileContentCache.get(anchor.file);
      if (content === undefined) {
        const abs = join(repoRoot, anchor.file);
        content = existsSync(abs) ? readFileSync(abs, "utf8") : null;
        fileContentCache.set(anchor.file, content);
      }
      if (content === null) {
        atoms.push([
          "decision_anchor_problem",
          ["quote", record.id],
          ["quote", anchor.file],
          ["quote", "anchored file does not exist"],
        ]);
      } else if (content.includes(anchor.snippet)) {
        atoms.push([
          "evidence_anchor",
          ["quote", anchor.file],
          ["quote", anchor.snippet],
        ]);
        if (!anchor.file.startsWith("packages/factory/src/")) {
          continue;
        }
        atoms.push([
          "factory_limit_anchor",
          ["quote", anchor.file],
          ["quote", anchor.snippet],
        ]);
      } else {
        atoms.push([
          "decision_anchor_problem",
          ["quote", record.id],
          ["quote", anchor.file],
          [
            "quote",
            `verbatim snippet not found: ${anchor.snippet.slice(0, 60)}`,
          ],
        ]);
      }
    }
  }

  verifyDecisionResearchRefs(project.index, allRecords, atoms);

  return atoms;
};

export const decisionProtocolExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot) => collectDecisionProtocolAtoms(repoRoot),
  name: "decision-protocol",
};
