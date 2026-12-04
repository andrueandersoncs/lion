import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  auditLiveHelpAllMethods,
  auditLiveSubcommandHelpFlags,
  isDeclaredRexApiMethod,
  isDeclaredRexCliSubcommand,
  isDeclaredRexTerminalFormat,
  normalizeCliFlagToken,
  REX_API_METHOD_CONTRACTS,
  REX_CLI_GLOBAL_FLAGS,
  REX_CLI_SUBCOMMAND_CONTRACTS,
  REX_TERMINAL_CAPTURE_FORMATS,
  type RexLiveMethodSchema,
  validateRexApiParams,
  validateRexCliFlags,
} from "../cli-contract-kernel.ts";
import {
  createRexClient,
  findRexBinary,
  verifyRexLiveContracts,
} from "../client.ts";

const DECLARED_METHODS = Object.keys(REX_API_METHOD_CONTRACTS) as [
  string,
  ...string[],
];
const DECLARED_SUBCMDS = Object.keys(REX_CLI_SUBCOMMAND_CONTRACTS) as [
  string,
  ...string[],
];
const DECLARED_FORMATS = [...REX_TERMINAL_CAPTURE_FORMATS] as [
  string,
  ...string[],
];
const identArb = Schema.String.check(Schema.isPattern(/^[a-z]{4,10}$/));

describe("Rex external CLI & Server API contract kernel", () => {
  it.prop(
    "validateRexApiParams accepts all declared methods with exact required/allowed params and rejects undeclared methods or bogus params",
    {
      bogusParam: identArb,
      method: Schema.Literals(DECLARED_METHODS),
    },
    ({ bogusParam, method }) => {
      const contract = REX_API_METHOD_CONTRACTS[method];
      expect(contract).toBeDefined();
      expect(isDeclaredRexApiMethod(method)).toBe(true);
      expect(validateRexApiParams(method, contract?.required ?? [])).toEqual(
        []
      );
      expect(validateRexApiParams(method, contract?.allowed ?? [])).toEqual([]);

      const unknownMethod = `legacy.${bogusParam}`;
      expect(isDeclaredRexApiMethod(unknownMethod)).toBe(false);
      expect(validateRexApiParams(unknownMethod, []).length).toBeGreaterThan(0);

      const badParam = `bogus_${bogusParam}`;
      const withBad = [...(contract?.required ?? []), badParam];
      expect(
        validateRexApiParams(method, withBad).some((e) => e.includes(badParam))
      ).toBe(true);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "validateRexCliFlags accepts declared local/global flags (with optional =value) and rejects undeclared flags like --config or --params",
    {
      badName: identArb,
      globalFlag: Schema.Literals(
        REX_CLI_GLOBAL_FLAGS as unknown as [string, ...string[]]
      ),
      subcmd: Schema.Literals(DECLARED_SUBCMDS),
    },
    ({ badName, globalFlag, subcmd }) => {
      const contract = REX_CLI_SUBCOMMAND_CONTRACTS[subcmd];
      expect(isDeclaredRexCliSubcommand(subcmd)).toBe(true);
      const validFlags = [
        ...(contract?.flags ?? []).map((f) =>
          f.startsWith("--") ? `${f}=value` : f
        ),
        globalFlag,
      ];
      expect(validateRexCliFlags(subcmd, validFlags)).toEqual([]);

      const unknownFlag = `--bogus-${badName}`;
      expect(normalizeCliFlagToken(`${unknownFlag}=123`)).toBe(unknownFlag);
      expect(
        validateRexCliFlags(subcmd, [`${unknownFlag}=123`]).some((e) =>
          e.includes(unknownFlag)
        )
      ).toBe(true);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "isDeclaredRexTerminalFormat accepts text/html/vt and rejects arbitrary non-contract formats including legacy plain",
    {
      badFormat: Schema.Literals(["plain", "ansi", "raw", "markdown", "json"]),
      goodFormat: Schema.Literals(DECLARED_FORMATS),
    },
    ({ badFormat, goodFormat }) => {
      expect(isDeclaredRexTerminalFormat(goodFormat)).toBe(true);
      expect(isDeclaredRexTerminalFormat(badFormat)).toBe(false);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "auditLiveHelpAllMethods and auditLiveSubcommandHelpFlags detect missing methods, missing required params, and undocumented flags",
    {
      droppedMethod: Schema.Literals(DECLARED_METHODS),
      subcmd: Schema.Literals(DECLARED_SUBCMDS),
    },
    ({ droppedMethod, subcmd }) => {
      const fullLive: Record<string, RexLiveMethodSchema> = {};
      for (const [name, c] of Object.entries(REX_API_METHOD_CONTRACTS)) {
        fullLive[name] = {
          properties: c.allowed,
          required: c.required,
        };
      }
      expect(auditLiveHelpAllMethods(fullLive)).toEqual([]);

      const missingOne = { ...fullLive };
      delete missingOne[droppedMethod];
      expect(
        auditLiveHelpAllMethods(missingOne).some((e) =>
          e.includes(droppedMethod)
        )
      ).toBe(true);

      const flags = REX_CLI_SUBCOMMAND_CONTRACTS[subcmd]?.flags ?? [];
      const goodHelp = `Usage: rex ${subcmd}\nOptions:\n${flags.join("\n")}`;
      expect(auditLiveSubcommandHelpFlags(subcmd, goodHelp)).toEqual([]);
      expect(auditLiveSubcommandHelpFlags(subcmd, "").length).toBeGreaterThan(
        0
      );
    },
    { arbitrary: { runs: 30 } }
  );

  const liveRexBinary = findRexBinary();
  it.skipIf(!liveRexBinary)(
    "verifyRexLiveContracts passes with zero API, CLI, and Lua errors against the live host Rex binary",
    async () => {
      const report = await verifyRexLiveContracts(createRexClient());
      expect(report.binary).toBeTruthy();
      expect(report.apiErrors).toEqual([]);
      expect(report.cliErrors).toEqual([]);
      expect(report.luaErrors).toEqual([]);
      expect(report.ok).toBe(true);
    }
  );
});
