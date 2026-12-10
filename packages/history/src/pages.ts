/**
 * What the model of Lion's development gives people: the pages `history/outputs.json` computes, written at the root of the repository, and the checks that say what needs fixing: the record's own, in `history/checks.json`, and the research's findings that no list holds.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "@lionlang/core/evaluation/evaluate";
import type { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { makeUiBindings, renderUiToHtml, type UiNode } from "@lionlang/ui/ssr";
import { Effect } from "effect";
import { parseChangelog } from "./changelog.ts";
import { type Built, type Finding, findingsOf } from "./model.ts";
import { FOLDER, REPOSITORY } from "./record.ts";
import { RESEARCH } from "./research.ts";

export interface Checks {
  /** Questions the record must answer with nothing. */
  readonly fail: Readonly<Record<string, readonly unknown[]>>;
  /** What the record holds, counted. */
  readonly holds: Readonly<Record<string, unknown>>;
  /** Questions worth seeing, which do not fail the check. */
  readonly note: Readonly<Record<string, readonly unknown[]>>;
}

export interface Report {
  readonly ok: boolean;
  /** Pages whose file differs from what the model writes. */
  readonly outOfDate: readonly string[];
  readonly text: string;
}

export type Pages = Readonly<Record<string, string>>;

const UP_TO_DATE_SUFFIX = " Every page is up to date.";

export const HISTORY_PAGES_ENV: Record<string, unknown> = {
  ...stdlib,
  ...makeUiBindings(),
  "ui/render-html": (node: UiNode) => renderUiToHtml(node),
};

const readExpression = (repository: string, name: string): unknown =>
  JSON.parse(readFileSync(join(repository, FOLDER, name), "utf8")) as unknown;

export const pagesOf = (
  database: LogicDatabase,
  repository: string = REPOSITORY
) =>
  run(readExpression(repository, "outputs.json") as never, HISTORY_PAGES_ENV, {
    database,
  }) as Effect.Effect<Pages, unknown>;

export const writePages = (pages: Pages, repository: string = REPOSITORY) =>
  Object.entries(pages).map((__p0) => {
    const name = __p0[0];
    const text = __p0[1];
    writeFileSync(join(repository, name), text);
    return name;
  });

const rowText = (row: unknown) => `    ${JSON.stringify(row)}`;

const section = (
  mark: string,
  rows: Readonly<Record<string, readonly unknown[]>>
) =>
  Object.entries(rows)
    .filter((__p0) => {
      const found = __p0[1];
      return found.length > 0;
    })
    .flatMap((__p0) => {
      const question = __p0[0];
      const found = __p0[1];
      return [`${mark} ${question} (${found.length})`, ...found.map(rowText)];
    });

const witnessed = (findings: readonly Finding[]) =>
  findings.map((finding) => [finding.assumption, finding.witness]);

export const reportTextsOf = (
  report: Report
): { readonly checkText: string; readonly writeText: string } => {
  if (!report.ok) {
    return { checkText: report.text, writeText: report.text };
  }
  const hasSuffix = report.text.endsWith(UP_TO_DATE_SUFFIX);
  const writeText = hasSuffix
    ? report.text.slice(0, 0 - UP_TO_DATE_SUFFIX.length)
    : report.text;
  const checkText = hasSuffix
    ? report.text
    : `${writeText}${UP_TO_DATE_SUFFIX}`;
  return { checkText, writeText };
};

export const checkModel = (
  built: Built,
  repository: string = REPOSITORY,
  written?: Pages,
  precomputedPages?: Pages
): Effect.Effect<Report, unknown> =>
  Effect.gen(function* () {
    const checks = (yield* run(
      readExpression(repository, "checks.json") as never,
      stdlib,
      { database: built.database }
    )) as Checks;
    const found = yield* findingsOf(built.database);
    const pages =
      written ??
      precomputedPages ??
      (yield* pagesOf(built.database, repository));
    const outOfDate =
      written === undefined
        ? Object.entries(pages)
            .filter((__p0) => {
              const name = __p0[0];
              const text = __p0[1];
              const file = join(repository, name);
              return !existsSync(file) || readFileSync(file, "utf8") !== text;
            })
            .map((__p0) => {
              const name = __p0[0];
              return name;
            })
        : [];
    const failed = [
      ...built.problems.map((problem) => `✗ ${problem}`),
      ...section("✗", checks.fail),
      ...section(
        "✗",
        Object.fromEntries([
          [
            `New findings: list each in ${RESEARCH}/known.json with a note, or settle it`,
            witnessed(found.fresh),
          ],
          [
            "Listed findings the model no longer finds: remove them from known.json or accepted.json",
            witnessed(found.stale),
          ],
        ])
      ),
      ...outOfDate.map(
        (name) =>
          `✗ ${name} is not what the model writes. Run: bun run history write`
      ),
      ...parseChangelog(pages["CHANGELOG.md"] ?? "")
        .filter((rel) => rel.heading.trim().length === 0)
        .map(() => "✗ CHANGELOG.md contains an empty release heading."),
    ];
    const ok = failed.length === 0;
    const lines = [
      ...failed,
      ...section("•", checks.note),
      ...(built.unsaid.length > 0
        ? [
            `• ${built.unsaid.length} claims quote words the docs no longer hold, so the model leaves them out until someone reads the new words: ${(built.unsaid.slice(0, 8)).join(", ")}${built.unsaid.length > 8 ? ", ..." : ""}`,
          ]
        : []),
      `• ${found.known.length} known findings wait for a decision, ${found.accepted.length} are accepted, ${found.unread.length} commits are not read yet`,
      ok
        ? `✓ The model holds: ${(
            Object.entries(checks.holds).map((__p0) => {
              const what = __p0[0];
              const count = __p0[1];
              return `${String(count)} ${what}`;
            })
          ).join(
            ", "
          )}, from ${built.steps.length} steps.${written === undefined ? " Every page is up to date." : ""}`
        : "The model does not hold.",
    ];
    return { ok, outOfDate, text: lines.join("\n") };
  });
