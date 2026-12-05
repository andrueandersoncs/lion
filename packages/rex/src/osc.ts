// Generated from specs/rex/osc.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/rex/src/osc.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { createHash, timingSafeEqual } from "node:crypto";
import { agentPhaseToOsc7501Kind, agentPhaseToOsc7501State, canEmitOsc7501, canEmitOsc7577, clampOsc7501Progress, isOsc7501WithinByteLimits, isOsc7577TimeFresh, isSafeOsc7577Command, isValidOsc7501IdDepth, isValidOsc7501Kind, isValidOsc7501State, osc7501SubagentRecordCap } from "./osc-kernel.ts";

export interface Osc7501Report {
  readonly app?: string;
  readonly id?: string;
  readonly kind?: Osc7501Kind;
  readonly msg?: string;
  readonly progress?: number;
  readonly state: Osc7501State;
  readonly title?: string;
}

export interface Osc7577ResumeReport {
  readonly argv?: readonly string[];
  readonly clear?: boolean;
  readonly cwd?: string;
  readonly pid: number;
  readonly time?: number;
}

export interface OscStreamWriter {
  readonly isTTY?: boolean;
  readonly write: (chunk: string) => unknown;
}

export interface VerifiedOsc7577Report {
  readonly argv?: readonly string[];
  readonly clear: boolean;
  readonly cwd?: string;
  readonly pid: number;
  readonly time: number;
}

export interface Osc7501ReporterOptions {
  readonly app?: string;
  readonly disabled?: boolean;
  readonly jsonMode?: boolean;
  readonly stream?: OscStreamWriter;
  readonly tableCap?: number;
}

export interface Osc7501Reporter {
  readonly activeSubagents: () => readonly string[];
  readonly clearAll: () => boolean;
  readonly clearSubagent: (subagentId: string) => boolean;
  readonly enabled: boolean;
  readonly maxSubagents: number;
  readonly report: (report: Osc7501Report) => boolean;
  readonly reportAgentPhase: (
    phase: string,
    msg?: string,
    progress?: number
  ) => boolean;
  readonly reportSubagent: (
    subagentId: string,
    phase: string,
    msg?: string,
    progress?: number
  ) => boolean;
}

export interface Osc7577ReporterOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly jsonMode?: boolean;
  readonly pid?: number;
  readonly stream?: OscStreamWriter;
}

export interface Osc7577Reporter {
  readonly clear: () => boolean;
  readonly enabled: boolean;
  readonly reportResume: (argv: readonly string[], cwd?: string) => boolean;
}

export type Osc7501State = | "blocked"
  | "clear"
  | "done"
  | "error"
  | "idle"
  | "working";

export type Osc7501Kind = "auth" | "permission" | "question";

const OSC_OPEN = "\u001b]";

const OSC_ST = "\u001b\\";

const SAFE_TOKEN_RE = /^[A-Za-z0-9_.+-]{1,32}$/;

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f-\u009f]/;

const CONTROL_CHAR_RUN_RE = /[\u0000-\u001f\u007f-\u009f]+/g;

const HEX_64_RE = /^[0-9a-f]{64}$/;

const POS_INT_RE = /^[1-9][0-9]*$/;

const SECRET_ARG_RE = /(api[_-]?key|secret|token|password|credential|auth[_-]?token|bearer)=/i;

const sanitizeText = (text: string): string =>
  (text.replace(CONTROL_CHAR_RUN_RE, " ")).trim();

const encodeBase64Truncated = (text: string, maxDecodedBytes: number): string => {
  const clean = sanitizeText(text);
  let buf = Buffer.from(clean, "utf8");
  if (buf.byteLength > maxDecodedBytes) {
    {
      buf = buf.subarray(0, maxDecodedBytes);
      const safeStr = (buf.toString("utf8")).replace(/\uFFFD+$/g, "");
      buf = Buffer.from(safeStr, "utf8");
    }
  }
  return buf.toString("base64");
};

export const isValidOsc7501Id = (id: string): boolean => {
  if (id.length === 0) {
    {
      return false;
    }
  }
  const segments = id.split("/");
  if (!(isValidOsc7501IdDepth(segments.length, Buffer.byteLength(id, "utf8")))) {
    {
      return false;
    }
  }
  return segments.every(((seg) => SAFE_TOKEN_RE.test(seg)));
};

const encodeOptionalField = (text: string | undefined, maxDecodedBytes: number, key: string, pairs: string[]): number => {
  if (!(text)) {
    {
      return 0;
    }
  }
  const encoded = encodeBase64Truncated(text, maxDecodedBytes);
  if (encoded.length === 0) {
    {
      return 0;
    }
  }
  pairs.push(`${key}=${encoded}`);
  return Buffer.byteLength(encoded, "utf8");
};

export const formatOsc7501Sequence = (report: Osc7501Report): string | null => {
  if (!(isValidOsc7501State(report.state))) {
    {
      return null;
    }
  }
  const pairs = [`state=${report.state}`];
  let idBytes = 0;
  if (report.id) {
    {
      if (!(isValidOsc7501Id(report.id))) {
        {
          return null;
        }
      }
      idBytes = Buffer.byteLength(report.id, "utf8");
      pairs.push(`id=${report.id}`);
    }
  }
  if (((report.state === "blocked") && report.kind) && isValidOsc7501Kind(report.kind)) {
    {
      pairs.push(`kind=${report.kind}`);
    }
  }
  const hasProgress = (((report.state === "working") || (report.state === "blocked")) && (report.progress !== undefined)) && Number.isFinite(report.progress);
  if (hasProgress) {
    {
      pairs.push(`progress=${clampOsc7501Progress((report.progress as number))}`);
    }
  }
  let appBytes = 0;
  if (report.app && SAFE_TOKEN_RE.test(report.app)) {
    {
      appBytes = Buffer.byteLength(report.app, "utf8");
      pairs.push(`app=${report.app}`);
    }
  }
  const titleEncodedBytes = encodeOptionalField(report.title, 192, "title", pairs);
  const msgEncodedBytes = encodeOptionalField(report.msg, 2048, "msg", pairs);
  const seq = `${OSC_OPEN}7501;${pairs.join(":")}${OSC_ST}`;
  const seqBytes = Buffer.byteLength(seq, "utf8");
  return isOsc7501WithinByteLimits(seqBytes, msgEncodedBytes, titleEncodedBytes, appBytes, idBytes) ? seq : null;
};

export const computeOsc7577Mac = (bodyBeforeMac: string, token: string): string =>
  ((createHash("sha256")).update(`${bodyBeforeMac}:${token}`, "utf8")).digest("hex");

export const hasPotentialSecretArg = (argv: readonly string[]): boolean =>
  argv.some(((arg) => SECRET_ARG_RE.test(arg)));

const encodeOsc7577Argv = (argv: readonly string[]): string | null => {
  const __d0 = argv;
  const cmd = __d0[0];
  if (((cmd === undefined) || !(isSafeOsc7577Command(cmd))) || hasPotentialSecretArg(argv)) {
    {
      return null;
    }
  }
  const encoded = [] as string[];
  for (const arg of argv) {
    {
      if (CONTROL_CHAR_RE.test(arg)) {
        {
          return null;
        }
      }
      encoded.push((Buffer.from(arg, "utf8")).toString("base64"));
    }
  }
  return encoded.join(",");
};

const parseOsc7577Kv = (bodyBeforeMac: string): Map<string, string> | null => {
  const kv = new Map<string, string>();
  for (const part of bodyBeforeMac.split(":")) {
    {
      const eq = part.indexOf("=");
      if (eq <= 0) {
        {
          return null;
        }
      }
      const key = part.slice(0, eq);
      if (kv.has(key)) {
        {
          return null;
        }
      }
      kv.set(key, part.slice((eq + 1)));
    }
  }
  return kv;
};

const verifyOsc7577Mac = (sequence: string, token: string): string | null => {
  if (!((sequence.startsWith(`${OSC_OPEN}7577;`) && sequence.endsWith(OSC_ST)))) {
    {
      return null;
    }
  }
  const body = sequence.slice((`${OSC_OPEN}7577;`).length, (0 - OSC_ST.length));
  const macIdx = body.lastIndexOf(":mac=");
  if (macIdx <= 0) {
    {
      return null;
    }
  }
  const bodyBeforeMac = body.slice(0, macIdx);
  const mac = body.slice((macIdx + (":mac=").length));
  if (!(HEX_64_RE.test(mac))) {
    {
      return null;
    }
  }
  const expectedMac = computeOsc7577Mac(bodyBeforeMac, token);
  return timingSafeEqual(Buffer.from(mac, "utf8"), Buffer.from(expectedMac, "utf8")) ? bodyBeforeMac : null;
};

export const formatOsc7577Sequence = (report: Osc7577ResumeReport, token: string): string | null => {
  if (((token.length === 0) || !(Number.isInteger(report.pid))) || (report.pid <= 0)) {
    {
      return null;
    }
  }
  const timeSec = ((report.time !== undefined) && Number.isInteger(report.time)) && (report.time > 0) ? report.time : Math.floor((Date.now() / 1000));
  const pairs = [`pid=${report.pid}`, `time=${timeSec}`];
  if (report.clear) {
    {
      pairs.push("clear=1");
    }
  } else {
    {
      const encodedArgs = report.argv && (report.argv.length > 0) ? encodeOsc7577Argv(report.argv) : null;
      if (encodedArgs === null) {
        {
          return null;
        }
      }
      pairs.push(`argv=${encodedArgs}`);
      if (report.cwd) {
        {
          if (!(report.cwd.startsWith("/")) || CONTROL_CHAR_RE.test(report.cwd)) {
            {
              return null;
            }
          }
          pairs.push(`cwd=${(Buffer.from(report.cwd, "utf8")).toString("base64")}`);
        }
      }
    }
  }
  const bodyBeforeMac = pairs.join(":");
  const mac = computeOsc7577Mac(bodyBeforeMac, token);
  return `${OSC_OPEN}7577;${bodyBeforeMac}:mac=${mac}${OSC_ST}`;
};

export const verifyOsc7577Sequence = (sequence: string, token: string, nowSec: number, lastAcceptedSec = 0): VerifiedOsc7577Report | null => {
  const bodyBeforeMac = verifyOsc7577Mac(sequence, token);
  const kv = bodyBeforeMac ? parseOsc7577Kv(bodyBeforeMac) : null;
  if (!(kv)) {
    {
      return null;
    }
  }
  const pidStr = kv.get("pid");
  const timeStr = kv.get("time");
  if (!((((pidStr && POS_INT_RE.test(pidStr)) && timeStr) && POS_INT_RE.test(timeStr)))) {
    {
      return null;
    }
  }
  const pid = Number(pidStr);
  const time = Number(timeStr);
  if (!(isOsc7577TimeFresh(time, nowSec, lastAcceptedSec))) {
    {
      return null;
    }
  }
  const hasClear = kv.get("clear") === "1";
  const argvRaw = kv.get("argv");
  if (hasClear === (argvRaw !== undefined)) {
    {
      return null;
    }
  }
  if (hasClear) {
    {
      return { "clear": true, pid, time };
    }
  }
  if (!(argvRaw)) {
    {
      return null;
    }
  }
  const argv = (argvRaw.split(",")).map(((b64) => (Buffer.from(b64, "base64")).toString("utf8")));
  if (((argv[0] === undefined) || !(isSafeOsc7577Command(argv[0]))) || argv.some(((a) => CONTROL_CHAR_RE.test(a)))) {
    {
      return null;
    }
  }
  const cwdRaw = kv.get("cwd");
  const cwd = cwdRaw ? (Buffer.from(cwdRaw, "base64")).toString("utf8") : undefined;
  if ((cwd !== undefined) && (!(cwd.startsWith("/")) || CONTROL_CHAR_RE.test(cwd))) {
    {
      return null;
    }
  }
  return { argv, "clear": false, ...((cwd === undefined ? {  } : { cwd })), pid, time };
};

export const createOsc7501Reporter = (options: Osc7501ReporterOptions = {  }): Osc7501Reporter => {
  const stream = options.stream ?? process.stderr;
  const app = options.app ?? "lion";
  const disabled = options.disabled ?? (process.env.LION_NO_OSC === "1");
  const jsonMode = options.jsonMode ?? false;
  const enabled = canEmitOsc7501(Boolean(stream.isTTY), jsonMode, disabled);
  const maxSubagents = osc7501SubagentRecordCap((options.tableCap ?? 64));
  const subagents = new Set<string>();
  const emit = (rep: Osc7501Report) => {
  if (!(enabled)) {
    {
      return false;
    }
  }
  const seq = formatOsc7501Sequence({ app, ...(rep) });
  if (seq === null) {
    {
      return false;
    }
  }
  stream.write(seq);
  return true;
};
  return { "activeSubagents": (() => [...(subagents)]), "clearAll": (() => {
  subagents.clear();
  return emit({ "state": "clear" });
}), "clearSubagent": ((subagentId: string) => {
  subagents.delete(subagentId);
  return emit({ "id": `subagent/${subagentId}`, "state": "clear" });
}), enabled, maxSubagents, "report": emit, "reportAgentPhase": ((phase, msg, progress) => {
  const state = agentPhaseToOsc7501State(phase) as Osc7501State;
  const kindRaw = agentPhaseToOsc7501Kind(phase);
  return emit({ ...((kindRaw === "" ? {  } : { "kind": (kindRaw as Osc7501Kind) })), ...((msg === undefined ? {  } : { msg })), ...((progress === undefined ? {  } : { progress })), state });
}), "reportSubagent": ((subagentId, phase, msg, progress) => {
  if (!(subagents.has(subagentId))) {
    {
      if (subagents.size >= maxSubagents) {
        {
          return false;
        }
      }
      subagents.add(subagentId);
    }
  }
  const state = agentPhaseToOsc7501State(phase) as Osc7501State;
  const kindRaw = agentPhaseToOsc7501Kind(phase);
  return emit({ "id": `subagent/${subagentId}`, ...((kindRaw === "" ? {  } : { "kind": (kindRaw as Osc7501Kind) })), ...((msg === undefined ? {  } : { msg })), ...((progress === undefined ? {  } : { progress })), state, "title": `subagent:${subagentId}` });
}) };
};

export const createOsc7577Reporter = (options: Osc7577ReporterOptions = {  }): Osc7577Reporter => {
  const stream = options.stream ?? process.stderr;
  const env = options.env ?? process.env;
  const token = env.OSC7577_TOKEN ?? "";
  const pid = options.pid ?? process.pid;
  const enabled = canEmitOsc7577(Boolean(stream.isTTY), (options.jsonMode ?? false), (token.length > 0));
  return { "clear": (() => {
  if (!(enabled)) {
    {
      return false;
    }
  }
  const seq = formatOsc7577Sequence({ "clear": true, pid }, token);
  if (seq === null) {
    {
      return false;
    }
  }
  stream.write(seq);
  return true;
}), enabled, "reportResume": ((argv, cwd) => {
  if (!(enabled)) {
    {
      return false;
    }
  }
  const seq = formatOsc7577Sequence({ argv, ...((cwd === undefined ? {  } : { cwd })), pid }, token);
  if (seq === null) {
    {
      return false;
    }
  }
  stream.write(seq);
  return true;
}) };
};
