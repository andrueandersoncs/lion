import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  auditCliDocsParity,
  cliDocsParityExtension,
  collectCliDocsParityAtoms,
  extractRegisteredCliSubcommands,
} from "../policy/cli-docs-parity.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, policyProgram } from "./policy-test-helpers.ts";

const cmdArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z-]{2,12}$/))
);

describe("cli-docs-parity modular policy invariant", () => {
  it.prop(
    "extractRegisteredCliSubcommands and auditCliDocsParity detect undocumented subcommands and accept documented ones",
    {
      docCmd: cmdArb,
      undocCmd: cmdArb,
    },
    ({ docCmd, undocCmd }) => {
      const a = `doc-${docCmd}`;
      const b = `missing-${undocCmd}`;
      const cliSource = `
export const CLI_SUBCOMMAND_REGISTRY = [
  { command: cmdA, name: "${a}" },
  { command: cmdB, name: "${b}" },
] as const;
`;
      const extracted = extractRegisteredCliSubcommands(cliSource);
      expect(extracted).toEqual([a, b].sort());

      const docsText = `<h2><code>lion ${a}</code></h2>`;
      const audits = auditCliDocsParity(cliSource, docsText);
      expect(audits.find((r) => r.name === a)?.documented).toBe(true);
      expect(audits.find((r) => r.name === b)?.documented).toBe(false);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "Datalog rule flags cli-subcommand-undocumented on synthetic facts and passes cleanly on live repo",
    {
      cmd: cmdArb,
    },
    ({ cmd }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const report = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({
            extraAtoms: [["cli_subcommand_doc", ["quote", cmd], false]],
          })
        );
        const hit = report.violations.find(
          (v) => v.kind === "cli-subcommand-undocumented" && v.subject === cmd
        );
        expect(hit).toBeDefined();
        if (hit !== undefined) {
          expect(cliDocsParityExtension.formatHint?.(hit)).toContain(
            `lion ${cmd}`
          );
        }

        const liveAtoms = collectCliDocsParityAtoms(REPOSITORY);
        expect(liveAtoms.length).toBeGreaterThanOrEqual(25);
        for (const atom of liveAtoms) {
          const tuple = atom as readonly unknown[];
          expect(tuple[0]).toBe("cli_subcommand_doc");
          expect(tuple[2]).toBe(true);
        }
      }),
    { arbitrary: { runs: 5 } }
  );
});
