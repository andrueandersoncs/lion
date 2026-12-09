import { describe, expect, it } from "@effect/vitest";
import {
  LMSTUDIO_DEFAULT_MODEL_ID,
  resolveAgentModelFromEnv,
  resolveAgentProviderChoice,
} from "@lionlang/agent/models";
import { Schema } from "effect";
import { DEFAULT_WORKER_MODEL } from "../agent-runner.ts";
import { createDefaultOpsUiState } from "../ops-ui.ts";

describe("default worker model runs on local LM Studio Qwen4", () => {
  it("DEFAULT_WORKER_MODEL is the single LM Studio default and seeds the Mission Control draft", () => {
    expect(DEFAULT_WORKER_MODEL).toBe(LMSTUDIO_DEFAULT_MODEL_ID);
    expect(createDefaultOpsUiState().drafts.workerModel).toBe(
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
});
