/** Exhaust both orderings of prices on a copy of Lion's actual factory. */
import { strict as ensure } from "node:assert/strict";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planWorkflow, verifyWorkflow } from "@lionlang/factory";

for (const tie of [true, false]) {
  const dir = mkdtempSync(join(tmpdir(), "nested-repair-"));
  try {
    cpSync("factory", dir, {
      recursive: true,
    });
    const path = join(dir, "factory.yaml");
    const source = readFileSync(path, "utf8")
      .replace(
        "      worker: reviewer",
        `      worker: missing
      start:
        to: nested
      stages:
        nested:
          worker: reviewer
          prompt:
            file: stages/review.md
          to: end`
      )
      .replace(
        "        - stage: spec",
        "        - stage: handoff\n          when: bypass\n        - stage: spec"
      );
    writeFileSync(path, source);
    const choices = [
      { stage: "review", worker: "foreman", cost: 1 },
      { stage: "review", worker: "reviewer", cost: tie ? 1 : 3 },
    ];
    const result = await planWorkflow(dir, undefined, choices);

    const { proposal, patch } = result;
    ensure.equal(result.verified, true);
    ensure.equal(proposal.status, "optimal");
    ensure.equal(proposal.cost, tie ? 2 : 4);
    ensure.equal(await verifyWorkflow(dir, proposal, choices), true);
    ensure.equal(await verifyWorkflow(dir, proposal, choices.slice(1)), false);
    ensure.equal(
      await verifyWorkflow(dir, { ...proposal, cost: 0 }, choices),
      false
    );
    const cause = proposal.refinement.previous[0]?.checks.at(-1);
    ensure.equal(cause?.verdict, "fail");
    ensure.equal(cause?.reads.length, 1);
    ensure(patch.some((x) => x.op === "replace" && x.value === "reviewer"));
    ensure(patch.some((x) => x.op === "remove"));
    const approved = await planWorkflow(dir, proposal.digest, choices);
    ensure("blueprint" in approved && approved.blueprint);
    ensure.equal(approved.verified, true);
    ensure.deepEqual(approved.patch, patch);
    ensure.deepEqual(approved.proposal, proposal);
    ensure.equal(approved.obligations.length, 8);
    ensure.equal(readFileSync(path, "utf8"), source);
    console.log(
      JSON.stringify({
        tie,
        cost: proposal.cost,
        permitted: result.permitted,
        cause,
        patch,
        verified: approved.obligations.length,
        unchanged: true,
      })
    );
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}
