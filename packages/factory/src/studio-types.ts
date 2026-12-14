import type { Server } from "node:http";
import type { FactoryOrchestrator } from "./factory-orchestrator.ts";
import type { FactoryScheduler } from "./scheduler.ts";
/**
 * Shared TypeScript types for the live Lion Software Factory operational snapshot,
 * active/disabled guardrails (Intent DB), workers, pipeline stages, automations, and webhooks.
 */

import type { AcpSettings } from "./acp-client.ts";
import type { FactoryHealthMetrics } from "./factory-types.ts";
import type { IntentVerificationReport } from "./intent-db.ts";
import type { OfsVerificationReport } from "./ofs-verifier.ts";

export interface FactoryStageSummary {
  readonly gateName: string;
  readonly nextStages: readonly string[];
  readonly promptFile: string;
  readonly requiresGate: boolean;
  readonly stage: string;
  readonly transitions: readonly {
    readonly to: string;
    readonly when: string;
  }[];
  readonly worker: string;
}

export interface FactoryWorkerSummary
  extends Pick<AcpSettings, "provider" | "reasoningLevel"> {
  readonly description: string;
  readonly isForeman: boolean;
  readonly model: string;
  readonly name: string;
  readonly role: string;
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
  readonly disabled: boolean;
  readonly disabledReason: string | null;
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

export interface FactoryRuntimeTelemetry {
  readonly automationRuns: Readonly<
    Record<string, { readonly lastAt: string; readonly lastTaskId: string }>
  >;
  readonly healthMetrics?: FactoryHealthMetrics;
  readonly secretPresence: Readonly<Record<string, boolean>>;
  readonly webhookDeliveries: Readonly<
    Record<string, { readonly count: number; readonly lastAt: string }>
  >;
}

export interface FactoryConfigSnapshot {
  readonly automations: readonly FactoryAutomationSummary[];
  readonly disabledGuardrails: readonly FactoryGuardrailEntry[];
  readonly factoryDir: string;
  readonly factoryDisplayPath: string;
  readonly factoryName: string;
  readonly guardrails: readonly FactoryGuardrailEntry[];
  readonly intentReport: IntentVerificationReport | null;
  readonly loadedAt: string;
  readonly ofsReport: OfsVerificationReport;
  readonly stages: readonly FactoryStageSummary[];
  readonly webhooks: readonly FactoryWebhookSummary[];
  readonly workers: readonly FactoryWorkerSummary[];
}

export interface FactoryStudioServerHandle {
  readonly close: () => Promise<void>;
  readonly getConfig: () => FactoryConfigSnapshot;
  readonly orchestrator: FactoryOrchestrator;
  readonly port: number;
  readonly reloadConfig: () => Promise<FactoryConfigSnapshot>;
  readonly scheduler: FactoryScheduler;
  readonly server: Server;
  readonly url: string;
}
