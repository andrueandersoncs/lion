import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  normalizeConstrainedSchemaDialect,
  providerSupportsConstrainedLionSchema,
  resolveConstrainedLionSchemaMode,
} from "../constrained-schema-kernel.ts";
import {
  type AgentModelProvider,
  buildConstrainedLionProgramSchema,
} from "../models.ts";

const boolArb = Schema.Boolean;
const providerArb = Schema.Literals(["agy", "subq", "fireworks"]);
const arbitraryStr = Schema.String;

describe("Opt-in Draft 2020-12 lionProgramJsonSchema constrained decoding in @lionlang/agent", () => {
  it.prop(
    "constrained-schema-kernel enforces strict opt-in and provider capability boundaries",
    {
      optIn: boolArb,
      provider: providerArb,
      rawDialect: arbitraryStr,
    },
    ({ optIn, provider, rawDialect }) => {
      const supported = providerSupportsConstrainedLionSchema(provider);
      expect(supported).toBe(provider === "agy" || provider === "subq");

      const mode = resolveConstrainedLionSchemaMode(optIn, provider);
      if (!optIn) {
        expect(mode).toBe("disabled-opt-out");
      } else if (supported) {
        expect(mode).toBe("enabled");
      } else {
        expect(mode).toBe("disabled-provider-unsupported");
      }

      const normalized = normalizeConstrainedSchemaDialect(rawDialect);
      expect(normalized).toBe(rawDialect === "full" ? "full" : "query");
    }
  );

  it.prop(
    "buildConstrainedLionProgramSchema stays disabled unless explicitly opted in on a supported provider",
    {
      dialect: Schema.Literals(["full", "query"]),
      enabled: boolArb,
      provider: providerArb,
    },
    ({ dialect, enabled, provider }) => {
      const res = buildConstrainedLionProgramSchema({
        enabled,
        mode: dialect,
        provider: provider as AgentModelProvider,
      });

      expect(res.provider).toBe(provider);
      expect(res.dialect).toBe(dialect);

      if (enabled && (provider === "agy" || provider === "subq")) {
        expect(res.enabled).toBe(true);
        expect(res.mode).toBe("enabled");
        expect(res.schema).toBeDefined();
        expect(res.schemaJson).toBeDefined();
        expect(String(res.schema?.$schema ?? "")).toContain("2020-12");
        const reparsed = JSON.parse(res.schemaJson ?? "{}") as Record<
          string,
          unknown
        >;
        expect(reparsed.$defs).toBeDefined();
      } else {
        expect(res.enabled).toBe(false);
        expect(res.schema).toBeUndefined();
        expect(res.schemaJson).toBeUndefined();
      }
    }
  );

  it("defaults to disabled opt-out with zero schema compilation when called with no options", () => {
    const res = buildConstrainedLionProgramSchema();
    expect(res.enabled).toBe(false);
    expect(res.mode).toBe("disabled-opt-out");
    expect(res.dialect).toBe("query");
    expect(res.schema).toBeUndefined();
  });
});
