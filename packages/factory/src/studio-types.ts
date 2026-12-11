/**
 * Shared TypeScript types for the live Lion Software Factory operational snapshot,
 * active guardrails (Intent DB), workers, pipeline stages, automations, and webhooks.
 */

import type { IntentVerificationReport } from "./intent-db.ts";
import type { OfsVerificationReport } from "./ofs-verifier.ts";

export interface FactoryStageSummary {
  readonly gateName: string;
  readonly nextStages: readonly string[];
  readonly promptFile: string;
  readonly requiresGate: boolean;
  readonly stage: string;
  readonly worker: string;
}

export interface FactoryWorkerSummary {
  readonly description: string;
  readonly isForeman: boolean;
  readonly model: string;
  readonly name: string;
  readonly runner: string;
  readonly secrets: readonly string[];
  readonly skills: readonly string[];
}

export interface FactoryAutomationSummary {
  readonly displayName: string;
  readonly name: string;
  readonly prompt: string;
  readonly targetKind: string;
  readonly targetName: string;
  readonly triggerSummary: string;
}

export interface FactoryWebhookSummary {
  readonly authMode: string;
  readonly deliveryIdHeader: string;
  readonly enabled: boolean;
  readonly name: string;
  readonly secretName: string;
  readonly signatureScheme: string;
}

export interface FactoryGuardrailEntry {
  readonly confidenceBps: number;
  readonly enforcedMechanism: string | null;
  readonly enforcedRule: string | null;
  readonly evidence: readonly {
    readonly loc: string;
    readonly quote: string;
    readonly src: string;
  }[];
  readonly id: string;
  readonly polarity: string;
  readonly scope: string;
  readonly statement: string;
  readonly topic: string;
}

export interface FactoryConfigSnapshot {
  readonly automations: readonly FactoryAutomationSummary[];
  readonly factoryDir: string;
  readonly factoryName: string;
  readonly guardrails: readonly FactoryGuardrailEntry[];
  readonly intentReport: IntentVerificationReport | null;
  readonly loadedAt: string;
  readonly ofsReport: OfsVerificationReport;
  readonly stages: readonly FactoryStageSummary[];
  readonly webhooks: readonly FactoryWebhookSummary[];
  readonly workers: readonly FactoryWorkerSummary[];
}
