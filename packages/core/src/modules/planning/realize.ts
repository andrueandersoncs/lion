/** A deterministic requirement sees only the final facts that it asks for.
 * A rejection therefore applies to every safe history with those same answers.
 * Changing any other input to a host check must change its version or the revision. */
import { ResourceLimitError } from "@/errors/evaluation";
import type { ChangeProposal, createPlanner } from "./make-true.ts";
import refine from "./refine.json" with { type: "json" };
import {
  digest,
  equal,
  plainCopy,
  type Runtime,
  requireCondition,
  strict,
} from "./runtime.ts";
import { type Goal, type MakeTrueProblem, validateProblem } from "./world.ts";

type Planner = ReturnType<typeof createPlanner>;
type Read = (index: number) => boolean;
export interface Verdict {
  readonly evidence: Readonly<Record<string, unknown>>;
  readonly verdict: "pass" | "fail" | "unknown";
}
export interface Requirement {
  readonly inspect: (read: Read) => Verdict | Promise<Verdict>;
  readonly name: string;
  readonly version: string;
}
export interface Predicate {
  readonly counterexample: readonly boolean[];
  readonly name: string;
  readonly predicate: unknown;
  readonly uses: readonly number[];
}
type Trace = Verdict & {
  readonly name: string;
  readonly reads: readonly (readonly [number, boolean])[];
};
interface Attempt {
  readonly checks: readonly Trace[];
  readonly proposal: ChangeProposal;
}
export interface Realization extends ChangeProposal {
  readonly refinement: {
    readonly previous: readonly Attempt[];
    readonly checks: readonly Trace[];
    readonly abstractDigest: string;
    readonly incumbent?: Pick<ChangeProposal, "cost" | "witness">;
  };
}
const validName = (s: string) => typeof s === "string" && s.trim().length > 0;
function manifest(rules: readonly Requirement[]) {
  requireCondition(
    Array.isArray(rules) && rules.length > 0,
    "Empty realization contract"
  );
  const names = new Set<string>();
  return rules.map((rule) => {
    strict(rule, ["name", "version", "inspect"]);
    const { name, version, inspect } = rule;
    requireCondition(
      validName(name) &&
        !names.has(name) &&
        validName(version) &&
        typeof inspect === "function",
      "Invalid realization contract"
    );
    names.add(name);
    return [name, version];
  });
}
function* inspectCandidate(
  rules: readonly Requirement[],
  bits: readonly boolean[],
  cache: Map<string, Trace[]>
): Generator<() => Verdict | Promise<Verdict>, Trace[], Verdict> {
  const checks: Trace[] = [];
  for (const { inspect, name } of rules) {
    // Reuse only successful checks from this immutable problem. The independent
    // verifier runs every check again without consulting this cache.
    const matches = cache.get(name);
    let trace = matches?.find((t) => t.reads.every(([i, b]) => bits[i] === b));
    if (!trace) {
      const reads = new Map<number, boolean>();
      const answer = plainCopy(
        yield () =>
          inspect((i) => {
            const bit = bits[i];
            requireCondition(
              Number.isSafeInteger(i) && typeof bit === "boolean",
              "Undeclared observation"
            );
            reads.set(i, bit);
            return bit;
          })
      );
      strict(answer, ["verdict", "evidence"]);
      const { verdict, evidence } = answer;
      requireCondition(
        (verdict === "pass" || verdict === "fail" || verdict === "unknown") &&
          evidence !== null &&
          typeof evidence === "object" &&
          !Array.isArray(evidence) &&
          Object.keys(evidence).length > 0 &&
          (reads.size > 0 || verdict === "unknown"),
        "Missing concrete evidence"
      );
      trace = { name, reads: [...reads], verdict, evidence };
      if (verdict === "pass" && matches) {
        matches.push(trace);
      }
    }
    checks.push(trace);
    if (trace.verdict !== "pass") {
      break;
    }
  }
  return checks;
}
function clause(
  runtime: Runtime,
  problem: MakeTrueProblem,
  check: Trace
): Goal {
  const atoms = problem.observe ?? [];
  const goal = runtime.evaluate([
    refine,
    ["quote", atoms],
    ["quote", check.reads],
  ]) as Goal;
  const terms = check.reads.map(([i, value]) =>
    value ? atoms[i] : ["not", atoms[i]]
  );
  requireCondition(
    terms.length > 0 && equal(goal, ["not", ["and", ...terms]]),
    "Unsound refinement"
  );
  return goal;
}
function attemptAt(submitted: Realization, i: number) {
  const { refinement, digest: _, ...base } = submitted;
  const { previous, abstractDigest } = refinement;
  requireCondition(
    Array.isArray(previous) && i <= previous.length,
    "Missing realization round"
  );
  return i === previous.length
    ? { ...base, ...refinement.incumbent, digest: abstractDigest }
    : previous[i]?.proposal;
}
function contract(
  source: MakeTrueProblem,
  requirements: readonly Requirement[],
  replay?: { submitted: Realization }
) {
  const base = plainCopy(source);
  validateProblem(base);
  requireCondition(
    base.observe?.length &&
      base.observe.every(
        ([op]) => !["and", "not", "or", "exists", "forall"].includes(op)
      ),
    "Expected observable ground relations"
  );
  const rules = requirements.map((r) => ({ ...r }));
  const signature = manifest(rules);
  const submitted = replay ? plainCopy(replay.submitted) : null;
  requireCondition(!replay || submitted, "Missing realization");
  const current = () => {
    requireCondition(
      equal(base, source) &&
        equal(signature, manifest(requirements)) &&
        rules.every((r, i) => r.inspect === requirements[i]?.inspect) &&
        (!replay || equal(submitted, replay.submitted)),
      "Realization inputs changed during inspection"
    );
  };
  return { current, base, rules, signature, submitted };
}
function finish(
  q: ChangeProposal,
  previous: Attempt[],
  checks: Trace[],
  required: number,
  submitted: Realization | null
): Realization {
  requireCondition(
    q.status !== "optimal" || checks.length === required,
    "Incomplete concrete verification"
  );
  // An unproved incumbent has never passed the concrete requirements.
  const partial = q.status === "incomplete" && q.witness;
  const refinement = {
    previous,
    checks,
    abstractDigest: q.digest,
    ...(partial ? { incumbent: { cost: q.cost, witness: q.witness } } : {}),
  };
  const result = {
    ...q,
    ...(partial ? { cost: null, witness: null } : {}),
    refinement,
    digest: digest([q.digest, refinement]),
  };
  requireCondition(
    !submitted || equal(result, submitted),
    "Concrete evidence changed"
  );
  return result;
}
function* drive(
  runtime: Runtime,
  planner: Planner,
  source: MakeTrueProblem,
  requirements: readonly Requirement[],
  replay?: { submitted: Realization }
) {
  const { base, rules, signature, submitted, current } = contract(
    source,
    requirements,
    replay
  );
  const previous: Attempt[] = [];
  const exclusions: Goal[] = [];
  const cache = new Map<string, Trace[]>();
  if (!replay) {
    for (const r of rules) {
      cache.set(r.name, []);
    }
  }
  let budget = base.budget;
  let revision = digest([base.revision, signature]);
  while (true) {
    const problem: MakeTrueProblem = {
      ...base,
      budget,
      revision,
      goal: exclusions.length ? ["and", base.goal, ...exclusions] : base.goal,
    };
    const q = submitted
      ? attemptAt(submitted, previous.length)
      : planner.makeTrue(problem);
    requireCondition(
      q && planner.verifyChange(problem, q),
      "Unverified abstract optimum"
    );
    const w = q.witness;
    const checks =
      q.status === "optimal" && w
        ? yield* inspectCandidate(
            rules,
            w.steps.at(-1)?.observed ?? w.initial,
            cache
          )
        : [];
    const failure = checks.at(-1);
    if (!failure || failure.verdict === "pass") {
      const result = finish(q, previous, checks, rules.length, submitted);
      return { result, problem, q, current };
    }
    previous.push({ proposal: q, checks });
    requireCondition(
      q.visits.length > 0 && q.visits.length <= budget,
      "Invalid refinement budget"
    );
    budget -= q.visits.length;
    revision = digest([revision, q.digest, checks]);
    if (failure.verdict === "unknown") {
      // Force a verifiable incomplete result. Unknown cannot justify a learned clause.
      budget = 0;
    } else {
      exclusions.push(clause(runtime, problem, failure));
    }
  }
}
function approve(
  planner: Planner,
  checked: ReturnType<typeof runSync>,
  approval: string
) {
  const { result, problem, q } = checked;
  checked.current();
  requireCondition(
    result.status === "optimal" && approval === result.digest,
    "Only a verified realization with matching approval can be replayed"
  );
  return planner.approveChange(problem, q, q.digest);
}
function runSync(iter: ReturnType<typeof drive>) {
  let step = iter.next();
  while (!step.done) {
    const result = step.value();
    requireCondition(
      !(result instanceof Promise),
      "Asynchronous native verification"
    );
    step = iter.next(result);
  }
  step.value.current();
  return step.value;
}
async function runAsync(iter: ReturnType<typeof drive>) {
  let step = iter.next();
  while (!step.done) {
    step = iter.next(await step.value());
  }
  return step.value;
}
const invalid = (e: unknown) => {
  if (e instanceof ResourceLimitError) {
    throw e;
  }
  return false;
};
export const createRealizer = (runtime: Runtime, planner: Planner) => ({
  realizeChange: async (p: MakeTrueProblem, r: readonly Requirement[]) => {
    const checked = await runAsync(drive(runtime, planner, p, r));
    checked.current();
    return checked.result;
  },
  verifyRealization: async (
    p: MakeTrueProblem,
    r: readonly Requirement[],
    submitted: Realization
  ) => {
    try {
      const checked = await runAsync(
        drive(runtime, planner, p, r, { submitted })
      );
      checked.current();
      return true;
    } catch (e) {
      return invalid(e);
    }
  },
  approveRealization: async (
    p: MakeTrueProblem,
    r: readonly Requirement[],
    submitted: Realization,
    approval: string
  ) =>
    approve(
      planner,
      await runAsync(drive(runtime, planner, p, r, { submitted })),
      approval
    ),
});

function predicates(
  runtime: Runtime,
  p: MakeTrueProblem,
  contract: readonly Predicate[]
): Requirement[] {
  requireCondition(Array.isArray(contract), "Expected requirements");
  return contract.map((rule) => {
    strict(rule, ["name", "uses", "predicate", "counterexample"]);
    const { name, uses, predicate, counterexample } = rule as Predicate;
    requireCondition(
      Array.isArray(predicate) &&
        predicate[0] === "lambda" &&
        Array.isArray(uses) &&
        uses.length > 0 &&
        new Set(uses).size === uses.length &&
        uses.every(
          (i) =>
            Number.isSafeInteger(i) && i >= 0 && i < (p.observe?.length ?? 0)
        ) &&
        Array.isArray(counterexample) &&
        counterexample.length === uses.length &&
        counterexample.every((b) => typeof b === "boolean"),
      "Expected a grounded predicate"
    );
    const evaluate = (values: readonly boolean[]) =>
      runtime.session().evalSync([predicate, ...values], { readOnly: true });
    requireCondition(
      evaluate(counterexample) === false,
      "Vacuous realization predicate"
    );
    return {
      name,
      version: digest(rule),
      inspect: (read) => {
        const args = uses.map(read);
        const pass = evaluate(args);
        requireCondition(
          typeof pass === "boolean",
          "Expected a Boolean result"
        );
        return {
          verdict: pass ? "pass" : "fail",
          evidence: { args, counterexample },
        };
      },
    };
  });
}
export function withRequirements(
  runtime: Runtime,
  planner: Planner,
  contract: readonly Predicate[]
): Planner {
  const run = (p: MakeTrueProblem, replay?: { submitted: Realization }) =>
    runSync(
      drive(runtime, planner, p, predicates(runtime, p, contract), replay)
    );
  return {
    ...planner,
    makeTrue: (p) => run(p).result,
    verifyChange: (p, q) => {
      try {
        run(p, { submitted: q as Realization });
        return true;
      } catch (e) {
        return invalid(e);
      }
    },
    approveChange: (p, q, a) =>
      approve(planner, run(p, { submitted: q as Realization }), a),
  };
}
