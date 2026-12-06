// Generated from specs/ui/worker-rpc.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Shared DOM-free Lion value formatting, error description, and tagged Web Worker RPC framing (preserving CLI load/run aliases for explorer.js alongside site-runtime eval/ui:* messages).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] classifyWorkerRpcKind preserves CLI load/run aliases alongside site UI and eval messages (proved: true, proof/valid?: true)
 */

export interface FormatLionValueOptions {
  readonly compactLength?: number | undefined;
  readonly inlineWidth?: number | undefined;
  readonly maxLength?: number | undefined;
}

export interface RawJsonApi {
  readonly isRawJSON?: (value: unknown) => boolean;
  readonly rawJSON?: (text: string) => unknown;
}

export type WorkerRpcKind = "eval" | "load" | "run" | "ui:dispatch" | "ui:load" | "ui:step" | "unknown";

export const DEFAULT_MAX_OUTPUT_LENGTH: number = 4000;

export const DEFAULT_COMPACT_LENGTH: number = 60;

export const DEFAULT_INLINE_WIDTH: number = 64;

const FUNCTION_MARKER = "\u0000function\u0000";

/** Maps a worker message's type tag (or absence of one with source) onto canonical tagged Worker RPC kinds, preserving CLI load/run aliases for explorer.js. */
export const classifyWorkerRpcKind = (msgType: string, hasSource: boolean): WorkerRpcKind => {
  if (msgType === "load") {
    return "load";
  }
  if (msgType === "run") {
    return "run";
  }
  if (msgType === "ui:load") {
    return "ui:load";
  }
  if (msgType === "ui:step") {
    return "ui:step";
  }
  if (msgType === "ui:dispatch") {
    return "ui:dispatch";
  }
  if ((msgType === "") && hasSource) {
    return "eval";
  }
  return "unknown";
};

/** Extracts a readable message string from an Error instance, a structured-cloned { message } worker payload, or any thrown value. */
export const describeWorkerError = (error: unknown): string => {
  if (error instanceof Error) {
    return error.message;
  }
  if (((typeof error) === "object") && (error !== null) && ((typeof ((error as { readonly message?: unknown })).message) === "string")) {
    return ((error as { readonly message?: unknown })).message as string;
  }
  return String(error);
};

/** Serializes a Lion evaluation result to wire JSON, replacing non-serializable functions with "<function>" and top-level undefined with null. */
export const formatLionJson = (value: unknown): string =>
  JSON.stringify((value === undefined ? null : value), ((_key, item) => (typeof item) === "function" ? "<function>" : item));

const prettyFormatJson = (item: unknown, indent: string, inlineWidth: number, rawJsonApi: RawJsonApi): string => {
  const compact = JSON.stringify(item);
  if ((item === null) || ((typeof item) !== "object") || ((rawJsonApi.isRawJSON !== undefined) && (rawJsonApi.isRawJSON(item) === true)) || ((indent.length + compact.length) <= inlineWidth)) {
    return compact;
  }
  const inner = `${indent}  `;
  const lines = Array.isArray(item) ? item.map(((el) => inner + prettyFormatJson(el, inner, inlineWidth, rawJsonApi))) : (Object.entries(item)).map(((entry) => `${inner}${JSON.stringify(entry[0])}: ${prettyFormatJson(entry[1], inner, inlineWidth, rawJsonApi)}`));
  const isArr = Array.isArray(item);
  const open = isArr ? "[" : "{";
  const close = isArr ? "]" : "}";
  return `${open}\n${lines.join(",\n")}\n${indent}${close}`;
};

/** Formats a Lion evaluation result for human display with compact/pretty JSON layout, <function> markers, raw numeric preservation, and bounded truncation. */
export const formatLionValue = (value: unknown, options: FormatLionValueOptions = {  }): string => {
  if ((typeof value) === "function") {
    return "<function>";
  }
  if (value === undefined) {
    return "undefined";
  }
  const maxLength = options.maxLength ?? DEFAULT_MAX_OUTPUT_LENGTH;
  const compactLength = options.compactLength ?? DEFAULT_COMPACT_LENGTH;
  const inlineWidth = options.inlineWidth ?? DEFAULT_INLINE_WIDTH;
  const rawJsonApi = JSON as RawJsonApi;
  const replacer = (_key: string, item: unknown) => {
  if ((typeof item) === "function") {
    return FUNCTION_MARKER;
  }
  return item === undefined ? null : item;
};
  const showFunctions = (jsonText: string) => jsonText.replaceAll(JSON.stringify(FUNCTION_MARKER), "<function>");
  const digits = (_key: string, item: unknown, context: { source?: string } | undefined) => ((typeof item) === "number") && (context?.source !== undefined) && (rawJsonApi.rawJSON !== undefined) ? rawJsonApi.rawJSON(context.source) : item;
  const json = JSON.stringify(value, replacer);
  if (json === undefined) {
    return String(value);
  }
  const formatted = showFunctions((json.length <= compactLength ? json : prettyFormatJson(JSON.parse(json, (digits as Parameters<typeof JSON.parse>[1])), "", inlineWidth, rawJsonApi)));
  if (formatted.length > maxLength) {
    return `${formatted.slice(0, maxLength)}\n… (${formatted.length - maxLength} more characters)`;
  }
  return formatted;
};
