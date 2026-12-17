#!/usr/bin/env node
// Checks that every claim's quote appears, word for word, in the saved text
// of its source.
//
//   node check-quotes.mjs [research folder]
//
// It reads model.json and sources/<source id>.txt in the folder, the current
// one by default. It exits with 1 when a quote is not in its source's text.
// Runs under node or bun.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isMain, projectTopic } from "./lion.mjs";

// Canonical typographic quote/dash/ellipsis normalizer — parity-enforced
// with `@lionlang/core` string primitives and `skills/lion-reasoning/scripts/lib.mjs`
// via `policy/invariants/research-core-parity.json` (zero workspace imports).
const SINGLE_QUOTES = /[\u2018\u2019\u201a\u201b\u2032]/g;
const DOUBLE_QUOTES = /[\u201c\u201d\u201e\u201f\u2033]/g;
const DASHES = /[\u2010-\u2015\u2212]/g;
const ELLIPSIS = /\u2026/g;
const WHITESPACE = /\s+/g;
const SHOWN = 90;

const unquoted = (value) =>
  Array.isArray(value) && value[0] === "quote" && value.length === 2
    ? value[1]
    : value;

/** A character with the marks that combine with it, such as an accent. */
const CLUSTER = /\P{M}\p{M}*|\p{M}+/gsu;
const SPACE = /^\s+$/;

/**
 * Text as it is compared: differences of spacing, line breaks, and
 * typographic quotes and dashes do not count, and every word does. Beside
 * the text, `from` and `to` say where in the original each of its
 * characters came from, so a match can be shown where it stands.
 */
const indexed = (text) => {
  let out = "";
  const from = [];
  const to = [];
  for (const { 0: cluster, index } of text.matchAll(CLUSTER)) {
    const piece = SPACE.test(cluster)
      ? " "
      : cluster
          .normalize("NFKC")
          .replace(SINGLE_QUOTES, "'")
          .replace(DOUBLE_QUOTES, '"')
          .replace(DASHES, "-")
          .replace(ELLIPSIS, "...")
          .replace(WHITESPACE, " ");
    for (const char of piece) {
      // Spacing counts once, and not at all at the start.
      if (char === " " && (out === "" || out.endsWith(" "))) {
        continue;
      }
      out += char;
      from.push(index);
      to.push(index + cluster.length);
    }
  }
  const kept = out.endsWith(" ") ? out.length - 1 : out.length;
  return {
    from: from.slice(0, kept),
    text: out.slice(0, kept),
    to: to.slice(0, kept),
  };
};

export const normalize = (text) =>
  text
    .normalize("NFKC")
    .replace(SINGLE_QUOTES, "'")
    .replace(DOUBLE_QUOTES, '"')
    .replace(DASHES, "-")
    .replace(ELLIPSIS, "...")
    .replace(WHITESPACE, " ")
    .trim();

// Claims in model.json frequently interleave sources, so normalized and
// indexed source texts are cached in bounded Maps: each long source is
// processed once, not once per claim.
const MAX_INDEX_CACHE = 512;
const indexCache = new Map();
const normalizedCache = new Map();

const cachePut = (cache, key, value) => {
  if (cache.size >= MAX_INDEX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }
  cache.set(key, value);
  return value;
};

const indexedSource = (text) => {
  const cached = indexCache.get(text);
  if (cached !== undefined) {
    return cached;
  }
  return cachePut(indexCache, text, indexed(text));
};

const normalizedSource = (text) => {
  const cached = normalizedCache.get(text);
  if (cached !== undefined) {
    return cached;
  }
  return cachePut(normalizedCache, text, normalize(text));
};

/** Whether the quote is in the text, word for word. */
export const hasQuote = (text, quote) => {
  const wanted = normalize(quote);
  return wanted !== "" && normalizedSource(text).includes(wanted);
};

/**
 * Where the quote first stands in the text, as the start and end of that
 * stretch of the original, or undefined when it is not there.
 */
export const whereIn = (text, quote) => {
  const wanted = normalize(quote);
  const { from, text: compared, to } = indexedSource(text);
  const at = wanted === "" ? -1 : compared.indexOf(wanted);
  return at === -1 ? undefined : [from[at], to[at + wanted.length - 1]];
};

/** The claims a saved model holds: each one's id, source, and quote. */
export const claimsOf = (model) =>
  (Array.isArray(model) ? model : [])
    .filter((form) => Array.isArray(form) && form[0] === "fact")
    .flatMap((form) => form.slice(1))
    .filter((fact) => Array.isArray(fact) && fact[0] === "claim")
    .map(([, id, source, quote]) => ({
      id: unquoted(id),
      quote: unquoted(quote),
      source: unquoted(source),
    }));

/**
 * Sorts claims by what their source's saved text shows. `textOf` gives the
 * text saved for a source, or undefined when none was saved.
 */
export const checkQuotes = (claims, textOf) => {
  const result = { found: [], missing: [], unsaved: [] };
  const sourceTextCache = new Map();
  const readCached = (source) => {
    if (sourceTextCache.has(source)) {
      return sourceTextCache.get(source);
    }
    const text = textOf(source);
    sourceTextCache.set(source, text);
    return text;
  };
  for (const claim of claims) {
    const text = readCached(claim.source);
    if (text === undefined) {
      result.unsaved.push(claim);
    } else if (hasQuote(text, String(claim.quote))) {
      result.found.push(claim);
    } else {
      result.missing.push(claim);
    }
  }
  return result;
};

const shorten = (text) =>
  text.length > SHOWN ? `${text.slice(0, SHOWN)}…` : text;

const main = (folder) => {
  const project = projectTopic(folder);
  const modelPath = project?.path ?? join(folder, "model.json");
  if (!existsSync(modelPath)) {
    console.error(
      `There is no model.json in ${folder}. Run this in the research folder, or pass its path.`
    );
    process.exit(1);
  }
  const claims = claimsOf(
    project?.program ?? JSON.parse(readFileSync(modelPath, "utf8"))
  ).filter((c) => !project || project.scaleSources.has(c.source));
  const { found, missing, unsaved } = checkQuotes(claims, (source) => {
    const path = join(folder, "sources", `${source}.txt`);
    return existsSync(path) ? readFileSync(path, "utf8") : undefined;
  });
  console.log(
    `${claims.length} claims: ${found.length} quotes found in their source's text, ${missing.length} not found, ${unsaved.length} with no saved text.`
  );
  for (const claim of missing) {
    console.log(
      `not found  ${claim.id}  sources/${claim.source}.txt  "${shorten(String(claim.quote))}"`
    );
  }
  for (const source of new Set(unsaved.map((claim) => claim.source))) {
    const count = unsaved.filter((claim) => claim.source === source).length;
    console.log(
      `no text    sources/${source}.txt  (${count} ${count === 1 ? "claim" : "claims"})`
    );
  }
  process.exit(missing.length > 0 ? 1 : 0);
};

if (isMain(import.meta.url)) {
  main(resolve(process.argv[2] ?? "."));
}
