// Generated from specs/site-runtime/site.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/site-runtime/site.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const DOCS = join(import.meta.dirname, "../../docs");

const HASHED = ["lion-worker.js", "playground.js", "script.js", "highlight.js", "pure.js", "docs.js", "updates.js", "styles.css"];

export const PAGES: Readonly<Record<string, readonly string[]>> = { "index.html": ["styles.css", "script.js"], "docs.html": ["styles.css", "script.js", "playground.js", "docs.js"], "improvement.html": ["styles.css", "script.js"], "updates.html": ["styles.css", "script.js", "updates.js"] };

export const assetVersion = () => {
  const hash = createHash("sha256");
  for (const file of HASHED) {
    {
      hash.update(file);
      hash.update(readFileSync(join(DOCS, file)));
    }
  }
  return (hash.digest("hex")).slice(0, 10);
};

const reference = (file: string) =>
  new RegExp(`"${file.replaceAll(".", "\\.")}(?:\\?v=[0-9a-f]+)?"`, "g");

export const stampPage = (page: string, html: string, version: string) => {
  let stamped = html;
  for (const file of PAGES[page] ?? []) {
    {
      const pattern = reference(file);
      const count = (stamped.match(pattern))?.length ?? 0;
      if (count !== 1) {
        {
          throw new Error(`docs/${page} should reference ${file} once, but found ${count}.`);
        }
      }
      stamped = stamped.replace(pattern, `"${file}?v=${version}"`);
    }
  }
  return stamped;
};
