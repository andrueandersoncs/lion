import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { parcel } from "./parcel.mjs";

const read = (s) => readFileSync(new URL(s, import.meta.url), "utf8");

export function exhibit() {
  const code = [
    "../strategy/game",
    "../forest/language",
    "form",
    "rank",
    "check",
    "observe",
    "games",
    "parcel",
  ]
    .map((f) => {
      const raw = read(`${f}.mjs`);
      const part =
        f === "../forest/language"
          ? raw.slice(0, raw.indexOf("// The same ordinary"))
          : raw.split("if (import.meta.main)")[0];
      return part
        .replace(/^import .*$/gm, "")
        .replace(
          /\/\/ Translate a validated[\s\S]*?(?=\/\/ All worlds are supplied)/,
          ""
        )
        .replaceAll("export function ", "function ");
    })
    .join("\n");
  const project = new Function(`${code}\nreturn parcel;`)();
  let checked = 0;
  for (const s of ["clear", "silent", "missing"]) {
    for (const h of ["clear", "active", "loop"]) {
      for (const p of [0, 1, 2, 3]) {
        for (const t of [false, true]) {
          invariant.deepEqual(project(s, h, p, t), parcel(s, h, p, t));
          checked++;
        }
      }
    }
  }
  const page = read("page.html");
  const marker = "const parcel = globalThis.parcel;";
  invariant.equal(page.split(marker).length, 2);
  invariant.ok(!code.includes("</script>"));
  const html = execFileSync(
    process.execPath,
    [
      "x",
      "biome",
      "format",
      "--stdin-file-path=.lion/research/rank/exhibit.html",
    ],
    { input: page.replace(marker, () => code), encoding: "utf8" }
  );
  return { html, checked };
}
if (import.meta.main) {
  const { html, checked } = exhibit();
  const file = new URL("exhibit.html", import.meta.url);
  if (process.argv.includes("--write")) {
    writeFileSync(file, html);
  } else {
    invariant.equal(read("exhibit.html") === html, true);
  }
  console.log(JSON.stringify({ checked, bytes: Buffer.byteLength(html) }));
}
