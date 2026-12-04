#!/usr/bin/env node
// Prints the text of a web page, so the words a claim quotes can be kept
// beside the model and checked against it later.
//
//   node page-text.mjs <url> [--timeout-ms 15000] [--max-bytes 2097152] > sources/<source id>.txt
//
// Enforces HTTP/HTTPS-only URLs, private/loopback/metadata IP SSRF blocking
// (including DNS resolution and every redirect hop), request timeouts, and
// streaming response byte caps. Runs under node or bun.
import { lookup as dnsLookup } from "node:dns/promises";
import { realpathSync } from "node:fs";
import { isIP } from "node:net";
import { fileURLToPath } from "node:url";

export const DEFAULT_TIMEOUT_MS = 15_000;
export const MAX_BYTES = 2 * 1024 * 1024;
export const MAX_REDIRECTS = 5;

const HIDDEN =
  /<(script|style|noscript|template|svg|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const COMMENT = /<!--[\s\S]*?-->/g;
const DECLARATION = /<[!?][^>]*>/g;
const BREAK =
  /<(?:br|hr)\b[^>]*>|<\/(?:p|div|li|tr|h[1-6]|blockquote|section|article|header|footer|table|ul|ol|pre|title|dd|dt)\s*>/gi;
const TAG = /<\/?[a-zA-Z][^>]*>/g;
const ENTITY = /&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi;
const SPACES = /[ \t\f\v\u00a0]+/g;
const AROUND_LINES = / ?\n ?/g;
const BLANK_LINES = /\n{2,}/g;
const IPV4_MAPPED_PREFIX_RE = /^::ffff:/i;
const IPV6_BRACKETS_RE = /^\[(.*)\]$/;
const TRAILING_DOT_RE = /\.$/;
const BLOCKED_HOST_SUFFIXES = [".local", ".localhost", ".internal", ".arpa"];
const BLOCKED_EXACT_HOSTS = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
]);

const NAMED = {
  amp: "&",
  apos: "'",
  gt: ">",
  hellip: "…",
  ldquo: "“",
  lsquo: "‘",
  lt: "<",
  mdash: "—",
  nbsp: " ",
  ndash: "–",
  quot: '"',
  rdquo: "”",
  rsquo: "’",
};

const decodeEntity = (whole, name) => {
  const lower = name.toLowerCase();
  if (lower.startsWith("#x")) {
    return String.fromCodePoint(Number.parseInt(lower.slice(2), 16));
  }
  if (lower.startsWith("#")) {
    return String.fromCodePoint(Number.parseInt(lower.slice(1), 10));
  }
  return NAMED[lower] ?? whole;
};

/**
 * The text a reader sees in a page: no scripts, styles, or tags, one line for
 * each block, and entities as the characters they stand for.
 */
export const htmlToText = (html) =>
  html
    .replace(HIDDEN, " ")
    .replace(COMMENT, " ")
    .replace(DECLARATION, " ")
    .replace(BREAK, "\n")
    .replace(TAG, " ")
    .replace(ENTITY, decodeEntity)
    .replace(SPACES, " ")
    .replace(AROUND_LINES, "\n")
    .replace(BLANK_LINES, "\n")
    .trim();

const isPrivateIpv4 = (ip) => {
  const parts = ip.split(".").map((n) => Number.parseInt(n, 10));
  if (
    parts.length !== 4 ||
    parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
  ) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) {
    return true;
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return true;
  }
  if (a === 169 && b === 254) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  if (a === 198 && (b === 18 || b === 19)) {
    return true;
  }
  if (a >= 224) {
    return true;
  }
  return false;
};

const isPrivateIpv6 = (stripped) => {
  if (stripped === "::" || stripped === "::1") {
    return true;
  }
  if (IPV4_MAPPED_PREFIX_RE.test(stripped)) {
    const mapped = stripped.replace(IPV4_MAPPED_PREFIX_RE, "");
    return isIP(mapped) === 4 ? isPrivateIpv4(mapped) : true;
  }
  const firstHextet = stripped.split(":")[0] ?? "";
  const val = Number.parseInt(firstHextet || "0", 16);
  // fc00::/7 (unique local: 0xfc00..0xfdff), fe80::/10 (link-local: 0xfe80..0xfebf), ff00::/8 (multicast: 0xff00..0xffff)
  return (
    (val >= 0xfc_00 && val <= 0xfd_ff) ||
    (val >= 0xfe_80 && val <= 0xfe_bf) ||
    (val >= 0xff_00 && val <= 0xff_ff)
  );
};

/**
 * Returns true if `address` is a loopback, link-local, RFC1918 private,
 * CGNAT, cloud-metadata, multicast, or IPv4-mapped private IP address.
 */
export const isPrivateIp = (address) => {
  const stripped = String(address)
    .trim()
    .replace(IPV6_BRACKETS_RE, "$1")
    .toLowerCase();
  const kind = isIP(stripped);
  if (kind === 4) {
    return isPrivateIpv4(stripped);
  }
  if (kind === 6) {
    return isPrivateIpv6(stripped);
  }
  return true;
};

/**
 * Validates that a URL uses http/https, contains no embedded credentials,
 * and does not target a blocked local/private/metadata hostname or IP literal.
 */
export const validateFetchUrl = (rawUrl) => {
  let parsed;
  try {
    parsed = new URL(String(rawUrl));
  } catch {
    throw new Error(`Invalid URL: ${String(rawUrl)}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Blocked URL protocol "${parsed.protocol}": only http: and https: are allowed.`
    );
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("Blocked URL containing embedded credentials.");
  }
  const host = parsed.hostname.toLowerCase().replace(TRAILING_DOT_RE, "");
  const unbracketed = host.replace(IPV6_BRACKETS_RE, "$1");
  if (
    host === "" ||
    BLOCKED_EXACT_HOSTS.has(host) ||
    BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))
  ) {
    throw new Error(`Blocked private or local host "${host}".`);
  }
  if (isIP(unbracketed) !== 0 && isPrivateIp(unbracketed)) {
    throw new Error(`Blocked private or loopback IP "${unbracketed}".`);
  }
  return parsed;
};

const assertResolvedHostSafe = async (hostname, lookupFn) => {
  const unbracketed = hostname.replace(IPV6_BRACKETS_RE, "$1");
  if (isIP(unbracketed) !== 0) {
    if (isPrivateIp(unbracketed)) {
      throw new Error(`Blocked private or loopback IP "${unbracketed}".`);
    }
    return;
  }
  const records = await lookupFn(unbracketed, { all: true });
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error(`DNS lookup returned no addresses for "${unbracketed}".`);
  }
  for (const rec of records) {
    if (isPrivateIp(rec.address)) {
      throw new Error(
        `Blocked SSRF target "${unbracketed}" resolving to private IP ${rec.address}.`
      );
    }
  }
};

const readBoundedText = async (response, maxBytes) => {
  const declared = response.headers.get("content-length");
  if (declared !== null) {
    const len = Number.parseInt(declared, 10);
    if (Number.isFinite(len) && len > maxBytes) {
      throw new Error(
        `Response content-length ${len} exceeds max byte cap ${maxBytes}.`
      );
    }
  }
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error(`Response body exceeds max byte cap ${maxBytes}.`);
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(
          `Response stream exceeded max byte cap ${maxBytes} bytes.`
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
};

/**
 * Fetches a public web page safely with SSRF checks on the initial URL and
 * every redirect hop, bounded request timeout, and streaming byte cap.
 */
export const safeFetchText = async (rawUrl, options = {}) => {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? MAX_BYTES;
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECTS;
  const fetchFn = options.fetchFn ?? fetch;
  const lookupFn = options.lookupFn ?? dnsLookup;

  let current = validateFetchUrl(rawUrl);
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    await assertResolvedHostSafe(current.hostname, lookupFn);
    const response = await fetchFn(current.toString(), {
      headers: { "user-agent": "Mozilla/5.0 (compatible; research-reader)" },
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) {
        throw new Error(
          `${current.toString()} returned redirect ${response.status} without Location header.`
        );
      }
      if (hop === maxRedirects) {
        throw new Error(
          `Exceeded max redirect limit (${maxRedirects}) starting from ${rawUrl}.`
        );
      }
      current = validateFetchUrl(new URL(location, current).toString());
      continue;
    }
    if (!response.ok) {
      throw new Error(
        `${current.toString()} answered ${response.status}. Nothing was read, so record the source without claims of its own, or read it another way.`
      );
    }
    const body = await readBoundedText(response, maxBytes);
    const type = response.headers.get("content-type") ?? "";
    return {
      bytes: Buffer.byteLength(body, "utf8"),
      contentType: type,
      finalUrl: current.toString(),
      text: type.includes("html") ? htmlToText(body) : body.trim(),
    };
  }
  throw new Error(`Failed to fetch ${rawUrl}.`);
};

const parseCliArgs = (argv) => {
  let url;
  let timeoutMs = DEFAULT_TIMEOUT_MS;
  let maxBytes = MAX_BYTES;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--timeout-ms" && argv[i + 1] !== undefined) {
      timeoutMs = Number.parseInt(argv[i + 1], 10);
      i += 1;
    } else if (arg === "--max-bytes" && argv[i + 1] !== undefined) {
      maxBytes = Number.parseInt(argv[i + 1], 10);
      i += 1;
    } else if (!arg.startsWith("--") && url === undefined) {
      url = arg;
    }
  }
  return { maxBytes, timeoutMs, url };
};

const main = async (argv) => {
  const { maxBytes, timeoutMs, url } = parseCliArgs(argv);
  if (url === undefined) {
    console.error(
      "Usage: node page-text.mjs <url> [--timeout-ms 15000] [--max-bytes 2097152] > sources/<source id>.txt"
    );
    process.exit(1);
  }
  try {
    const result = await safeFetchText(url, { maxBytes, timeoutMs });
    console.log(result.text);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
};

// True when this file is the program that was started, by whatever path:
// the skill is often installed as a link.
const started = () => {
  try {
    return (
      realpathSync(process.argv[1] ?? "") ===
      realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
};

if (started()) {
  await main(process.argv.slice(2));
}
