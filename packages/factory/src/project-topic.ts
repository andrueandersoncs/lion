/** Historical research steps are receipts. New steps are atomic project transactions. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
  evalLionSync,
  FactoryDatabase,
  formatDbSnapshot,
} from "./lion-runtime.ts";
import { replaceRevision, requireDefinitions } from "./project.ts";

const literal = (x: unknown): unknown =>
  Array.isArray(x) && x[0] === "quote" ? x[1] : x;

export const openProjectTopic = (path: string, topic: string) => {
  const revision = readFileSync(path, "utf8");
  const program = JSON.parse(revision) as unknown[];
  const forms = program.slice(1).filter(Array.isArray);
  requireDefinitions(forms);
  const facts = forms.filter(
    (f) => f[0] === "fact" && typeof f[1] === "string"
  );
  const receipts = new Map(
    facts
      .filter((r) => r[1] === "project_step" && literal(r[2]) === topic)
      .map((r) => [String(literal(r[3])), literal(r[4])])
  );
  const names = new Set(forms.filter((f) => f[0] === "rel").map((f) => f[1]));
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
    if (node[0] === "rel" || node[0] === "fact" || node[0] === "retract") {
      return [node[0], qualify(node[1]), ...node.slice(2).map(adapt)];
    }
    if (node[0] === "rule") {
      return [node[0], node[1], ...node.slice(2).map(adapt)];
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
      if (Array.isArray(step) && step[0] === "begin") {
        additions.push(...step.slice(1));
      } else {
        additions.push(step);
      }
      additions.push([
        "fact",
        "project_step",
        ["quote", topic],
        ["quote", file],
        ["quote", digest],
      ]);
      if (topic === "research/scale" && Array.isArray(step)) {
        const sources =
          step[0] === "fact" ? [step] : step.slice(1).filter(Array.isArray);
        for (const form of sources) {
          if (form[0] === "fact" && form[1] === "source") {
            additions.push(["fact", "scale_source", form[2]]);
          }
        }
      }
    }
    const database = new FactoryDatabase();
    evalLionSync(["begin", ...forms, ...additions], { database });
    if (additions.length) {
      replaceRevision(path, revision, formatDbSnapshot(database));
    }
  };
  const current = facts.filter(
    (row) =>
      (row[1] === "version" || row[1] === "at") && literal(row[2]) === "now"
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
          row[1] === "read_for" ? Math.max(max, Number(literal(row[4]))) : max,
        0
      ) + 1,
    scaleSources: new Set(
      facts
        .filter((row) => row[1] === "scale_source")
        .map((row) => literal(row[2]))
    ),
  };
};
