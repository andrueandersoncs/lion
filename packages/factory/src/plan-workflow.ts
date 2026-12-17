/** Only explicit, conditional root routes are deletable. The stage set, gates,
 * prompts and worker definitions are held fixed. Broken stage references can
 * be rebound only with an explicit, independently supplied permission list. This module has no write or dispatch port. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AllowedChange, MakeTrueProblem } from "./lion-planner.ts";
import {
  approveRealization,
  type Realization,
  type Requirement,
  realizeChange,
  verifyRealization,
} from "./lion-realize.ts";
import { quoteFactTuple } from "./lion-runtime.ts";
import { isRecord } from "./ofs-emit.ts";
import { collectFactoryFacts, compileStagePolicies } from "./ofs-loader.ts";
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
      ...["ofs-rules", "ofs-proofs"].map((name) =>
        readFileSync(join(import.meta.dirname, "lion", `${name}.json`), "utf8")
      ),
      files.map((name) => [
        name,
        createHash("sha256")
          .update(readFileSync(join(dir, name)))
          .digest("hex"),
      ]),
    ]),
    goal: ["safe_workflow", 1],
    budget: 256,
    observe: [["safe_workflow", 1], ...actions.map((a) => a.edit[1])],
    actions,
    program: [
      ...rules,
      ["fact", "entry", ["quote", start]],
      ...routes.map((r) => ["fact", ...r]),
      ...gates.map((g) => ["fact", ...g]),
      ...vacancies.map((v) => ["fact", ...v]),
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
  const foremen = new Set(
    facts.flatMap((f) =>
      Array.isArray(f) && f[0] === "worker" && f[2] === "foreman" ? [f[1]] : []
    )
  );
  return { source, problem, foremen };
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
// The complete OFS verifier reads the projected document. Partial reads are
// sound only for checks invariant under every unread route or binding.
function workflow(dir: string, options: readonly WorkerChoice[]) {
  const choices = plainCopy(options);
  const { source, problem, foremen } = prepare(dir, choices);
  const current = () =>
    requireCondition(
      prepare(dir, plainCopy(options)).problem.revision === problem.revision,
      "Workflow changed during verification"
    );
  const checks: Requirement[] = [];
  const { stages } = graph(source);
  for (const [
    i,
    {
      edit: [, [kind, stage, worker]],
    },
  ] of problem.actions.entries()) {
    if (
      kind !== "binding" ||
      typeof stage !== "string" ||
      !foremen.has(worker)
    ) {
      continue;
    }
    const st = stages[stage];
    if (!(isRecord(st) && isRecord(st.stages))) {
      continue;
    }
    // A nested scope owned by a foreman violates OFS regardless of all other choices.
    checks.push({
      name: `scope/${i}`,
      version: "foreman-in-nested-scope",
      inspect: async (read) => {
        if (!read(i + 1)) {
          return {
            verdict: "pass",
            evidence: { stage, worker, assigned: false },
          };
        }
        const copy = plainCopy(source);
        const action = problem.actions[i];
        requireCondition(action, "Missing binding");
        project(copy, [action]);
        const { violations } = await verifyOverlay(dir, copy);
        const cause = violations.find(
          (v) =>
            v.code === "foreman-in-nested-scope" &&
            v.subject === `root/${stage}` &&
            v.detail === worker
        );
        requireCondition(cause, "Unconfirmed scope conflict");
        return { verdict: "fail", evidence: { cause } };
      },
    });
  }
  let report: Awaited<ReturnType<typeof verifyOverlay>> | undefined;
  let projected: Record<string, unknown> | undefined;
  checks.push({
    name: "complete-overlay",
    version: "OFS-v0.1",
    inspect: async (read) => {
      requireCondition(read(0), "Unrealized workflow goal");
      const selected = problem.actions.filter(
        (a, i) => read(i + 1) === (a.edit[0] === "fact")
      );
      projected = plainCopy(source);
      project(projected, selected);
      try {
        compileStagePolicies(projected);
      } catch (error) {
        return {
          verdict: "fail",
          evidence: { document: digest(projected), reason: String(error) },
        };
      }
      const result = await verifyOverlay(dir, projected);
      report = result;
      const { violations, obligations } = result;
      return {
        verdict: result.ok ? "pass" : violations.length ? "fail" : "unknown",
        evidence: { violations, obligations, document: digest(projected) },
      };
    },
  });
  const present = (proposal: Realization) => {
    current();
    const selected =
      proposal.status === "optimal" ? proposal.witness?.steps : undefined;
    const document = plainCopy(source);
    const patch = selected
      ? project(
          document,
          selected.map((s) => s.action)
        )
      : [];
    // Reread the approved edits in witness order, independently of the final-fact projection.
    requireCondition(
      !selected || (report?.ok && digest(projected) === digest(document)),
      "Workflow projection mismatch"
    );
    const receipt = {
      permitted: problem.actions.length,
      proposal,
      patch,
      verified: Boolean(selected && report?.ok),
      obligations: report?.obligations ?? [],
      violations: report?.violations ?? [],
    };
    return { receipt, document };
  };
  return { checks, problem, present };
}
/** Verify a portable proposal against the live tree without calling the optimizer. */
export async function verifyWorkflow(
  dir: string,
  submitted: Realization,
  permissions: readonly WorkerChoice[] = []
) {
  const { checks, problem, present } = workflow(dir, permissions);
  const proposal = plainCopy(submitted);
  if (!(await verifyRealization(problem, checks, proposal))) {
    return false;
  }
  return present(proposal).receipt.verified;
}
export const planWorkflow = async (
  dir: string,
  approval?: string,
  permissions: readonly WorkerChoice[] = []
) => {
  const { checks, problem, present } = workflow(dir, permissions);
  const proposal = await realizeChange(problem, checks);
  if (approval === undefined) {
    return present(proposal).receipt;
  }
  const snapshot = await approveRealization(
    problem,
    checks,
    proposal,
    approval
  );
  const { receipt, document } = present(proposal);
  requireCondition(
    receipt.verified && receipt.patch.length > 0,
    "No verified workflow repair"
  );
  return { ...receipt, snapshot, blueprint: document.blueprint };
};
