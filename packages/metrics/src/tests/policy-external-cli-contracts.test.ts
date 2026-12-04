import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  auditExternalCliContractsInSource,
  collectExternalCliContractAtoms,
  externalCliContractsExtension,
  parseExternalContractSpec,
} from "../policy/external-cli-contracts.ts";
import { evaluateRepoPolicy, loadPolicyProgram } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts } from "./policy-test-helpers.ts";

const identArb = Schema.String.check(Schema.isPattern(/^[a-z]{4,9}$/));

describe("external-cli-contracts modular policy extension", () => {
  const rexContractSpec = JSON.parse(
    readFileSync(
      join(REPOSITORY, "specs/rex/cli-contract-kernel.lion.json"),
      "utf8"
    )
  ) as unknown;
  const rexBundle = parseExternalContractSpec("rex", rexContractSpec);

  it.prop(
    "detects undeclared RPC methods, invalid params, legacy capture formats, and undeclared CLI subcommands/flags while passing valid calls",
    {
      badFlag: identArb,
      badMethod: identArb,
      badSubcmd: identArb,
    },
    ({ badFlag, badMethod, badSubcmd }) => {
      const validSrc = `
        export async function ok(client: any) {
          await client.callApi("session.view", { session_id: "s1" });
          await client.callApi("block.close", { session_id: "s1", block_id: "b1" });
          await client.captureTerminalFormat("s1", "b1", "vt");
          await client.runCommand(["config", "check", "/tmp/init.lua", "--json"]);
          await client.runCommand(["api", "call", "help.all"]);
          await client.runCommand(["ls", "--json"]);
        }
      `;
      const validRes = auditExternalCliContractsInSource(
        "packages/rex/src/ok.ts",
        validSrc,
        rexBundle
      );
      expect(validRes.apiAudits.length).toBeGreaterThanOrEqual(3);
      expect(validRes.apiAudits.every((a) => a.valid)).toBe(true);
      expect(validRes.cliAudits.length).toBeGreaterThanOrEqual(3);
      expect(validRes.cliAudits.every((c) => c.valid)).toBe(true);

      const brokenSrc = `
        export async function bad(client: any) {
          await client.callApi("session.${badMethod}", { session_id: "s1" });
          await client.callApi("session.view", { wrong_key: "s1" });
          await client.captureTerminalFormat("s1", "b1", "plain");
          await client.runCommand(["config", "check", "--${badFlag}", "/tmp/init.lua"]);
          await client.runCommand(["api", "call", "session.list", "--params", "{}"]);
          await client.runCommand(["${badSubcmd}", "--json"]);
        }
      `;
      const brokenRes = auditExternalCliContractsInSource(
        "packages/rex/src/bad.ts",
        brokenSrc,
        rexBundle
      );
      expect(brokenRes.apiAudits.filter((a) => !a.valid).length).toBe(3);
      expect(brokenRes.cliAudits.filter((c) => !c.valid).length).toBe(3);
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect(
    "derives proof-valid undeclared-external-api-call and undeclared-external-cli-call violations in Lion Datalog and passes cleanly on the live repo",
    () =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const policyProgram = loadPolicyProgram(REPOSITORY);

        // Live repo must have zero violations
        const liveAtoms = collectExternalCliContractAtoms(REPOSITORY);
        expect(liveAtoms.length).toBeGreaterThan(0);
        const cleanReport = yield* evaluateRepoPolicy(lion, policyProgram, {
          ...emptyFacts(),
          extraAtoms: liveAtoms,
        });
        expect(
          cleanReport.violations.filter(
            (v) =>
              v.kind === "undeclared-external-api-call" ||
              v.kind === "undeclared-external-cli-call"
          )
        ).toEqual([]);

        // Synthetic broken atoms must fire both policy rules with proof/valid?=true
        const badReport = yield* evaluateRepoPolicy(lion, policyProgram, {
          ...emptyFacts(),
          extraAtoms: [
            [
              "external_api_call",
              ["quote", "rex"],
              ["quote", "packages/rex/src/fake.ts"],
              ["quote", "session.inspect"],
              false,
              ["quote", 'undeclared external API method "session.inspect"'],
            ],
            [
              "external_cli_call",
              ["quote", "rex"],
              ["quote", "packages/rex/src/fake.ts"],
              ["quote", "config check"],
              false,
              ["quote", 'undeclared flag(s) for "config check": --config'],
            ],
          ],
        });
        const apiViol = badReport.violations.find(
          (v) => v.kind === "undeclared-external-api-call"
        );
        const cliViol = badReport.violations.find(
          (v) => v.kind === "undeclared-external-cli-call"
        );
        expect(apiViol?.proofValid).toBe(true);
        expect(cliViol?.proofValid).toBe(true);
        if (apiViol) {
          expect(externalCliContractsExtension.formatHint?.(apiViol)).toContain(
            "cli-contract-kernel.lion.json"
          );
        }
        if (cliViol) {
          expect(externalCliContractsExtension.formatHint?.(cliViol)).toContain(
            "cli-contract-kernel.lion.json"
          );
        }
      })
  );
});
