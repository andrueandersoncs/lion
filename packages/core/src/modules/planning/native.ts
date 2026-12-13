import { Effect } from "effect";
import { asLogicFailure, ResourceLimitError, takes } from "@/errors/evaluation";
import { isWriting } from "@/evaluation/asking";
import type { LogicDatabase } from "@/logic/database";
import { commitRoots } from "@/logic/planning-view";
import { DeferredCall } from "@/logic/terms";
import { LionDatabaseService } from "@/services/database";
import { LionEnvironmentService } from "@/services/evaluation";
import { type ChangeProposal, createPlanner } from "./make-true.ts";
import { type Predicate, withRequirements } from "./realize.ts";
import {
  digest,
  plainCopy,
  requireCondition,
  runtimeFor,
  type Scope,
  snapshotOf,
} from "./runtime.ts";
import type { MakeTrueProblem } from "./world.ts";

export type PlanRequest = Omit<MakeTrueProblem, "program" | "revision"> & {
  readonly requirements?: readonly Predicate[];
  readonly relations?: readonly string[];
};

// A proposal in a live session belongs to that database instance. Copies (including
// temporal/filter views and merged roots) never inherit the original approval.
const instances = new WeakMap<LogicDatabase, string>();
const currentProblem = (
  db: LogicDatabase,
  request: PlanRequest,
  environment: Scope
): MakeTrueProblem => {
  const { relations, ...input } = plainCopy(request);
  requireCondition(
    !(Object.hasOwn(input, "program") || Object.hasOwn(input, "revision")),
    "The active database supplies the basis"
  );
  if (!instances.has(db)) {
    instances.set(db, globalThis.crypto.randomUUID());
  }
  const revision = digest([
    commitRoots.get(db) ?? instances.get(db),
    db.revision,
    db.nextTxId,
    db.excisions,
    relations,
  ]);
  return {
    ...input,
    revision,
    program: snapshotOf(db, environment, relations),
  };
};
type Planner = ReturnType<typeof createPlanner>;
export const planningModule = (environment: () => Scope) => {
  const invoke = (
    request: PlanRequest,
    f: (planner: Planner, problem: MakeTrueProblem) => unknown
  ) =>
    Effect.gen(function* () {
      const db = yield* LionDatabaseService;
      const { meter } = yield* LionEnvironmentService;
      return yield* Effect.try({
        try: () => {
          const { requirements, ...data } = plainCopy(request);
          const runtime = runtimeFor(environment, meter);
          const planner = createPlanner(runtime);
          return f(
            requirements === undefined
              ? planner
              : withRequirements(runtime, planner, requirements),
            currentProblem(db, data, environment())
          );
        },
        catch: (e) => (e instanceof ResourceLimitError ? e : asLogicFailure(e)),
      });
    });
  // Like a query, defer the read until the model supplies the active
  // database, including inside nested assumptions and rule bodies.
  const question = <A extends unknown[], B, E, R>(
    name: string,
    n: number,
    fn: (...args: A) => Effect.Effect<B, E, R>,
    signature: string
  ) => {
    const ask = takes(
      n,
      (...args: A) =>
        Effect.flatMap(
          isWriting,
          (writing): Effect.Effect<B | DeferredCall, E, R> =>
            writing
              ? Effect.succeed(new DeferredCall(ask, name, args))
              : fn(...args)
        ),
      signature
    );
    return ask;
  };
  return {
    "make-true": question(
      "plan/make-true",
      1,
      (request: PlanRequest) =>
        invoke(request, (engine, p) => engine.makeTrue(p)),
      "request"
    ),
    "verify?": question(
      "plan/verify?",
      2,
      (request: PlanRequest, proposal: ChangeProposal) =>
        invoke(request, (engine, p) => engine.verifyChange(p, proposal)),
      "request, proposal"
    ),
    replay: question(
      "plan/replay",
      3,
      (request: PlanRequest, proposal: ChangeProposal, approval: string) =>
        invoke(request, (engine, p) =>
          engine.approveChange(p, proposal, approval)
        ),
      "request, proposal, approved digest"
    ),
  };
};
