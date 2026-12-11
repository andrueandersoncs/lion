/**
 * Shared snapshot and mutation types for Lion Factory Studio.
 */

import type { IntentVerificationReport } from "./intent-db.ts";
import type { OfsViolation, ProofObligationReport } from "./ofs-verifier.ts";
import type { FactoryTraceEntry, TraceConformanceReport } from "./runtime.ts";

export interface StudioDeltaEntry {
  readonly relation: string;
  readonly tuple: readonly unknown[];
  readonly weight: 1 | -1;
  readonly why?: unknown;
}

export interface StudioBreakScenario {
  readonly deltaEntries: readonly StudioDeltaEntry[];
  readonly description: string;
  readonly gainedViolations: readonly OfsViolation[];
  readonly id: string;
  readonly label: string;
  readonly mutationKind:
    | "bypass_gate"
    | "leak_secret"
    | "infinite_loop"
    | "custom";
  readonly obligations: readonly ProofObligationReport[];
  readonly ok: boolean;
  readonly secretPermissionChanges: readonly {
    readonly secret: string;
    readonly weight: 1 | -1;
    readonly worker: string;
  }[];
  readonly violations: readonly OfsViolation[];
}

export interface StudioRuntimeStep {
  readonly label: string;
  readonly note: string;
  readonly proposedActs: readonly {
    readonly id: string;
    readonly kind: string;
    readonly payload: unknown;
  }[];
  readonly revision: number;
  readonly traceTip: FactoryTraceEntry | null;
}

export interface StudioRuntimeSnapshot {
  readonly envelopeHash: string | null;
  readonly pastRevInit: readonly unknown[];
  readonly timeline: readonly StudioRuntimeStep[];
  readonly traceReport: TraceConformanceReport;
}

export interface StudioKernelSpec {
  readonly description: string;
  readonly file: string;
  readonly functions: readonly string[];
  readonly target: string;
  readonly theorems: readonly {
    readonly goal: unknown;
    readonly name: string;
  }[];
}

export interface StudioIntentEntry {
  readonly conf: number;
  readonly ev: readonly {
    readonly loc: string;
    readonly quote: string;
    readonly src: string;
  }[];
  readonly id: string;
  readonly pol: string;
  readonly scope: string;
  readonly stmt: string;
  readonly topic: string;
}

export interface StudioSnapshot {
  readonly generatedAt: string;
  readonly intent: {
    readonly appliesTo: readonly {
      readonly component: string;
      readonly intent: string;
    }[];
    readonly intents: readonly StudioIntentEntry[];
    readonly report: IntentVerificationReport;
    readonly rules: readonly {
      readonly intent: string;
      readonly mechanism: string;
      readonly rule: string;
    }[];
    readonly sessions: readonly {
      readonly branch: string;
      readonly cwd: string;
      readonly sid: string;
      readonly src: string;
      readonly started: string;
      readonly tool: string;
    }[];
    readonly whySample: unknown;
  } | null;
  readonly kernels: readonly StudioKernelSpec[];
  readonly ofs: {
    readonly automations: readonly {
      readonly hasOv: boolean;
      readonly name: string;
      readonly targetKind: string;
      readonly targetName: string;
      readonly trigCount: number;
      readonly unnamed: number;
    }[];
    readonly benchTasks: readonly {
      readonly suite: string;
      readonly task: string;
      readonly title: string;
    }[];
    readonly breakScenarios: Readonly<Record<string, StudioBreakScenario>>;
    readonly dominators: readonly {
      readonly dom: string;
      readonly node: string;
    }[];
    readonly edges: readonly {
      readonly cond: string;
      readonly from: string;
      readonly to: string;
    }[];
    readonly effModels: readonly { readonly m: string; readonly w: string }[];
    readonly effRunners: readonly { readonly r: string; readonly w: string }[];
    readonly effSecrets: readonly { readonly s: string; readonly w: string }[];
    readonly effSkills: readonly {
      readonly origin: string;
      readonly path: string;
      readonly skill: string;
      readonly w: string;
    }[];
    readonly gates: readonly {
      readonly gate: string;
      readonly stage: string;
      readonly when: string;
    }[];
    readonly ofsCerts: Readonly<Record<string, unknown>>;
    readonly report: {
      readonly calmSummary: {
        readonly confluentCount: number;
        readonly coordinatedCount: number;
        readonly pointCount: number;
      };
      readonly envelopeHash: string | null;
      readonly loopStages: readonly {
        readonly comp: unknown;
        readonly stage: string;
      }[];
      readonly obligations: readonly ProofObligationReport[];
      readonly ok: boolean;
      readonly violations: readonly OfsViolation[];
    };
    readonly requiredDoms: readonly {
      readonly guard: string;
      readonly target: string;
    }[];
    readonly runners: readonly {
      readonly name: string;
      readonly os: string;
      readonly valid: boolean;
    }[];
    readonly scorerModels: readonly {
      readonly m: string;
      readonly slug: string;
    }[];
    readonly scorers: readonly {
      readonly bodyOk: boolean;
      readonly name: string;
      readonly sampOk: boolean;
      readonly slug: string;
      readonly targetKind: string;
      readonly threshOk: boolean;
    }[];
    readonly stages: readonly {
      readonly kind: string;
      readonly promptFile: string;
      readonly stage: string;
      readonly valid: boolean;
      readonly worker: string;
    }[];
    readonly webhooks: readonly {
      readonly auth: string;
      readonly credHdr: boolean;
      readonly name: string;
      readonly secret: string;
      readonly valid: boolean;
    }[];
    readonly whySamples: Readonly<Record<string, unknown>>;
    readonly workers: readonly {
      readonly desc: string;
      readonly isForeman: boolean;
      readonly name: string;
    }[];
  };
  readonly runtime: StudioRuntimeSnapshot;
}

export type StudioMutationRequest =
  | { readonly kind: "add_edge"; readonly from: string; readonly to: string }
  | { readonly kind: "remove_edge"; readonly from: string; readonly to: string }
  | {
      readonly kind: "grant_secret";
      readonly secret: string;
      readonly worker: string;
    };
