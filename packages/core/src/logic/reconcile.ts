/**
 * Declarative Effect Reconciler (Effect Relations) and Trajectory Property Checker for durable Lion actors and agents.
 */

import { Effect, Exit } from "effect";
import { LogicError } from "@/errors/evaluation";
import { run } from "@/evaluation/evaluate";
import {
  type CalmProofResult,
  computeZSetDelta,
  proveCalm,
  type ZSetDeltaReport,
} from "@/logic/calm";
import { analyzeCalm, type CoordinationPoint } from "@/logic/calm-analysis";
import type { EffectTier } from "@/logic/calm-kernel";
import { copyOf, type LogicDatabase } from "@/logic/database";
import {
  type JournaledDatabase,
  MemoryJournalStore,
  openJournal,
} from "@/logic/journal";
import {
  isPlainObject,
  reconcileActHandlerMsg,
  trajectoryRuleFalseMsg,
  valueKey,
} from "@/logic/terms";
import { watchQuery } from "@/logic/watch";
import { safeStdlib } from "@/modules";
import type { EvaluationError } from "@/types/evaluation";

export interface ProposedAct {
  readonly id: string;
  readonly kind: string;
  readonly payload: unknown;
}

export interface ActContext {
  readonly id: string;
  readonly journal: JournaledDatabase;
  readonly kind: string;
  readonly revision: number;
}

export interface ActOutcome extends ProposedAct {
  readonly error?: string;
  readonly ok: boolean;
  readonly result?: unknown;
  readonly revision: number;
}

export interface ActProtocol {
  readonly doneRelation?: string;
  readonly failedRelation?: string;
  readonly onResult?: (outcome: ActOutcome) => unknown;
  readonly wantRelation?: string;
}

export interface ActPreview {
  readonly added: readonly ProposedAct[];
  readonly all: readonly ProposedAct[];
  readonly removed: readonly ProposedAct[];
}

export interface ProposedActProofItem {
  readonly act: ProposedAct;
  readonly why: unknown;
}

export interface ProposedActDeltaItem {
  readonly act: ProposedAct;
  readonly weight: 1 | -1;
  readonly why: unknown;
}

export interface ReconcilerCalmSummary {
  readonly confluent: boolean;
  readonly coordinationFree: boolean;
  readonly effectTier: EffectTier;
  readonly points: readonly CoordinationPoint[];
  readonly proof: CalmProofResult;
}

export interface PreviewProposedActsOptions {
  readonly candidateChanges?: unknown;
  readonly environment?: Record<string, unknown>;
  readonly invariantGoals?: readonly unknown[];
  readonly protocol?: ActProtocol;
}

export interface PreviewProposedActsResult {
  readonly acts: readonly ProposedActProofItem[];
  readonly added: readonly ProposedAct[];
  readonly all: readonly ProposedAct[];
  readonly calm: ReconcilerCalmSummary;
  readonly deltas: readonly ProposedActDeltaItem[];
  readonly incrementalUsed: boolean;
  readonly ok: boolean;
  readonly proofs: readonly unknown[];
  readonly removed: readonly ProposedAct[];
  readonly zsetDelta: ZSetDeltaReport;
}

export interface ReconcileStepResult {
  readonly executed: readonly ActOutcome[];
  readonly idle: boolean;
  readonly pending: readonly string[];
  readonly revision: number;
}

export interface ReconcileRunResult {
  readonly executed: readonly ActOutcome[];
  readonly revision: number;
  readonly status: "bounded" | "idle" | "pending";
  readonly steps: number;
}

export interface ReconcilerHandle {
  readonly drain: () => Promise<void>;
  readonly stop: () => void;
}

export interface TrajectoryEvent {
  readonly idempotencyKey?: string;
  readonly kind: "act" | "input";
  readonly label: string;
  readonly program: unknown;
  readonly revision: number;
}

export interface TrajectoryRuleContext {
  readonly database: LogicDatabase;
  readonly events: readonly TrajectoryEvent[];
  readonly journal: JournaledDatabase;
  readonly revision: number;
}

export interface TrajectoryInput {
  readonly idempotencyKey?: string;
  readonly label?: string;
  readonly program: unknown;
}

export interface TrajectorySpec<R = never> {
  readonly allowRejectedInputs?: boolean;
  readonly environment?: Record<string, unknown>;
  readonly handlers: ActHandlers<R>;
  readonly init: unknown;
  readonly maxStepsPerInput?: number;
  readonly protocol?: ActProtocol;
  readonly rules?: Readonly<Record<string, TrajectoryRule>>;
}

export interface TrajectoryReport {
  readonly events: readonly TrajectoryEvent[];
  readonly revision: number;
  readonly status: "bounded" | "passed" | "violated";
  readonly violation?: {
    readonly message: string;
    readonly rule: string;
    readonly step: number;
  };
}

export type ActHandler<R = never> = (
  payload: unknown,
  ctx: ActContext
) => Effect.Effect<unknown, unknown, R>;

export type ActHandlers<R = never> = Readonly<Record<string, ActHandler<R>>>;

export type TrajectoryRule = (
  ctx: TrajectoryRuleContext
) => Effect.Effect<boolean | undefined, EvaluationError> | boolean | undefined;

const DEFAULT_MAX_STEPS = 32;

/** Quotes an arbitrary JSON value so Lion stores it as data rather than evaluating it. */
export const quoteData = (value: unknown): unknown => ["quote", value];

/** Normalizes a single Lion mutation form, a `begin` block, or a list of forms into a flat change list. */
const normalizeChanges = (candidate: unknown): readonly unknown[] => {
  if (Array.isArray(candidate) && candidate.at(0) === "begin") {
    return candidate.slice(1);
  }
  if (Array.isArray(candidate) && typeof candidate.at(0) === "string") {
    return [candidate];
  }
  if (Array.isArray(candidate)) {
    return candidate;
  }
  return [];
};

const wantOf = (protocol?: ActProtocol): string =>
  protocol?.wantRelation ?? "want_act";

const doneOf = (protocol?: ActProtocol): string =>
  protocol?.doneRelation ?? "act_done";

const failedOf = (protocol?: ActProtocol): string =>
  protocol?.failedRelation ?? "act_failed";

const defaultCommitProgram = (
  outcome: ActOutcome,
  protocol?: ActProtocol
): unknown => {
  if (protocol?.onResult !== undefined) {
    return protocol.onResult(outcome);
  }
  const relation = outcome.ok ? doneOf(protocol) : failedOf(protocol);
  const value = outcome.ok
    ? (outcome.result ?? null)
    : (outcome.error ?? "failed");
  return ["fact", [relation, quoteData(outcome.id), quoteData(value)]];
};

const wantQuery = (protocol?: ActProtocol): unknown => [
  "query",
  [wantOf(protocol), "?id", "?kind", "?payload"],
  { order: "id" },
];

const wantFind = (protocol?: ActProtocol): unknown => [
  "find",
  { id: "?id", kind: "?kind", payload: "?payload" },
  [wantOf(protocol), "?id", "?kind", "?payload"],
];

const toProposedActs = (rows: unknown): readonly ProposedAct[] => {
  if (!Array.isArray(rows)) {
    return [];
  }
  const acts: ProposedAct[] = [];
  for (const row of rows) {
    if (isPlainObject(row)) {
      const { id, kind, payload } = row;
      if (typeof id === "string" && typeof kind === "string") {
        acts.push({ id, kind, payload });
      }
    }
  }
  return acts.sort((a, b) => a.id.localeCompare(b.id));
};

const actKey = (act: ProposedAct): string =>
  valueKey([act.id, act.kind, act.payload]);

/** Queries all actions currently proposed by the database's `want_act` relation. */
export const listProposedActs = (
  journal: JournaledDatabase,
  protocol?: ActProtocol
): Effect.Effect<readonly ProposedAct[], EvaluationError> => {
  const rel = wantOf(protocol);
  if (!journal.database.relations.has(rel)) {
    return Effect.succeed([]);
  }
  return Effect.map(journal.read(wantQuery(protocol)), toProposedActs);
};

/** Counterfactually previews which actions `candidateChanges` would propose or cancel using Lion's `assuming`, without mutating the journal or running side effects. */
export const previewActs = (
  journal: JournaledDatabase,
  candidateChanges: unknown,
  protocol?: ActProtocol
): Effect.Effect<ActPreview, EvaluationError> =>
  Effect.gen(function* () {
    const before = yield* listProposedActs(journal, protocol);
    const changes = normalizeChanges(candidateChanges);
    const all =
      changes.length === 0
        ? before
        : toProposedActs(
            yield* journal.read(["assuming", ...changes, wantFind(protocol)])
          );
    const beforeKeys = new Set(before.map(actKey));
    const afterKeys = new Set(all.map(actKey));
    return {
      added: all.filter((act) => !beforeKeys.has(actKey(act))),
      all,
      removed: before.filter((act) => !afterKeys.has(actKey(act))),
    };
  });

const isJournaledDb = (value: unknown): value is JournaledDatabase =>
  typeof value === "object" &&
  value !== null &&
  "database" in value &&
  "read" in value;

const evalReadView = (
  target: JournaledDatabase | LogicDatabase,
  program: unknown,
  environment?: Record<string, unknown>
): Effect.Effect<unknown, EvaluationError> =>
  isJournaledDb(target)
    ? target.read(program)
    : run(program, environment ?? safeStdlib, {
        database: copyOf(target),
        permissions: { readOnly: true },
      });

const tupleToProposedAct = (
  tuple: readonly unknown[]
): ProposedAct | undefined =>
  tuple.length >= 3 &&
  typeof tuple[0] === "string" &&
  typeof tuple[1] === "string"
    ? { id: tuple[0], kind: tuple[1], payload: tuple[2] }
    : undefined;

const collectActsByWeight = (
  delta: ZSetDeltaReport,
  weight: 1 | -1
): readonly ProposedAct[] => {
  const out: ProposedAct[] = [];
  for (const entry of delta.entries) {
    if (entry.weight !== weight) {
      continue;
    }
    const act = tupleToProposedAct(entry.tuple);
    if (act !== undefined) {
      out.push(act);
    }
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
};

/** Dry-runs proposed effect actions (`want_act`) under `assuming`, computes O(|Δ|) Z-set deltas via `computeZSetDelta`, checks optional `invariantGoals` via `proof/prove`, and attaches `why` provenance without mutating the source journal or database. */
export const previewProposedActs = (
  journalOrDb: JournaledDatabase | LogicDatabase,
  options: PreviewProposedActsOptions = {}
): Effect.Effect<PreviewProposedActsResult, EvaluationError> =>
  Effect.gen(function* () {
    const { candidateChanges, environment, invariantGoals, protocol } = options;
    const db = isJournaledDb(journalOrDb) ? journalOrDb.database : journalOrDb;
    const rel = wantOf(protocol);
    const changes = normalizeChanges(candidateChanges);
    const env =
      environment ??
      (isJournaledDb(journalOrDb) ? journalOrDb.env : safeStdlib);
    const zsetDelta = yield* computeZSetDelta(db, candidateChanges, env, {
      relations: db.relations.has(rel) ? [rel] : [],
    });
    const evalInView = (expr: unknown) =>
      evalReadView(
        journalOrDb,
        changes.length === 0 ? expr : ["assuming", ...changes, expr],
        environment
      );
    const analysis = analyzeCalm(db);
    const calmProof = db.relations.has(rel)
      ? proveCalm(db, { relation: rel })
      : proveCalm(db);
    const calm: ReconcilerCalmSummary = {
      confluent: calmProof.proved,
      coordinationFree: analysis.coordinationFree,
      effectTier: analysis.effectTiers[rel] ?? "cartesian",
      points: calmProof.points,
      proof: calmProof,
    };
    const all = db.relations.has(rel)
      ? toProposedActs(yield* evalInView(wantFind(protocol)))
      : [];
    const acts: ProposedActProofItem[] = [];
    const whyByKey = new Map<string, unknown>();
    for (const act of all) {
      const provenance = yield* evalInView([
        "why",
        [rel, quoteData(act.id), quoteData(act.kind), quoteData(act.payload)],
      ]);
      acts.push({ act, why: provenance });
      whyByKey.set(actKey(act), provenance);
    }
    const proofs: unknown[] = [];
    for (const goal of invariantGoals ?? []) {
      proofs.push(yield* evalInView(["proof/prove", goal]));
    }
    const ok = proofs.every((p) =>
      isPlainObject(p) ? p.proved === true : Boolean(p)
    );
    const added = collectActsByWeight(zsetDelta, 1);
    const removed = collectActsByWeight(zsetDelta, -1);
    const deltas: ProposedActDeltaItem[] = added.map((act) => ({
      act,
      weight: 1 as const,
      why: whyByKey.get(actKey(act)),
    }));
    for (const act of removed) {
      const whyRemoved = yield* evalInView([
        "why",
        [rel, quoteData(act.id), quoteData(act.kind), quoteData(act.payload)],
      ]);
      deltas.push({ act, weight: -1, why: whyRemoved });
    }
    return {
      acts,
      added,
      all,
      calm,
      deltas,
      incrementalUsed: zsetDelta.incrementalUsed,
      ok,
      proofs,
      removed,
      zsetDelta,
    };
  });

const errorText = (cause: unknown): string => {
  if (cause instanceof Error) {
    return cause.message;
  }
  if (typeof cause === "string") {
    return cause;
  }
  return JSON.stringify(cause);
};

const firstCauseError = (cause: {
  readonly reasons: readonly {
    readonly _tag?: string;
    readonly error?: unknown;
  }[];
}): unknown => {
  const first = cause.reasons[0];
  return first?._tag === "Fail" ? first.error : cause;
};

const runOneAct = <R>(
  journal: JournaledDatabase,
  act: ProposedAct,
  handlers: ActHandlers<R>,
  protocol?: ActProtocol
): Effect.Effect<
  { readonly outcome: ActOutcome; readonly program: unknown },
  EvaluationError,
  R
> =>
  Effect.gen(function* () {
    const handler = handlers[act.kind];
    if (handler === undefined) {
      return yield* Effect.fail(
        new LogicError({ message: reconcileActHandlerMsg(act.kind, act.id) })
      );
    }
    const exit = yield* Effect.exit(
      Effect.suspend(() =>
        handler(act.payload, {
          id: act.id,
          journal,
          kind: act.kind,
          revision: journal.revision,
        })
      )
    );
    const draft: ActOutcome = {
      ...act,
      revision: journal.revision,
      ...(Exit.isSuccess(exit)
        ? { ok: true, result: exit.value }
        : { ok: false, error: errorText(firstCauseError(exit.cause)) }),
    };
    const program = defaultCommitProgram(draft, protocol);
    const committed = yield* journal.commit(program, {
      idempotencyKey: `act:${act.id}`,
    });
    return { outcome: { ...draft, revision: committed.revision }, program };
  });

/** Executes one reconciliation pass over currently derived `want_act` rows and commits completion/failure facts idempotently. */
export const reconcileOnce = <R>(
  journal: JournaledDatabase,
  handlers: ActHandlers<R>,
  protocol?: ActProtocol
): Effect.Effect<ReconcileStepResult, EvaluationError, R> =>
  Effect.gen(function* () {
    const selection = journal.revision;
    const proposals = yield* listProposedActs(journal, protocol);
    const pending: string[] = [];
    const executed: ActOutcome[] = [];
    for (const act of proposals) {
      const expectedRevision = journal.revision;
      if (
        expectedRevision !== selection &&
        !(yield* listProposedActs(journal, protocol)).some(
          (next) => actKey(next) === actKey(act)
        )
      ) {
        continue;
      }
      if (handlers[act.kind] !== undefined) {
        // A receipt without completion is ambiguous after a crash. Never replay it blindly.
        const claim = yield* journal.commit(
          quoteData([act.kind, act.payload]),
          {
            expectedRevision,
            idempotencyKey: `claim:${act.id}`,
          }
        );
        if (yield* journal.getReceipt(`act:${act.id}`)) {
          continue;
        }
        if (claim.deduplicated) {
          pending.push(act.id);
          continue;
        }
      }
      const { outcome } = yield* runOneAct(journal, act, handlers, protocol);
      executed.push(outcome);
    }
    return {
      executed,
      idle: executed.length === 0 && pending.length === 0,
      pending,
      revision: journal.revision,
    };
  });

/** Drains deliverable acts. A pre-existing claim without a completion returns pending. */
export const reconcileUntilIdle = <R>(
  journal: JournaledDatabase,
  handlers: ActHandlers<R>,
  options: { readonly maxSteps?: number; readonly protocol?: ActProtocol } = {}
): Effect.Effect<ReconcileRunResult, EvaluationError, R> =>
  Effect.gen(function* () {
    const maxSteps = Math.max(1, options.maxSteps ?? DEFAULT_MAX_STEPS);
    const executed: ActOutcome[] = [];
    for (let step = 0; step < maxSteps; step += 1) {
      const res = yield* reconcileOnce(journal, handlers, options.protocol);
      if (res.executed.length === 0) {
        return {
          executed,
          revision: journal.revision,
          status: res.idle ? ("idle" as const) : ("pending" as const),
          steps: step,
        };
      }
      executed.push(...res.executed);
    }
    const remaining = yield* listProposedActs(journal, options.protocol);
    return {
      executed,
      revision: journal.revision,
      status: remaining.length === 0 ? ("idle" as const) : ("bounded" as const),
      steps: maxSteps,
    };
  });

/** Attaches a reactive reconciler to `journal` via `watchQuery` that automatically drains newly derived `want_act` proposals. */
export const startReconciler = (
  journal: JournaledDatabase,
  handlers: ActHandlers,
  options: {
    readonly maxSteps?: number;
    readonly onError?: (error: unknown) => void;
    readonly protocol?: ActProtocol;
  } = {}
): Effect.Effect<ReconcilerHandle, EvaluationError> =>
  Effect.gen(function* () {
    let stopped = false;
    let queue: Promise<void> = Promise.resolve();
    const trigger = (): void => {
      if (stopped) {
        return;
      }
      queue = queue
        .then(async () => {
          if (stopped) {
            return;
          }
          await Effect.runPromise(
            reconcileUntilIdle(journal, handlers, options)
          );
        })
        .catch((err) => options.onError?.(err));
    };
    const watcher = yield* watchQuery(
      journal.database,
      () => listProposedActs(journal, options.protocol),
      (watched) => {
        if (watched.added.length > 0) {
          trigger();
        }
      }
    );
    if (Array.isArray(watcher.answers) && watcher.answers.length > 0) {
      trigger();
    }
    return {
      drain: () => queue,
      stop: () => {
        stopped = true;
        return watcher.stop();
      },
    };
  });

const evaluateRules = (
  rules: Readonly<Record<string, TrajectoryRule>> | undefined,
  ctx: TrajectoryRuleContext
): Effect.Effect<
  { readonly message: string; readonly rule: string } | undefined,
  EvaluationError
> => {
  if (rules === undefined) {
    return Effect.succeed(undefined);
  }
  return Effect.gen(function* () {
    for (const [name, rule] of Object.entries(rules)) {
      let verdict: boolean | undefined;
      try {
        const res = rule(ctx);
        verdict = Effect.isEffect(res) ? yield* res : res;
      } catch (err) {
        return { message: errorText(err), rule: name };
      }
      if (verdict === false) {
        return { message: trajectoryRuleFalseMsg(name), rule: name };
      }
    }
    return undefined;
  });
};

const makeViolation = (
  events: readonly TrajectoryEvent[],
  revision: number,
  rule: string,
  message: string,
  step: number
): TrajectoryReport => ({
  events,
  revision,
  status: "violated" as const,
  violation: { message, rule, step },
});

const checkRulesOrViolation = (
  rules: Readonly<Record<string, TrajectoryRule>> | undefined,
  journal: JournaledDatabase,
  events: readonly TrajectoryEvent[],
  step: number
): Effect.Effect<TrajectoryReport | undefined, EvaluationError> =>
  Effect.map(
    evaluateRules(rules, {
      database: journal.database,
      events,
      journal,
      revision: journal.revision,
    }),
    (v) =>
      v === undefined
        ? undefined
        : makeViolation(events, journal.revision, v.rule, v.message, step)
  );

const runTrajectoryActs = <R>(
  journal: JournaledDatabase,
  spec: TrajectorySpec<R>,
  events: TrajectoryEvent[],
  maxSteps: number
): Effect.Effect<
  { readonly bounded: boolean; readonly violation?: TrajectoryReport },
  EvaluationError,
  R
> =>
  Effect.gen(function* () {
    let steps = 0;
    while (steps < maxSteps) {
      const proposals = yield* listProposedActs(journal, spec.protocol);
      if (proposals.length === 0) {
        return { bounded: false };
      }
      steps += 1;
      for (const act of proposals) {
        const actExit = yield* Effect.exit(
          runOneAct(journal, act, spec.handlers, spec.protocol)
        );
        if (Exit.isFailure(actExit)) {
          return {
            bounded: false,
            violation: makeViolation(
              events,
              journal.revision,
              "act",
              errorText(firstCauseError(actExit.cause)),
              events.length + 1
            ),
          };
        }
        events.push({
          idempotencyKey: `act:${act.id}`,
          kind: "act" as const,
          label: `act:${act.kind}:${act.id}`,
          program: actExit.value.program,
          revision: actExit.value.outcome.revision,
        });
        const afterAct = yield* checkRulesOrViolation(
          spec.rules,
          journal,
          events,
          events.length
        );
        if (afterAct !== undefined) {
          return { bounded: false, violation: afterAct };
        }
      }
    }
    const remaining = yield* listProposedActs(journal, spec.protocol);
    return { bounded: remaining.length > 0 };
  });

const applyTrajectoryInput = <R>(
  journal: JournaledDatabase,
  spec: TrajectorySpec<R>,
  events: TrajectoryEvent[],
  input: TrajectoryInput,
  index: number,
  maxSteps: number
): Effect.Effect<
  { readonly bounded: boolean; readonly violation?: TrajectoryReport },
  EvaluationError,
  R
> =>
  Effect.gen(function* () {
    const commitExit = yield* Effect.exit(
      journal.commit(input.program, {
        ...(input.idempotencyKey === undefined
          ? {}
          : { idempotencyKey: input.idempotencyKey }),
      })
    );
    if (Exit.isFailure(commitExit)) {
      if (spec.allowRejectedInputs) {
        return { bounded: false };
      }
      return {
        bounded: false,
        violation: makeViolation(
          events,
          journal.revision,
          "invariant",
          errorText(firstCauseError(commitExit.cause)),
          events.length + 1
        ),
      };
    }
    events.push({
      ...(input.idempotencyKey === undefined
        ? {}
        : { idempotencyKey: input.idempotencyKey }),
      kind: "input" as const,
      label: input.label ?? `input:${index}`,
      program: input.program,
      revision: commitExit.value.revision,
    });
    const afterInput = yield* checkRulesOrViolation(
      spec.rules,
      journal,
      events,
      events.length
    );
    if (afterInput !== undefined) {
      return { bounded: false, violation: afterInput };
    }
    return yield* runTrajectoryActs(journal, spec, events, maxSteps);
  });

/** Runs a sequence of inputs and reactive reconciliations against a fresh `JournaledDatabase`, checking Lion invariants and custom `rules` after every committed event. */
export const checkTrajectory = <R>(
  spec: TrajectorySpec<R>,
  inputs: readonly TrajectoryInput[]
): Effect.Effect<TrajectoryReport, EvaluationError, R> =>
  Effect.gen(function* () {
    const store = new MemoryJournalStore();
    const journal = yield* openJournal(store, spec.environment ?? safeStdlib);
    const events: TrajectoryEvent[] = [];
    const maxSteps = Math.max(1, spec.maxStepsPerInput ?? DEFAULT_MAX_STEPS);
    yield* journal.commit(spec.init);
    const initViolation = yield* checkRulesOrViolation(
      spec.rules,
      journal,
      events,
      0
    );
    if (initViolation !== undefined) {
      return initViolation;
    }
    let bounded = false;
    for (let index = 0; index < inputs.length; index += 1) {
      const input = inputs[index];
      if (input === undefined) {
        continue;
      }
      const step = yield* applyTrajectoryInput(
        journal,
        spec,
        events,
        input,
        index,
        maxSteps
      );
      if (step.violation !== undefined) {
        return step.violation;
      }
      if (step.bounded) {
        bounded = true;
      }
    }
    return {
      events,
      revision: journal.revision,
      status: bounded ? ("bounded" as const) : ("passed" as const),
    };
  });

/** Replays a recorded `TrajectoryEvent[]` log deterministically on a fresh `JournaledDatabase` without invoking external handlers, re-checking all invariants and `rules` at every prefix. */
export const replayTrajectory = (
  spec: Pick<TrajectorySpec, "environment" | "init" | "rules">,
  recordedEvents: readonly TrajectoryEvent[]
): Effect.Effect<TrajectoryReport, EvaluationError> =>
  Effect.gen(function* () {
    const store = new MemoryJournalStore();
    const journal = yield* openJournal(store, spec.environment ?? safeStdlib);
    const events: TrajectoryEvent[] = [];
    yield* journal.commit(spec.init);
    const initViolation = yield* checkRulesOrViolation(
      spec.rules,
      journal,
      events,
      0
    );
    if (initViolation !== undefined) {
      return initViolation;
    }
    for (const ev of recordedEvents) {
      const commitExit = yield* Effect.exit(
        journal.commit(ev.program, {
          ...(ev.idempotencyKey === undefined
            ? {}
            : { idempotencyKey: ev.idempotencyKey }),
        })
      );
      if (Exit.isFailure(commitExit)) {
        return makeViolation(
          events,
          journal.revision,
          "invariant",
          errorText(firstCauseError(commitExit.cause)),
          events.length + 1
        );
      }
      events.push({ ...ev, revision: commitExit.value.revision });
      const violation = yield* checkRulesOrViolation(
        spec.rules,
        journal,
        events,
        events.length
      );
      if (violation !== undefined) {
        return violation;
      }
    }
    return { events, revision: journal.revision, status: "passed" as const };
  });
