/** Recheck scaled planning through scoped rules, temporal, filtered, journal
 * and distributed reads. The authoritative world is never modified by replay. */
import { strict as ensure } from "node:assert/strict";
import {
  type ChangeProposal,
  createSession,
  MemoryJournalStore,
  openDistributedStore,
  openJournal,
  safeStdlib,
} from "@lionlang/core";
import { MemoryObjectStore } from "@lionlang/core/logic";
import { Effect, Exit } from "effect";

const n = 32;
const program = [
  "begin",
  ["relation", "item", ["id"]],
  ["relation", "seed", ["x"]],
  ["fact", ["seed", 1]],
];
const input = {
  goal: ["item", 0],
  observe: [["item", 0]],
  requirements: [
    {
      name: "assigned",
      uses: [0],
      predicate: ["lambda", ["v"], "v"],
      counterexample: [false],
    },
  ],
  preserve: [],
  budget: 2,
  actions: Array.from({ length: n }, (_, i) => ({
    id: String(i),
    cost: n - i,
    edit: ["fact", ["item", 0]],
  })),
};
const plan = ["plan/make-true", ["quote", input]];
const check = (q: unknown) => ["plan/verify?", ["quote", input], ["quote", q]];
const view = createSession();
view.evalSync(program);
const proposal = view.evalSync(plan) as ChangeProposal;
ensure(proposal.coverage?.cuts);
ensure.equal(proposal.cost, 1);
ensure.equal(proposal.witness?.steps[0]?.action.id, String(n - 1));
const approved = [
  "plan/replay",
  ["quote", input],
  ["quote", proposal],
  proposal.digest,
];
const verify = check(proposal);
ensure.equal(view.evalSync(verify), true);
ensure.equal(view.evalSync(["db/as-of", 1, ["lambda", [], verify]]), false);
ensure.equal(
  view.evalSync(["db/filter", ["lambda", ["d"], true], ["lambda", [], verify]]),
  false
);
ensure.equal(view.evalSync(["assuming", ["fact", ["item", 0]], verify]), false);
ensure.deepEqual(
  view.evalSync(["find", ["object/get", plan, "cost"], ["seed", "?x"]]),
  [1]
);
const after = createSession();
after.evalSync(view.evalSync(approved));
ensure.deepEqual(after.evalSync(["query", input.goal]), [{}]);
ensure.deepEqual(view.evalSync(["query", input.goal]), []);
view.evalSync(["fact", ["item", 0]]);
view.evalSync(["retract", ["item", 0]]);
ensure.throws(() => view.evalSync(approved));
const scoped = ["plan/make-true", ["quote", { ...input, relations: ["item"] }]];
view.evalSync([
  "begin",
  ["relation", "price", ["cost"]],
  ["rule", ["price", ["object/get", scoped, "cost"]], ["seed", "?x"]],
]);
ensure.deepEqual(view.evalSync(["query", ["price", "?p"]]), [{ p: 1 }]);
ensure(Object.hasOwn(view.evalSync(["why", ["price", 1]]) as object, "fact"));
ensure.equal(
  view.evalSync(["proof/valid?", ["proof/prove", ["price", 1]]]),
  true
);
view.evalSync(["fact", ["item", 0]]);
ensure.deepEqual(view.evalSync(["query", ["price", "?p"]]), [{ p: 0 }]);
await Effect.runPromise(
  Effect.gen(function* () {
    const dis = openDistributedStore(new MemoryObjectStore());
    const origin = createSession();
    origin.evalSync(program);
    yield* dis.commit(origin.database, { branch: "main" });
    const snapshot = yield* dis.openSnapshot("main");
    ensure(Exit.isFailure(yield* Effect.exit(snapshot.eval(plan, ["item"]))));
    const q = (yield* snapshot.eval(plan)) as ChangeProposal;
    ensure(q.coverage?.cuts);
    ensure.equal(yield* snapshot.eval(check(q)), true);
    yield* dis.branch("main", "other");
    const next = yield* dis.branchAsDb("other");
    createSession({ database: next }).evalSync(["fact", ["seed", 2]]);
    yield* dis.commit(next, { branch: "other" });
    yield* dis.mergeBranch("other", "main");
    const merged = yield* dis.openSnapshot("main");
    ensure.equal(yield* merged.eval(check(q)), false);
    const journal = yield* openJournal(new MemoryJournalStore(), safeStdlib);
    yield* journal.commit(program);
    const live = createSession({ database: journal.database });
    const prior = live.evalSync(plan) as ChangeProposal;
    ensure(prior.coverage?.cuts);
    ensure.equal(live.evalSync(check(prior)), true);
    yield* journal.excise((d) => d.relation === "seed", "remove");
    ensure.equal(
      createSession({ database: journal.database }).evalSync(check(prior)),
      false
    );
  })
);
console.log(
  "32 alternatives checked in scoped rules, query, find, why, proof, assuming, as-of, filter, sandbox replay, merged snapshots, partial reads and excision"
);
