/** Extract syntax independently of the ledger. Lion joins the two inventories. */
import { createHash } from "node:crypto";
import {
  createSourceFile,
  forEachChild,
  isArrayLiteralExpression,
  isBinaryExpression,
  isBindingElement,
  isBlock,
  isCallExpression,
  isCatchClause,
  isConditionalExpression,
  isForOfStatement,
  isIdentifier,
  isIfStatement,
  isImportDeclaration,
  isNewExpression,
  isNumericLiteral,
  isParameter,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isStringLiteral,
  isThrowStatement,
  isVariableDeclaration,
  type Node,
  ScriptTarget,
  SyntaxKind,
} from "typescript";
import type { DecisionRecord } from "../decision-schema.ts";
import { evidenceSites } from "../policy/evidence-coverage.ts";
import { factoryLimitSites } from "../policy/factory-limits.ts";
import type { Source } from "../sources.ts";
import { lionMechanisms, sourceMechanisms } from "./mechanisms.ts";
import model from "./model.json";

type RecordView = Pick<DecisionRecord, "id" | "anchors" | "status">;
interface Site {
  readonly expression: string;
  readonly kind: string;
  readonly position: string;
}

export const decisionSites = ({ path, text }: Source): Site[] => {
  const sites: Site[] = [];
  const json = path.endsWith(".json");
  if (json) {
    JSON.parse(text);
  }
  const tree = createSourceFile(path, text, ScriptTarget.Latest, true);
  if (
    "parseDiagnostics" in tree &&
    Array.isArray(tree.parseDiagnostics) &&
    tree.parseDiagnostics.length
  ) {
    throw new Error(
      `Invalid syntax in ${path}: ${tree.parseDiagnostics[0].messageText}`
    );
  }
  const report = (kind: string, node: Node) => {
    const loc = tree.getLineAndCharacterOfPosition(node.getStart(tree));
    sites.push({
      kind,
      expression: node.getText(tree),
      position: `${loc.line + 1}:${loc.character + 1}`,
    });
  };
  const evidence = new Set<Node>();
  if (!json) {
    evidenceSites(path, tree, (kind, node) => {
      evidence.add(node);
      report(kind, node);
    });
    if (path.startsWith("packages/factory/src/")) {
      factoryLimitSites(path, tree, report);
    }
  }
  const visit = (n: Node): void => {
    (json ? lionMechanisms : sourceMechanisms)(n, report);
    if (json) {
      if (isArrayLiteralExpression(n)) {
        const head = n.elements[0];
        if (
          n.elements.some(isNumericLiteral) &&
          (path === "packages/factory/src/lion/worker-clock.json" ||
            (path === "packages/factory/src/lion/judgment.json" &&
              head &&
              isStringLiteral(head) &&
              head.text === "allowance"))
        ) {
          report("factory_limit_site", n);
        }
        if (head && isStringLiteral(head)) {
          if (head.text === "quote") {
            return;
          }
          if (head.text === "relation" && n.elements.length >= 4) {
            report("relation_policy", n);
          }
          if (head.text === "object/get" && n.elements.length === 4) {
            report("lookup_default", n);
          }
        }
      }
      if (
        isPropertyAssignment(n) &&
        isStringLiteral(n.name) &&
        n.name.text === "order" &&
        isArrayLiteralExpression(n.initializer) &&
        n.initializer.elements.length > 0 &&
        n.initializer.elements.every(isStringLiteral)
      ) {
        report("ranking", n);
      }
      if (
        isPropertyAssignment(n) &&
        isStringLiteral(n.name) &&
        ["default", "additionalProperties", "minimum", "maximum"].includes(
          n.name.text
        )
      ) {
        report("schema_constraint", n);
      }
    } else if (
      isThrowStatement(n) &&
      isNewExpression(n.expression) &&
      isIfStatement(isBlock(n.parent) ? n.parent.parent : n.parent)
    ) {
      report("guard_rejection", n);
    } else if (
      isConditionalExpression(n) &&
      isStringLiteral(n.whenTrue) &&
      isStringLiteral(n.whenFalse) &&
      n.whenTrue.text !== n.whenFalse.text
    ) {
      report("status_choice", n);
    } else if (
      isCallExpression(n) &&
      isIdentifier(n.expression) &&
      n.expression.text === "structuredClone" &&
      n.arguments.length > 0
    ) {
      report("snapshot_copy", n);
    } else if (
      isVariableDeclaration(n) &&
      isIdentifier(n.name) &&
      n.name.text.startsWith("DEFAULT_") &&
      n.initializer &&
      (isStringLiteral(n.initializer) || isNumericLiteral(n.initializer))
    ) {
      report("named_default", n);
    } else if (
      isBinaryExpression(n) &&
      (n.operatorToken.kind === SyntaxKind.QuestionQuestionToken ||
        n.operatorToken.kind === SyntaxKind.QuestionQuestionEqualsToken)
    ) {
      report("fallback", n);
    } else if ((isParameter(n) || isBindingElement(n)) && n.initializer) {
      report("default", n);
    } else if (
      isCatchClause(n) &&
      (n.block.statements.length === 0 ||
        n.block.statements.some(isReturnStatement))
    ) {
      report("catch_fallback", n);
    } else if (
      isReturnStatement(n) &&
      n.expression &&
      (isNumericLiteral(n.expression) ||
        n.expression.kind === SyntaxKind.TrueKeyword ||
        n.expression.kind === SyntaxKind.FalseKeyword) &&
      isIfStatement(isBlock(n.parent) ? n.parent.parent : n.parent)
    ) {
      report(
        isNumericLiteral(n.expression) ? "guard_constant" : "guard_boolean",
        n
      );
    } else if (
      isCallExpression(n) &&
      isPropertyAccessExpression(n.expression)
    ) {
      const method = n.expression.name.text;
      if (method === "sort" || method === "toSorted") {
        report("ordering", n);
      } else if (
        n.expression.expression.getText(tree) === "Math" &&
        (method === "min" || method === "max") &&
        n.arguments.some(isNumericLiteral)
      ) {
        report("numeric_bound", n);
      } else if (
        method === "slice" &&
        n.arguments.length === 2 &&
        n.arguments[0]?.getText(tree) === "0" &&
        !evidence.has(n)
      ) {
        report("prefix_selection", n);
      } else if (
        method === "set" &&
        n.arguments.length === 2 &&
        isForOfStatement(
          isBlock(n.parent.parent) ? n.parent.parent.parent : n.parent.parent
        )
      ) {
        report("loop_write", n);
      }
    } else if (
      isImportDeclaration(n) &&
      isStringLiteral(n.moduleSpecifier) &&
      !n.importClause?.isTypeOnly &&
      n.moduleSpecifier.text.startsWith("@lionlang/")
    ) {
      report("package_dependency", n);
    }
    forEachChild(n, visit);
  };
  visit(tree);
  return sites;
};

export const fact = (name: string, ...values: string[]) => [
  name,
  ...values.map((v) => ["quote", v]),
];
export const decisionProgram = (
  sources: readonly Source[],
  records: readonly RecordView[]
) => {
  if (
    !sources.length ||
    new Set(sources.map((s) => s.path)).size !== sources.length
  ) {
    throw new Error("Empty or duplicate discovery inputs");
  }
  const facts = sources.flatMap((source) => [
    fact(
      "decision_input",
      source.path,
      createHash("sha256").update(source.text).digest("hex")
    ),
    ...decisionSites(source).map((s) =>
      fact("decision_site", source.path, s.kind, s.expression, s.position)
    ),
  ]);
  for (const r of records) {
    if (r.status === "active") {
      for (const a of r.anchors) {
        facts.push(fact("decision_anchor", a.file, a.snippet, r.id));
      }
    }
  }
  return [...model, ["fact", ...facts]];
};
