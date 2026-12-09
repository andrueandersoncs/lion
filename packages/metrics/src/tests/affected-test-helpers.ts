import { join } from "node:path";
import { Arbitrary, Effect, Schema } from "effect";
import {
  type Change,
  type Checked,
  isNonRuntimeRootFile,
  isPackageTestFile,
  type Reached,
  type ReachMap,
} from "../affected.ts";
import { load } from "../lion.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { between, element, word } from "./generators.ts";

/** The evaluator of the working tree, loaded once. */
export const lion = Effect.runPromise(load(join(REPOSITORY, CORE)));

export const TESTS = [
  "packages/a/src/tests/one.test.ts",
  "packages/a/src/tests/two.test.ts",
  "packages/b/src/tests/three.test.ts",
];

/** Files a change can touch: sources, a package's own file, docs, root files, hooks, and the tests. */
export const FILES = [
  "packages/a/src/x.ts",
  "packages/a/src/y.ts",
  "packages/a/package.json",
  "packages/b/src/z.ts",
  "packages/c/src/w.ts",
  "docs/page.md",
  "bun.lock",
  "biome.jsonc",
  ".gitignore",
  ".husky/pre-commit",
  "CHANGELOG.md",
  "biome.jsonc",
  ".gitignore",
  ...TESTS,
];

/** Test files there can be now: the mapped ones, and two written after the map. */
export const NOW = [
  ...TESTS,
  "packages/a/src/tests/four.test.ts",
  "packages/c/src/tests/five.test.ts",
];

export const NAMES = ["f", "g", "h"];
export const SCRIPTS = FILES.filter((f) => f.endsWith(".ts"));
export const RULES = ["r1", "r2", "r3"];
export const CASES = ["c1", "c2", "c3"];
export const PROTECTED = [
  ...FILES,
  "packages/a",
  "packages/a/src",
  "docs",
  ".",
];
export const IN_SRC = /\/src\//;
export const TEST_NAME = /\.test\.tsx?$/;

export const boolean = Arbitrary.schema(Schema.Boolean);

/** A path of words, such as `src/logic/weights`. */
export const path = Arbitrary.map(
  Arbitrary.array(word, { maxLength: 4, minLength: 1 }),
  (words) => words.join("/")
);

/** Some of the items, each kept or left out. */
export const someOf = <A>(items: readonly A[]) =>
  Arbitrary.map(
    Arbitrary.array(boolean, {
      maxLength: items.length,
      minLength: items.length,
    }),
    (keep) => items.filter((_, at) => keep[at] === true)
  );

/** Some of the items, at least one. */
export const oneOrMore = <A>(items: readonly A[]) =>
  Arbitrary.map(
    Arbitrary.all({ at: between(0, items.length - 1), more: someOf(items) }),
    ({ at, more }) => [...new Set([items[at] as A, ...more])]
  );

export const reached = (test: string): Arbitrary.Arbitrary<Reached> =>
  Arbitrary.map(
    Arbitrary.all({
      packages: someOf(["packages/a", "packages/b", "packages/c"]),
      reaches: someOf(FILES),
      repository: Arbitrary.map(between(0, 5), (n) => n === 0),
      seconds: between(0, 30),
    }),
    (r) => ({
      ...r,
      package: test.split("/").slice(0, 2).join("/"),
      test,
    })
  );

export const map: Arbitrary.Arbitrary<ReachMap> = Arbitrary.map(
  Arbitrary.all({
    a: reached(TESTS[0] as string),
    b: reached(TESTS[1] as string),
    c: reached(TESTS[2] as string),
    kept: oneOrMore([0, 1, 2]),
  }),
  ({ a, b, c, kept }) => ({
    commit: "c0",
    tests: kept.map((at) => [a, b, c][at] as Reached),
  })
);

/** Changes of one to three files each, so a single rule often decides what one picks. */
export const changes: Arbitrary.Arbitrary<Change[]> = Arbitrary.map(
  Arbitrary.array(
    Arbitrary.array(element(FILES), { maxLength: 3, minLength: 1 }),
    { maxLength: 3, minLength: 1 }
  ),
  (lists) =>
    lists.map((files, at) => ({
      files: [...new Set(files)],
      id: `change ${at}`,
    }))
);

export const mutations: Arbitrary.Arbitrary<Checked[]> = Arbitrary.map(
  Arbitrary.array(
    Arbitrary.all({ file: between(0, FILES.length - 1), tests: someOf(TESTS) }),
    { maxLength: 3 }
  ),
  (list) =>
    list.map(({ file, tests }, at) => ({
      file: FILES[file] as string,
      name: `mutation ${at}`,
      tests,
    }))
);

/** A test that ran some named functions of the scripts it reached. */
export const withFunctions = (
  r: Arbitrary.Arbitrary<Reached>
): Arbitrary.Arbitrary<Reached> =>
  Arbitrary.map(
    Arbitrary.all({
      r,
      ran: someOf(SCRIPTS.flatMap((f) => NAMES.map((n) => [f, n] as const))),
    }),
    ({ r: test, ran }) => ({
      ...test,
      functions: ran.filter(([f]) => test.reaches.includes(f)),
    })
  );

export const functionMap: Arbitrary.Arbitrary<ReachMap> = Arbitrary.map(
  Arbitrary.all({
    a: withFunctions(reached(TESTS[0] as string)),
    b: withFunctions(reached(TESTS[1] as string)),
    c: withFunctions(reached(TESTS[2] as string)),
    kept: oneOrMore([0, 1, 2]),
  }),
  ({ a, b, c, kept }) => ({
    commit: "c0",
    tests: kept.map((at) => [a, b, c][at] as Reached),
  })
);

/** Changes read by function: a script is changed whole, or in some of its named functions. */
export const functionChanges: Arbitrary.Arbitrary<Change[]> = Arbitrary.map(
  Arbitrary.all({
    lists: changes,
    names: Arbitrary.array(someOf(NAMES), { maxLength: 12, minLength: 12 }),
  }),
  ({ lists, names }) =>
    lists.map((change, at) => {
      const read = change.files.map((f, k) => ({
        f,
        names: f.endsWith(".ts") ? (names[(at * 3 + k) % 12] ?? []) : [],
        whole:
          !f.endsWith(".ts") || (names[(at * 3 + k) % 12] ?? []).length === 3,
      }));
      return {
        ...change,
        functions: read.flatMap((x) =>
          x.whole ? [] : x.names.map((n) => [x.f, n] as const)
        ),
        whole: read.filter((x) => x.whole).map((x) => x.f),
      };
    })
);

/** Mutations whose text is in some named functions of their file, or in none. */
export const functionMutations: Arbitrary.Arbitrary<Checked[]> = Arbitrary.map(
  Arbitrary.all({
    list: mutations,
    names: Arbitrary.array(someOf(NAMES), { maxLength: 3, minLength: 3 }),
  }),
  ({ list, names }) =>
    list.map((x, at) => ({
      ...x,
      functions:
        x.file.endsWith(".ts") && (names[at] ?? []).length > 0
          ? (names[at] ?? [])
          : ("whole" as const),
    }))
);

/** A mutation as a change read by function, when its functions are known. */
export const functionsOfMutation = (x: Checked) => {
  if (x.functions === undefined) {
    return {};
  }
  return x.functions === "whole"
    ? { functions: [], whole: [x.file] }
    : { functions: x.functions.map((n) => [x.file, n] as const), whole: [] };
};

/** What the rules should pick, written without them. */
export const model = (
  m: ReachMap,
  asked: readonly Change[],
  all: readonly Checked[],
  asMutations: readonly Checked[]
) => {
  const packages = new Set(m.tests.flatMap((t) => [t.package, ...t.packages]));
  const inPackage = (f: string) =>
    [...packages].filter((p) => f.startsWith(`${p}/`));
  const reachesDist = (t: Reached, f: string) =>
    !isPackageTestFile(f) && inPackage(f).some((p) => t.packages.includes(p));
  const reachedBy = (t: Reached, f: string) =>
    t.reaches.includes(f) || reachesDist(t, f);
  const unmapped = (f: string) => !m.tests.some((t) => reachedBy(t, f));
  // A change read by function: the names it touches in each file it does
  // not change whole. A function no test ran is read as its whole file.
  const touches = (change: Change, t: Reached, f: string) => {
    if (change.functions === undefined || change.whole === undefined) {
      return t.reaches.includes(f);
    }
    if (change.whole.includes(f)) {
      return t.reaches.includes(f);
    }
    return change.functions
      .filter(([file]) => file === f)
      .some(
        ([, n]) =>
          (t.functions ?? []).some(([g, k]) => g === f && k === n) ||
          (!m.tests.some((u) =>
            (u.functions ?? []).some(([g, k]) => g === f && k === n)
          ) &&
            t.reaches.includes(f))
      );
  };
  const picksIn = (change: Change, t: Reached, f: string) =>
    touches(change, t, f) ||
    reachesDist(t, f) ||
    t.repository ||
    f === t.test ||
    (unmapped(f) &&
      (inPackage(f).includes(t.package) ||
        !(f.includes("/") || isNonRuntimeRootFile(f))));
  const every: Change[] = [
    ...asked,
    ...asMutations.map((x) => ({
      files: [x.file],
      id: x.name,
      ...functionsOfMutation(x),
    })),
  ];
  const tests: Record<string, string[]> = {};
  const mutationsOf: Record<string, string[]> = {};
  const unmappedOf: Record<string, string[]> = {};
  for (const change of every) {
    const picked = m.tests
      .filter((t) => change.files.some((f) => picksIn(change, t, f)))
      .map((t) => t.test);
    const set = (list: string[]) => [...new Set(list)].sort();
    if (picked.length > 0) {
      tests[change.id] = set([...(tests[change.id] ?? []), ...picked]);
    }
    const hit = all
      .filter(
        (x) =>
          change.files.includes(x.file) ||
          x.tests.some((t) => picked.includes(t))
      )
      .map((x) => x.name);
    if (hit.length > 0) {
      mutationsOf[change.id] = set([...(mutationsOf[change.id] ?? []), ...hit]);
    }
    const lost = change.files.filter(unmapped);
    if (lost.length > 0) {
      unmappedOf[change.id] = set([...(unmappedOf[change.id] ?? []), ...lost]);
    }
  }
  const unsound = asMutations.flatMap((x) =>
    x.tests
      .filter((t) => !(tests[x.name] ?? []).includes(t))
      .map((t) => [x.name, t] as const)
  );
  return { mutations: mutationsOf, tests, unmapped: unmappedOf, unsound };
};
