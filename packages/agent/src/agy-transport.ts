/**
 * Persistent bidirectional stream-json and one-shot subprocess transport for local headless CLI model sessions (Antigravity agy natively, Claude Code via normalizeEvent into the canonical agy envelope with per-turn usage) in isolated os.tmpdir() with kernel-verified delta-usage accounting and stale-child close guards.
 */

import { type ChildProcess, spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { computeAgyUsageDelta } from "./agy-session-kernel.ts";

export interface AgyTurnEnvelope {
  readonly result: string;
  readonly usage: {
    readonly cachedTokens: number;
    readonly completionTokens: number;
    readonly promptTokens: number;
    readonly reasoningTokens: number;
  };
}

export interface AgySubprocessRunnerConfig {
  readonly agyBin: string;
  readonly buildCliArgs: (
    modelId: string,
    effort: string | undefined,
    prompt: string,
    jsonSchema?: string | undefined
  ) => readonly string[];
  readonly buildPersistentArgs: (
    modelId: string,
    effort: string | undefined,
    resumeConversationId?: string | undefined,
    jsonSchema?: string | undefined
  ) => readonly string[];
  readonly cumulativeUsage?: boolean | undefined;
  readonly effort: string | undefined;
  readonly formatInputLine: (content: string) => string;
  readonly modelId: string;
  readonly normalizeEvent?:
    | ((ev: Readonly<Record<string, unknown>>) => Record<string, unknown>)
    | undefined;
  readonly onLogChunk:
    | ((stream: "stderr" | "stdout", chunk: string) => void)
    | undefined;
  readonly parseStreamOutput: (rawStdout: string) => {
    readonly result: string;
    readonly usage: {
      readonly cachedTokens: number;
      readonly completionTokens: number;
      readonly promptTokens: number;
      readonly reasoningTokens: number;
    };
  };
  readonly resolvedSchema: string | undefined;
  readonly timeoutMs: number;
}

export interface AgySubprocessRunner {
  readonly closeSession: () => void;
  readonly getConversationId: () => string;
  readonly isAlive: () => boolean;
  readonly resetSession: () => void;
  readonly sendOneShotTurn: (
    promptText: string,
    schemaOverride?: string | undefined
  ) => Promise<AgyTurnEnvelope>;
  readonly sendPersistentTurn: (
    promptText: string,
    resumeId: string | undefined
  ) => Promise<AgyTurnEnvelope>;
}

/** Creates the persistent bidirectional stream-json + one-shot child_process transport used by createAgyModelAdapter. */
export const createAgySubprocessRunner = (
  cfg: AgySubprocessRunnerConfig
): AgySubprocessRunner => {
  const buildAgyCliArgs = cfg.buildCliArgs;
  const buildAgyPersistentArgs = cfg.buildPersistentArgs;
  const formatAgyStreamInputLine = cfg.formatInputLine;
  const parseAgyStreamJsonOutput = cfg.parseStreamOutput;
  const agyBin = cfg.agyBin;
  const modelId = cfg.modelId;
  const effort = cfg.effort;
  const timeoutMs = cfg.timeoutMs;
  const resolvedSchema = cfg.resolvedSchema;
  const onLogChunk = cfg.onLogChunk;
  const normalizeEvent = cfg.normalizeEvent;
  const cumulativeUsage = cfg.cumulativeUsage !== false;
  let activeChild = null as ChildProcess | null;
  let conversationId = "";
  let prevPromptTok = 0;
  let prevCompTok = 0;
  let prevCacheTok = 0;
  let prevReasonTok = 0;
  let stdoutBuf = "";
  let errOut = "";
  let pendingTurn = null as {
    accumText: string;
    readonly reject: (e: Error) => void;
    readonly resolve: (v: {
      readonly result: string;
      readonly usage: {
        readonly cachedTokens: number;
        readonly completionTokens: number;
        readonly promptTokens: number;
        readonly reasoningTokens: number;
      };
    }) => void;
    readonly timer: ReturnType<typeof setTimeout> | undefined;
  } | null;
  const closeSession = (): void => {
    if (pendingTurn !== null) {
      const pt = pendingTurn;
      pendingTurn = null;
      if (pt.timer !== undefined) {
        clearTimeout(pt.timer);
      }
      pt.reject(new Error("Agy persistent stream-json session closed."));
    }
    if (activeChild !== null) {
      const ch = activeChild;
      activeChild = null;
      try {
        if (ch.stdin !== null && ch.stdin !== undefined) {
          ch.stdin.end();
        }
      } catch (_e1) {
        undefined;
      }
      try {
        if (ch.exitCode === null && !ch.killed) {
          ch.kill("SIGTERM");
        }
      } catch (_e2) {
        undefined;
      }
      try {
        ch.unref();
      } catch (_e3) {
        undefined;
      }
    }
  };
  const processNdjsonLine = (rawLine: string): void => {
    const line = rawLine.trim();
    if (line.length === 0 || !line.startsWith("{")) {
      return;
    }
    try {
      const rawEv = JSON.parse(line) as Record<string, unknown>;
      const ev = normalizeEvent === undefined ? rawEv : normalizeEvent(rawEv);
      const evType = ev["event"];
      if (typeof evType !== "string") {
        return;
      }
      if (
        typeof ev.conversation_id === "string" &&
        (ev.conversation_id as string).length > 0
      ) {
        conversationId = ev.conversation_id as string;
      }
      if (evType === "step_update" && pendingTurn !== null) {
        const su = (ev.step_update ?? {}) as Record<string, unknown>;
        if (typeof su.text_delta === "string") {
          pendingTurn.accumText = `${pendingTurn.accumText}${su.text_delta as string}`;
        }
      }
      if (evType === "result" && pendingTurn !== null) {
        const pt = pendingTurn;
        pendingTurn = null;
        if (pt.timer !== undefined) {
          clearTimeout(pt.timer);
        }
        if (activeChild !== null) {
          try {
            activeChild.unref();
          } catch (_uErr) {
            undefined;
          }
        }
        const r = (ev.result ?? {}) as Record<string, unknown>;
        if (typeof r.conversation_id === "string") {
          conversationId = r.conversation_id as string;
        }
        const rStatus =
          typeof r.status === "string" ? (r.status as string) : "SUCCESS";
        const rErr = typeof r.error === "string" ? (r.error as string) : "";
        if (rStatus === "ERROR" || rErr.length > 0) {
          pt.reject(
            new Error(
              `agy stream-json turn error: ${rErr.length > 0 ? rErr : rStatus}`
            )
          );
          return;
        }
        const structured = r.structured_output;
        const resultText =
          structured !== undefined && structured !== null
            ? typeof structured === "string"
              ? (structured as string)
              : JSON.stringify(structured)
            : typeof r.response === "string"
              ? (r.response as string)
              : pt.accumText;
        const u = (r.usage ?? {}) as Record<string, unknown>;
        const currPrompt = Number(u.input_tokens ?? 0);
        const currComp = Number(u.output_tokens ?? 0);
        const currCache = Number(u.cache_read_tokens ?? 0);
        const currReason = Number(u.thinking_tokens ?? 0);
        const deltaPrompt = cumulativeUsage
          ? computeAgyUsageDelta(currPrompt, prevPromptTok)
          : Math.max(0, currPrompt);
        const deltaComp = cumulativeUsage
          ? computeAgyUsageDelta(currComp, prevCompTok)
          : Math.max(0, currComp);
        const deltaCache = cumulativeUsage
          ? computeAgyUsageDelta(currCache, prevCacheTok)
          : Math.max(0, currCache);
        const deltaReason = cumulativeUsage
          ? computeAgyUsageDelta(currReason, prevReasonTok)
          : Math.max(0, currReason);
        prevPromptTok = Math.max(prevPromptTok, currPrompt);
        prevCompTok = Math.max(prevCompTok, currComp);
        prevCacheTok = Math.max(prevCacheTok, currCache);
        prevReasonTok = Math.max(prevReasonTok, currReason);
        pt.resolve({
          result: resultText,
          usage: {
            cachedTokens: deltaCache,
            completionTokens: deltaComp,
            promptTokens: deltaPrompt,
            reasoningTokens: deltaReason,
          },
        });
      }
    } catch (_ndErr) {
      undefined;
    }
  };
  const ensurePersistentChild = (
    resumeId: string | undefined
  ): ChildProcess => {
    if (
      activeChild !== null &&
      activeChild.exitCode === null &&
      !activeChild.killed
    ) {
      return activeChild;
    }
    const ch = spawn(
      agyBin,
      buildAgyPersistentArgs(modelId, effort, resumeId, resolvedSchema),
      { cwd: tmpdir(), stdio: ["pipe", "pipe", "pipe"] }
    );
    activeChild = ch;
    stdoutBuf = "";
    errOut = "";
    if (ch.stdout !== null && ch.stdout !== undefined) {
      ch.stdout.on("data", (chunk: Buffer) => {
        if (activeChild !== ch) {
          return;
        }
        const s = chunk.toString("utf8");
        if (onLogChunk !== undefined) {
          onLogChunk.call(undefined, "stdout", s);
        }
        stdoutBuf = `${stdoutBuf}${s}`;
        const parts = stdoutBuf.split("\n");
        stdoutBuf = parts.pop() ?? "";
        for (const part of parts) {
          processNdjsonLine(part);
        }
      });
    }
    if (ch.stderr !== null && ch.stderr !== undefined) {
      ch.stderr.on("data", (chunk: Buffer) => {
        if (activeChild !== ch) {
          return;
        }
        const s = chunk.toString("utf8");
        errOut = `${errOut}${s}`.slice(-4000);
        if (onLogChunk !== undefined) {
          onLogChunk.call(undefined, "stderr", s);
        }
      });
    }
    ch.on("error", (e: Error) => {
      if (activeChild !== ch) {
        return;
      }
      if (activeChild === ch) {
        activeChild = null;
      }
      if (pendingTurn !== null) {
        const pt = pendingTurn;
        pendingTurn = null;
        if (pt.timer !== undefined) {
          clearTimeout(pt.timer);
        }
        pt.reject(e);
      }
    });
    ch.on("close", (code: number | null) => {
      if (activeChild !== ch) {
        return;
      }
      if (stdoutBuf.length > 0) {
        processNdjsonLine(stdoutBuf);
        stdoutBuf = "";
      }
      if (activeChild === ch) {
        activeChild = null;
      }
      if (pendingTurn !== null) {
        const pt = pendingTurn;
        pendingTurn = null;
        if (pt.timer !== undefined) {
          clearTimeout(pt.timer);
        }
        pt.reject(
          new Error(
            `agy persistent stream-json exited with code ${code ?? -1}: ${errOut.slice(0, 500)}`
          )
        );
      }
    });
    return ch;
  };
  const sendPersistentTurn = (
    promptText: string,
    resumeId: string | undefined
  ) =>
    new Promise<{
      readonly result: string;
      readonly usage: {
        readonly cachedTokens: number;
        readonly completionTokens: number;
        readonly promptTokens: number;
        readonly reasoningTokens: number;
      };
    }>(
      (
        resolve: (v: {
          readonly result: string;
          readonly usage: {
            readonly cachedTokens: number;
            readonly completionTokens: number;
            readonly promptTokens: number;
            readonly reasoningTokens: number;
          };
        }) => void,
        reject: (e: Error) => void
      ) => {
        const ch = ensurePersistentChild(resumeId);
        try {
          ch.ref();
        } catch (_rErr) {
          undefined;
        }
        const timer =
          timeoutMs > 0
            ? setTimeout(() => {
                if (pendingTurn !== null) {
                  const pt = pendingTurn;
                  pendingTurn = null;
                  closeSession();
                  pt.reject(
                    new Error(
                      `agy persistent stream-json timed out after ${timeoutMs}ms`
                    )
                  );
                }
              }, timeoutMs)
            : undefined;
        pendingTurn = { accumText: "", reject, resolve, timer };
        if (ch.stdin === null) {
          closeSession();
          return;
        }
        return ch.stdin.write(formatAgyStreamInputLine(promptText));
      }
    );
  const sendOneShotTurn = (
    promptText: string,
    schemaOverride: string | undefined = resolvedSchema
  ) =>
    new Promise<{
      readonly result: string;
      readonly usage: {
        readonly cachedTokens: number;
        readonly completionTokens: number;
        readonly promptTokens: number;
        readonly reasoningTokens: number;
      };
    }>(
      (
        resolve: (v: {
          readonly result: string;
          readonly usage: {
            readonly cachedTokens: number;
            readonly completionTokens: number;
            readonly promptTokens: number;
            readonly reasoningTokens: number;
          };
        }) => void,
        reject: (e: Error) => void
      ) => {
        const child = spawn(
          agyBin,
          buildAgyCliArgs(modelId, effort, promptText, schemaOverride),
          { cwd: tmpdir(), stdio: ["pipe", "pipe", "pipe"] }
        );
        child.stdin.end();
        let out = "";
        let oneErr = "";
        let settled = false;
        const timer =
          timeoutMs > 0
            ? setTimeout(() => {
                if (!settled) {
                  settled = true;
                  child.kill("SIGKILL");
                  reject(new Error(`agy CLI timed out after ${timeoutMs}ms`));
                }
              }, timeoutMs)
            : undefined;
        child.stdout.on("data", (chunk: Buffer) => {
          const s = chunk.toString("utf8");
          out = `${out}${s}`;
          if (onLogChunk !== undefined) {
            onLogChunk.call(undefined, "stdout", s);
          }
        });
        child.stderr.on("data", (chunk: Buffer) => {
          const s = chunk.toString("utf8");
          oneErr = `${oneErr}${s}`;
          if (onLogChunk !== undefined) {
            onLogChunk.call(undefined, "stderr", s);
          }
        });
        child.on("error", (e: Error) => {
          if (!settled) {
            settled = true;
            if (timer !== undefined) {
              clearTimeout(timer);
            }
            reject(e);
          }
        });
        return child.on("close", (code: number | null) => {
          if (!settled) {
            settled = true;
            if (timer !== undefined) {
              clearTimeout(timer);
            }
            if (code === 0) {
              const parsed = parseAgyStreamJsonOutput(out);
              resolve({ result: parsed.result, usage: parsed.usage });
            } else {
              reject(
                new Error(
                  `agy CLI exited with code ${code ?? -1}: ${oneErr.slice(0, 500)}`
                )
              );
            }
          }
        });
      }
    );
  return {
    closeSession,
    getConversationId: () => conversationId,
    isAlive: () =>
      activeChild !== null &&
      activeChild.exitCode === null &&
      !activeChild.killed,
    resetSession: () => {
      closeSession();
      conversationId = "";
      prevPromptTok = 0;
      prevCompTok = 0;
      prevCacheTok = 0;
      prevReasonTok = 0;
    },
    sendOneShotTurn,
    sendPersistentTurn,
  };
};
