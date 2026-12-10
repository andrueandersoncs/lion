// What the pages of lionlang.dev decide without touching a page. It is kept
// apart from the scripts that read and change the page so that the tests of
// packages/site-runtime can check it for any page.

/**
 * How long a program ran, as an example shows it. A program that did not
 * run, such as one that is not JSON, has no time and shows none.
 *
 * @param {number | undefined} ms
 */
export const timeLabel = (ms) => {
  if (ms === undefined) {
    return "";
  }
  if (ms < 1) {
    return "<1 ms";
  }
  return `${ms < 10 ? ms.toFixed(1) : Math.round(ms)} ms`;
};

/**
 * Which section of a document is being read: its place among the sections
 * that "On this page" lists, or -1 above the first.
 *
 * A link to a section scrolls its heading to the page's scroll padding and
 * the heading's scroll margin below the top of the window, so a section is
 * reached once its heading is that high. Three rules follow:
 *
 * - The section being read is the last one reached.
 * - At the end of a page, that is the last section, whose heading may never
 *   get that high.
 * - A section a link was followed to is the one being read for as long as
 *   the page stays where the link left it, however high its heading got.
 *
 * @param {object} page
 * @param {readonly number[]} page.tops How far each section's heading is below the top of the window.
 * @param {readonly number[]} page.margins Each heading's scroll-margin-top.
 * @param {number} page.padding The page's scroll-padding-top.
 * @param {number} page.scrolled How far the page is scrolled.
 * @param {number} page.end How far the page can scroll.
 * @param {number} page.named The section the URL's fragment names, or -1.
 * @param {number} page.leftAt How far the page was scrolled when the URL's fragment was last followed.
 */
export const sectionBeingRead = ({
  tops,
  margins,
  padding,
  scrolled,
  end,
  named,
  leftAt,
}) => {
  if (named >= 0 && scrolled === leftAt) {
    return named;
  }
  if (scrolled > 0 && scrolled >= end - 1) {
    return tops.length - 1;
  }
  // A pixel of slack, since a browser scrolls to a whole or part pixel.
  return tops.findLastIndex((top, at) => top <= padding + margins[at] + 1);
};

const STATIC_TOKEN_RE = /[\p{L}\p{N}_]+/gu;

/**
 * Tokenizes text using the same NFKC lowercase identifier rules as
 * `@lionlang/core/logic/search-index` (`IDENTIFIER_ANALYZER`) without bundling core.
 *
 * @param {string} text
 * @returns {string[]}
 */
export const tokenizeStaticSearch = (text) => {
  const norm = String(text ?? "").normalize("NFKC");
  const out = [];
  for (const match of norm.matchAll(STATIC_TOKEN_RE)) {
    const tok = (match[0] ?? "").toLowerCase();
    if (tok.length > 0) {
      out.push(tok);
      if (tok.includes("_")) {
        for (const part of tok.split("_")) {
          if (part.length > 0) {
            out.push(part);
          }
        }
      }
    }
  }
  return out;
};

const osaCellValue = (a, b, i, j, prev2, prev, curr) => {
  const cost = a[i - 1] === b[j - 1] ? 0 : 1;
  let val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
  if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
    val = Math.min(val, prev2[j - 2] + 1);
  }
  return val;
};

/**
 * Bounded Optimal String Alignment (OSA) edit distance capped at `maxEdits`.
 *
 * @param {string} a
 * @param {string} b
 * @param {number} maxEdits
 * @returns {number}
 */
export const osaDistanceBounded = (a, b, maxEdits) => {
  if (a === b) {
    return 0;
  }
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxEdits) {
    return maxEdits + 1;
  }
  let prev2 = new Array(lb + 1).fill(0);
  let prev = Array.from({ length: lb + 1 }, (_, j) => j);
  let curr = new Array(lb + 1).fill(0);
  for (let i = 1; i <= la; i += 1) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= lb; j += 1) {
      const val = osaCellValue(a, b, i, j, prev2, prev, curr);
      curr[j] = val;
      if (val < rowMin) {
        rowMin = val;
      }
    }
    if (rowMin > maxEdits) {
      return maxEdits + 1;
    }
    const tmp = prev2;
    prev2 = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lb];
};

const maxFuzzyEditsForLength = (len) => {
  if (len < 4) {
    return 0;
  }
  return len < 7 ? 1 : 2;
};

const bm25Contribution = (tf, df, docCount, docLen, avgdl, k1, b) => {
  const idf = Math.log((docCount - df + 0.5) / (df + 0.5) + 1);
  const denom = tf + k1 * (1 - b + (b * docLen) / Math.max(1, avgdl));
  return denom <= 0 ? 0 : (idf * (tf * (k1 + 1))) / denom;
};

const scorePostingsExact = (
  postings,
  queryTerms,
  docLens,
  avgdl,
  k1,
  b,
  nDocs,
  scores
) => {
  for (const term of queryTerms) {
    const list = postings[term];
    if (!Array.isArray(list)) {
      continue;
    }
    const df = list.length;
    for (const [docIdx, tf] of list) {
      const s = bm25Contribution(
        tf,
        df,
        nDocs,
        docLens[docIdx] ?? avgdl,
        avgdl,
        k1,
        b
      );
      scores.set(docIdx, (scores.get(docIdx) ?? 0) + s);
    }
  }
};

const scorePostingsFuzzy = (
  postings,
  queryTerms,
  docLens,
  avgdl,
  k1,
  b,
  nDocs,
  scores
) => {
  const vocab = Object.keys(postings);
  for (const term of queryTerms) {
    const maxEdits = maxFuzzyEditsForLength(term.length);
    if (maxEdits === 0) {
      continue;
    }
    for (const vocabTerm of vocab) {
      const edits = osaDistanceBounded(term, vocabTerm, maxEdits);
      if (edits > maxEdits) {
        continue;
      }
      const tier = edits === 1 ? 0.65 : 0.35;
      const list = postings[vocabTerm];
      const df = list.length;
      for (const [docIdx, tf] of list) {
        const s =
          tier *
          bm25Contribution(
            tf,
            df,
            nDocs,
            docLens[docIdx] ?? avgdl,
            avgdl,
            k1,
            b
          );
        scores.set(docIdx, (scores.get(docIdx) ?? 0) + s);
      }
    }
  }
};

const boostEntryTitles = (entries, query, scores) => {
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const title = String(entry.t ?? "").toLowerCase();
    const docTitle = String(entry.d ?? "").toLowerCase();
    let boost = 0;
    if (title === query) {
      boost = 10;
    } else if (title.startsWith(query)) {
      boost = 5;
    } else if (title.includes(query)) {
      boost = 2;
    } else if (docTitle.includes(query)) {
      boost = 0.5;
    }
    if (boost > 0) {
      scores.set(i, (scores.get(i) ?? 0) + boost);
    }
  }
};

/**
 * Searches pre-compiled compact BM25 static docs postings (`{ v: 2, e, p, l, a, k1, b }`)
 * or a legacy entry array with BM25 ranking, title-exact/prefix boost, and bounded OSA fuzzy fallback.
 *
 * @param {{ readonly e: readonly { readonly d: string; readonly h: string; readonly k: string; readonly t: string }[]; readonly p?: Readonly<Record<string, readonly (readonly [number, number])[]>>; readonly l?: readonly number[]; readonly a?: number; readonly k1?: number; readonly b?: number } | readonly { readonly d: string; readonly h: string; readonly k: string; readonly t: string }[]} payload
 * @param {string} rawQuery
 * @param {number} [maxResults]
 * @returns {readonly { readonly d: string; readonly h: string; readonly k: string; readonly t: string }[]}
 */
export const searchDocsBm25 = (payload, rawQuery, maxResults = 12) => {
  const query = String(rawQuery ?? "")
    .trim()
    .toLowerCase();
  if (query === "") {
    return [];
  }
  const limit = Math.max(1, Math.min(100, Math.floor(maxResults)));
  const isV2 =
    payload !== null &&
    typeof payload === "object" &&
    !Array.isArray(payload) &&
    Array.isArray(payload.e);
  let entries = [];
  if (isV2) {
    entries = payload.e;
  } else if (Array.isArray(payload)) {
    entries = payload;
  }
  if (entries.length === 0) {
    return [];
  }
  const queryTerms = [...new Set(tokenizeStaticSearch(query))];
  const scores = new Map();

  if (isV2 && queryTerms.length > 0) {
    const postings = payload.p ?? {};
    const docLens = payload.l ?? [];
    const avgdl = Number(payload.a) || 1;
    const k1 = Number(payload.k1) || 1.2;
    const b = Number(payload.b) || 0.75;
    scorePostingsExact(
      postings,
      queryTerms,
      docLens,
      avgdl,
      k1,
      b,
      entries.length,
      scores
    );
    if (scores.size === 0) {
      scorePostingsFuzzy(
        postings,
        queryTerms,
        docLens,
        avgdl,
        k1,
        b,
        entries.length,
        scores
      );
    }
  }

  boostEntryTitles(entries, query, scores);

  return [...scores.entries()]
    .sort((a, b) => (b[1] === a[1] ? a[0] - b[0] : b[1] - a[1]))
    .slice(0, limit)
    .map(([docIdx]) => entries[docIdx]);
};

const bestFuzzyTierForTerm = (qTerm, tfMap) => {
  const maxEdits = maxFuzzyEditsForLength(qTerm.length);
  if (maxEdits === 0) {
    return 0;
  }
  let bestTier = 0;
  for (const vocabTerm of tfMap.keys()) {
    const edits = osaDistanceBounded(qTerm, vocabTerm, maxEdits);
    if (edits <= maxEdits) {
      const tier = edits === 1 ? 0.65 : 0.35;
      if (tier > bestTier) {
        bestTier = tier;
      }
    }
  }
  return bestTier;
};

/**
 * Scores a single static text item (such as a changelog bullet) against a query
 * using BM25-style token weighting with bounded OSA fuzzy matching.
 *
 * @param {string} text
 * @param {string} rawQuery
 * @returns {number}
 */
export const scoreStaticTextBm25 = (text, rawQuery) => {
  const query = String(rawQuery ?? "")
    .trim()
    .toLowerCase();
  if (query === "") {
    return 1;
  }
  const hay = String(text ?? "").toLowerCase();
  const queryTerms = [...new Set(tokenizeStaticSearch(query))];
  if (queryTerms.length === 0) {
    return hay.includes(query) ? 1 : 0;
  }
  const docTokens = tokenizeStaticSearch(hay);
  if (docTokens.length === 0) {
    return 0;
  }
  const tfMap = new Map();
  for (const tok of docTokens) {
    tfMap.set(tok, (tfMap.get(tok) ?? 0) + 1);
  }
  let score = 0;
  let matchedTerms = 0;
  for (const qTerm of queryTerms) {
    const exactTf = tfMap.get(qTerm) ?? 0;
    if (exactTf > 0) {
      score += (exactTf * 2.2) / (exactTf + 1.2);
      matchedTerms += 1;
      continue;
    }
    const tier = bestFuzzyTierForTerm(qTerm, tfMap);
    if (tier > 0) {
      score += tier;
      matchedTerms += 1;
    }
  }
  if (matchedTerms === queryTerms.length) {
    return score + (hay.includes(query) ? 1 : 0);
  }
  return hay.includes(query) ? 0.5 : 0;
};
