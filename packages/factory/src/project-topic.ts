/** Historical research steps are receipts. New steps are atomic project transactions. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { evalLionSync, formatSnapshot, LogicDatabase } from "@lionlang/core";
import { replaceRevision, requireDefinitions } from "./project.ts";

const literal = (x: unknown): unknown =>
  Array.isArray(x) && x[0] === "quote" ? x[1] : x;

export const openProjectTopic = (path: string, topic: string) => {
  const revision = readFileSync(path, "utf8");
  const program = JSON.parse(revision) as unknown[];
  const forms = program.slice(1).filter(Array.isArray);
  requireDefinitions(forms);
  const facts = forms.flatMap((f) =>
    f[0] === "fact" ? f.slice(1).filter(Array.isArray) : []
  );
  const receipts = new Map(
    facts
      .filter((r) => r[0] === "project_step" && literal(r[1]) === topic)
      .map((r) => [String(literal(r[2])), literal(r[3])])
  );
  const names = new Set(
    forms
      .filter((f) => f[0] === "relation" || f[0] === "schema")
      .map((f) => f[1])
  );
  if (!names.has("project_step")) {
    throw new Error("Missing project step registry");
  }
  // Qualify only the predicates whose names were shared by the two prior models.
  const qualify = (name: unknown) =>
    topic === "datahike-integration" &&
    typeof name === "string" &&
    names.has(name) &&
    names.has(`datahike_${name}`)
      ? `datahike_${name}`
      : name;
  const adapt = (node: unknown): unknown => {
    if (topic !== "datahike-integration" || !node || typeof node !== "object") {
      return node;
    }
    if (!Array.isArray(node)) {
      return Object.fromEntries(
        Object.entries(node).map(([k, v]) => [k, adapt(v)])
      );
    }
    if (!node.length || node[0] === "quote") {
      return node;
    }
    if (node[0] === "relation" || node[0] === "schema") {
      return [node[0], qualify(node[1]), ...node.slice(2)];
    }
    return [qualify(node[0]), ...node.slice(1).map(adapt)];
  };
  const apply = (folder: string, files: readonly string[]) => {
    const missing = [...receipts.keys()].find((name) => !files.includes(name));
    if (missing) {
      throw new Error(`Missing recorded step ${missing}`);
    }
    const additions: unknown[] = [];
    for (const file of files) {
      if (file !== basename(file)) {
        throw new Error("Expected a step file name");
      }
      const source = readFileSync(join(folder, "steps", file), "utf8");
      const digest = createHash("sha256").update(source).digest("hex");
      if (receipts.has(file)) {
        if (receipts.get(file) !== digest) {
          throw new Error(
            `Already applied ${file}. Record a new step instead.`
          );
        }
        continue;
      }
      const step = adapt(JSON.parse(source));
      additions.push(step, [
        "fact",
        ["project_step", ["quote", topic], ["quote", file], digest],
      ]);
      if (topic === "research/scale" && Array.isArray(step)) {
        const sources =
          step[0] === "fact" ? [step] : step.slice(1).filter(Array.isArray);
        for (const form of sources) {
          if (form[0] === "fact") {
            for (const row of form.slice(1)) {
              if (row[0] === "source") {
                additions.push(["fact", ["scale_source", row[1]]]);
              }
            }
          }
        }
      }
    }
    const database = new LogicDatabase();
    evalLionSync([...program, ...additions], { database });
    if (additions.length) {
      replaceRevision(path, revision, formatSnapshot(database));
    }
  };
  const current = facts.filter(
    (row) => ["version", "at"].includes(row[0]) && literal(row[1]) === "now"
  );
  return {
    adapt,
    apply,
    program,
    path,
    current,
    receipts: [...receipts.keys()],
    nextReading:
      facts.reduce(
        (max, row) =>
          row[0] === "read_for" ? Math.max(max, Number(literal(row[3]))) : max,
        0
      ) + 1,
    scaleSources: new Set(
      facts
        .filter((row) => row[0] === "scale_source")
        .map((row) => literal(row[1]))
    ),
  };
};
