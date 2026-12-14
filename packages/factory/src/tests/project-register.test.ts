import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { evalLionSync, loadDatabase, query, snapshot } from "@lionlang/core";
import { renderUiToHtml } from "@lionlang/ui/ssr";
import { Effect, Schema } from "effect";
import { quoteFactTuple } from "../ofs-loader.ts";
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
          ? await loadDatabase(snapshot(await checkpoint))
          : await checkpoint;
        const [metadata] = await query(db, ["register_metadata", "?meta"]);
        const review = await query(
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
        const rows = await query(db, [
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
        const matrix = await query(db, ["register_matrix", "?id", "?row"]);
        const byCell = new Map(matrix.map(({ id, row }) => [id, row]));
        const columns = await query(
          db,
          ["register_column", "?position", "?name"],
          { order: "position" }
        );
        const sheet = [
          columns.map((column) => column.name),
          ...ids.filter((id) => byCell.has(id)).map((id) => byCell.get(id)),
        ];
        expect(matrix).toHaveLength(540);
        expect(digest(sheet)).toBe(
          "775f138e606539d5948d27b393ed797e402b9dfccd5b018944c64931a7f22a59"
        );
        const exports = await query(db, [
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
        const database = await loadDatabase(snapshot(await checkpoint));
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
          await query(database, [
            "and",
            quoteFactTuple(historical),
            quoteFactTuple(current),
            ["register_meaning", "projectLinks", "?meaning"],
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
        const lists = await query(database, [
          "and",
          ["register_sequences", "?id", "?lists"],
          ["object/has?", "?lists", ["quote", "projectLinks"]],
          ["not", ["object/has?", "?lists", ["quote", "refs"]]],
        ]);
        const picked = lists[Math.abs(seed) % lists.length];
        if (!picked) {
          throw new Error("No historical links to test");
        }
        const tuple = quoteFactTuple([
          "register_sequences",
          picked.id,
          ["quote", picked.lists],
        ]);
        expect(() => evalLionSync(["retract", tuple], { database })).toThrow(
          "register_fragment"
        );
        expect(
          await query(database, [
            "register_sequences",
            ["quote", picked.id],
            "?lists",
          ])
        ).toEqual([{ lists: picked.lists }]);
        expect(() =>
          evalLionSync(
            [
              "fact",
              quoteFactTuple([
                "register_edge",
                "8.5",
                "projectLinks",
                "definition:intervention",
              ]),
            ],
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
          ? await loadDatabase(snapshot(await checkpoint))
          : await checkpoint;
        const target = {
          "S04.R1": "C06",
          "S05.R1": "C12",
          "S14.A1": "C19",
          "S14.A2": "C21",
          "S16.A1": "C23",
        }[choice];
        const rows = await query(db, [
          "and",
          ["specification", choice, "?_", "?_", "?_", "?statement", "?_", "?_"],
          ["register_link", choice, "traces_to", "?id"],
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
        const decisions = await query(db, [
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
          ["register_link", "?source", "traces_to", "?requirement"],
          ["specification_check", "?requirement", "?witness", "?failure"],
          ["register_link", "?decision", "references", "?source"],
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
        expect(
          await query(db, ["register_missing", "?section", "?ref"])
        ).toEqual([]);
        const tests = await query(db, controls);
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
        const db = await loadDatabase(snapshot(await checkpoint));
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
        const selected = await query(db, cells);
        expect(new Set(selected.map((x) => x.cell))).toEqual(new Set(all));
        expect(selected.length).toBe(540);
        const answer = [
          "assessment_answer",
          cell,
          "Review the proof.",
          "modelchecking",
        ];
        const gap = ["find", "?id", ["unanswered_cell", "?id"]];
        // Future answers may already exist. Open just the chosen cell in this copy.
        const answered = await query(db, [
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
              [
                "assessment_answer",
                cell,
                ["quote", prior.text],
                ["quote", prior.source],
              ],
            ],
            { database: db }
          );
        }
        const remaining = new Set(answered.map((r) => r.cell));
        remaining.delete(cell);
        const open = all.filter((id) => !remaining.has(id));
        const before = evalLionSync(gap, { database: db });
        expect(new Set(before as string[])).toEqual(new Set(open));
        const next = evalLionSync(["assuming", ["fact", answer], gap], {
          database: db,
        });
        expect(new Set(next as string[])).toEqual(
          new Set(open.filter((x) => x !== cell))
        );
        expect(evalLionSync(gap, { database: db })).toEqual(before);
        expect(() =>
          evalLionSync(
            [
              "fact",
              [
                "assessment_answer",
                cell,
                "Review the proof.",
                `missing-${seed}`,
              ],
            ],
            { database: db }
          )
        ).toThrow();
        expect(() =>
          evalLionSync(
            [
              "fact",
              [
                "assessment_answer",
                cell,
                `UnknownNewTerm${Math.abs(seed)}`,
                "modelchecking",
              ],
            ],
            { database: db }
          )
        ).toThrow(`unknownnewterm${Math.abs(seed)}`);
        expect(() =>
          evalLionSync(
            [
              "fact",
              [
                "assessment_answer",
                `missing-${seed}`,
                "Review the proof.",
                "modelchecking",
              ],
            ],
            { database: db }
          )
        ).toThrow();
        expect(() =>
          evalLionSync(
            ["fact", ["register_link", "C19", "references", `missing-${seed}`]],
            { database: db }
          )
        ).toThrow();
        expect(
          await query(db, ["assessment_answer", cell, "?_", "?_"])
        ).toEqual([]);
      }),
    { arbitrary: { runs: 2 } }
  );
});
