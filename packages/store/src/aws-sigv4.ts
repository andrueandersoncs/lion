/**
 * Pure WebCrypto AWS Signature Version 4 (`AWS4-HMAC-SHA256`) request signing
 * and strict S3 ListObjectsV2 XML parser (zero Node/Bun dependencies).
 */

export interface AwsV4SignInput {
  readonly accessKeyId: string;
  readonly body?: Uint8Array;
  readonly headers?: Readonly<Record<string, string>>;
  readonly method: string;
  readonly now?: Date;
  readonly region: string;
  readonly secretAccessKey: string;
  readonly service?: string;
  readonly sessionToken?: string;
  readonly url: string;
}

const utf8 = new TextEncoder();

const toHex = (bytes: ArrayBuffer | Uint8Array): string => {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = "";
  for (const b of arr) {
    out += b.toString(16).padStart(2, "0");
  }
  return out;
};

const sha256BytesHex = async (data: Uint8Array): Promise<string> => {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return toHex(await globalThis.crypto.subtle.digest("SHA-256", copy));
};

const hmacSha256 = async (
  key: Uint8Array,
  msg: string
): Promise<Uint8Array> => {
  const keyBuf = new Uint8Array(key.byteLength);
  keyBuf.set(key);
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    "raw",
    keyBuf,
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"]
  );
  const sig = await globalThis.crypto.subtle.sign(
    "HMAC",
    cryptoKey,
    utf8.encode(msg)
  );
  return new Uint8Array(sig);
};

export const encodeRfc3986 = (str: string): string =>
  encodeURIComponent(str).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );

const formatAmzTimestamps = (
  date: Date
): { readonly amzDate: string; readonly dateStamp: string } => {
  const iso = date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
};

const safeDecodeSegment = (seg: string): string => {
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
};

const canonicalPathOf = (url: URL): string => {
  if (url.pathname === "" || url.pathname === "/") {
    return "/";
  }
  return url.pathname
    .split("/")
    .map((seg) => encodeRfc3986(safeDecodeSegment(seg)))
    .join("/");
};

const codePointCompare = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;

const canonicalQueryOf = (url: URL): string => {
  const pairs: [string, string][] = [];
  for (const [k, v] of url.searchParams.entries()) {
    pairs.push([encodeRfc3986(k), encodeRfc3986(v)]);
  }
  pairs.sort((a, b) =>
    a[0] === b[0] ? codePointCompare(a[1], b[1]) : codePointCompare(a[0], b[0])
  );
  return pairs.map(([k, v]) => `${k}=${v}`).join("&");
};

/** Computes AWS Signature Version 4 (`AWS4-HMAC-SHA256`) headers for an S3/R2 HTTP request using pure WebCrypto. */
export const signAwsV4Request = async (
  input: AwsV4SignInput
): Promise<Record<string, string>> => {
  const parsed = new URL(input.url);
  const service = input.service ?? "s3";
  const { amzDate, dateStamp } = formatAmzTimestamps(input.now ?? new Date());
  const payloadHash = await sha256BytesHex(input.body ?? new Uint8Array(0));
  const rawHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.headers ?? {})) {
    rawHeaders[k.toLowerCase()] = v.trim().replace(/\s+/g, " ");
  }
  rawHeaders.host = parsed.host;
  rawHeaders["x-amz-content-sha256"] = payloadHash;
  rawHeaders["x-amz-date"] = amzDate;
  if (input.sessionToken !== undefined) {
    rawHeaders["x-amz-security-token"] = input.sessionToken;
  }
  const sortedNames = Object.keys(rawHeaders).sort();
  const canonicalHeaders = sortedNames
    .map((k) => `${k}:${rawHeaders[k]}\n`)
    .join("");
  const signedHeaders = sortedNames.join(";");
  const canonicalRequest = [
    input.method.toUpperCase(),
    canonicalPathOf(parsed),
    canonicalQueryOf(parsed),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");
  const scope = `${dateStamp}/${input.region}/${service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    await sha256BytesHex(utf8.encode(canonicalRequest)),
  ].join("\n");
  const kDate = await hmacSha256(
    utf8.encode(`AWS4${input.secretAccessKey}`),
    dateStamp
  );
  const kRegion = await hmacSha256(kDate, input.region);
  const kService = await hmacSha256(kRegion, service);
  const kSigning = await hmacSha256(kService, "aws4_request");
  const signature = toHex(await hmacSha256(kSigning, stringToSign));
  return {
    ...rawHeaders,
    authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
};

const decodeXmlEntities = (s: string): string =>
  s
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16))
    )
    .replace(/&#([0-9]+);/g, (_m, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10))
    )
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

/** Strictly parses an S3 ListObjectsV2 XML page, rejecting truncated, malformed, or inconsistent responses. */
export const parseListObjectsV2Xml = (
  xml: string
): { readonly keys: readonly string[]; readonly nextToken?: string } => {
  const root =
    /^\s*(?:<\?xml[^?]*\?>\s*)?<ListBucketResult(?:\s+[^<>]*)?>([\s\S]*)<\/ListBucketResult>\s*$/.exec(
      xml
    )?.[1];
  if (root === undefined) {
    throw new Error("Incomplete S3 ListObjectsV2 page");
  }
  const fields = (tag: string) => {
    const open = root.match(new RegExp(`<${tag}(?=[\\s/>])`, "g")) ?? [];
    const close = root.match(new RegExp(`</${tag}>`, "g")) ?? [];
    const matches = [
      ...root.matchAll(new RegExp(`<${tag}>([^<]*)</${tag}>`, "g")),
    ];
    if (open.length !== matches.length || close.length !== matches.length) {
      throw new Error(`Malformed listing field ${tag}`);
    }
    return matches.map((m) => decodeXmlEntities(m[1] ?? ""));
  };
  const keys = fields("Key");
  const entries = [...root.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)];
  const states = fields("IsTruncated");
  const counts = fields("KeyCount");
  const tokens = fields("NextContinuationToken");
  const state = states[0]?.trim();
  if (
    entries.length !== keys.length ||
    entries.some((e) => e[1]?.match(/<Key>/g)?.length !== 1) ||
    (root.match(/<Contents\b/g)?.length ?? 0) !== keys.length ||
    (root.match(/<\/Contents>/g)?.length ?? 0) !== keys.length ||
    counts.length > 1 ||
    (counts.length === 1 && counts[0]?.trim() !== String(keys.length)) ||
    states.length !== 1 ||
    (state !== "true" && state !== "false") ||
    tokens.length !== (state === "true" ? 1 : 0)
  ) {
    throw new Error("Inconsistent S3 ListObjectsV2 inventory");
  }
  if (state === "false") {
    return { keys };
  }
  const nextToken = tokens[0];
  if (!nextToken?.trim()) {
    throw new Error("Truncated S3 listing lacks a continuation token");
  }
  return { keys, nextToken };
};
