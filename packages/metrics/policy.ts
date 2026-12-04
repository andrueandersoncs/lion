// Generated from specs/metrics/policy-entry.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CLI entrypoint for evaluating Lion declarative repository policy invariants.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { join } from "node:path";
import { Effect } from "effect";
import { load } from "./src/lion.ts";
import { collectRepoFacts, evaluateRepoPolicy, formatPolicyHint, loadPolicyProgram } from "./src/policy.ts";
import { CORE, REPOSITORY } from "./src/sources.ts";

const main = Effect.gen(function* () {
  const lion = yield* load(join(REPOSITORY, CORE));
  const policyProgram = loadPolicyProgram(REPOSITORY);
  const facts = collectRepoFacts(REPOSITORY, lion);
  const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
  if (process.argv.includes("--json")) {
    {
      console.log(JSON.stringify(report, null, 2));
    }
  } else if (report.ok) {
    {
      console.log(`Lion repo policy PASSED (${report.factCount} facts checked, 0 violations)`);
    }
  } else {
    {
      console.error(`Lion repo policy FAILED (${report.violations.length} violation(s) across ${report.factCount} facts):`);
      for (const v of report.violations) {
        {
          console.error(`  [${v.kind}] ${v.subject} — ${v.detail} (proof/valid?: ${v.proofValid})`);
          const hint = formatPolicyHint(v);
          if (hint !== undefined) {
            {
              console.error(`    hint: ${hint}`);
            }
          }
        }
      }
    }
  }
  if (!(report.ok)) {
    {
      process.exitCode = 1;
    }
  }
});

Effect.runPromise(main);
