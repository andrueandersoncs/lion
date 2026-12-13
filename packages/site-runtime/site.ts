import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const DOCS = join(import.meta.dirname, "../../docs");
export const STATIC = join(import.meta.dirname, "static");

export const syncStaticAssets = (): void => {
  mkdirSync(DOCS, { recursive: true });
  cpSync(STATIC, DOCS, { recursive: true });
};

const HASHED = [
  "lion-worker.js",
  "lion-artifact-runtime.js",
  "playground.js",
  "script.js",
  "highlight.js",
  "pure.js",
  "docs.js",
  "styles.css",
];

export const PAGES: Readonly<Record<string, readonly string[]>> = {
  "index.html": ["styles.css", "script.js"],
  "docs.html": ["styles.css", "script.js", "playground.js", "docs.js"],
};

export const assetVersion = () => {
  const hash = createHash("sha256");
  for (const file of HASHED) {
    hash.update(file);
    const builtPath = join(DOCS, file);
    const staticPath = join(STATIC, file);
    if (existsSync(builtPath)) {
      hash.update(readFileSync(builtPath));
    } else if (existsSync(staticPath)) {
      hash.update(readFileSync(staticPath));
    }
  }
  return hash.digest("hex").slice(0, 10);
};

const reference = (file: string) =>
  new RegExp(`"${file.replaceAll(".", "\\.")}(?:\\?v=[0-9a-f]+)?"`, "g");

export const stampPage = (page: string, html: string, version: string) => {
  let stamped = html;
  for (const file of PAGES[page] ?? []) {
    const pattern = reference(file);
    const count = stamped.match(pattern)?.length ?? 0;
    if (count !== 1) {
      throw new Error(
        `docs/${page} should reference ${file} once, but found ${count}.`
      );
    }
    stamped = stamped.replace(pattern, `"${file}?v=${version}"`);
  }
  return stamped;
};
