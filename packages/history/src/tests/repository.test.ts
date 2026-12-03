/**
 * The repository's own record, checked against git without Lion: for any
 * claim people wrote that names the commits that made it, the release the
 * rules say shipped it is the oldest release whose commit reaches every one
 * of those commits, by `git rev-list`.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { WORKING_TREE } from "../git.ts";
import {
  askCached,
  claimsOf,
  findUnindexedNegatedSchemaScans,
  type Notes,
  preludeOf,
  REPOSITORY,
  readSources,
  SHIPPED_CLAIMS_QUERY,
} from "../record.ts";

const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: REPOSITORY, encoding: "utf8" }).trim();

const sources = readSources(REPOSITORY);

/** Resolves all referenced commit prefixes in a single batched `git rev-parse`. */
const rawClaimRefs = sources.entries
  .filter((entry) => entry.path.startsWith("history/notes/"))
  .flatMap((entry) =>
    claimsOf(entry.path, entry.data as Notes).flatMap((claim) =>
      (claim.commits ?? []).map((ref) =>
        typeof ref === "string" ? ref : ref.commit
      )
    )
  );

const rawReleaseRefs = sources.entries
  .filter((entry) => entry.path.startsWith("history/releases/"))
  .filter((entry) => (entry.data as { draft?: boolean }).draft !== true)
  .flatMap((entry) => {
    const named = (entry.data as { commit?: string }).commit;
    return named === undefined ? [] : [named];
  });

const uniquePrefixes = [...new Set([...rawClaimRefs, ...rawReleaseRefs])];
const resolvedCommits = new Map<string, string>(
  uniquePrefixes.length === 0
    ? []
    : git("rev-parse", ...uniquePrefixes.map((p) => `${p}^{commit}`))
        .split("\n")
        .map((hash, at) => [uniquePrefixes[at] as string, hash] as const)
);

const commitOf = (prefix: string) =>
  resolvedCommits.get(prefix) ?? git("rev-parse", `${prefix}^{commit}`);

/** Every claim people wrote that names the commits that made it. */
const claims = sources.entries
  .filter((entry) => entry.path.startsWith("history/notes/"))
  .flatMap((entry) =>
    claimsOf(entry.path, entry.data as Notes).flatMap((claim) =>
      claim.commits === undefined || claim.commits.length === 0
        ? []
        : [
            {
              commits: claim.commits.map((ref) =>
                commitOf(typeof ref === "string" ? ref : ref.commit)
              ),
              id: claim.id,
            },
          ]
    )
  );

const releases = sources.entries
  .filter((entry) => entry.path.startsWith("history/releases/"))
  // A draft is the next release, being written: not a release yet.
  .filter((entry) => (entry.data as { draft?: boolean }).draft !== true)
  .map((entry) => {
    const named = (entry.data as { commit?: string }).commit;
    const at =
      named === undefined
        ? (sources.history.added.get(entry.path) ?? WORKING_TREE)
        : commitOf(named);
    const reached = new Set(
      at === WORKING_TREE
        ? [WORKING_TREE, ...git("rev-list", "HEAD").split("\n")]
        : git("rev-list", at).split("\n")
    );
    return { at, path: entry.path, reached };
  });

/** What the rules say shipped each claim, asked once (reusing content-addressed cache). */
const shipped = Effect.runPromise(
  askCached(REPOSITORY, sources, SHIPPED_CLAIMS_QUERY) as Effect.Effect<
    [string, string][],
    unknown
  >
);

describe("the repository's record", () => {
  it.effect.prop(
    "ships each claim in the oldest release that git says reaches its commits",
    {
      at: Arbitrary.schema(
        Schema.Int.check(
          Schema.isBetween({ minimum: 0, maximum: claims.length - 1 })
        )
      ),
    },
    ({ at }) =>
      Effect.gen(function* () {
        const claim = claims[at];
        if (claim === undefined) {
          return;
        }
        const covering = releases.filter((r) =>
          claim.commits.every((c) => r.reached.has(c))
        );
        const oldest = covering.filter(
          (r) =>
            !covering.some(
              (other) => other.at !== r.at && r.reached.has(other.at)
            )
        );
        const rows = yield* Effect.promise(() => shipped);
        // A claim that names several commits answers the query once for each.
        expect(
          [
            ...new Set(rows.filter(([c]) => c === claim.id).map(([, r]) => r)),
          ].sort()
        ).toEqual(oldest.map((r) => r.path).sort());
      }),
    { arbitrary: { runs: 200 } }
  );

  it.prop(
    "forbids O(N^2) unindexed schema/open scans inside negated Datalog rules",
    {
      boundKey: Arbitrary.schema(Schema.Boolean),
      rel: Arbitrary.schema(Schema.Literals(["claim", "note", "entry"])),
      rule: Arbitrary.schema(
        Schema.Literals(["predicted", "checked", "derived"])
      ),
    },
    ({ boundKey, rel, rule }) => {
      const program = [
        "begin",
        [
          "rule",
          [rule, "?x"],
          ["source", "?x", ...(boundKey ? ["?k"] : ["?_"])],
          [
            "not",
            [
              rel,
              boundKey ? "?k" : "?unbound",
              ["schema/open", { kind: "example" }],
            ],
          ],
        ],
      ];
      const hits = findUnindexedNegatedSchemaScans(program);
      if (boundKey) {
        expect(hits).toEqual([]);
      } else {
        expect(hits).toEqual([{ relation: rel, rule }]);
      }
    },
    { arbitrary: { runs: 30 } }
  );

  it("keeps live history and research prelude rules free of unindexed negated schema/open scans", () => {
    const core = JSON.parse(
      readFileSync(join(REPOSITORY, "history/core.json"), "utf8")
    );
    expect(findUnindexedNegatedSchemaScans(["begin", ...preludeOf()])).toEqual(
      []
    );
    expect(findUnindexedNegatedSchemaScans(core)).toEqual([]);
  });
});
