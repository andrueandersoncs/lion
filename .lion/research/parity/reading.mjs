import invariant from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { evalLion } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";

import { reconcile } from "./source-keys.mjs";

// Frozen comparison set for S32, through the first and revised GF.MATCH runs.
const file = ".lion/research/parity/prior-art.md";
const anchor = (id) => id.toLowerCase().replaceAll(".", "");
const text = (s) => s.replaceAll("|", "\\|").replaceAll("\n", " ");
export async function index(database) {
  const select = (...args) =>
    evalLion(["query", ["and", ...args]], { database });
  const rows = await select(
    ["research_review", "?study", "?claim", "?learned", "?next"],
    ["claim", "?claim", "parity_report", "?text", "?_"],
    ["belief", "?study", "?belief"]
  );
  const trace = await evalLion(
    ["query", ["register_link", "S32", "traces_to", "?target"]],
    { database }
  );
  const reviews = rows.filter((r) =>
    trace.some((t) => t.target === `research:${r.claim}`)
  );
  const all = await select(
    [
      "research_basis",
      "?study",
      "?ref",
      "?location",
      "?assumes",
      "?prediction",
      "?problem",
      "?test",
    ],
    ["source", "?ref", "?url", "?title", "?author", "?_", "?year"]
  );
  const cohort = reviews.slice(
    0,
    reviews.findIndex((r) => r.study === "GF.MATCH") + 1
  );
  const included = new Set(cohort.map((r) => r.study));
  const bases = all.filter((r) => included.has(r.study));
  const references = new Map(bases.map((r) => [r.ref, r]));
  const urls = new Set(bases.map((r) => r.url));
  invariant.equal(included.size, 30);
  invariant.equal(cohort.length, 30);
  invariant.equal(bases.length, 60);
  invariant.equal(references.size, 49);
  invariant.equal(urls.size, 49);
  const [fourth] = await select([
    "claim",
    "parity_reading_four",
    "parity_sources",
    "?text",
    "?result",
  ]);
  const rawFour = readFileSync(".lion/proofs/cell/references.json", "utf8");
  invariant.equal(
    new Bun.CryptoHasher("sha256").update(rawFour).digest("hex"),
    fourth.result.sha256
  );
  const [correction, ...recent] = JSON.parse(rawFour);
  invariant.equal(correction.id, "parity_wadler");
  invariant.equal(references.get(correction.id).author, "Philip Wadler");
  invariant.equal(references.get("parity_bind").author, "Moggi");
  invariant.deepEqual(
    bases.filter((x) => x.ref === correction.id).map((x) => x.study),
    ["GF.DEMAND"]
  );
  invariant.deepEqual(
    bases.filter((x) => x.ref === "parity_bind").map((x) => x.study),
    ["GF.BIND"]
  );
  const receipts = await evalLion(
    ["query", ["claim", "parity_reading", "?source", "?_", "?result"]],
    { database }
  );
  invariant.equal(receipts.length, 1);
  const receipt = receipts[0].result;
  const material = readFileSync(".lion/proofs/match/references.json", "utf8");
  invariant.equal(
    new Bun.CryptoHasher("sha256").update(material).digest("hex"),
    receipt.sha256
  );
  const audit = JSON.parse(material);
  invariant.equal(receipt.experiments, included.size);
  invariant.equal(receipt.locations + 1, urls.size);
  invariant.equal(receipt.entries, bases.length);
  for (const [key, n] of [
    ["direct", receipt.direct],
    ["alternate", receipt.other],
    ["metadata", receipt.abstract],
  ]) {
    invariant.equal(audit.filter((x) => x.checked === key).length, n);
  }
  audit.push(correction);
  invariant.deepEqual(
    new Set(audit.map((x) => x.id)),
    new Set(references.keys())
  );
  invariant.equal(audit.length, references.size);
  const records = new Map(audit.map((x) => [x.id, x]));
  const active = new Set(reviews.map((x) => x.study));
  const current = all.filter((x) => active.has(x.study));
  const later = await select(
    [
      "project_link",
      ["quote", "research"],
      "parity_signed_rules",
      ["quote", "research"],
      "parity_unfounded",
    ],
    ["source", "parity_unfounded", "?url", "?title", "?author", "?_", "?year"]
  );
  invariant.equal(later.length, 1);
  reconcile(
    JSON.parse(readFileSync("factory/project.json", "utf8")),
    active,
    current,
    { ...later[0], ref: "parity_unfounded" }
  );
  const extra = await evalLion(
    [
      "query",
      ["claim", "parity_reading_two", "parity_sources", "?text", "?result"],
    ],
    { database }
  );
  invariant.equal(extra.length, 1);
  const follow = extra[0];
  const end = reviews.findIndex((x) => x.study === "GF.FAMILY");
  const extraStudies = new Set(
    reviews.slice(cohort.length, end + 1).map((x) => x.study)
  );
  const includedLater = [
    ...current.filter((x) => extraStudies.has(x.study)),
    { ...later[0], study: "GF.SIGNED", ref: "parity_unfounded" },
  ];
  const findLater = new Map(includedLater.map((x) => [x.ref, x]));
  const raw = readFileSync(".lion/proofs/family/references.json", "utf8");
  const checks = JSON.parse(raw);
  invariant.equal(
    new Bun.CryptoHasher("sha256").update(raw).digest("hex"),
    follow.result.sha256
  );
  invariant.equal(extraStudies.size, follow.result.experiments);
  invariant.equal(includedLater.length, follow.result.entries);
  invariant.equal(
    new Set(includedLater.map((x) => x.url)).size,
    follow.result.locations
  );
  invariant.deepEqual(
    new Set(checks.map((x) => x.id)),
    new Set(findLater.keys())
  );
  invariant.equal(checks.length, findLater.size);
  invariant.equal(checks.filter((x) => references.has(x.id)).length, 2);
  for (const [name, k] of [
    ["direct", "direct"],
    ["alternate", "other"],
    ["metadata", "abstract"],
  ]) {
    invariant.equal(
      checks.filter((x) => x.checked === name).length,
      follow.result[k]
    );
  }
  const [third] = await evalLion(
    [
      "query",
      ["claim", "parity_reading_three", "parity_sources", "?text", "?result"],
    ],
    { database }
  );
  const next = new Set(["GF.RESIDUAL", "GF.DIRECTION", "GF.SEED"]);
  const links = current.filter((b) => next.has(b.study));
  const added = new Map(
    links.filter((b) => !references.has(b.ref)).map((b) => [b.ref, b])
  );
  const bibliography = readFileSync(
    ".lion/proofs/seed/references.json",
    "utf8"
  );
  const reviewed = JSON.parse(bibliography);
  invariant.equal(
    new Bun.CryptoHasher("sha256").update(bibliography).digest("hex"),
    third.result.sha256
  );
  invariant.equal(next.size, third.result.experiments);
  invariant.equal(links.length, third.result.entries);
  invariant.equal(added.size, third.result.locations);
  invariant.equal(reviewed.length, added.size);
  invariant.deepEqual(
    new Set(reviewed.map((x) => x.id)),
    new Set(added.keys())
  );
  invariant.equal(
    reviewed.filter((x) => x.checked === "direct").length,
    third.result.direct
  );
  invariant.equal(
    reviewed.filter((x) => x.checked === "metadata").length,
    third.result.abstract
  );
  const priorURLs = new Set(
    [...references.values(), ...findLater.values()].map((x) => x.url)
  );
  invariant.equal(priorURLs.size, 79);
  for (const { url } of added.values()) {
    invariant.ok(!priorURLs.has(url));
    priorURLs.add(url);
  }
  invariant.equal(priorURLs.size, 97);
  const fourthStudies = new Set(["GF.DRAIN", "GF.TERM", "GF.CELL"]);
  const recentLinks = current.filter((r) => fourthStudies.has(r.study));
  const latest = new Map(
    recentLinks.filter((r) => !priorURLs.has(r.url)).map((r) => [r.ref, r])
  );
  invariant.equal(fourthStudies.size, fourth.result.experiments);
  invariant.equal(recentLinks.length, fourth.result.entries);
  invariant.equal(latest.size, fourth.result.locations);
  invariant.equal(recent.length, latest.size);
  invariant.equal(
    [correction, ...recent].filter((x) => x.checked === "direct").length,
    fourth.result.direct
  );
  invariant.deepEqual(new Set(recent.map((x) => x.id)), new Set(latest.keys()));
  for (const x of [...checks, ...reviewed, ...recent]) {
    records.set(x.id, x);
  }
  invariant.equal(
    new Set([...priorURLs, ...recentLinks.map((x) => x.url)]).size,
    110
  );
  const byStudy = Object.groupBy(current, (b) => b.study);
  const byReference = Object.groupBy(bases, (b) => b.ref);
  const output = [
    "# What prior work changed in Lion’s parity experiments",
    `The full index covers ${active.size} experiments, ${current.length + later.length} study–source links and ${new Set([...current, ...later].map((x) => x.url)).size} URLs. ${current.length} links belong to the research basis. One more identifies the independent oracle selected for GF.SIGNED after forecasting. [Later studies](#later-studies) have separate entries below the first audit.`,
    "Each entry below identifies the passage or topic used in the experiment, followed by its assumptions and the test it motivated. A topic or abstract can have a weaker evidentiary basis than a checked theorem. The source index and later audits describe the depth of the follow-up checks.",
    "## First audit\n\nThe original 30-experiment receipt covers 48 locations. GF.DEMAND and GF.BIND shared a source identifier. This hid Wadler’s 1995 interpreter paper behind Moggi’s 1991 paper. The correction gives Wadler a distinct identifier. The [source check](source-keys.mjs) compares declarations with the resolved records for every cited experiment. Direct checks of the original 39 entries, alternate copies for eight and the LICS abstract for one covered titles, attribution and selected material. The two surveys on bidirectional typing and decision trees are now classified as secondary sources. These checks do not amount to reading every paper in full.",
    "The 30 studies from GF.EXACT through GF.MATCH cite 49 external URLs in 60 research-basis records. Two URLs refer to the same paper, *Lower Your Guards*. These are references used in decisions. Counts of links do not measure depth of reading or establish the hypotheses.",
    "The table links each source to the experiments that used it. The sections below retain the assumption, prediction and test separately from the observed result. The result combines all sources for that experiment. Wording of the experimental claims follows the Lion records. The later checks of bibliographic details cannot establish when an original reading took place.",
    "The original finite prototype and the [preceding unification studies](../behaviour/prior-art.md) are outside this count. See the [parity report](report.md) and the [finite comparison](../greenfield/report.md).",
    "## Source index",
    [
      "| Source | Used in | Follow-up check |",
      "|---|---|---|",
      ...audit.map((x) => {
        const r = references.get(x.id);
        const ref = `[${text(x.title)}](${r.url})`;
        const related = byReference[x.id]
          .map((b) => `[${b.study}](#${anchor(b.study)})`)
          .join(", ");
        const link = x.alternative
          ? ` [Additional source](${x.alternative})`
          : "";
        return `| ${ref} · ${text(r.author)} | ${related} | ${text(x.note)}${link} |`;
      }),
    ].join("\n"),
  ];
  for (const r of reviews) {
    if (r === reviews[cohort.length]) {
      output.push(
        "## Later studies",
        follow.text +
          " Two of these locations were also in the first audit. After the citation correction, through GF.FAMILY this makes 79 distinct URLs, including the two copies of Lower Your Guards. Of the second set, 26 were checked at the named location, five using alternate texts and one from the publisher’s abstract. Direct checks include selected passages and excerpts. These follow-up notes qualify the historical records below. The count excludes other work consulted during review or cited only in the individual reports.",
        [
          "| Source | Study | Scope of follow-up check |",
          "|---|---|---|",
          ...checks.map((x) => {
            const r = findLater.get(x.id);
            const alt = x.alternative
              ? ` [Alternate text](${x.alternative})`
              : "";
            return (
              "| [" +
              text(x.title) +
              "](" +
              r.url +
              ") | [" +
              r.study +
              "](#" +
              anchor(r.study) +
              ") | " +
              text(x.note) +
              alt +
              " |"
            );
          }),
        ].join("\n")
      );
    }
    if (r.study === "GF.RESIDUAL") {
      output.push(
        "## Third audit",
        `${third.text} One previous source is reused and one new source occurs in two experiments. After the citation correction, through GF.SEED this makes 97 distinct URLs. I checked selected text at 16 of the new locations, including a presentation on Mercury, and used abstracts for two. These are bibliographic checks. The dates, follow-up links and levels of access given here qualify the earlier research records.`,
        [
          "| Source | Follow-up check |",
          "|---|---|",
          ...reviewed.map(
            (x) =>
              `| [${text(x.title)}](${added.get(x.id).url}) | ${text(x.note)}${x.alternative ? ` [Additional source](${x.alternative})` : ""} |`
          ),
        ].join("\n")
      );
    }
    if (r.study === "GF.DRAIN") {
      output.push(
        "## Fourth audit",
        `${fourth.text} ${fourth.result.correction} Selected passages were checked directly at the 13 new locations and for Wadler’s paper. Moggi’s paper was also used for GF.CELL. Through GF.CELL there are 110 distinct URLs. This count includes alternative URLs for the same work.`,
        [
          "| Source | Study | Passage checked |",
          "|---|---|---|",
          ...recent.map((x) => {
            const info = latest.get(x.id);
            return `| [${text(x.title)}](${info.url}) | [${info.study}](#${anchor(info.study)}) | ${text(x.note)} |`;
          }),
        ].join("\n")
      );
    }
    const linked = byStudy[r.study];
    invariant.ok(linked?.length);
    output.push(`## ${r.study}`, `**Hypothesis** · ${r.belief}`);
    for (const b of linked) {
      invariant.ok(typeof b.location === "string" && b.location.trim());
      const title = records.get(b.ref)?.title;
      const item = title
        ? `${title} · ${b.location}`
        : `${b.author} · ${b.location}`;
      output.push(
        `**[${text(item)}](${b.url})** · ${b.assumes} ${b.prediction}`,
        `${b.problem} ${b.test}`
      );
    }
    if (r.study === "GF.SIGNED") {
      const [{ author, year, url }] = later;
      output.push(
        `**Independent check after prediction** · [${author}, ${year}, sections 3.1–3.2](${url}) define negative consequences through the greatest unfounded set. The scalar oracle applies this definition in each world.`
      );
    }
    output.push(`**Observed** · ${r.learned}`, `**Next test** · ${r.next}`);
  }
  return `${output.join("\n\n")}\n`;
}
if (import.meta.main) {
  const result = await index(await openProjectDatabase("factory/project.json"));
  if (process.argv.includes("--write")) {
    writeFileSync(file, result);
  } else {
    invariant.equal(readFileSync(file, "utf8") === result, true);
  }
  console.log(file);
}
