// Generated from specs/ui/share-codec.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Single-source DOM-free #deflate-raw share fragment framing, base64url encoding/decoding, envelope parsing, and allowlist validation shared by @lionlang/ui, static-viewer, and @lionlang/cli.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] formatShareUrl joins viewerUrl, fragment, and route with # and ~ (proved: true, proof/valid?: true)
 */

import { exceedsShareUrlBudget, isShareableFormatVersion, isValidShareWord, SHARE_LINK_FORMAT, SHARE_LINK_MAX_BYTES } from "./share-contract-kernel.ts";
import { isRecord } from "./types.ts";

export { exceedsShareUrlBudget, isShareableFormatVersion, isValidShareWord, SHARE_LINK_FORMAT, SHARE_LINK_MAX_BYTES } from "./share-contract-kernel.ts";

export interface ShareEnvelope {
  readonly format: number;
  readonly lion: string;
  readonly page: unknown;
}

export interface ShareFragmentEncodeResult {
  readonly bytes: number;
  readonly exceedsBudget: boolean;
  readonly fragment: string;
  readonly url: string;
}

export type ShareEnvelopeDecodeResult = | { readonly format: number; readonly lion: string; readonly ok: true; readonly page: unknown }
  | { readonly ok: false; readonly reason: string };

const HASH_PREFIX_RE = /^#/;

const TRAILING_B64_PAD_RE = /=+$/;

/** Converts standard base64 into unpadded URL-safe base64url. */
export const toBase64Url = (standardBase64: string): string =>
  ((standardBase64.replaceAll("+", "-")).replaceAll("/", "_")).replace(TRAILING_B64_PAD_RE, "");

/** Converts URL-safe base64url back into padded standard base64. */
export const fromBase64Url = (base64Url: string): string => {
  const b64 = (base64Url.replaceAll("-", "+")).replaceAll("_", "/");
  const rem = b64.length % 4;
  const pad = rem === 0 ? "" : ("=").repeat((4 - rem));
  return `${b64}${pad}`;
};

/** Extracts the raw base64url payload from a URL hash or fragment string, stripping any leading # and ~route suffix. */
export const extractShareFragmentPayload = (hashOrFragment: string): string => {
  const clean = hashOrFragment.replace(HASH_PREFIX_RE, "");
  return (clean.split("~"))[0] ?? "";
};

/** Formats a viewer URL with a #fragment~route hash. */
export const formatShareUrl = (viewerUrl: string, fragment: string, route = "change"): string =>
  `${viewerUrl}${"#"}${fragment}${"~"}${route}`;

/** Recursively validates all kind/presence/ch enum words in an untrusted payload against share-contract-kernel. */
export const validSharePayloadWords = (x: unknown): boolean => {
  if (Array.isArray(x)) {
    return x.every(((item) => validSharePayloadWords(item)));
  }
  if (isRecord(x)) {
    for (const entry of Object.entries(x)) {
      {
        const k = entry[0];
        const v = entry[1];
        if (((k === "kind") || (k === "presence") || (k === "ch")) && ((typeof v) === "string") && !(isValidShareWord(k, v))) {
          return false;
        }
        if (!(validSharePayloadWords(v))) {
          return false;
        }
      }
    }
  }
  return true;
};

/** Validates a decoded share envelope object (format version, Lion version string, and strict payload allowlist). */
export const validateShareEnvelope = (raw: unknown): ShareEnvelopeDecodeResult => {
  if (!(isRecord(raw))) {
    return { "ok": false, "reason": "Invalid fragment envelope" };
  }
  const fmt = raw.format;
  const lionVer = raw.lion;
  if (!((((typeof fmt) === "number") && Number.isFinite(fmt))) || ((typeof lionVer) !== "string")) {
    return { "ok": false, "reason": "Invalid fragment envelope" };
  }
  if (!(isShareableFormatVersion(fmt))) {
    return { "ok": false, "reason": `Unsupported fragment format version: ${fmt}` };
  }
  const page = raw.page;
  if (!(validSharePayloadWords(page))) {
    return { "ok": false, "reason": "Fragment payload failed strict allowlist validation" };
  }
  return { "format": fmt, "lion": lionVer, "ok": true, page };
};

/** Builds the canonical JSON envelope string for a zero-server share fragment. */
export const buildShareEnvelopeJson = (page: unknown, lionVersion: string): string =>
  JSON.stringify({ "format": SHARE_LINK_FORMAT, "lion": lionVersion, page });

/** Decodes and allowlist-validates a zero-server #deflate-raw URL hash or fragment using Web standard DecompressionStream("deflate-raw"). */
export const decodeShareFragmentAsync = async (hashOrFragment: string): Promise<ShareEnvelope | null> => {
  const rawPart = extractShareFragmentPayload(hashOrFragment);
  if (rawPart === "") {
    return null;
  }
  const b64 = fromBase64Url(rawPart);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  const ds = new DecompressionStream("deflate-raw");
  const stream = ((new Blob([bytes])).stream()).pipeThrough(ds);
  const text = await (new Response(stream)).text();
  const parsed = JSON.parse(text);
  const checked = validateShareEnvelope(parsed);
  if (!(checked.ok)) {
    throw new Error("Fragment payload rejected by format/allowlist validator");
  }
  return { "format": checked.format, "lion": checked.lion, "page": checked.page };
};
