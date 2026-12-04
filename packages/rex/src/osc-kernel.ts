// Generated from specs/rex/osc-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified OSC 7501 Program Status and OSC 7577 Program Resume validation, phase-refinement mapping, and byte/record budget kernel for @lionlang/rex.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] blocked_permission phase never maps to working or done and always sets kind=permission (proved: true, proof/valid?: true)
 * - [prove] osc7501SubagentRecordCap equals 31 at the mandatory 64-record floor and 127 at 256 (proved: true, proof/valid?: true)
 * - [prove] canEmitOsc7501 is always false when jsonMode is true or isTty is false (proved: true, proof/valid?: true)
 * - [prove] canEmitOsc7577 is always false without OSC7577_TOKEN or in JSON/pipe mode (proved: true, proof/valid?: true)
 * - [prove] clampOsc7501Progress always stays within [0, 100] (proved: true, proof/valid?: true)
 * - [prove] isSafeOsc7577Command accepts bare names and absolute paths while rejecting relative paths and flags (proved: true, proof/valid?: true)
 */

/** True iff state is one of the six canonical OSC 7501 Program Status Protocol states. */
export const isValidOsc7501State = (state: string): boolean =>
  (state === "idle") || (state === "working") || (state === "done") || (state === "blocked") || (state === "error") || (state === "clear");

/** True iff kind is one of the three canonical OSC 7501 blocked kinds. */
export const isValidOsc7501Kind = (kind: string): boolean =>
  (kind === "permission") || (kind === "question") || (kind === "auth");

const AGENT_PHASE_TO_OSC7501_STATE_TABLE: Readonly<Record<string, string>> = {
  "blocked_auth": "blocked",
  "blocked_permission": "blocked",
  "blocked_question": "blocked",
  "completed": "done",
  "done": "done",
  "error": "error",
  "failed": "error",
  "idle": "idle",
  "ready": "idle",
};

/** Maps @lionlang/agent reactive phases to canonical OSC 7501 states preserving ready<->busy and permission-blocked refinement. */
export const agentPhaseToOsc7501State = (phase: string): string =>
  AGENT_PHASE_TO_OSC7501_STATE_TABLE[phase] ?? "working";

const AGENT_PHASE_TO_OSC7501_KIND_TABLE: Readonly<Record<string, string>> = {
  "blocked_auth": "auth",
  "blocked_permission": "permission",
  "blocked_question": "question",
};

/** Maps blocked @lionlang/agent phases to canonical OSC 7501 kind values, returning empty string otherwise. */
export const agentPhaseToOsc7501Kind = (phase: string): string =>
  AGENT_PHASE_TO_OSC7501_KIND_TABLE[phase] ?? "";

/** Clamps a numeric progress value to an integer in [0, 100]. */
export const clampOsc7501Progress = (value: number): number => {
  if (value <= 0) {
    return 0;
  }
  if (value >= 100) {
    return 100;
  }
  return Math.floor(value);
};

/** Maximum concurrent 2-record subagents fitting inside an OSC 7501 terminal record cap alongside 1 root record: floor((cap - 1) / 2). */
export const osc7501SubagentRecordCap = (tableCap: number): number =>
  tableCap <= 1 ? 0 : Math.floor(((tableCap - 1) / 2));

/** Returns true iff OSC 7501 emission is safe: requires interactive TTY, non-JSON output mode, and not explicitly disabled. */
export const canEmitOsc7501 = (isTty: boolean, jsonMode: boolean, disabled: boolean): boolean =>
  isTty && !(jsonMode) && !(disabled);

/** Returns true iff OSC 7577 Program Resume emission is safe: requires interactive TTY, non-JSON output mode, and OSC7577_TOKEN present. */
export const canEmitOsc7577 = (isTty: boolean, jsonMode: boolean, hasToken: boolean): boolean =>
  isTty && !(jsonMode) && hasToken;

/** Verifies OSC 7501 spec hard ceilings: sequence <= 4096 B, encoded msg <= 2732 B, encoded title <= 256 B, app <= 32 B, id <= 128 B. */
export const isOsc7501WithinByteLimits = (seqBytes: number, msgEncodedBytes: number, titleEncodedBytes: number, appBytes: number, idBytes: number): boolean =>
  (seqBytes >= 0) && (seqBytes <= 4096) && (msgEncodedBytes >= 0) && (msgEncodedBytes <= 2732) && (titleEncodedBytes >= 0) && (titleEncodedBytes <= 256) && (appBytes >= 0) && (appBytes <= 32) && (idBytes >= 0) && (idBytes <= 128);

/** Checks OSC 7501 hierarchical id depth limit (1..8 segments) and total byte cap (1..128 bytes). */
export const isValidOsc7501IdDepth = (segmentCount: number, totalBytes: number): boolean =>
  (segmentCount >= 1) && (segmentCount <= 8) && (totalBytes >= 1) && (totalBytes <= 128);

/** Returns true iff argv[0] is a valid OSC 7577 command: non-empty, does not start with '-', and is either an absolute path or bare command name (never relative). */
export const isSafeOsc7577Command = (cmd: string): boolean =>
  ((cmd).length > 0) && !((cmd).startsWith("-")) && ((cmd).startsWith("/") || !((cmd).includes("/")));

/** Returns true iff reportSec is within the OSC 7577 60-second replay window around nowSec and monotonic relative to lastAcceptedSec. */
export const isOsc7577TimeFresh = (reportSec: number, nowSec: number, lastAcceptedSec: number): boolean =>
  (reportSec > 0) && (reportSec >= lastAcceptedSec) && ((reportSec - nowSec) <= 60) && ((nowSec - reportSec) <= 60);
