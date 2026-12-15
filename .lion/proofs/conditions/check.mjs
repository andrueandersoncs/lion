import {
  strictEqual as eq,
  deepStrictEqual as equal,
  ok,
} from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual as same } from "node:util";
import {
  bits,
  close,
  cost,
  enrolled,
  implies,
  observe,
  probe,
  sorted,
  trace,
  vectors,
  verdict,
} from "./cover.mjs";
import { domains } from "./domains.mjs";
import { partials } from "./holes.mjs";
import { ask } from "./lion.mjs";

const emit = (value) => console.log(JSON.stringify(value));
const tests = await domains();
const archive = {};
const problems = [];
const totals = {};
const witness = {};
const count = (name, n = 1) => {
  totals[name] = (totals[name] ?? 0) + n;
};
const record = (key, evidence) => {
  witness[key] ??= evidence;
};
const method = () => ({ accepted: 0, unsafe: 0, missed: 0 });
function assess(m, actual, expected, agrees = true) {
  const correct = expected && agrees;
  if (actual) {
    m.accepted++;
  }
  if (actual && !correct) {
    m.unsafe++;
  }
  if (expected && !(actual && correct)) {
    m.missed++;
  }
}
let balanceErrors = 0;
const balanced = (m, n) => m.accepted - m.unsafe + m.missed === n;
const compare = (xs, v) =>
  xs.every((x) => x === v) ? "yes" : xs.some((x) => x === v) ? "unknown" : "no";
const relax = (s, i) => `${s.slice(0, i)}?${s.slice(i + 1)}`;
const idOf = (values) =>
  values.map((t) => (t === null ? "?" : Number(t))).join("");
const hold = (input, point) =>
  input.every((x, i) => x === null || x === point[i]);
for (const [name, d] of Object.entries(tests)) {
  const n = d.fields.length;
  const rows = vectors(n).map((id) => {
    const input = bits(id);
    const answers = d.native(input);
    equal(Object.keys(answers).sort(), Object.keys(d.readers).sort());
    return { id, input, answers };
  });
  count("worlds", rows.length);
  const partial = vectors(n, "?01");
  const completions = partial.map((id) => {
    const input = bits(id);
    return rows.filter((r) => hold(input, r.input));
  });
  const domain = { name, fields: d.fields, rows, queries: [] };
  archive[name] = domain;
  for (const [question, reader] of Object.entries(d.readers)) {
    const { paths, work } = trace(d.fields, reader);
    const { terms, pairs } = close(paths);
    const full = rows.map(({ id, answers }) => ({
      id,
      value: answers[question],
    }));
    const old = sorted(full.map((r) => r.value));
    const sources = full.map(({ id, value }) => {
      const run = probe(d.fields, reader, id);
      count("nativeCalls");
      if (run.value !== value) {
        problems.push({ name, question, id, value, run });
      }
      return { ...run, id, value };
    });
    ok(enrolled(n, full, paths), `${name}/${question}`);
    ok(enrolled(n, full, terms));
    const essential = d.fields.map((_, i) =>
      full.some((r, j) => r.value !== full[j ^ (1 << (n - i - 1))].value)
    );
    const allFields = essential.filter(Boolean).length;
    const ref = completions.map((rows) =>
      sorted(rows.map((r) => r.answers[question]))
    );
    const fixed = new Map(
      partial.flatMap((id, i) => (ref[i].length === 1 ? [[id, ref[i][0]]] : []))
    );
    const minimal = [...fixed.keys()].filter((id) =>
      [...id].every((x, i) => x === "?" || !fixed.has(relax(id, i)))
    );
    const exact = minimal.map((when) => ({ when, value: fixed.get(when) }));
    const canonical = (xs) =>
      xs.map((t) => JSON.stringify([t.when, t.value])).sort();
    count("minimalErrors", Number(!same(canonical(exact), canonical(terms))));
    count("short", Number(terms.some((t) => cost([t]) < allFields)));
    const readiness = {
      whole: method(),
      static: method(),
      early: method(),
      paths: method(),
      combined: method(),
    };
    const reuse = {
      whole: method(),
      static: method(),
      old: method(),
      positive: method(),
      combined: method(),
      compatible: method(),
    };
    const tests = { early: 0, paths: 0, combined: 0, compatible: 0 };
    const frequency = { yes: 0, no: 0, unknown: 0 };
    const answers = ask(
      d.fields,
      paths,
      old,
      partial.map((x) => [x])
    );
    eq(answers.length, partial.length);
    for (const [i, id] of partial.entries()) {
      const values = ref[i];
      ok(values.length);
      const ready = values.length === 1;
      const slow = probe(d.fields, reader, id);
      tests.early += slow.tests;
      const path = observe(paths, id, false);
      const direct = observe(terms, id, false);
      const matching = observe(paths, id, true);
      tests.paths += path.tests;
      tests.combined += direct.tests;
      tests.compatible += matching.tests;
      const lion = answers[i];
      count("partials");
      count("ready", Number(ready));
      count(
        "lionErrors",
        Number(
          !same(sorted(lion.values), values) || lion.decision.ready !== ready
        )
      );
      count("setErrors", Number(!same(matching.values, values)));
      count("readyErrors", Number(!same(direct.values, ready ? values : [])));
      assess(readiness.whole, !id.includes("?"), ready);
      assess(
        readiness.static,
        essential.every((required, i) => !required || id[i] !== "?"),
        ready
      );
      assess(readiness.early, "value" in slow, ready, slow.value === values[0]);
      assess(
        readiness.paths,
        path.values.length > 0,
        ready,
        same(path.values, values)
      );
      assess(
        readiness.combined,
        direct.values.length > 0,
        ready,
        same(direct.values, values)
      );
      if (ready && !("value" in slow)) {
        record("earlyWait", {
          name,
          question,
          id,
          values,
          field: d.fields[slow.wait],
        });
      }
      for (const [j, v] of old.entries()) {
        const expected = compare(values, v);
        count(
          "verdictErrors",
          Number(
            lion.decision.reuse[j] !== expected ||
              verdict(matching.values, v) !== expected
          )
        );
      }
      for (const source of sources) {
        const expected = compare(values, source.value);
        frequency[expected]++;
        const yes = expected === "yes";
        count("transfers");
        count("unchanged", Number(yes));
        count("earlyNo", Number(!ready && expected === "no"));
        count("earlyYes", Number(!ready && expected === "yes"));
        const hit = implies(id, source.when);
        const pos = implies(id, source.when.replaceAll("0", "?"));
        assess(reuse.whole, source.id === id, yes);
        assess(
          reuse.static,
          essential.every((required, i) => !required || id[i] === source.id[i]),
          yes
        );
        assess(reuse.old, hit, yes);
        assess(reuse.positive, pos, yes);
        assess(
          reuse.combined,
          direct.values.length === 1 && direct.values[0] === source.value,
          yes
        );
        assess(
          reuse.compatible,
          verdict(matching.values, source.value) === "yes",
          yes
        );
        if (yes && !hit) {
          record("oldTraceMiss", { name, question, id, values, source });
        }
        if (pos && !yes) {
          record("absentInput", { name, question, id, values, source });
        }
        if (!ready && expected === "no") {
          record("earlyRejection", { name, question, id, values, source });
        }
      }
    }
    for (const [phase, methods] of Object.entries({ readiness, reuse })) {
      for (const [method, result] of Object.entries(methods)) {
        if (
          !balanced(result, phase === "readiness" ? fixed.size : frequency.yes)
        ) {
          balanceErrors++;
        }
        for (const [k, v] of Object.entries(result)) {
          count([phase, method, k].join("."), v);
        }
      }
    }
    for (const [k, v] of Object.entries(tests)) {
      count(`tests.${k}`, v);
    }
    count("paths", paths.length);
    count("terms", terms.length);
    count("pathLiterals", cost(paths));
    count("termLiterals", cost(terms));
    count("larger", Number(cost(terms) > cost(paths)));
    domain.queries.push({ question, paths, terms });
    domain.summary ??= [];
    domain.summary.push({
      question,
      partials: partial.length,
      ready: fixed.size,
      frequency,
      work,
      pairs,
      allFields,
      paths: paths.length,
      terms: terms.length,
      pathLiterals: cost(paths),
      termLiterals: cost(terms),
      tests,
      readiness,
      reuse,
    });
  }
}
const pairs = (domain, test) => {
  const rows = archive[domain].rows;
  for (const a of rows) {
    for (const b of rows) {
      if (test(a.answers, b.answers, a.id, b.id)) {
        return [a, b];
      }
    }
  }
  return null;
};
const sameRows = (a, b) =>
  a.present === b.present && a.two === b.two && a.marker === b.marker;
const reasons = pairs(
  "rules",
  (a, b) => a.allowed && b.allowed && a.reason !== b.reason
);
const history = pairs("history", (a, b) => sameRows(a, b) && a.log !== b.log);
const refused = pairs(
  "history",
  (a, b, x, y) =>
    x.slice(0, -1) === y.slice(0, -1) &&
    a.refused !== b.refused &&
    sameRows(a, b) &&
    a.log === b.log &&
    a.first === b.first
);
const approval = pairs(
  "authority",
  (a, b, x, y) =>
    a.eligible !== b.eligible &&
    x.slice(0, 2) === y.slice(0, 2) &&
    x.slice(3) === y.slice(3)
);
const constant = [{ when: "??", value: null }];
const nulls = ask(["x", "y"], constant, [false, 0, null], [["??"]]);
const protocol = {
  domains: Object.keys(archive).length,
  nativeDisagreements: problems.length,
  earlyTraceUnsafe: totals["readiness.early.unsafe"],
  earlyTraceMisses: totals["readiness.early.missed"] > 0,
  oldTraceUnsafe: totals["reuse.old.unsafe"],
  oldTraceMisses: totals["reuse.old.missed"] > 0,
  allPathsMisses: totals["readiness.paths.missed"] > 0,
  combinedReadinessErrors: totals.readyErrors,
  combinedReuseErrors:
    totals["reuse.combined.unsafe"] + totals["reuse.combined.missed"],
  minimalityErrors: totals.minimalErrors,
  droppingNegativesUnsafe: totals["reuse.positive.unsafe"] > 0,
  constantUnknownErrors: Number(
    !same(nulls, [
      { values: [null], decision: { ready: true, reuse: ["no", "no", "yes"] } },
    ])
  ),
  shortCertificatesExist: totals.short > 0,
  sameAnswerDifferentReason: !!reasons,
  sameRowsDifferentHistory: !!history,
  refusalCanPreserveState: !!refused,
  approvalCanMatter: !!approval,
  eligibilityImpliesApproval: archive.authority.rows.every(
    (r) => !r.answers.eligible || r.answers.explicit
  ),
};

const cases = (await partials()).map((row) => {
  const key = idOf(row.known);
  const narrow = archive.holes.rows
    .filter((r) => hold(row.known, r.input))
    .map((r) => r.answers);
  const wide = ["a", "b", "c"].flatMap((x) =>
    ["a", "b", "c"].map((y) =>
      tests.holes.evaluate(row.known.slice(0, 3), x, y)
    )
  );
  const project = (rows) =>
    Object.fromEntries(
      Object.keys(tests.holes.readers).map((k) => [
        k,
        sorted(rows.map((r) => r[k])),
      ])
    );
  return { ...row, key, narrow: project(narrow), wide: project(wide) };
});
const holes = {
  nativePartials: cases.length,
  completedPartials: cases.filter((t) => t.complete).length,
  unknownSingletons: cases.some((t) => t.narrow.single.length > 1),
  stableSingletons: cases.some((t) => t.narrow.single.length === 1),
  stableCountUnlikePreview: cases.some(
    (t) => t.narrow.count.length === 1 && t.narrow.count[0] !== t.count
  ),
  namedProofWithUnstableClaim: cases.some(
    (t) => t.named && t.narrow.single.length > 1
  ),
  domainChangeInvalidates: cases.some(
    (t) => t.narrow.single.length === 1 && t.wide.single.length > 1
  ),
  reportedAsComplete: cases.filter((t) => t.inlineVerdict !== "incomplete")
    .length,
};

const {
  fields,
  queries: [{ paths, terms }],
  rows,
} = archive.branch;
const complete = rows.map((r) => ({ id: r.id, value: r.answers.value }));
const guard = (records) => enrolled(fields.length, records, paths);
ok(guard(complete));
const states = [["?11"], ["?00"], ["110", "001"], ["???"], []];
const controlCases = ask(fields, paths, [true, false], states);
const wide = [];
for (const op of ["parity", "or"]) {
  const names = Array.from({ length: 8 }, (_, i) => `x${i}`);
  const reader =
    op === "or"
      ? (g) => names.some(g)
      : (g) => names.filter(g).length % 2 === 1;
  const { paths, work } = trace(names, reader);
  const { terms, pairs } = close(paths);
  const expected = vectors(8).map((id) => ({
    id,
    value: op === "or" ? id.includes("1") : id.split("1").length % 2 === 0,
  }));
  ok(enrolled(8, expected, terms));
  wide.push({
    op,
    work,
    paths: paths.length,
    terms: terms.length,
    pairs,
    literals: cost(terms),
  });
}
const control = {
  branchReadyWithMissingSelector: ["?11", "?00"].every((id, i) =>
    same(observe(terms, id, false).values, [i === 0])
  ),
  directReaderWaits: "wait" in probe(fields, tests.branch.readers.value, "?11"),
  noSinglePath: observe(paths, "?11", false).values.length === 0,
  correlationBeyondFixedFields:
    controlCases[2].decision.ready && !controlCases[3].decision.ready,
  omissionRejected: !guard(complete.slice(1)),
  contradictionRejected: !guard([...complete, { ...complete[0], value: true }]),
  mutantDetected: !guard(complete.with(0, { ...complete[0], value: true })),
  parityConditionsAtEight: wide[0].terms,
  orConditionsAtEight: wide[1].terms,
};
const compatible = {
  lionSetErrors: totals.lionErrors,
  compatibleSetErrors: totals.setErrors,
  reuseVerdictErrors: totals.verdictErrors,
  earlyNegativePossible: totals.earlyNo > 0,
  earlyPositiveWithoutUniqueValue: totals.earlyYes > 0,
  emptyDomainUnknown: same(controlCases.at(-1), {
    values: [],
    decision: { ready: false, reuse: ["unknown", "unknown"] },
  }),
  correlatedVerdictsCorrect: same(controlCases[2], {
    values: [true],
    decision: { ready: true, reuse: ["yes", "no"] },
  }),
  conditionLiteralsSometimesLarger: totals.larger > 0,
};
const original = readFileSync(new URL("initial.jsonl", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .map(JSON.parse);
const restored = structuredClone([
  { protocol, holes, control, compatible },
  { totals, problems },
]);
const first = original[1].totals;
const initialCounterFails =
  first.ready !==
  first["readiness.early.missed"] +
    first["readiness.early.accepted"] -
    first["readiness.early.unsafe"];
for (const k of ["early", "paths"]) {
  restored[1].totals[`readiness.${k}.missed`] = 0;
}
restored[0].protocol.earlyTraceMisses = false;
restored[0].protocol.allPathsMisses = false;
const wrong = method(),
  extra = method();
assess(wrong, true, true, false);
assess(extra, true, false);
const calibration = {
  earlyMisses: totals["readiness.early.missed"],
  pathsMisses: totals["readiness.paths.missed"],
  initialCounterFails,
  onlyCountersChanged: same(restored, original),
  balanceErrors,
  wrongOutputDetected: wrong.missed === 1 && wrong.unsafe === 1,
  vacuousResponseDetected: extra.unsafe === 1 && extra.missed === 0,
  singletonAlwaysWrongForC: cases.some(
    (t) => t.key === "001??" && t.named && same(t.narrow.single, [false])
  ),
};
emit({ protocol, holes, control, compatible, calibration });
emit({ totals, problems });
emit({ witness, reasons, history, refused, approval });
emit({ states, controlCases, wide });
emit({ cases });
for (const { name, fields, rows, queries, summary } of Object.values(archive)) {
  emit({ name, fields, summary });
  emit({ name, queries });
  for (const { id, answers } of rows) {
    emit({ name, id, answers });
  }
}
