import { describe, expect, it } from "@effect/vitest";
import {
  LMSTUDIO_DEFAULT_MODEL_ID,
  LMSTUDIO_DEFAULT_PARALLEL,
  resolveAgentModelFromEnv,
  resolveAgentProviderChoice,
} from "@lionlang/agent/models";
import { Schema } from "effect";
import {
  capWorkerConcurrencyForModel,
  DEFAULT_WORKER_MODEL,
} from "../agent-runner.ts";
import { createDefaultOpsUiState } from "../ops-ui.ts";

describe("default worker model runs on local LM Studio Qwen4", () => {
  it("DEFAULT_WORKER_MODEL is the single LM Studio default and seeds both the worker and researcher drafts", () => {
    expect(DEFAULT_WORKER_MODEL).toBe(LMSTUDIO_DEFAULT_MODEL_ID);
    expect(createDefaultOpsUiState().drafts.workerModel).toBe(
      DEFAULT_WORKER_MODEL
    );
    expect(createDefaultOpsUiState().drafts.researchModel).toBe(
      DEFAULT_WORKER_MODEL
    );
  });

  it.prop(
    "the default worker model routes to the lmstudio provider whatever hosted-provider keys are present",
    { fireworks: Schema.Boolean, subq: Schema.Boolean },
    ({ fireworks, subq }) => {
      expect(
        resolveAgentProviderChoice(
          undefined,
          DEFAULT_WORKER_MODEL,
          subq,
          fireworks
        )
      ).toBe("lmstudio");
      const resolved = resolveAgentModelFromEnv({
        LION_AGENT_AGY_MODEL: DEFAULT_WORKER_MODEL,
        ...(fireworks ? { FIREWORKS_API_KEY: "k" } : {}),
        ...(subq ? { SUBQ_API_KEY: "k" } : {}),
      });
      expect(resolved.provider).toBe("lmstudio");
      expect(resolved.modelId).toBe(DEFAULT_WORKER_MODEL);
    }
  );

  it.prop(
    "LM Studio workers never exceed LM Studio's parallel slots; hosted models keep the requested count",
    {
      requested: Schema.Int.check(
        Schema.isBetween({ maximum: 64, minimum: 1 })
      ),
      parallel: Schema.Int.check(Schema.isBetween({ maximum: 16, minimum: 1 })),
      useEnv: Schema.Boolean,
    },
    ({ requested, parallel, useEnv }) => {
      const env = useEnv ? String(parallel) : undefined;
      const cap = useEnv ? parallel : LMSTUDIO_DEFAULT_PARALLEL;
      const local = capWorkerConcurrencyForModel(
        DEFAULT_WORKER_MODEL,
        requested,
        env
      );
      expect(local).toBe(Math.min(requested, cap));
      expect(
        capWorkerConcurrencyForModel("gemini-4-neon-high", requested, env)
      ).toBe(requested);
      expect(
        capWorkerConcurrencyForModel(
          DEFAULT_WORKER_MODEL,
          requested,
          "not-a-number"
        )
      ).toBe(Math.min(requested, LMSTUDIO_DEFAULT_PARALLEL));
    }
  );
});
