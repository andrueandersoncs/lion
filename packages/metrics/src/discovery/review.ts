import {
  createSourceFile,
  forEachChild,
  isArrayLiteralExpression,
  isClassDeclaration,
  isExpressionStatement,
  isFunctionDeclaration,
  isMethodDeclaration,
  isStringLiteral,
  isVariableStatement,
  type Node,
  ScriptTarget,
} from "typescript";
import type { DecisionRecord } from "../decision-schema.ts";
import type { Source } from "../sources.ts";
import { decisionSites, fact } from "./collect.ts";

const inspect = ({ path, text }: Source) => {
  const tree = createSourceFile(path, text, ScriptTarget.Latest, true);
  const inventory = decisionSites({ path, text }).map((site) => {
    const [line, column] = site.position.split(":").map(Number);
    const start = tree.getPositionOfLineAndCharacter(
      Number(line) - 1,
      Number(column) - 1
    );
    return { site, start, end: start + site.expression.length };
  });
  // Only sibling rule forms in the same top-level begin share the declaration.
  const rules = new Map<number, string>();
  const relations = new Map<
    number,
    { name: string; end: number; header: number }
  >();
  if (path.endsWith(".json")) {
    const statement = tree.statements[0];
    const top =
      statement && isExpressionStatement(statement)
        ? statement.expression
        : undefined;
    if (
      top &&
      isArrayLiteralExpression(top) &&
      top.elements[0]?.getText(tree) === '"begin"'
    ) {
      for (const item of top.elements) {
        if (!isArrayLiteralExpression(item)) {
          continue;
        }
        const [head, arg, third] = item.elements;
        if (!(head && isStringLiteral(head) && arg)) {
          continue;
        }
        if (
          (head.text === "relation" || head.text === "rel") &&
          isStringLiteral(arg)
        ) {
          relations.set(item.getStart(tree), {
            name: arg.text,
            end: item.end,
            header: arg.end,
          });
        }
        if (head.text === "rule") {
          const ruleHead = isArrayLiteralExpression(arg)
            ? arg
            : isStringLiteral(arg) && third && isArrayLiteralExpression(third)
              ? third
              : undefined;
          const name = ruleHead?.elements[0];
          if (name && isStringLiteral(name)) {
            rules.set(item.getStart(tree), name.text);
          }
        }
      }
    }
  }
  return (snippet: string) => {
    const start = text.indexOf(snippet);
    const end = start + snippet.length;
    if (start < 0) {
      return { state: "missing", sites: [] };
    }
    if (text.indexOf(snippet, start + 1) >= 0) {
      return { state: "repeated", sites: [] };
    }
    const exact = inventory.filter((s) => s.start === start && s.end === end);
    if (exact.length) {
      return { state: "exact", sites: exact.map((s) => s.site) };
    }
    const overlap = inventory.filter((s) => s.start < end && s.end > start);
    if (overlap.length) {
      return { state: "overlap", sites: overlap.map((s) => s.site) };
    }
    // Follow a declaration header only. Never expand arbitrary strings, comments or body fragments to the entire surrounding file.
    const declaration = relations.get(start);
    if (
      declaration &&
      (declaration.end === end || declaration.header === end)
    ) {
      const linked = inventory.filter(
        (s) =>
          s.site.kind === "rule_filter" &&
          rules.get(s.start) === declaration.name
      );
      if (linked.length) {
        return { state: "scope", sites: linked.map((s) => s.site) };
      }
    }
    let limit = end;
    const visit = (node: Node): void => {
      if (node.end < end || node.getStart(tree) > start) {
        return;
      }
      if (
        node.getStart(tree) === start &&
        (isFunctionDeclaration(node) ||
          isMethodDeclaration(node) ||
          isClassDeclaration(node) ||
          (isVariableStatement(node) &&
            node.declarationList.declarations.length === 1))
      ) {
        limit = node.end;
      }
      forEachChild(node, visit);
    };
    visit(tree);
    const sites = inventory
      .filter((s) => s.start >= end && s.end <= limit)
      .map((s) => s.site);
    return { state: sites.length ? "scope" : "unmodeled", sites };
  };
};

export const reviewAnchors = (
  sources: readonly Source[],
  records: readonly Pick<DecisionRecord, "id" | "anchors" | "status">[]
) => {
  const files = new Map(sources.map((s) => [s.path, s]));
  const scans = new Map<string, ReturnType<typeof inspect>>();
  return records
    .filter((r) => r.status === "active")
    .flatMap((r) =>
      r.anchors.map(({ file, snippet }) => {
        const source = files.get(file);
        if (source && !scans.has(file)) {
          scans.set(file, inspect(source));
        }
        const result = scans.get(file)?.(snippet) ?? {
          state: "outside",
          sites: [],
        };
        return { id: r.id, file, snippet, ...result };
      })
    );
};

export const reviewFacts = (
  records: readonly DecisionRecord[],
  reviews: ReturnType<typeof reviewAnchors>
) => [
  ...records
    .filter((r) => r.status === "active")
    .flatMap((r) => [
      fact(
        "decision_record",
        r.id,
        r.title,
        r.goal,
        r.chosen_option,
        r.chosen,
        r.mechanical_verification.method
      ),
      ...r.options.flatMap((o) =>
        o.tradeoffs.map((effect) =>
          fact("decision_tradeoff", r.id, o.id, o.summary, effect)
        )
      ),
      ...r.mitigations.flatMap((m) =>
        m.techniques.map((t) =>
          fact("decision_mitigation", r.id, m.tradeoff, t)
        )
      ),
      ...r.expected_results.positive_indicators.map((i) =>
        fact("decision_prediction", r.id, "positive", i)
      ),
      ...r.expected_results.negative_indicators.map((i) =>
        fact("decision_prediction", r.id, "negative", i)
      ),
    ]),
  ...reviews.flatMap((r) => [
    fact("decision_review", r.id, r.file, r.snippet, r.state),
    ...r.sites.map((s) =>
      fact(
        "decision_lead",
        r.id,
        r.file,
        r.snippet,
        s.kind,
        s.position,
        s.expression
      )
    ),
  ]),
];
