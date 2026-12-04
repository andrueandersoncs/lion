import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { KNOWN_AFFECTED_FLAGS, parseAffectedArgs } from "../../affected.ts";
import { scopeMutationsToChangedPackages } from "../affected.ts";

const pkgArb = Arbitrary.schema(
  Schema.Literals(["cli", "core", "history", "metrics", "repl", "ui"])
);

describe("bun run affected --check --changed-packages scoping", () => {
  it.prop(
    "scopeMutationsToChangedPackages partitions mutations cleanly by touched package or spec folder without dropping in-scope mutations",
    {
      touchedPkg: pkgArb,
      untouchedPkg: pkgArb,
    },
    ({ touchedPkg, untouchedPkg }) => {
      const mutations = [
        { name: "m-touched", package: touchedPkg },
        { name: "m-untouched", package: untouchedPkg },
      ];
      const changedFiles =
        touchedPkg === "core"
          ? ["specs/database.lion.json"]
          : [`specs/${touchedPkg}/demo.lion.json`];
      const res = scopeMutationsToChangedPackages(mutations, changedFiles);
      expect(res.changedPackages).toEqual([`packages/${touchedPkg}`]);
      expect(res.inScope.some((m) => m.name === "m-touched")).toBe(true);
      if (touchedPkg === untouchedPkg) {
        expect(res.inScope.length).toBe(2);
        expect(res.outOfScope.length).toBe(0);
      } else {
        expect(res.inScope.length).toBe(1);
        expect(res.outOfScope.map((m) => m.name)).toEqual(["m-untouched"]);
      }

      // CLI arg parser recognizes --changed-packages as a known flag
      expect(KNOWN_AFFECTED_FLAGS).toContain("changed-packages");
      const parsed = parseAffectedArgs(["--check", "--changed-packages"]);
      expect(parsed.check).toBe(true);
      expect(parsed.changedPackages).toBe(true);
      expect(parsed.unknownFlags).toEqual([]);
    },
    { arbitrary: { runs: 40 } }
  );
});
