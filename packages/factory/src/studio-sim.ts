/**
 * Counterfactual mutation runner and live openFactoryRuntime demo trajectory builder
 * for Lion Factory Studio.
 */

import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateSigningKeyPair } from "@lionlang/core/logic";
import { Effect } from "effect";
import { createMockHarness } from "./harness.ts";
import { diffFactoryTrees, verifyFactoryTree } from "./ofs-verifier.ts";
import { openFactoryRuntime } from "./runtime.ts";
import type {
  StudioBreakScenario,
  StudioMutationRequest,
  StudioRuntimeSnapshot,
  StudioRuntimeStep,
} from "./studio-types.ts";

/** Depth-bounds verbose finite-exhaustion why trees while preserving root proofs and violations. */
export const pruneProofNode = (
  node: unknown,
  depth = 0,
  maxDepth = 5
): unknown => {
  if (node === null || node === undefined || typeof node !== "object") {
    return node;
  }
  if (Array.isArray(node)) {
    return node
      .slice(0, 8)
      .map((item) => pruneProofNode(item, depth, maxDepth));
  }
  const rec = node as Record<string, unknown>;
  if (depth >= maxDepth) {
    if ("fact" in rec) {
      return { fact: rec.fact, truncated: true };
    }
    if ("absent" in rec) {
      return { absent: rec.absent, truncated: true };
    }
    if ("rule" in rec && Array.isArray(rec.rule)) {
      return { rule: rec.rule[1] ?? rec.rule, truncated: true };
    }
    return { truncated: true };
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) {
    out[k] =
      k === "because" ||
      k === "but" ||
      k === "proof" ||
      k === "cases" ||
      k === "steps" ||
      k === "premises"
        ? pruneProofNode(v, depth + 1, maxDepth)
        : v;
  }
  return out;
};

const applyMutationToFactoryCopy = (
  candDir: string,
  mutation: StudioMutationRequest
): void => {
  if (mutation.kind === "add_edge") {
    const file = join(candDir, "factory.yaml");
    const yaml = readFileSync(file, "utf8");
    const marker = `    ${mutation.from}:\n`;
    const idx = yaml.indexOf(marker);
    if (idx === -1) {
      throw new Error(`Stage "${mutation.from}" not found in factory.yaml`);
    }
    const rest = yaml.slice(idx + marker.length);
    const nextStageMatch = rest.match(/\n {4}[a-z0-9_-]+:/);
    const sectionEnd =
      nextStageMatch?.index === undefined
        ? yaml.length
        : idx + marker.length + nextStageMatch.index;
    const section = yaml.slice(idx, sectionEnd);
    const listMarker = "      to:\n";
    const listPos = section.indexOf(listMarker);
    if (listPos !== -1) {
      const insertAt = idx + listPos + listMarker.length;
      const edgeBlock = `        - stage: ${mutation.to}\n          when: Counterfactual edge injected in Lion Factory Studio.\n`;
      writeFileSync(
        file,
        `${yaml.slice(0, insertAt)}${edgeBlock}${yaml.slice(insertAt)}`
      );
      return;
    }
    const scalarMatch = section.match(/ {6}to: ([^\n]+)\n/);
    if (scalarMatch?.[0] !== undefined && scalarMatch[1] !== undefined) {
      const existing = scalarMatch[1].trim();
      const replaced = `      to:\n        - stage: ${existing}\n          when: Original transition.\n        - stage: ${mutation.to}\n          when: Counterfactual edge injected in Lion Factory Studio.\n`;
      const updated = `${yaml.slice(0, idx)}${section.replace(scalarMatch[0], replaced)}${yaml.slice(sectionEnd)}`;
      writeFileSync(file, updated);
      return;
    }
    throw new Error(`No to: transition found for stage "${mutation.from}"`);
  }
  if (mutation.kind === "remove_edge") {
    const file = join(candDir, "factory.yaml");
    const yaml = readFileSync(file, "utf8");
    const lines = yaml.split("\n");
    const out: string[] = [];
    let inFrom = false;
    let skipWhen = false;
    for (const line of lines) {
      if (/^ {4}[a-z0-9_-]+:$/.test(line)) {
        inFrom = line.trim() === `${mutation.from}:`;
      }
      if (skipWhen && line.startsWith("          when:")) {
        skipWhen = false;
        continue;
      }
      skipWhen = false;
      if (inFrom && line.trim() === `- stage: ${mutation.to}`) {
        skipWhen = true;
        continue;
      }
      out.push(line);
    }
    writeFileSync(file, out.join("\n"));
    return;
  }
  const workerFile = join(candDir, "workers", mutation.worker, "worker.md");
  if (!existsSync(workerFile)) {
    throw new Error(`Worker "${mutation.worker}" not found`);
  }
  const md = readFileSync(workerFile, "utf8");
  if (md.includes("secrets: []")) {
    writeFileSync(
      workerFile,
      md.replace("secrets: []", `secrets:\n  - ${mutation.secret}`)
    );
    return;
  }
  if (md.includes("\nsecrets:\n")) {
    writeFileSync(
      workerFile,
      md.replace("\nsecrets:\n", `\nsecrets:\n  - ${mutation.secret}\n`)
    );
    return;
  }
  const secondFence = md.indexOf("\n---", 3);
  if (secondFence === -1) {
    throw new Error(`Worker "${mutation.worker}" missing YAML frontmatter`);
  }
  writeFileSync(
    workerFile,
    `${md.slice(0, secondFence)}\nsecrets:\n  - ${mutation.secret}${md.slice(secondFence)}`
  );
};

/** Executes a live counterfactual mutation against an isolated copy of factoryDir using real Lion diffFactoryTrees + verifyFactoryTree. */
export const runStudioMutation = async (
  factoryDir: string,
  mutation: StudioMutationRequest,
  meta?: {
    readonly description?: string;
    readonly id?: string;
    readonly label?: string;
    readonly mutationKind?: StudioBreakScenario["mutationKind"];
  }
): Promise<StudioBreakScenario> => {
  const workDir = mkdtempSync(join(tmpdir(), "lion-studio-mut-"));
  const candDir = join(workDir, "candidate");
  try {
    cpSync(factoryDir, candDir, { recursive: true });
    applyMutationToFactoryCopy(candDir, mutation);
    const diff = await diffFactoryTrees(factoryDir, candDir);
    const verify = await verifyFactoryTree(candDir);
    return {
      deltaEntries: diff.delta.entries.map((entry, idx) => ({
        relation: entry.relation,
        tuple: entry.tuple,
        weight: entry.weight,
        why: pruneProofNode(entry.why, 0, idx === 0 ? 5 : 2),
      })),
      description:
        meta?.description ??
        `Custom mutation: ${mutation.kind} (${JSON.stringify(mutation)})`,
      gainedViolations: diff.gainedViolations,
      id: meta?.id ?? "custom",
      label: meta?.label ?? "Custom Mutation",
      mutationKind: meta?.mutationKind ?? "custom",
      obligations: verify.obligations,
      ok: verify.ok,
      secretPermissionChanges: diff.secretPermissionChanges,
      violations: verify.violations,
    };
  } finally {
    rmSync(workDir, { force: true, recursive: true });
  }
};

/** Executes a live end-to-end openFactoryRuntime scenario and returns the timeline, time-travel snapshot, and TraceCertificate. */
export const runStudioRuntimeDemo = async (options?: {
  readonly rejectReviewOnce?: boolean;
  readonly skipGateApproval?: boolean;
}): Promise<StudioRuntimeSnapshot> => {
  const rejectOnce = options?.rejectReviewOnce ?? false;
  const skipGate = options?.skipGateApproval ?? false;
  let reviewCalls = 0;
  const harness = createMockHarness((req) => {
    if (req.stage === "review") {
      reviewCalls += 1;
      if (rejectOnce && reviewCalls === 1) {
        return {
          ok: true,
          output:
            "Adversarial reviewer found a vacuous proof candidate — looping back to implement",
          reviewVerdict: "changes_requested",
        };
      }
      return {
        ok: true,
        output: "Clean-context adversarial review passed (0 blockers)",
        reviewVerdict: "approved",
      };
    }
    return {
      ok: true,
      output: `${req.stage} completed cleanly`,
    };
  });
  const rt = await openFactoryRuntime({ harness });
  const headSha = "cae0a752099e396040e45cf13961258c46f135f0";
  const timeline: StudioRuntimeStep[] = [];
  const snap = async (label: string, note: string): Promise<void> => {
    const acts = await rt.previewNextActs();
    const tr = rt.trace();
    timeline.push({
      label,
      note,
      proposedActs: acts.map((a) => ({
        id: a.id,
        kind: a.kind,
        payload: a.payload,
      })),
      revision: rt.journal.revision,
      traceTip: tr.at(-1) ?? null,
    });
  };
  await rt.enqueueTask({
    deliveryId: "gh-issue-42",
    headSha,
    maxRetries: 3,
    sourceKind: "webhook",
    stage: "triage",
    taskId: "issue-42",
    worker: "triage",
  });
  await snap(
    "1. Enqueue Webhook (gh-issue-42)",
    "Idempotent journal commit records task at triage."
  );
  await rt.step();
  await snap(
    "2. Run Triage -> Spec",
    "Triage completes; reconciler sees spec requires proof_architecture_signoff human gate and blocks dispatch_stage."
  );
  await rt.step();
  await snap(
    "3. Open Human Gate (Paused)",
    "Task enters waiting_gate. Dispatch cannot proceed until SHA-pinned human approval."
  );
  if (!skipGate) {
    await rt.approveGate(
      "issue-42",
      "proof_architecture_signoff",
      headSha,
      "approved"
    );
    await snap(
      "4. Human Approves Gate on Exact SHA",
      "gate_approval fact committed for cae0a752...; reconciler unlocks dispatch_stage for spec."
    );
    for (let stepNum = 5; stepNum <= 14; stepNum += 1) {
      const res = await rt.step();
      if (res.idle) {
        break;
      }
      const tip = rt.trace().at(-1);
      const stageLabel = tip?.state.stage ?? "done";
      const statusLabel = tip?.state.status ?? "running";
      const actionLabel = tip?.action ?? "step";
      const title =
        actionLabel === "emit_handoff"
          ? `${stepNum}. Emit Handoff (Completed)`
          : `${stepNum}. ${actionLabel} -> ${stageLabel} (${statusLabel})`;
      await snap(
        title,
        `Executed ${res.executedCount} act(s), revision=${res.revision}.`
      );
    }
  }
  const keyPair = await Effect.runPromise(generateSigningKeyPair());
  const verified = await rt.verifyRunTrace(keyPair);
  const pastRevInit = await rt.inspectAsOf(1);
  return {
    envelopeHash: verified.envelope?.payloadHash ?? null,
    pastRevInit,
    timeline,
    traceReport: verified.report,
  };
};
