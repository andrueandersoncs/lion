// Generated from specs/cli/client-helpers.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure URL routing, query-string assembly, HTTP header construction, error payload extraction, and SSE frame buffering/parsing extracted from packages/cli/src/client.ts.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

export interface ParsedSseRawBlock {
  readonly dataJson: string;
  readonly eventName: string;
}

export interface ClientErrorPayload {
  readonly message: string;
  readonly tag: string;
}

export interface SseBufferSplit {
  readonly blocks: readonly string[];
  readonly rest: string;
}

export const TRAILING_SLASHES: RegExp = /\/+$/;

/** Removes trailing slashes from a Lion server base URL. */
export const stripTrailingSlashes = (baseUrl: string): string =>
  baseUrl.replace(TRAILING_SLASHES, "");

/** Builds a global or tenant-scoped request URL for LionClient. */
export const buildClientRouteUrl = (baseUrl: string, path: string, tenantId: string | undefined, globalRoute: boolean): string => {
  if (globalRoute || (tenantId === undefined)) {
    return `${baseUrl}${path}`;
  }
  return `${baseUrl}/v1/tenants/${encodeURIComponent(tenantId)}${path}`;
};

/** Builds JSON content-type and optional Bearer authorization headers for LionClient. */
export const buildClientHeaders = (authToken: string | undefined, withJson: boolean): Record<string, string> => {
  const headers = {  } as Record<string, string>;
  if (withJson) {
    headers["content-type"] = "application/json; charset=utf-8";
  }
  if (authToken !== undefined) {
    headers["authorization"] = `Bearer ${authToken}`;
  }
  return headers;
};

/** Appends non-undefined key/value query parameters onto a base route path. */
export const appendOptionalQuery = (path: string, entries: readonly (readonly [string, string | undefined])[]): string => {
  const params = new URLSearchParams();
  for (const entry of entries) {
    if (entry[1] !== undefined) {
      params.set(entry[0], (entry[1] as string));
    }
  }
  const qs = params.toString();
  if (qs === "") {
    return path;
  }
  return `${path}?${qs}`;
};

/** Converts an optional boolean flag to its string query-parameter value or undefined. */
export const optionalBoolParam = (flag: boolean | undefined): string | undefined =>
  flag === undefined ? undefined : String(flag);

/** Extracts normalized error message and tag from a parsed HTTP error body. */
export const extractClientErrorPayload = (parsed: Readonly<Record<string, unknown>>, status: number, statusText: string): ClientErrorPayload => {
  const message = (typeof parsed.error) === "string" ? (parsed.error as string) : `HTTP ${status} ${statusText}`;
  const tag = (typeof parsed.tag) === "string" ? (parsed.tag as string) : "HttpError";
  return { message, tag };
};

/** Splits an accumulated SSE text buffer on blank-line boundaries into trimmed non-empty blocks and trailing remainder. */
export const splitSseBuffer = (input: string): SseBufferSplit => {
  const blocks = [] as string[];
  let rest = input;
  let boundary = rest.indexOf("\n\n");
  while (boundary >= 0) {
    {
      const block = (rest.slice(0, boundary)).trim();
      rest = rest.slice((boundary + 2));
      if (block !== "") {
        (blocks).push(block);
      }
      boundary = rest.indexOf("\n\n");
    }
  }
  return { blocks, rest };
};

/** Parses a raw SSE frame block into its event name and concatenated JSON data string, or undefined if no data lines exist. */
export const parseRawSseBlock = (block: string): ParsedSseRawBlock | undefined => {
  let eventName = "message";
  const dataLines = [] as string[];
  for (const line of block.split("\n")) {
    if (line.startsWith("event:")) {
      eventName = (line.slice(6)).trim();
    } else if (line.startsWith("data:")) {
      (dataLines).push((line.slice(5)).trim());
    }
  }
  if (dataLines.length === 0) {
    return undefined;
  }
  return { "dataJson": dataLines.join("\n"), eventName };
};
