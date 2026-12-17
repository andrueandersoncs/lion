/** Finite syntax-guided synthesis. Only the template and its declared
 * productions can contribute code. The independent postconditions receive
 * quoted inputs and the actual result, never a candidate's claimed proof. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { MakeTrueProblem } from "./lion-planner.ts";
import {
  approveRealization,
  type Realization,
  type Requirement,
  realizeChange,
  verifyRealization,
} from "./lion-realize.ts";
import {
  createFactorySession,
  extractHoles,
  type JsonExpr,
} from "./lion-runtime.ts";
import { fillHoles, parseTypedHoleLabel } from "./plan-domains.ts";
import { digest, plainCopy, requireCondition, strict } from "./plan-world.ts";

const rules = (name: string) =>
  JSON.parse(
    readFileSync(join(import.meta.dirname, "lion", `${name}.json`), "utf8")
  ) as unknown[];
const grammarRules = rules("plan-program");
const universal = rules("plan-universal");
export interface ProgramProblem {
  readonly budget: number;
  readonly domain: readonly (readonly number[])[];
  readonly grammar: readonly {
    name: string;
    choices: readonly { body: unknown; cost: number }[];
  }[];
  readonly properties: readonly {
    name: string;
    predicate: unknown;
    reject: number;
  }[];
  readonly template: unknown;
}
const run = (fn: unknown, args: readonly number[]) =>
  createFactorySession({
    limits: { maxSteps: 100_000, maxFacts: 1000, maxSlots: 100_000 },
  }).evalSync([fn, ...args], {
    permissions: { readOnly: true },
  });
function product(domain: ProgramProblem["domain"]) {
  let inputs: number[][] = [[]];
  for (const axis of domain) {
    requireCondition(
      Array.isArray(axis) &&
        axis.length > 0 &&
        axis.every(Number.isSafeInteger) &&
        new Set(axis).size === axis.length &&
        inputs.length * axis.length <= 256,
      "Expected 1 to 256 distinct inputs"
    );
    inputs = inputs.flatMap((prefix) => axis.map((x) => [...prefix, x]));
  }
  return inputs;
}
function certify(inputs: readonly number[][], outputs: readonly number[]) {
  const result = createFactorySession().evalSync([
    ...universal.slice(0, 6),
    ...inputs.map((_, i) => ["fact", "input_row", i]),
    ...outputs.map((_, i) => ["fact", "accepted", i]),
    ...universal.slice(6),
  ]) as { proved: boolean; valid: boolean; control: unknown; proof: unknown };
  requireCondition(
    result.proved === true &&
      result.valid === true &&
      JSON.stringify(result.control) === "[0]",
    "Unverified property coverage"
  );
  return result;
}
function validateBody(node: unknown, params: string[], open: boolean): void {
  if (
    Number.isSafeInteger(node) ||
    (typeof node === "string" && params.includes(node))
  ) {
    return;
  }
  if (open && Array.isArray(node) && node.length === 2 && node[0] === "hole") {
    const parsed =
      typeof node[1] === "string" ? parseTypedHoleLabel(node[1]) : undefined;
    requireCondition(
      parsed !== undefined && parsed.schema === "number",
      "Expected a number hole"
    );
    return;
  }
  requireCondition(
    Array.isArray(node) && node.length === 3,
    "Expected binary arithmetic"
  );
  requireCondition(["+", "-", "*"].includes(node[0]), "Unauthorized operation");
  validateBody(node[1], params, open);
  validateBody(node[2], params, open);
}
function synthesis(source: ProgramProblem) {
  const input = plainCopy(source);
  strict(input, ["template", "domain", "properties", "budget", "grammar"]);
  const { template, domain, properties, budget, grammar } = input;
  requireCondition(
    Array.isArray(template) &&
      template.length === 3 &&
      template[0] === "fn" &&
      Array.isArray(template[1]) &&
      Array.isArray(domain) &&
      domain.length > 0 &&
      template[1].length === domain.length &&
      template[1].every(
        (x) => typeof x === "string" && /^[a-z][a-z0-9]*$/.test(x)
      ) &&
      new Set(template[1]).size === domain.length,
    "Expected a numeric fn"
  );
  validateBody(template[2], template[1], true);
  const inputs = product(domain);
  const holes = new Set(
    extractHoles(template as JsonExpr).map(
      (h) => parseTypedHoleLabel(h.label)?.name ?? h.label
    )
  );
  requireCondition(
    Array.isArray(grammar) &&
      grammar.length > 0 &&
      Array.isArray(properties) &&
      properties.length > 0,
    "Missing grammar or properties"
  );
  const bodies: unknown[] = [];
  const actions = grammar.flatMap((rule) => {
    strict(rule, ["name", "choices"]);
    requireCondition(
      holes.delete(rule.name) &&
        Array.isArray(rule.choices) &&
        rule.choices.length,
      "Expected one production set per hole"
    );
    return rule.choices.map((choice: { body: unknown; cost: number }) => {
      strict(choice, ["body", "cost"]);
      validateBody(choice.body, template[1], false);
      const i = bodies.push(choice.body) - 1;
      return {
        id: String(i),
        cost: choice.cost,
        edit: ["fact", ["produce", rule.name, i]] as const,
      };
    });
  });
  requireCondition(
    !holes.size && actions.length <= 256,
    "Incomplete or oversized grammar"
  );
  const problem: MakeTrueProblem = {
    revision: digest([input, grammarRules, universal]),
    program: grammarRules,
    actions,
    budget,
    goal: [
      "and",
      ...grammar.map((g) => ["filled", g.name]),
    ] as unknown as MakeTrueProblem["goal"],
    preserve: [{ atom: ["conflict", 1], holds: false }],
    observe: actions.map((a) => a.edit[1]),
  };
  const build = (selected: readonly boolean[]) => {
    const bindings = new Map<string, unknown>();
    for (const [i, a] of actions.entries()) {
      if (selected[i]) {
        const name = a.edit[1][1];
        requireCondition(!bindings.has(name), "Conflicting productions");
        bindings.set(name, bodies[i]);
      }
    }
    requireCondition(bindings.size === grammar.length, "Missing production");
    return fillHoles(template, (name) => bindings.get(name));
  };
  const checks: Requirement[] = properties.map((property) => {
    strict(property, ["name", "predicate", "reject"]);
    const { predicate, name, reject } = property;
    requireCondition(
      Array.isArray(predicate) &&
        predicate[0] === "fn" &&
        Array.isArray(predicate[1]) &&
        predicate[1].length === domain.length + 1 &&
        Number.isSafeInteger(reject) &&
        inputs.every((args) => run(predicate, [...args, reject]) === false),
      "Vacuous or malformed postcondition"
    );
    return {
      name,
      version: digest(property),
      inspect: (read) => {
        const program = build(actions.map((_, i) => read(i)));
        const outputs: number[] = [];
        for (const args of inputs) {
          const value = run(program, args);
          if (typeof value !== "number" || !Number.isSafeInteger(value)) {
            return {
              verdict: "unknown",
              evidence: { args, reason: "Outside integer range" },
            };
          }
          const pass = run(predicate, [...args, value]);
          requireCondition(
            typeof pass === "boolean",
            "Expected a Boolean property"
          );
          if (!pass) {
            return { verdict: "fail", evidence: { args, value } };
          }
          outputs.push(value);
        }
        return {
          verdict: "pass",
          evidence: {
            program: digest(program),
            outputs,
            coverage: certify(inputs, outputs),
          },
        };
      },
    };
  });
  function current() {
    requireCondition(
      digest(plainCopy(source)) === digest(input),
      "Synthesis contract changed"
    );
  }
  return { problem, checks, build, current };
}
export async function planProgram(input: ProgramProblem) {
  const { problem, checks, current } = synthesis(input);
  const q = await realizeChange(problem, checks);
  current();
  return q;
}
export async function verifyProgram(input: ProgramProblem, q: Realization) {
  const { problem, checks, current } = synthesis(input);
  const verified = await verifyRealization(problem, checks, q);
  current();
  return verified;
}
export async function approveProgram(
  input: ProgramProblem,
  q: Realization,
  approval: string
) {
  const { problem, checks, current, build } = synthesis(input);
  const copy = plainCopy(q);
  await approveRealization(problem, checks, copy, approval);
  current();
  const selected = new Set(copy.witness?.steps.map((s) => s.action.id));
  const program = build(problem.actions.map((a) => selected.has(a.id)));
  requireCondition(
    copy.refinement.checks.every((c) => c.evidence.program === digest(program)),
    "Program projection mismatch"
  );
  return program;
}
