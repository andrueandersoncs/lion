// Source is keyed by ID in Lion. Check the declarations before that key can
// coalesce different records. Limit this inventory to the cited studies.
import invariant from "node:assert/strict";

const literal = (t) => (t?.[0] === "quote" ? t[1] : t);
export function reconcile(program, studies, links, oracle) {
  const raw = program.filter((x) => x[0] === "fact").flatMap((x) => x.slice(1));
  const pair = (s, r) => JSON.stringify([s, r]);
  const requested = raw
    .filter((r) => r[0] === "research_basis" && studies.has(literal(r[1])))
    .map((r) => pair(literal(r[1]), literal(r[2])))
    .sort();
  invariant.deepEqual(requested, links.map((r) => pair(r.study, r.ref)).sort());
  const needed = new Map([...links, oracle].map((r) => [r.ref, r.url]));
  const seen = new Set();
  for (const [form, ref, url] of raw) {
    if (form !== "source" || !needed.has(literal(ref))) {
      continue;
    }
    const id = literal(ref);
    invariant.ok(!seen.has(id), `Repeated source declaration ${id}`);
    invariant.equal(literal(url), needed.get(id), id);
    seen.add(id);
  }
  invariant.deepEqual(seen, new Set(needed.keys()));
  for (const row of links) {
    invariant.equal(row.url, needed.get(row.ref));
  }
}
