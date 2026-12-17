import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { decodeHtmlEntities, escapeHtmlText } from "@lionlang/ui/html";
import { renderUiToHtml } from "@lionlang/ui/ssr";
import { verifyUiStylesheet, verifyUiTree } from "@lionlang/ui/verify";
import { Effect, Schema } from "effect";
import { buildInitialFactoryTask } from "../factory-types.ts";
import { openIntentDatabase } from "../intent-db.ts";
import {
  evalLionSync,
  formatDbSnapshot,
  loadFactoryDb,
  queryDb,
  quoteFactExpr,
} from "../lion-runtime.ts";
import { openProjectDatabase, openProjectTasks } from "../project.ts";
import { projectCss, projectTree } from "../project-studio.ts";
import { openProjectTopic } from "../project-topic.ts";

const repo = resolve(import.meta.dirname, "../../../../factory/project.json");
const model: unknown = JSON.parse(
  readFileSync(join(import.meta.dirname, "../lion/project-model.json"), "utf8")
);
const item = [
  "project_item",
  "?kind",
  "?id",
  "?title",
  "?category",
  "?summary",
  "?detail",
];
const definitionAnchors = (card: string) =>
  Array.from(
    card.matchAll(
      /<a [^>]*href="(\/project\/\?kind=definition[^"]+)"[^>]*>([^<]+)<\/a>/gu
    ),
    ([, href, spelling]) =>
      [
        spelling,
        new URL(
          decodeHtmlEntities(href ?? ""),
          "http://localhost"
        ).searchParams.get("item"),
      ] as const
  );

const renderEvidence = async (detail: Record<string, unknown>) => {
  const db = loadFactoryDb([
    "begin",
    ["rel", "project_kind", ["quote", ["any", "any"]]],
    ["rel", "project_link", ["quote", ["any", "any", "any", "any"]]],
    [
      "rel",
      "project_item",
      ["quote", ["any", "any", "any", "any", "any", "any"]],
    ],
    quoteFactExpr(["project_kind", "research", "Research"]),
    quoteFactExpr([
      "project_item",
      "research",
      "sample",
      "Study",
      "observation",
      "Result",
      detail,
    ]),
  ]);
  return renderUiToHtml(
    await projectTree(db, new URLSearchParams({ kind: "research" }))
  );
};

const withProject = async (
  run: (path: string, dir: string) => Promise<void>
) => {
  const dir = mkdtempSync(join(tmpdir(), "lion-project-"));
  try {
    const path = join(dir, "project.json");
    copyFileSync(repo, path);
    await run(path, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

describe("Lion project database", () => {
  it.effect.prop(
    "preserves the numbered methodology, typed links and all six views through snapshot replay",
    { roundTrip: Schema.Boolean },
    ({ roundTrip }) =>
      Effect.promise(() =>
        withProject(async (path, dir) => {
          const original = await openProjectDatabase(path, dir);
          const db = roundTrip
            ? loadFactoryDb(JSON.parse(formatDbSnapshot(original)))
            : original;
          const rows = queryDb(db, item);
          const keys = new Set(rows.map((r) => `${r.kind}:${r.id}`));
          expect(keys.size).toBe(rows.length);
          for (const kind of [
            "goal",
            "research",
            "decision",
            "task",
            "methodology",
            "definition",
          ]) {
            expect(rows.some((r) => r.kind === kind)).toBe(true);
          }
          const index = rows.filter((r) => r.kind === "methodology");
          expect(index.length).toBeGreaterThanOrEqual(106);
          for (const id of [
            "G",
            "G.1",
            "1",
            "2",
            "3",
            "4",
            "5",
            "5.2",
            "6",
            "7",
            "8",
            "9",
            "9.P",
            "U",
            "U.3e",
          ]) {
            expect(keys.has(`methodology:${id}`)).toBe(true);
          }
          const links = queryDb(db, [
            "project_link",
            "?left",
            "?id",
            "?right",
            "?ref",
          ]);
          expect(links.length).toBeGreaterThan(106);
          const auditTerms = links
            .filter(
              (r) =>
                r.left === "research" &&
                r.id === "src_psival_factory_audit" &&
                r.right === "definition"
            )
            .map((r) => r.ref);
          expect(auditTerms).toContain("psival");
          expect(auditTerms).not.toContain("datalog");
          const words = new Map(
            queryDb(db, ["project_word", "?word", "?ref"]).map((r) => [
              r.word,
              r.ref,
            ])
          );
          const covered = new Set(
            links
              .filter((r) => r.right === "definition")
              .map((r) => `${r.left}:${r.id}`)
          );
          for (const r of rows) {
            if (r.kind === "definition") {
              const spelling = String(r.title).trim().toLowerCase();
              expect(words.get(spelling), spelling).toBe(r.id);
              expect(r.detail).toMatchObject({
                fits: expect.stringMatching(/\S/u),
                does_not_fit: expect.stringMatching(/\S/u),
              });
            } else {
              expect(covered.has(`${r.kind}:${r.id}`)).toBe(true);
            }
          }
          for (const edge of links) {
            expect(keys.has(`${edge.left}:${edge.id}`)).toBe(true);
            expect(keys.has(`${edge.right}:${edge.ref}`)).toBe(true);
          }
          expect(queryDb(db, ["ungrounded_finding", "?id"])).toEqual([]);
          expect(queryDb(db, ["gap", "?id"])).toEqual([]);
        })
      ),
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "joins persisted tasks to goals, isolates worker traces and rejects stale and colliding writes",
    { suffix: Schema.Int },
    ({ suffix }) =>
      Effect.promise(() =>
        withProject(async (path, dir) => {
          const initial = readFileSync(path, "utf8");
          const first = openProjectTasks(path, dir);
          const concurrent = openProjectTasks(path, dir);
          const id = `task-${suffix}`;
          const task = buildInitialFactoryTask({
            baseSha: "main",
            branch: null,
            id,
            input: {
              goal: "Find evidence for <test>",
              title: "</script><script>bad()",
            },
            worktreePath: null,
          });
          task.gitDiff = "private worker trace";
          task.autoRunning = true;
          first.commit([task]);
          expect(() => concurrent.commit([])).toThrow("Stale project revision");
          expect(() =>
            first.commit([{ ...task, id: "project-unification" }])
          ).toThrow();
          expect(openProjectTasks(path, dir).tasks).toMatchObject([
            { id, autoRunning: false, gitDiff: task.gitDiff },
          ]);
          expect(readFileSync(path, "utf8")).toBe(initial);
          const db = await openProjectDatabase(path, dir);
          expect(
            queryDb(db, [
              "goal",
              ["quote", id],
              "?statement",
              ["quote", "task"],
            ])
          ).toEqual([{ statement: task.goal }]);
          const html = renderUiToHtml(
            await projectTree(db, new URLSearchParams({ kind: "task", q: id }))
          );
          expect(html).toContain("&lt;script&gt;");
          expect(html).not.toContain("<script>");
          expect(html).not.toContain(task.gitDiff);
          writeFileSync(
            join(dir, "project.journal"),
            JSON.stringify(["retract", "task", ["quote", id], "?_"])
          );
          expect(() => openProjectTasks(path, dir)).toThrow(
            "Invalid project transaction"
          );
        })
      ),
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "intent edits retain unrelated facts and enforce optimistic revision checks",
    { disable: Schema.Boolean },
    ({ disable }) =>
      Effect.promise(() =>
        withProject(async (path, dir) => {
          const before = await openProjectDatabase(path, dir);
          const handle = await openIntentDatabase(path);
          const stale = await openIntentDatabase(path);
          const [active] = await handle.queryIntents([
            "active_intent",
            "?id",
            "?_",
            "?_",
            "?_",
            "?_",
            "?_",
          ]);
          const id = String(active?.id);
          await handle.disableIntent(id);
          handle.saveToFile(path);
          if (!disable) {
            await handle.restoreIntent(id);
            handle.saveToFile(path);
          }
          expect(() => stale.saveToFile(path)).toThrow(
            "Stale project revision"
          );
          const after = await openProjectDatabase(path, dir);
          expect(
            queryDb(after, [
              "register_entry",
              ["quote", `intent:${id}`],
              "?kind",
              "?record",
            ])
          ).toEqual([{ kind: "goal", record: id }]);
          expect(
            queryDb(after, ["register_missing", "?section", "?ref"])
          ).toEqual([]);
          const unaffected = (r: Record<string, unknown>) =>
            r.category !== "intent";
          expect(queryDb(after, item).filter(unaffected)).toEqual(
            queryDb(before, item).filter(unaffected)
          );
          expect(
            queryDb(after, [
              "active_intent",
              ["quote", id],
              "?_",
              "?_",
              "?_",
              "?_",
              "?_",
            ]).length
          ).toBe(disable ? 0 : 1);
        })
      ),
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "renders safe, searchable views for any project kind, including an extension",
    {
      kind: Schema.Literals([
        "goal",
        "research",
        "decision",
        "task",
        "methodology",
        "definition",
        "extension",
      ]),
      compact: Schema.Boolean,
    },
    ({ kind, compact }) =>
      Effect.promise(() =>
        withProject(async (path, dir) => {
          const db = await openProjectDatabase(path, dir);
          evalLionSync(
            [
              "begin",
              quoteFactExpr(["project_kind", "extension", "Extensions"]),
              quoteFactExpr([
                "project_item",
                "extension",
                "ext-1",
                "A new kind",
                "extra",
                "A new summary",
                "Extra text",
              ]),
            ],
            { database: db }
          );
          const params = new URLSearchParams({
            kind,
            layout: compact ? "compact" : "",
            sort: compact ? "title" : "",
          });
          const tree = await projectTree(db, params);
          const report = await verifyUiTree(tree);
          expect(report.violations).toEqual([]);
          expect(report.hardPassed).toBe(true);
          const html = renderUiToHtml(tree);
          expect(html).toContain(`data-ux-action="item:${kind}:`);
          expect(html).toContain('data-ux-action="kind:extension"');
          params.set("q", "no matching project item qzx");
          expect(renderUiToHtml(await projectTree(db, params))).toContain(
            "No matching records"
          );
          const styles = await verifyUiStylesheet(projectCss);
          expect(styles.violations).toEqual([]);
          expect(styles.rulesChecked).toBeGreaterThan(0);
        })
      ),
    { arbitrary: { runs: 5 } }
  );

  it.prop(
    "proves fresh commits refine an atomic update and exposes a stale overwrite without the guard",
    { stale: Schema.Boolean },
    ({ stale }) => {
      const proof = evalLionSync(model);
      expect(proof).toMatchObject({
        induction: true,
        bounded: true,
        progress: true,
        simulation: true,
        size: true,
        stale: null,
        counterexample: {
          proved: false,
          depth: 3,
          trace: [
            { phase: 0, stale: 0 },
            { phase: 1, stale: 0 },
            { phase: 1, stale: 1 },
            { phase: 2, stale: 1 },
          ],
        },
      });
      if (!Array.isArray(model)) {
        throw new Error("Missing project model");
      }
      expect(
        evalLionSync([
          "let",
          model[1],
          ["step", stale ? 2 : 1, ["quote", "commit"]],
        ])
      ).toBe(stale ? null : 3);
    },
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "research steps apply once, retain decisions, and reject missing or changed history",
    { reasoning: Schema.Boolean, suffix: Schema.Int },
    ({ reasoning, suffix }) =>
      Effect.promise(() =>
        withProject(async (path, dir) => {
          const topic = reasoning ? "datahike-integration" : "research/scale";
          // An isolated fresh topic starts with the project schema and no import receipts.
          const input = JSON.parse(readFileSync(path, "utf8")) as unknown[];
          const program = input.filter(
            (form) =>
              !(
                Array.isArray(form) &&
                form[0] === "fact" &&
                form[1] === "project_step"
              )
          );
          writeFileSync(path, JSON.stringify(program));
          mkdirSync(join(dir, "steps"));
          const file = "01-import.json";
          const output = join(dir, "steps", file);
          const id = `import-${suffix}`;
          const source = reasoning
            ? quoteFactExpr(["source", id, "read", "sample"])
            : quoteFactExpr([
                "source",
                id,
                "https://example.invalid",
                "Source",
                "Example",
                "primary",
                2026,
              ]);
          writeFileSync(output, JSON.stringify(["begin", source]));
          const before = await openProjectDatabase(path, dir);
          const stale = openProjectTopic(path, topic);
          openProjectTopic(path, topic).apply(dir, [file]);
          const after = readFileSync(path, "utf8");
          const db = await openProjectDatabase(path, dir);
          expect(
            queryDb(db, ["research", "?type", ["quote", id], "?_", "?_", "?_"])
              .length
          ).toBe(1);
          const decisions = ["decision", "?id", "?area", "?record"];
          expect(queryDb(db, decisions)).toEqual(queryDb(before, decisions));
          expect(() => stale.apply(dir, [file])).toThrow(
            "Stale project revision"
          );
          const reload = openProjectTopic(path, topic);
          writeFileSync(
            join(dir, "steps", "02-invalid.json"),
            JSON.stringify(quoteFactExpr(["source", "broken"]))
          );
          expect(() => reload.apply(dir, [file, "02-invalid.json"])).toThrow();
          expect(readFileSync(path, "utf8") === after).toBe(true);
          reload.apply(dir, [file]);
          expect(() => reload.apply(dir, [])).toThrow("Missing recorded step");
          writeFileSync(output, '["begin"]');
          expect(() => reload.apply(dir, [file])).toThrow("Already applied");
          expect(readFileSync(path, "utf8") === after).toBe(true);
        })
      ),
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "links names by meaning and keeps incidental metadata out of the definition list",
    { upper: Schema.Boolean },
    ({ upper }) =>
      Effect.promise(async () => {
        const db = await openProjectDatabase(repo);
        const words = queryDb(db, ["project_word", "?word", "?ref"]);
        const names = words.filter((r) => r.ref);
        const ordinary = words.filter((r) => !r.ref).map((r) => r.word);
        const cases = [
          ["Bun", "bun", "cli"],
          ["Vitest", "vitest", "cli"],
          ["PSIVal", "psival", "datalog"],
          ["WFS", "wfs", "datalog"],
          ["SQLite", "sqlite", "database"],
          ["GitHub", "github", "git"],
          ["JSONL", "jsonl", "json"],
          ["JavaScript", "javascript", "typescript"],
          ["Negative control", "negative-control", "counterexample"],
          ["Functional core", "core", "module"],
        ] as const;
        evalLionSync(
          [
            "begin",
            quoteFactExpr([
              "goal",
              "supporting-words",
              ["PSIVal", ...ordinary].join(" | "),
              "independent",
            ]),
            ...names.map(({ word }, i) =>
              quoteFactExpr([
                "goal",
                `spelling-${i}`,
                upper ? String(word).toUpperCase() : word,
                "independent",
              ])
            ),
            ...cases.map(([name, id]) =>
              quoteFactExpr([
                "goal",
                id,
                upper ? name.toUpperCase() : name,
                "independent",
              ])
            ),
          ],
          { database: db }
        );
        const links = queryDb(db, [
          "project_link",
          "?kind",
          "?id",
          ["quote", "definition"],
          "?ref",
        ]);
        const resolved = links.filter(
          (r) => r.kind === "goal" && String(r.id).startsWith("spelling-")
        );
        const owners = new Map(resolved.map((r) => [r.id, r.ref]));
        expect(resolved.length).toBe(names.length);
        for (const [index, entry] of names.entries()) {
          expect(owners.get(`spelling-${index}`), String(entry.word)).toBe(
            entry.ref
          );
        }
        expect(
          links
            .filter((r) => r.kind === "goal" && r.id === "supporting-words")
            .map((r) => r.ref)
        ).toEqual(["psival"]);
        for (const [, id, wrong] of cases) {
          const refs = links
            .filter((r) => r.kind === "goal" && r.id === id)
            .map((r) => r.ref);
          expect(refs, id).not.toContain(wrong);
          expect(refs, id).toEqual([id]);
        }
        const audit = links
          .filter(
            (r) => r.kind === "research" && r.id === "src_psival_factory_audit"
          )
          .map((r) => r.ref);
        expect(audit).toContain("psival");
        for (const id of [
          "typescript",
          "anchor",
          "test",
          "module",
          "datalog",
        ]) {
          expect(audit).not.toContain(id);
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "rejects unreviewed aliases, changes of meaning and ungrounded definition edges atomically",
    { suffix: Schema.Int },
    ({ suffix }) =>
      Effect.promise(async () => {
        const db = await openProjectDatabase(repo);
        const name = `unrelated${Math.abs(suffix)}`;
        const id = `new-${suffix}`;
        const definition = [
          "definition",
          id,
          name,
          "A new project tool.",
          null,
        ];
        const example = ["definition_example", id, "A new tool", "A file"];
        const other = `unknown${Math.abs(suffix)}`;
        for (const rows of [
          [definition, example, ["project_vocabulary", id, [name, other]]],
          [definition, example, ["project_vocabulary", id, [other]]],
          [["project_word", other, "datalog"]],
          [
            [
              "project_link",
              "research",
              "src_psival_factory_audit",
              "definition",
              "datalog",
            ],
          ],
        ]) {
          expect(() =>
            evalLionSync(["begin", ...rows.map(quoteFactExpr)], {
              database: db,
            })
          ).toThrow();
        }
        expect(() =>
          evalLionSync(
            quoteFactExpr(["goal", id, "Test isHoleMarkerText", "independent"]),
            { database: db }
          )
        ).toThrow("isholemarkertext");
        expect(
          queryDb(db, ["definition", ["quote", id], "?_", "?_", "?_"])
        ).toEqual([]);
        expect(queryDb(db, ["project_word", ["quote", other], "?_"])).toEqual(
          []
        );
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "rejects unknown objects in each collection and reports every missing term before publication",
    {
      suffix: Schema.Int,
      bad: Schema.Literals(["", "  ", "ToDo", "a saved test"]),
    },
    ({ suffix, bad }) =>
      Effect.promise(() =>
        withProject(async (path, dir) => {
          const db = await openProjectDatabase(path, dir);
          const id = `entry-${suffix}`;
          const term = `newobject${Math.abs(suffix)}`;
          const summary = `Test ${term} and Ωmegawidget`;
          const proposed = [
            ["goal", id, summary, "independent"],
            ["task", id, { title: "Test", goal: summary, status: "open" }],
            [
              "methodology",
              id,
              "src_lion_engineering_methodology",
              summary,
              { kind: "principle" },
            ],
            [
              "source",
              id,
              "https://example.invalid",
              summary,
              "Example",
              "primary",
              2026,
            ],
            [
              "decision",
              id,
              "project",
              {
                title: "Test",
                chosen: "Use the test",
                goal: "Test",
                research_refs: [],
                options: [{ summary }],
              },
            ],
          ];
          for (const row of proposed) {
            expect(() =>
              evalLionSync(quoteFactExpr(row), { database: db })
            ).toThrow(new RegExp(`${term}.*ωmegawidget`, "u"));
          }
          const define = [
            "definition",
            id,
            term,
            "A stored verification test.",
            null,
          ];
          const example = ["definition_example", id, "A saved test", bad];
          for (const invalid of [
            [define],
            [define, example],
            [["project_link", "goal", id, "definition", id]],
          ]) {
            expect(() =>
              evalLionSync(["begin", ...invalid.map(quoteFactExpr)], {
                database: db,
              })
            ).toThrow();
          }
          expect(
            queryDb(db, [
              "project_item",
              "?kind",
              ["quote", id],
              "?_",
              "?_",
              "?_",
              "?_",
            ])
          ).toEqual([]);
          evalLionSync(
            [
              "begin",
              quoteFactExpr(define),
              quoteFactExpr([
                "definition_example",
                id,
                "A saved test",
                "An unsaved test",
              ]),
              quoteFactExpr(["project_vocabulary", id, [term]]),
              quoteFactExpr(["goal", id, `Test ${term}`, "independent"]),
            ],
            { database: db }
          );
          expect(
            queryDb(db, [
              "project_link",
              ["quote", "goal"],
              ["quote", id],
              ["quote", "definition"],
              ["quote", id],
            ])
          ).toHaveLength(1);
          expect(() =>
            evalLionSync(
              [
                "retract",
                "definition",
                ["quote", id],
                ["quote", term],
                ["quote", "A stored verification test."],
                null,
              ],
              { database: db }
            )
          ).toThrow();
          expect(() =>
            evalLionSync(
              quoteFactExpr(["goal", `empty-${id}`, "Do it", "independent"]),
              { database: db }
            )
          ).toThrow("no defined object");
          expect(() =>
            evalLionSync(
              quoteFactExpr(["goal", `context-${id}`, "Fix it", "independent"]),
              { database: db }
            )
          ).toThrow("name the object");
        })
      ),
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "keeps rejected task, guardrail and research text out of memory and both project files",
    { suffix: Schema.Int },
    ({ suffix }) =>
      Effect.promise(() =>
        withProject(async (path, dir) => {
          const before = readFileSync(path, "utf8");
          const id = `entry-${suffix}`;
          const goal = "Verify UnlistedWidget and UnregisteredName";
          const missing = /unlistedwidget.*unregisteredname/u;
          const tasks = openProjectTasks(path, dir);
          const task = buildInitialFactoryTask({
            id,
            input: { title: "Test", goal },
            baseSha: "main",
            branch: null,
            worktreePath: null,
          });
          expect(() => tasks.commit([task])).toThrow(missing);
          expect(existsSync(join(dir, "project.journal"))).toBe(false);
          const intent = await openIntentDatabase(path);
          const now = new Date().toISOString();
          await expect(
            intent.recordIntent(
              {
                cwd: "lion",
                gitBranch: "main",
                sessionId: id,
                sourcePath: "test",
                sourceTool: "factory",
                startedAt: now,
              },
              {
                excerpt: goal,
                locator: id,
                polarity: "must",
                recordedAt: now,
                revision: 1,
                scope: "factory",
                sessionId: id,
                sourceFile: "test",
                sourceKind: "user_explicit",
                statement: goal,
                tags: [],
                topic: id,
              }
            )
          ).rejects.toThrow(missing);
          expect(
            await intent.queryIntents([
              "intent_record",
              "?_",
              ["quote", id],
              "?_",
              "?_",
              "?_",
              "?_",
              "?_",
              "?_",
              "?_",
              "?_",
            ])
          ).toEqual([]);
          mkdirSync(join(dir, "steps"));
          const file = "invalid.json";
          writeFileSync(
            join(dir, "steps", file),
            JSON.stringify(
              quoteFactExpr([
                "source",
                id,
                "https://example.invalid",
                goal,
                "Example",
                "primary",
                2026,
              ])
            )
          );
          expect(() =>
            openProjectTopic(path, "new-topic").apply(dir, [file])
          ).toThrow(missing);
          expect(readFileSync(path, "utf8") === before).toBe(true);
        })
      ),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "groups each trade-off with its own list of mitigation techniques",
    {
      id: Schema.Literals([
        "DEC-AUDIT-CORE-001",
        "DEC-PROTOCOL-001",
        "DEC-PROJECT-002",
      ]),
    },
    ({ id }) =>
      Effect.promise(async () => {
        const db = await openProjectDatabase(repo);
        const [row] = queryDb(db, ["decision", ["quote", id], "?_", "?record"]);
        const { mitigations } = Schema.decodeUnknownSync(
          Schema.Struct({
            mitigations: Schema.Array(
              Schema.Struct({
                tradeoff: Schema.String,
                techniques: Schema.Array(Schema.String),
              })
            ),
          })
        )(row?.record);
        const html = renderUiToHtml(
          await projectTree(
            db,
            new URLSearchParams({
              kind: "decision",
              item: `decision:${id}`,
            })
          )
        );
        const sections = html
          .split(/<div class="lion-ui-stack gap-md mitigation"[^>]*>/gu)
          .slice(1);
        expect(sections.length).toBeGreaterThan(0);
        expect(sections).toHaveLength(mitigations.length);
        for (const [index, { tradeoff, techniques }] of mitigations.entries()) {
          const list = sections[index]?.split("</ul>")[0] ?? "";
          const intro = list.split("<ul")[0] ?? "";
          expect(intro.replaceAll(/<[^>]+>/gu, "")).toBe(
            `Trade-off${escapeHtmlText(tradeoff)}`
          );
          const items = list.split(/<li\b[^>]*>/gu).slice(1);
          expect(items).toHaveLength(techniques.length);
          for (const [position, technique] of techniques.entries()) {
            expect(items[position]?.replaceAll(/<[^>]+>/gu, "")).toBe(
              escapeHtmlText(technique)
            );
          }
        }
        expect(sections.join("")).toContain('href="/project/?kind=definition');
        expect(html).not.toContain('{"tradeoff"');
      }),
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "presents nested research evidence as labeled values without JSON syntax",
    { suffix: Schema.Int },
    ({ suffix }) =>
      Effect.promise(async () => {
        const evidence = `Run <${suffix}>`;
        const html = await renderEvidence({
          evidence: { test_case: [evidence] },
        });
        expect(html).toContain(`test case — ${escapeHtmlText(evidence)}`);
        expect(html).not.toContain('{"test_case"');
      }),
    { arbitrary: { runs: 5 } }
  );

  it.effect.prop(
    "links web addresses in prose without swallowing punctuation or turning non-web text into links",
    {
      suffix: Schema.Int,
      protocol: Schema.Literals(["https", "http", "HTTPS"]),
    },
    ({ suffix, protocol }) =>
      Effect.promise(async () => {
        const link = `${protocol}://example.org/paper_(${suffix})?a=1&b=2#results`;
        const text = `Read (${link}), then https://example.com/guide. File packages/test.ts <script> https://. javascript:alert(1) data:text/plain,x //host/path`;
        const html = await renderEvidence({ excerpt: text });
        const value =
          html.match(
            /<p [^>]*class="[^"]*\bvalue"[^>]*>([\s\S]*?)<\/p>/u
          )?.[1] ?? "";
        expect(decodeHtmlEntities(value.replaceAll(/<[^>]+>/gu, ""))).toBe(
          text
        );
        expect(value).not.toContain("<script>");
        const urls = Array.from(
          value.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/gu),
          ([, href, caption]) => [
            decodeHtmlEntities(href ?? ""),
            decodeHtmlEntities(caption ?? ""),
          ]
        );
        expect(urls).toEqual([
          [new URL(link).href, link],
          ["https://example.com/guide", "https://example.com/guide"],
        ]);
      }),
    { arbitrary: { runs: 8 } }
  );

  it.effect.prop(
    "links exact source spellings and preserves punctuation, repeated words and multiword definitions",
    { upper: Schema.Boolean, suffix: Schema.Int },
    ({ upper, suffix }) =>
      Effect.promise(async () => {
        const db = await openProjectDatabase(repo);
        const word = upper ? "PSIVAL" : "PSIVal";
        const label = `Widget${Math.abs(suffix)}`;
        const key = `widget & #${suffix}`;
        const address = `${upper ? "https" : "http"}://example.org/bun/typescript.ts?id=${suffix}&page=2#details`;
        const text = `“${word}” &  ${word} — Negative control, tests! 🐾 <${label}>.`;
        evalLionSync(
          [
            "begin",
            quoteFactExpr([
              "definition",
              key,
              label,
              "A distinct item in a project.",
              null,
            ]),
            quoteFactExpr([
              "definition_example",
              key,
              "A sample item.",
              "No item.",
            ]),
            quoteFactExpr(["project_vocabulary", key, [label.toLowerCase()]]),
            quoteFactExpr([
              "source",
              "inline-test",
              address,
              text,
              "Lion",
              "primary",
              2026,
            ]),
          ],
          { database: db }
        );
        const html = renderUiToHtml(
          await projectTree(
            db,
            new URLSearchParams({
              kind: "research",
              item: "research:inline-test",
            })
          )
        );
        const card =
          html.split('class="lion-ui-stack gap-md detail"').at(-1) ?? "";
        const heading = card.match(/<h2[^>]*>([\s\S]*?)<\/h2>/u)?.[1] ?? "";
        expect(decodeHtmlEntities(heading.replaceAll(/<[^>]*>/gu, ""))).toBe(
          text
        );
        const external =
          card.match(/<a [^>]*href="https?:\/\/[^"]+"[^>]*>[^<]+<\/a>/u)?.[0] ??
          "";
        expect(external).toContain(`href="${escapeHtmlText(address)}"`);
        expect(external).toContain(`>${escapeHtmlText(address)}</a>`);
        expect(external).toContain('target="_blank"');
        expect(external).toContain('rel="noopener noreferrer"');
        const anchors = definitionAnchors(card);
        expect(anchors).toEqual([
          [word, "definition:psival"],
          [word, "definition:psival"],
          ["Negative control", "definition:negative-control"],
          ["tests", "definition:test"],
          [label, `definition:${key}`],
        ]);
        expect(card).not.toContain(">Definitions<");
        expect(
          html.split('class="lion-ui-stack gap-md detail"')[0]
        ).not.toContain("definition-link");
        const definition = await projectTree(
          db,
          new URLSearchParams({
            kind: "definition",
            item: "definition:psival",
            q: word,
          })
        );
        const references = definitionAnchors(renderUiToHtml(definition));
        expect(references).toContainEqual([
          "benchmark",
          "definition:benchmark",
        ]);
        expect(references).toContainEqual([
          "software agent",
          "definition:agent",
        ]);
        expect(references.some(([, ref]) => ref === "definition:psival")).toBe(
          false
        );
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "makes every definition linked to a methodology or decision reachable from its wording",
    {
      id: Schema.Literals([
        "9.P",
        "4",
        "DEC-PROJECT-002",
        "DEC-PROTOCOL-001",
        "DEC-AUDIT-CORE-001",
      ]),
    },
    ({ id }) =>
      Effect.promise(async () => {
        const db = await openProjectDatabase(repo);
        const kind = id.startsWith("DEC-") ? "decision" : "methodology";
        const targets = queryDb(db, [
          "project_link",
          ["quote", kind],
          ["quote", id],
          ["quote", "definition"],
          "?ref",
        ]);
        expect(targets.length).toBeGreaterThan(0);
        const html = renderUiToHtml(
          await projectTree(
            db,
            new URLSearchParams({ kind, item: `${kind}:${id}` })
          )
        );
        expect(
          new Set(definitionAnchors(html).map(([, target]) => target))
        ).toEqual(new Set(targets.map((row) => `definition:${row.ref}`)));
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "shows named definition links, contrasting examples and the return link",
    { term: Schema.Literals(["vacuity", "proof", "premise"]) },
    ({ term }) =>
      Effect.promise(() =>
        withProject(async (path, dir) => {
          const db = await openProjectDatabase(path, dir);
          const view = async (kind: string, id: string) =>
            renderUiToHtml(
              await projectTree(
                db,
                new URLSearchParams({ kind, item: `${kind}:${id}` })
              )
            );
          const card =
            (await view("methodology", "5.2"))
              .split('data-ui-kind="heading"')
              .at(-1) ?? "";
          expect(card).toContain(
            `href="/project/?kind=definition&amp;item=definition%3A${term}"`
          );
          expect(card).not.toContain(">Definitions<");
          const definition = await view("definition", term);
          expect(definition).toContain("Fits");
          expect(definition).toContain("Does not fit");
          expect(definition).toContain("jump:methodology:5.2");
        })
      ),
    { arbitrary: { runs: 3 } }
  );
});
