/** Only explicit, conditional root routes are deletable. The stage set, gates,
 * prompts and worker definitions are held fixed. Broken stage references can
 * be rebound only with an explicit, independently supplied permission list. This module has no write or dispatch port. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type AllowedChange,
  approveChange,
  type MakeTrueProblem,
  makeTrue,
  verifyChange,
} from "@lionlang/core";
import { isRecord } from "./ofs-emit.ts";
import { collectFactoryFacts, quoteFactTuple } from "./ofs-loader.ts";
import { verifyOverlay } from "./ofs-verifier.ts";
import { digest, plainCopy, requireCondition, strict } from "./plan-world.ts";
import { parseYamlMapping } from "./yaml-frontmatter.ts";

const rules = JSON.parse(
  readFileSync(join(import.meta.dirname, "lion", "plan-workflow.json"), "utf8")
) as unknown[];
const graph = (source: Record<string, unknown>) => {
  const blueprint = source.blueprint;
  requireCondition(
    isRecord(blueprint) &&
      isRecord(blueprint.start) &&
      typeof blueprint.start.to === "string" &&
      isRecord(blueprint.stages),
    "Missing root graph"
  );
  const stages = blueprint.stages;
  const names = Object.keys(stages);
  const actions: AllowedChange[] = [];
  const routes: unknown[][] = [];
  for (const [from, stage] of Object.entries(stages)) {
    requireCondition(isRecord(stage), "Invalid stage");
    const list =
      typeof stage.to === "string" ? [{ stage: stage.to }] : stage.to;
    requireCondition(Array.isArray(list), "Invalid transition list");
    for (const [index, edge] of list.entries()) {
      requireCondition(
        isRecord(edge) && typeof edge.stage === "string",
        "Missing destination"
      );
      const atom = ["route", from, edge.stage, index] as const;
      routes.push(quoteFactTuple(atom).slice());
      if (
        list.length > 1 &&
        edge.stage !== "end" &&
        typeof edge.when === "string" &&
        edge.when.trim()
      ) {
        actions.push({
          id: JSON.stringify([from, index, edge.stage]),
          edit: ["retract", atom],
          cost: 1,
        });
      }
    }
  }
  return { stages, names, actions, routes, start: blueprint.start.to };
};

export interface WorkerChoice {
  readonly cost: number;
  readonly stage: string;
  readonly worker: string;
}
const prepare = (dir: string, choices: readonly WorkerChoice[]) => {
  const { facts, files } = collectFactoryFacts(dir);
  requireCondition(
    files.includes("factory.yaml") &&
      !facts.some((f) => Array.isArray(f) && f[0] === "parse_error"),
    "Unverified Factory input"
  );
  const text = readFileSync(join(dir, "factory.yaml"), "utf8");
  const source = parseYamlMapping(text);
  const { names, actions, routes, start, stages } = graph(source);
  const workers = new Set(
    facts.flatMap((f) => (Array.isArray(f) && f[0] === "worker" ? [f[1]] : []))
  );
  const missing = names.filter((n) => {
    const stage = stages[n];
    return (
      isRecord(stage) &&
      typeof stage.worker === "string" &&
      !workers.has(stage.worker)
    );
  });
  requireCondition(Array.isArray(choices), "Expected explicit worker choices");
  for (const option of choices) {
    strict(option, ["stage", "worker", "cost"]);
    const { stage, worker, cost } = option;
    requireCondition(
      missing.includes(stage) &&
        typeof worker === "string" &&
        workers.has(worker),
      "Expected a broken stage reference and declared replacement"
    );
    actions.push({
      id: JSON.stringify(["binding", stage, worker]),
      cost,
      edit: ["fact", ["binding", stage, worker]],
    });
  }
  const vacancies = missing.map((n) => quoteFactTuple(["vacancy", n]));
  const gates = facts.flatMap((f) =>
    Array.isArray(f) && f[0] === "x_lion_gate_required"
      ? [quoteFactTuple(["required_gate", f[1], f[2]])]
      : []
  );
  requireCondition(gates.length && names.length, "No declared workflow gates");
  const problem: MakeTrueProblem = {
    // The OFS facts omit instruction bodies. Bind those bytes as well as
    // the interpreted graph and the explicit replacement permissions.
    revision: digest([
      facts,
      text,
      choices,
      files.map((name) => [
        name,
        createHash("sha256")
          .update(readFileSync(join(dir, name)))
          .digest("hex"),
      ]),
    ]),
    goal: ["safe_workflow", 1],
    budget: 256,
    actions,
    program: [
      ...rules,
      ["fact", ["entry", ["quote", start]], ...routes, ...gates, ...vacancies],
    ],
    preserve: names.flatMap((n) => [
      { atom: ["entered", n] as const, holds: true },
      { atom: ["finishes", n] as const, holds: true },
    ]),
    protect: [
      { relation: "conflicting", except: [] },
      { relation: "entered", except: [] },
      { relation: "finishes", except: [] },
    ],
  };
  return { source, problem };
};
const escapePointer = (s: string) =>
  s.replaceAll("~", "~0").replaceAll("/", "~1");
const project = (
  source: Record<string, unknown>,
  edits: readonly AllowedChange[]
) => {
  const { stages } = graph(source);
  const removed = new Map<string, number[]>();
  return edits.flatMap<{
    op: "test" | "replace" | "remove";
    path: string;
    value?: unknown;
  }>(({ edit }) => {
    const [name, from, to, id] = edit[1];
    if (name === "binding") {
      requireCondition(
        typeof from === "string" &&
          typeof to === "string" &&
          Object.hasOwn(stages, from),
        "Invalid replacement"
      );
      const stage = stages[from];
      requireCondition(
        isRecord(stage) && typeof stage.worker === "string",
        "Invalid worker reference"
      );
      const path = `/blueprint/stages/${escapePointer(from)}/worker`;
      const value = stage.worker;
      stage.worker = to;
      return [
        { op: "test", path, value },
        { op: "replace", path, value: to },
      ];
    }
    requireCondition(
      typeof from === "string" && typeof id === "number",
      "Invalid planned route"
    );
    const stage = stages[from];
    requireCondition(
      isRecord(stage) && Array.isArray(stage.to),
      "Expected conditional route"
    );
    const prior = removed.get(from) ?? [];
    const index = id - prior.filter((i) => i < id).length;
    const value = stage.to[index];
    requireCondition(
      isRecord(value) && value.stage === to && stage.to.length > 1,
      "Route changed"
    );
    const path = `/blueprint/stages/${escapePointer(from)}/to/${index}`;
    stage.to.splice(index, 1);
    removed.set(from, [...prior, id]);
    return [
      { op: "test", path, value },
      { op: "remove", path },
    ];
  });
};
/** A minimum is for the declared route goal. Full OFS verification independently
 * gates the projected patch. A passing graph alone cannot authorize a repair. */
export const planWorkflow = async (
  dir: string,
  approval?: string,
  permissions: readonly WorkerChoice[] = []
) => {
  const choices = plainCopy(permissions);
  const { source, problem } = prepare(dir, choices);
  const proposal = makeTrue(problem);
  requireCondition(verifyChange(problem, proposal), "Invalid route evidence");
  const selected =
    proposal.status === "optimal" ? proposal.witness?.steps : undefined;
  const patch = selected
    ? project(
        source,
        selected.map((s) => s.action)
      )
    : [];
  const checked = selected ? await verifyOverlay(dir, source) : undefined;
  requireCondition(
    prepare(dir, plainCopy(permissions)).problem.revision === problem.revision,
    "Workflow changed during verification"
  );
  const receipt = {
    permitted: problem.actions.length,
    proposal,
    patch,
    verified: checked?.ok === true,
    obligations: checked?.obligations ?? [],
    violations: checked?.violations ?? [],
  };
  if (approval === undefined) {
    return receipt;
  }
  requireCondition(
    receipt.verified && patch.length > 0,
    "No verified workflow repair"
  );
  const snapshot = approveChange(problem, proposal, approval);
  return { ...receipt, snapshot, blueprint: source.blueprint };
};
