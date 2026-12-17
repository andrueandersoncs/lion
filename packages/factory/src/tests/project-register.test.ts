import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { renderUiToHtml } from "@lionlang/ui/ssr";
import { Effect, Schema } from "effect";
import {
  copyDb,
  evalLionSync,
  loadFactoryDb,
  queryDb,
  quoteFactExpr,
  quoteFactTuple,
  snapshotDb,
} from "../lion-runtime.ts";
import { openProjectDatabase } from "../project.ts";
import { projectTree } from "../project-studio.ts";

const path = resolve(import.meta.dirname, "../../../../factory/project.json");
const checkpoint = openProjectDatabase(path);
const cells = ["assessment_cell", "?cell", "?principle", "?question"];
const controls = ["specification_check", "?id", "?witness", "?failure"];

// Compare values independently of object key order. Preserve every array's order.
const digest = (value: unknown) =>
  createHash("sha256")
    .update(
      JSON.stringify(value, (_key, v: unknown) =>
        v && typeof v === "object" && !Array.isArray(v)
          ? Object.fromEntries(
              Object.entries(v).sort(
                ([a], [b]) => Number(a > b) - Number(a < b)
              )
            )
          : v
      )
    )
    .digest("hex");

describe("Project specification in the Lion checkpoint", () => {
  it.effect.prop(
    "recovers the ordered register and blank matrix and detects a substituted historical value",
    { seed: Schema.Int, replay: Schema.Boolean },
    ({ seed, replay }) =>
      Effect.promise(async () => {
        const db = replay
          ? loadFactoryDb(snapshotDb(await checkpoint))
          : await checkpoint;
        const [metadata] = queryDb(db, ["register_metadata", "?meta"]);
        const review = queryDb(
          db,
          [
            "register_review",
            "?position",
            "?id",
            "?name",
            "?description",
            "?ids",
          ],
          { order: "position" }
        );
        const ids = review.flatMap((r) => r.ids as string[]);
        const sections = review
          .map(({ id, name, description, ids: members }) => ({
            id,
            name,
            description,
            count: (members as string[]).length,
          }))
          .sort((a, b) => String(a.id).localeCompare(String(b.id)));
        const rows = queryDb(db, [
          "register_record",
          "?section",
          "?id",
          "?value",
        ]);
        const byId = new Map(rows.map(({ id, value }) => [id, value]));
        expect(rows).toHaveLength(ids.length);
        expect(byId.size).toBe(ids.length);
        const records = ids.map((id) => byId.get(id));
        const original = { meta: metadata?.meta, sections, records };
        // Independently parsed 2026-12-13 JSON and CSV, never the current project view.
        const expected =
          "6ed2f8bd5ba35aaf0c4a16c8a9ee9fb5aedf8d589b9a8f19f1ed7d6e64f1615b";
        expect(digest(original)).toBe(expected);
        records[Math.abs(seed) % ids.length] = null;
        expect(digest(original)).not.toBe(expected);
        const matrix = queryDb(db, ["register_matrix", "?id", "?row"]);
        const byCell = new Map(matrix.map(({ id, row }) => [id, row]));
        const columns = queryDb(db, ["register_column", "?position", "?name"], {
          order: "position",
        });
        const sheet = [
          columns.map((column) => column.name),
          ...ids.filter((id) => byCell.has(id)).map((id) => byCell.get(id)),
        ];
        expect(matrix).toHaveLength(540);
        expect(digest(sheet)).toBe(
          "775f138e606539d5948d27b393ed797e402b9dfccd5b018944c64931a7f22a59"
        );
        const exports = queryDb(db, [
          "register_export",
          "?format",
          "?file",
          "?hash",
          "?layout",
        ]);
        expect(exports).toHaveLength(4);
        const layouts = new Map(exports.map((r) => [r.format, r.layout]));
        // Numeric-looking object keys move 15 and 17 ahead of the padded IDs.
        const groups = (sections: string[]) =>
          sections.map((section) => expect.objectContaining({ section }));
        expect(layouts.get("html")).toMatchObject({
          highlights: groups(["01", "03", "04", "15"]),
          groups: groups(["08", "01", "09", "17"]),
        });
        expect(layouts.get("md")).toMatchObject({
          exampleCell: "5.2×9.4",
          linkedSections: ["17", "18", "19", "20", "21", "22"],
          direction: expect.stringContaining("C21"),
          choices: expect.stringContaining("S05.R1"),
        });
      }),
    { arbitrary: { runs: 2 } }
  );
  it.effect.prop(
    "joins the historical and current meanings and rejects changes to the reviewed links",
    { seed: Schema.Int },
    ({ seed }) =>
      Effect.promise(async () => {
        const database = loadFactoryDb(snapshotDb(await checkpoint));
        const historical = [
          "register_edge",
          "8.5",
          "projectLinks",
          "definition:human",
        ];
        const current = [
          "project_link",
          "methodology",
          "8.5",
          "definition",
          "intervention",
        ];
        expect(
          queryDb(database, [
            "and",
            quoteFactTuple(historical),
            quoteFactTuple(current),
            ["register_meaning", ["quote", "projectLinks"], "?meaning"],
            [
              "not",
              quoteFactTuple([
                "project_link",
                "methodology",
                "8.5",
                "definition",
                "human",
              ]),
            ],
          ])
        ).toEqual([
          { meaning: "Directed relations queried from the project snapshot." },
        ]);
        const lists = queryDb(database, [
          "and",
          ["register_sequences", "?id", "?lists"],
          ["when", ["obj/has?", "?lists", ["quote", "projectLinks"]]],
          ["when", ["not", ["obj/has?", "?lists", ["quote", "refs"]]]],
        ]);
        const picked = lists[Math.abs(seed) % lists.length];
        if (!picked) {
          throw new Error("No historical links to test");
        }
        const tuple = quoteFactTuple([
          "register_sequences",
          picked.id,
          picked.lists,
        ]);
        expect(() => evalLionSync(["retract", ...tuple], { database })).toThrow(
          "register_fragment"
        );
        expect(
          queryDb(database, [
            "register_sequences",
            ["quote", picked.id],
            "?lists",
          ])
        ).toEqual([{ lists: picked.lists }]);
        expect(() =>
          evalLionSync(
            quoteFactExpr([
              "register_edge",
              "8.5",
              "projectLinks",
              "definition:intervention",
            ]),
            { database }
          )
        ).toThrow();
      }),
    { arbitrary: { runs: 2 } }
  );
  it.effect.prop(
    "joins original instructions, independent checks and the recorded decision in one database",
    {
      choice: Schema.Literals([
        "S04.R1",
        "S05.R1",
        "S14.A1",
        "S14.A2",
        "S16.A1",
      ]),
      replay: Schema.Boolean,
    },
    ({ choice, replay }) =>
      Effect.promise(async () => {
        const db = replay
          ? loadFactoryDb(snapshotDb(await checkpoint))
          : await checkpoint;
        const target = {
          "S04.R1": "C06",
          "S05.R1": "C12",
          "S14.A1": "C19",
          "S14.A2": "C21",
          "S16.A1": "C23",
        }[choice];
        const rows = queryDb(db, [
          "and",
          [
            "specification",
            ["quote", choice],
            "?_",
            "?_",
            "?_",
            "?statement",
            "?_",
            "?_",
          ],
          ["register_link", ["quote", choice], ["quote", "traces_to"], "?id"],
          ["specification_check", "?id", "?pass", "?fail"],
          [
            "project_item",
            ["quote", "specification"],
            "?id",
            "?title",
            "?_",
            "?_",
            "?_",
          ],
        ]);
        expect(rows).toContainEqual(
          expect.objectContaining({
            id: target,
            pass: expect.any(String),
            fail: expect.any(String),
          })
        );
        const decisions = queryDb(db, [
          "and",
          [
            "specification",
            "?source",
            "?_",
            "?_",
            "?_",
            "?statement",
            "?_",
            "?_",
          ],
          ["register_link", "?source", ["quote", "traces_to"], "?requirement"],
          ["specification_check", "?requirement", "?witness", "?failure"],
          ["register_link", "?decision", ["quote", "references"], "?source"],
          ["decision", "?decision", "?area", "?_"],
          ["goal", "?decision", "?goal", ["quote", "decision"]],
        ]);
        expect(decisions).toContainEqual(
          expect.objectContaining({
            source: "S04.R1",
            requirement: "C06",
            decision: "DEC-PROJECT-001",
            area: "project",
          })
        );
        expect(decisions).toContainEqual(
          expect.objectContaining({
            source: "S16.A1",
            requirement: "C23",
            decision: "DEC-PROJECT-005",
          })
        );
        expect(queryDb(db, ["register_missing", "?section", "?ref"])).toEqual(
          []
        );
        const tests = queryDb(db, controls);
        expect(tests.length).toBeGreaterThanOrEqual(152);
        expect(
          tests.every((t) => t.witness && t.failure && t.witness !== t.failure)
        ).toBe(true);
        const html = renderUiToHtml(
          await projectTree(
            db,
            new URLSearchParams({
              kind: "specification",
              item: `specification:${target}`,
            })
          )
        );
        expect(html).toContain(`jump:specification:${choice}`);
        expect(html).toContain(`jump:check:TEST/${target}`);
      }),
    { arbitrary: { runs: 3 } }
  );
  it.effect.prop(
    "preserves every independent pair and keeps open questions distinct from answers",
    {
      seed: Schema.Int,
    },
    ({ seed }) =>
      Effect.promise(async () => {
        const db = loadFactoryDb(snapshotDb(await checkpoint));
        const expected = [6, 7, 6, 10, 8, 10, 6, 7].flatMap((n, i) =>
          Array.from(
            { length: n },
            (_, j) => `${String(i + 1)}.${String(j + 1)}`
          )
        );
        const all = expected.flatMap((p) =>
          Array.from({ length: 9 }, (_, n) => `${p}×9.${String(n + 1)}`)
        );
        const cell = all[Math.abs(seed) % all.length];
        if (!cell) {
          throw new Error("Missing principle or question");
        }
        const selected = queryDb(db, cells);
        expect(new Set(selected.map((x) => x.cell))).toEqual(new Set(all));
        expect(selected.length).toBe(540);
        const answer = quoteFactExpr([
          "assessment_answer",
          cell,
          "Review the proof.",
          "modelchecking",
        ]);
        // Future answers may already exist. Open just the chosen cell in this copy.
        const answered = queryDb(db, [
          "assessment_answer",
          "?cell",
          "?text",
          "?source",
        ]);
        const prior = answered.find((r) => r.cell === cell);
        if (prior) {
          evalLionSync(
            [
              "retract",
              "assessment_answer",
              ["quote", cell],
              ["quote", prior.text],
              ["quote", prior.source],
            ],
            { database: db }
          );
        }
        const remaining = new Set(answered.map((r) => r.cell));
        remaining.delete(cell);
        const open = all.filter((id) => !remaining.has(id));
        const unanswered = (targetDb: typeof db) =>
          queryDb(targetDb, ["unanswered_cell", "?id"]).map((r) =>
            String(r.id)
          );
        const before = unanswered(db);
        expect(new Set(before)).toEqual(new Set(open));
        const assumedDb = copyDb(db);
        evalLionSync(answer, { database: assumedDb });
        const next = unanswered(assumedDb);
        expect(new Set(next)).toEqual(new Set(open.filter((x) => x !== cell)));
        expect(unanswered(db)).toEqual(before);
        expect(() =>
          evalLionSync(
            quoteFactExpr([
              "assessment_answer",
              cell,
              "Review the proof.",
              `missing-${seed}`,
            ]),
            { database: db }
          )
        ).toThrow();
        expect(() =>
          evalLionSync(
            quoteFactExpr([
              "assessment_answer",
              cell,
              `UnknownNewTerm${Math.abs(seed)}`,
              "modelchecking",
            ]),
            { database: db }
          )
        ).toThrow(`unknownnewterm${Math.abs(seed)}`);
        expect(() =>
          evalLionSync(
            quoteFactExpr([
              "assessment_answer",
              `missing-${seed}`,
              "Review the proof.",
              "modelchecking",
            ]),
            { database: db }
          )
        ).toThrow();
        expect(() =>
          evalLionSync(
            quoteFactExpr([
              "register_link",
              "C19",
              "references",
              `missing-${seed}`,
            ]),
            { database: db }
          )
        ).toThrow();
        expect(
          queryDb(db, ["assessment_answer", ["quote", cell], "?_", "?_"])
        ).toEqual([]);
      }),
    { arbitrary: { runs: 2 } }
  );
});
