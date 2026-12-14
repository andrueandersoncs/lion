import {
  createSourceFile,
  forEachChild,
  isArrayLiteralExpression,
  isBinaryExpression,
  isBindingElement,
  isBlock,
  isCallExpression,
  isCatchClause,
  isClassDeclaration,
  isConditionalExpression,
  isFunctionDeclaration,
  isIfStatement,
  isImportDeclaration,
  isMethodDeclaration,
  isNumericLiteral,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isParameter,
  isPrefixUnaryExpression,
  isPropertyAssignment,
  isReturnStatement,
  isStringLiteral,
  isThrowStatement,
  isVariableDeclaration,
  isYieldExpression,
  type Node,
  ScriptTarget,
  SyntaxKind,
} from "typescript";
import type { DecisionRecord } from "../decision-schema.ts";
import type { Source } from "../sources.ts";
import { decisionSites } from "./collect.ts";

// Each question describes an observation that could distinguish the alternatives.
// Unknown mechanisms stay visible when detectors expand.
const probes: Record<string, string> = {
  fallback:
    "Pass null and undefined through separately. Compare the downstream result and writes.",
  default:
    "Omit the argument or field, then supply undefined and null. Compare the resulting operation.",
  named_default:
    "Change the constant and compare callers that omit a value with callers that override it.",
  lookup_default:
    "Compare a missing key with an explicit value and inspect the enclosing Lion result.",
  status_choice:
    "Flip the predicate at its boundary and trace which consumer acts on the label.",
  guard_rejection:
    "Bypass the guard on invalid input. Check whether invalid state escapes or persists.",
  guard_boolean:
    "Invert this return and compare which inputs the caller accepts.",
  guard_constant:
    "Vary the returned number at the guard boundary and compare caller results.",
  catch_fallback:
    "Inject a failure and compare the current recovery with propagation, including partial writes.",
  size_threshold:
    "Exercise one below, exactly at and one above the boundary. Compare accepted items.",
  numeric_bound:
    "Remove the clamp at both extremes. Compare the output and resource usage.",
  ordering:
    "Reverse input order including ties. Compare selected items and serialized evidence.",
  ranking:
    "Construct a tie on earlier keys. Reverse the next key and compare winners.",
  prefix_selection:
    "Place a distinct item just beyond the cut. Compare completeness and truncation signals.",
  batch_partition:
    "Place the cheapest eligible action across a batch boundary. Compare against exhaustive selection.",
  package_dependency:
    "Remove the import and check type resolution, emitted code, packed consumers and initialization.",
  loop_write:
    "Repeat a key with conflicting values in both orders. Compare the surviving entry.",
  form_dispatch:
    "Compare recognized, quoted and malformed forms after changing the dispatch condition.",
  precondition:
    "Violate just this precondition. Check for accepted invalid output or side effects.",
  rule_filter:
    "Add and remove a fact satisfying the exclusion. Compare derived tuples and proofs.",
  relation_policy:
    "Vary the declaration on conflicting tuples and compare accepted facts and query results.",
  outcome_ladder:
    "Make two clauses true together and swap them. Compare the returned judgment.",
  conditional_export:
    "Toggle the export condition and check generated symbols and packed imports.",
  path_prefix:
    "Check an exact prefix, a lookalike and a nested reference against resolved targets.",
  zero_required:
    "Inject one failure and compare exit status, publication and recorded success.",
  ownership_check:
    "Compare owned and foreign objects after a write and inspect the original snapshot.",
  field_omission:
    "Vary only the omitted field and compare output identity and leaked data.",
  collection_copy:
    "Mutate the original collection and check whether published contents change.",
  snapshot_copy:
    "Mutate a nested object after capture and recheck the stored snapshot.",
  write_before_publish:
    "Force persistence failure and check whether observers see the failed transaction.",
  keyed_commit:
    "Replay the same key with identical and conflicting payloads. Count committed changes.",
  live_database:
    "Change the revision after reading and check which revision the consumer uses.",
  trace_reuse:
    "Change a read bit and an unread bit separately. Compare cached and fresh results.",
  key_filter:
    "Introduce a different key with the same contents. Check for cross-key results.",
  refinement_projection:
    "Vary only a projected field and compare realization and verification.",
  missing_input:
    "Remove a required input and compare the reported outcome with a complete run.",
  workspace_check:
    "Break only the named workspace test and verify that the parent gate fails.",
  view_boundary:
    "Move the box one pixel across the boundary and inspect visibility and scroll position.",
  history_retention:
    "Commit twice and query both revisions with retention toggled.",
};

const contextOf = (node: Node): string => {
  for (let p: Node | undefined = node; p; p = p.parent) {
    if (
      (isVariableDeclaration(p) ||
        isFunctionDeclaration(p) ||
        isMethodDeclaration(p) ||
        isClassDeclaration(p)) &&
      p.name
    ) {
      return p.name.getText();
    }
    if (
      isArrayLiteralExpression(p) &&
      p.getSourceFile().fileName.endsWith(".json")
    ) {
      const [head, arg] = p.elements;
      if (
        head &&
        isStringLiteral(head) &&
        arg &&
        ["relation", "rule", "define"].includes(head.text)
      ) {
        return `${head.text} ${arg.getText()}`;
      }
    }
  }
  return "file scope or anonymous";
};
const observation = (node: Node, kind: string) => {
  if (kind === "fallback" && isBinaryExpression(node)) {
    const rhs = node.right;
    if (node.operatorToken.kind === SyntaxKind.QuestionQuestionEqualsToken) {
      return `nullish input triggers assignment of ${rhs.getText()}`;
    }
    if (
      isStringLiteral(rhs) ||
      isNumericLiteral(rhs) ||
      rhs.kind === SyntaxKind.TrueKeyword ||
      rhs.kind === SyntaxKind.FalseKeyword
    ) {
      return (
        "nullish input selects " +
        rhs.getText() +
        " instead of passing the input through"
      );
    }
    return `nullish input evaluates ${rhs.getText()}`;
  }
  if (isConditionalExpression(node)) {
    return `truthy selects ${node.whenTrue.getText()}, falsy selects ${node.whenFalse.getText()}`;
  }
  if ((isBindingElement(node) || isParameter(node)) && node.initializer) {
    return `undefined selects ${node.initializer.getText()}`;
  }
  if (isCatchClause(node)) {
    return node.block.statements.length
      ? "handler contains a return"
      : "empty handler";
  }
  if (isReturnStatement(node) || isThrowStatement(node)) {
    const branch = isBlock(node.parent) ? node.parent.parent : node.parent;
    if (isIfStatement(branch)) {
      return `${branch.expression.getText()} is ${branch.thenStatement === node || branch.thenStatement === node.parent ? "truthy" : "falsy"} on this branch`;
    }
  }
  if (isObjectLiteralExpression(node) && kind === "conditional_export") {
    const declaration = node.properties.find(
      (p) => isPropertyAssignment(p) && p.name.getText() === '"name"'
    );
    if (declaration && isPropertyAssignment(declaration)) {
      return `conditional export ${declaration.initializer.getText()}`;
    }
  }
  if (isYieldExpression(node)) {
    return `yield from ${node.expression?.getText()}`;
  }
  if (isPrefixUnaryExpression(node)) {
    return `negated check ${node.operand.getText()}`;
  }
  if (isObjectBindingPattern(node)) {
    return `bindings ${node.elements.map((e) => e.getText()).join(", ")}`;
  }
  if (isCallExpression(node)) {
    return `call ${node.expression.getText()} with arguments ${node.arguments.map((a) => a.getText()).join(", ")}`;
  }
  if (isImportDeclaration(node)) {
    return `module dependency on ${node.moduleSpecifier.getText()}`;
  }
  if (isPropertyAssignment(node)) {
    return `${node.name.getText()} set to ${node.initializer.getText()}`;
  }
  if (isVariableDeclaration(node) && node.initializer) {
    return `${node.name.getText()} initialized to ${node.initializer.getText()}`;
  }
  if (isBinaryExpression(node)) {
    return `operator ${node.operatorToken.getText()} with right operand ${node.right.getText()}`;
  }
  if (isArrayLiteralExpression(node)) {
    const [head, arg, key, fallback] = node.elements;
    if (kind === "lookup_default" && key && fallback) {
      return `key ${key.getText()} has default form ${fallback.getText()}`;
    }
    if (kind === "relation_policy") {
      return `declaration options ${node.elements
        .slice(3)
        .map((a) => a.getText())
        .join(", ")}`;
    }
    if (head && arg) {
      return `form starts with ${head.getText()} and ${arg.getText()}`;
    }
  }
  return `${SyntaxKind[node.kind]} inside ${SyntaxKind[node.parent.kind]}`;
};

export const assess = (
  sources: readonly Source[],
  sites: readonly Record<string, unknown>[]
) => {
  const byFile = Map.groupBy(sites, (s) => s.file);
  const seen = new Set<string>();
  const rows = sources.flatMap(({ path, text }) => {
    const requests = byFile.get(path);
    if (!requests) {
      return [];
    }
    const tree = createSourceFile(path, text, ScriptTarget.Latest, true);
    const spans = new Map<string, Node>();
    const visit = (node: Node): void => {
      spans.set(`${node.getStart(tree)}:${node.end}`, node);
      forEachChild(node, visit);
    };
    visit(tree);
    return requests.map((site) => {
      const { kind, expression, position } = site;
      if (
        typeof kind !== "string" ||
        typeof expression !== "string" ||
        typeof position !== "string"
      ) {
        throw new Error("Malformed decision site");
      }
      const [line, column] = position.split(":").map(Number);
      const start = tree.getPositionOfLineAndCharacter(
        Number(line) - 1,
        Number(column) - 1
      );
      const node = spans.get(`${start}:${start + expression.length}`);
      const key = JSON.stringify([path, kind, position, expression]);
      if (!node || node.getText(tree) !== expression || seen.has(key)) {
        throw new Error(`Invalid decision span ${key}`);
      }
      seen.add(key);
      return {
        file: path,
        kind,
        position,
        expression,
        context: contextOf(node),
        observation: observation(node, kind),
        probe:
          probes[kind] ??
          "Change this expression and compare observable outputs and side effects.",
        verdict: "insufficient" as const,
      };
    });
  });
  if (rows.length !== sites.length) {
    throw new Error("Missing decision source");
  }
  return rows;
};

// Reconstruct the expected unmatched population directly from source and active
// anchors, independently of the database grouping and the report filter.
export const verifyAssessments = (
  sources: readonly Source[],
  records: readonly Pick<DecisionRecord, "anchors" | "status">[],
  rows: ReturnType<typeof assess>
) => {
  const anchored = new Set(
    records
      .filter((r) => r.status === "active")
      .flatMap((r) => r.anchors.map((a) => JSON.stringify([a.file, a.snippet])))
  );
  const pending = new Set(
    sources.flatMap((source) =>
      decisionSites(source)
        .filter(
          (s) => !anchored.has(JSON.stringify([source.path, s.expression]))
        )
        .map((s) =>
          JSON.stringify([source.path, s.kind, s.expression, s.position])
        )
    )
  );
  for (const r of rows) {
    if (
      !(
        pending.delete(
          JSON.stringify([r.file, r.kind, r.expression, r.position])
        ) &&
        r.context &&
        r.observation &&
        r.probe
      ) ||
      r.verdict !== "insufficient"
    ) {
      throw new Error("Invalid static assessment");
    }
  }
  if (pending.size) {
    throw new Error(`Missing ${pending.size} decision assessments`);
  }
};
