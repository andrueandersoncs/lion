import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Effect, Exit, Schema } from "effect";
import { REPOSITORY } from "../record.ts";
import { repositoryFunctions } from "../repo.ts";

describe("repo/files glob support", () => {
  it.effect.prop(
    "glob patterns match exact subsets of directory listings and reject outside-repository globs",
    {
      ext: Schema.Literals(["ts", "json"]),
      pkg: Schema.Literals(["agent", "history"]),
    },
    ({ ext, pkg }) =>
      Effect.gen(function* () {
        const env = { ...stdlib, ...repositoryFunctions(REPOSITORY) };
        const dir = `packages/${pkg}/src`;
        const all = (yield* run(
          ["repo/files", dir] as never,
          env as never
        )) as string[];
        const recursive = (yield* run(
          ["repo/files", `${dir}/**/*.${ext}`] as never,
          env as never
        )) as string[];
        const expected = all.filter((f) => f.endsWith(`.${ext}`));
        expect(recursive).toEqual(expected);

        const outside = yield* Effect.exit(
          run(["repo/files", "../*.ts"] as never, env as never)
        );
        expect(Exit.isFailure(outside)).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );
});
