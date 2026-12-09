/**
 * Time travel over a repository's history, checked in real repositories
 * built from generated steps (with side branches merged back): a program
 * evaluated at a commit gives what it gives in a checkout of that commit,
 * and `repo/since` finds the same commits a walk that evaluates every
 * first-parent commit finds, though it evaluates only where a file the
 * program read changed.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { scaledTestTimeoutMs } from "../../../../vitest.shared.ts";
import { ownEnvironment } from "../git.ts";
import { probeEnvironment } from "../probes.ts";
import {
  evaluateAt,
  firstParentChain,
  givenValue,
  heldSince,
  timeTravelFunctions,
} from "../time-travel.ts";

const PATHS = ["a/x.json", "a/y.json", "b/z.json", "b/c/w.json"];

type Step =
  | { readonly kind: "write"; readonly path: string; readonly value: number }
  | { readonly kind: "remove"; readonly path: string }
  | { readonly kind: "commit" }
  | {
      readonly kind: "merge";
      readonly path: string;
      readonly value: number;
    };

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const path = Arbitrary.map(
  int(0, PATHS.length - 1),
  (at) => PATHS[at] as string
);

/** Few values, so a file often goes back to what it held before. */
const value = int(0, 2);

const step: Arbitrary.Arbitrary<Step> = Arbitrary.flatMap(
  int(0, 5),
  (kind): Arbitrary.Arbitrary<Step> => {
    if (kind <= 1) {
      return Arbitrary.map(
        Arbitrary.all([path, value]),
        ([p, v]): Step => ({ kind: "write", path: p, value: v })
      );
    }
    if (kind === 2) {
      return Arbitrary.map(path, (p): Step => ({ kind: "remove", path: p }));
    }
    if (kind === 3) {
      return Arbitrary.map(
        Arbitrary.all([path, value]),
        ([p, v]): Step => ({ kind: "merge", path: p, value: v })
      );
    }
    return Arbitrary.map(value, (): Step => ({ kind: "commit" }));
  }
);

const steps = Arbitrary.array(step, { minLength: 1, maxLength: 12 });

/** Programs over the files, each reading some of them. */
const PROGRAMS: readonly unknown[] = [
  ["repo/json", "a/x.json"],
  ["repo/read", "b/z.json"],
  ["repo/files", "b"],
  ["repo/files", "a/*.json"],
  ["array/length", ["repo/files", "."]],
  ["value/equals?", ["repo/json", "a/x.json"], ["repo/json", "a/y.json"]],
  ["string/includes", ["repo/read", "b/c/w.json"], ["quote", "1"]],
];

const program = Arbitrary.map(
  int(0, PROGRAMS.length - 1),
  (at) => PROGRAMS[at]
);

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: ownEnvironment(),
    stdio: "pipe",
  }).trim();

const write = (root: string, p: string, v: number) => {
  const file = join(root, p);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(v)}\n`);
  git(root, "add", p);
};

/** Runs the steps in a new repository, always ending with a commit. */
const build = (generated: readonly Step[]) => {
  const root = mkdtempSync(join(tmpdir(), "lion-time-travel-"));
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.email", "record@example.com");
  git(root, "config", "user.name", "Record");
  git(root, "config", "commit.gpgsign", "false");
  git(root, "commit", "-q", "--allow-empty", "-m", "root");
  const present = new Set<string>();
  let side = 0;
  for (const s of [...generated, { kind: "commit" } as Step]) {
    if (s.kind === "write") {
      write(root, s.path, s.value);
      present.add(s.path);
    } else if (s.kind === "remove" && present.has(s.path)) {
      git(root, "rm", "-q", "-f", s.path);
      present.delete(s.path);
    } else if (s.kind === "commit") {
      git(root, "commit", "-q", "--allow-empty", "-m", "step");
    } else if (s.kind === "merge") {
      // A change made on a side branch reaches main only through the merge.
      git(root, "commit", "-q", "--allow-empty", "-m", "before side");
      side += 1;
      git(root, "checkout", "-q", "-b", `side-${side}`);
      write(root, s.path, s.value);
      present.add(s.path);
      git(root, "commit", "-q", "--allow-empty", "-m", "side");
      git(root, "checkout", "-q", "main");
      git(root, "merge", "-q", "--no-ff", "-m", "merge", `side-${side}`);
    }
  }
  return root;
};

/** What the program gives in a real checkout of `commit`, as a probe is run. */
const inCheckout = (root: string, commit: string, prog: unknown) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const checkout = mkdtempSync(join(tmpdir(), "lion-checkout-"));
      rmSync(checkout, { recursive: true });
      git(root, "worktree", "add", "-q", "--detach", checkout, commit);
      return checkout;
    }),
    (checkout) =>
      Effect.map(
        Effect.exit(
          Effect.suspend(() =>
            run(prog as never, probeEnvironment(checkout) as never, {
              database: new LogicDatabase(),
            })
          )
        ),
        givenValue
      ),
    (checkout) =>
      Effect.sync(() => git(root, "worktree", "remove", "--force", checkout))
  );

const TIMEOUT = scaledTestTimeoutMs(120_000);

describe("time travel over a repository's history", () => {
  it.effect.prop(
    "a program at a commit gives what it gives in a checkout of that commit",
    { prog: program, steps },
    ({ prog, steps }) =>
      Effect.gen(function* () {
        const root = build(steps);
        try {
          for (const commit of firstParentChain(root, "HEAD")) {
            const at = yield* evaluateAt(root, commit, prog);
            const checkedOut = yield* inCheckout(root, commit, prog);
            expect(givenValue(at.exit)).toEqual(checkedOut);
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 12 }, timeout: TIMEOUT }
  );

  it.effect.prop(
    "repo/since finds what evaluating every first-parent commit finds",
    { prog: program, steps },
    ({ prog, steps }) =>
      Effect.gen(function* () {
        const root = build(steps);
        try {
          const chain = firstParentChain(root, "HEAD");
          const values: unknown[] = [];
          for (const commit of chain) {
            values.push(
              givenValue((yield* evaluateAt(root, commit, prog)).exit)
            );
          }
          const same = (v: unknown) =>
            JSON.stringify(v) === JSON.stringify(values[0]);
          const brokeAt = values.findIndex((v) => !same(v));
          const held = yield* heldSince(root, prog, chain[0] as string);
          expect(held.value).toEqual(values[0]);
          expect(held.until).toBe(chain[0]);
          if (brokeAt < 0) {
            expect(held.since).toBe(chain.at(-1));
            expect(held.broke).toBeUndefined();
          } else {
            expect(held.since).toBe(chain[brokeAt - 1]);
            expect(held.broke).toBe(chain[brokeAt]);
            expect(held.broke_value).toEqual(values[brokeAt]);
          }
          expect(held.evaluations).toBeLessThanOrEqual(chain.length);
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 12 }, timeout: TIMEOUT }
  );

  it.effect.prop(
    "history ask's repo/at and repo/since agree with evaluateAt and name revisions",
    { prog: program, steps },
    ({ prog, steps }) =>
      Effect.gen(function* () {
        const root = build(steps);
        try {
          const env = { ...stdlib, ...timeTravelFunctions(root) };
          const chain = firstParentChain(root, "HEAD");
          const back = Math.min(1, chain.length - 1);
          const direct = (yield* evaluateAt(root, chain[back] as string, prog))
            .exit;
          const asked = yield* Effect.exit(
            run(
              ["repo/at", `HEAD~${back}`, ["quote", prog]] as never,
              env as never
            )
          );
          expect(Exit.isSuccess(asked)).toBe(Exit.isSuccess(direct));
          if (Exit.isSuccess(asked) && Exit.isSuccess(direct)) {
            expect(asked.value).toEqual(direct.value);
          }
          const since = (yield* run(
            ["repo/since", ["quote", prog]] as never,
            env as never
          )) as { readonly since: string };
          expect(chain).toContain(since.since);
          const unknown = yield* Effect.exit(
            run(
              ["repo/at", "--no-such-rev", ["quote", prog]] as never,
              env as never
            )
          );
          expect(Exit.isFailure(unknown)).toBe(true);
          const ran = yield* Effect.exit(
            run(
              ["repo/at", "HEAD", ["quote", ["repo/run", "anything"]]] as never,
              env as never
            )
          );
          expect(Exit.isFailure(ran)).toBe(true);
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 6 }, timeout: TIMEOUT }
  );
});
