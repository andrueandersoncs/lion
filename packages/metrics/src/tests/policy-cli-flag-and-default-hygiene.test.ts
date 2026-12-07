import { it } from "@effect/vitest";
import { Schema } from "effect";
import { describe, expect } from "vitest";
import {
  auditCliDefaultContractText,
  auditLiveAppDefaults,
  collectCliDefaultHygieneAtoms,
} from "../policy/cli-flag-and-default-hygiene.ts";
import { REPOSITORY } from "../sources.ts";

const slugArb = Schema.String.check(
  Schema.isMinLength(2),
  Schema.isMaxLength(16),
  Schema.isPattern(/^[a-z0-9-]+$/)
);

describe("cli-flag-and-default-hygiene policy extension", () => {
  it.prop(
    "flags stale lionlang.org URLs in cli sources and stale claude runner usage in metrics sources, while passing clean live defaults",
    { slug: slugArb },
    ({ slug }) => {
      const staleDomain = auditCliDefaultContractText(
        `packages/cli/src/${slug}.ts`,
        `const url = "https://lionlang.org/${slug}";`
      );
      expect(staleDomain.some((m) => m.includes("stale-domain"))).toBe(true);

      const cleanDomain = auditCliDefaultContractText(
        `packages/cli/src/${slug}.ts`,
        `const url = "https://lionlang.dev/${slug}";`
      );
      expect(cleanDomain).toEqual([]);

      const staleRunner = auditCliDefaultContractText(
        `packages/metrics/src/${slug}.ts`,
        `const usage = "--runner <agy|claude|cmd>";`
      );
      expect(staleRunner.some((m) => m.includes("stale-runner-help"))).toBe(
        true
      );

      const cleanRunner = auditCliDefaultContractText(
        `packages/metrics/src/${slug}.ts`,
        `const usage = "--runner <lion|agy|cmd>";`
      );
      expect(cleanRunner).toEqual([]);

      expect(auditLiveAppDefaults()).toEqual([]);
      expect(collectCliDefaultHygieneAtoms(REPOSITORY)).toEqual([]);
    },
    { arbitrary: { runs: 16 } }
  );
});
