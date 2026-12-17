import { expect, it } from "@effect/vitest";
import {
  createKernel,
  encodeWire,
  type JsonExpr,
  type Val,
} from "@lionlang/core";
import { Schema } from "effect";

const evalQuery = (program: readonly unknown[]): Record<string, unknown>[] => {
  const kernel = createKernel();
  const outcome = kernel.eval(program as JsonExpr);
  if (outcome.tag !== "ok") {
    throw new Error(outcome.tag === "err" ? outcome.error : outcome.tag);
  }
  const rows = encodeWire(outcome.value as Val) as readonly Record<
    string,
    unknown
  >[];
  return rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([k, v]) => [
        k.startsWith("?") ? k.slice(1) : k,
        v,
      ])
    )
  );
};

import suite from "../../suites/decision-audit.json";
import { validateCalibration } from "../audit-calibration.ts";
import { type BenchCase, comparisonCases } from "../decision-calibration.ts";
import { validateDecisionRecords } from "../decision-schema.ts";
import {
  calibrateDiscovery,
  checkWithheld,
  verifyDiscovery,
} from "../discovery/calibrate.ts";
import { decisionProgram, decisionSites } from "../discovery/collect.ts";
import { reviewAnchors, reviewFacts } from "../discovery/review.ts";
import { LOCAL_GATES } from "../local-gates.ts";

it.prop(
  "withholding an exact anchor exposes the expression, competing owners or repeated sites are ambiguous",
  { n: Schema.Int },
  ({ n }) => {
    const path = "packages/example/src/sample.ts";
    const snippet = `settings.wait ?? ${n}`;
    const source = { path, text: `const value = ${snippet};` };
    const owners = (id: string) => ({
      id,
      status: "active" as const,
      anchors: [{ file: path, snippet }],
    });
    const check = (
      records: Parameters<typeof decisionProgram>[1],
      text = source.text
    ) =>
      evalQuery([
        ...decisionProgram([{ path, text }], records),
        [
          "query",
          ["decision_status", "?file", "?kind", "?expression", "?state"],
        ],
      ]);
    const result = (state: string) => [
      { file: path, expression: snippet, kind: "fallback", state },
    ];
    expect(check([])).toEqual(result("unmatched"));
    const records = [
      owners("A"),
      { ...owners("B"), anchors: [{ file: path, snippet: "other" }] },
    ];
    expect(
      checkWithheld(result("linked"), result("unmatched"), records)
    ).toEqual({
      linked: 1,
      recovered: 1,
      activeRecords: 2,
      recordsWithExactSite: 1,
      withoutExactSite: ["B"],
    });
    expect(() => checkWithheld(result("linked"), [], records)).toThrow();
    expect(() =>
      checkWithheld(result("linked"), result("linked"), records)
    ).toThrow();
    expect(check([{ ...owners("old"), status: "superseded" }])).toEqual(
      result("unmatched")
    );
    expect(check([owners("A")])).toEqual(result("linked"));
    expect(check([owners("A"), owners("B")])).toEqual(result("ambiguous"));
    expect(
      check([owners("A")], `${source.text}const next = ${snippet};`)
    ).toEqual(result("ambiguous"));
    expect(
      check([
        { ...owners("A"), anchors: [{ file: path, snippet: "settings.wait" }] },
      ])
    ).toEqual(result("unmatched"));
  },
  { arbitrary: { runs: 8 } }
);

it.prop(
  "read failures and invalid syntax cannot produce clean inventories",
  { n: Schema.Int },
  ({ n }) => {
    for (const path of ["a.ts", "a.json"]) {
      expect(() => decisionSites({ path, text: `{broken(${n}` })).toThrow();
    }
    expect(() => decisionProgram([], [])).toThrow();
  }
);

it.prop(
  "audit comparisons keep the patch and intent fixed, and all variants pass structural validation",
  { index: Schema.Boolean },
  ({ index }) => {
    const cases = comparisonCases(suite.cases as BenchCase[]).filter((c) =>
      c.id.startsWith(index ? "CLEAN-02-" : "CLEAN-03-")
    );
    expect(cases.map((c) => c.kind)).toEqual([
      "singleton",
      "padding",
      "unsupported_stop",
    ]);
    expect(new Set(cases.map((c) => c.diff)).size).toBe(1);
    expect(new Set(cases.map((c) => c.intent)).size).toBe(1);
    for (const c of cases) {
      expect(validateDecisionRecords(c.decisions)).toEqual([]);
    }
  }
);

it.prop(
  "detects independently labeled cases and locates policy expressions after misleading comments",
  { n: Schema.Int },
  ({ n }) => {
    const expression = `maxTasks = ${Math.abs(n)}`;
    const sites = decisionSites({
      path: "packages/factory/src/example.ts",
      text: `// ${expression}\nconst ${expression};`,
    });
    expect(sites).toEqual([
      { kind: "factory_limit_site", expression, position: "2:7" },
    ]);
    expect(calibrateDiscovery()).toMatchObject({
      recall: 1,
      falsePositiveRate: 0,
      errors: [],
    });
  },
  { arbitrary: { runs: 6 } }
);

it.prop(
  "full verification blocks invalid discovery evidence while keeping new sites advisory",
  { n: Schema.Int },
  ({ n }) => {
    const known = {
      file: "a.ts",
      kind: "default",
      expression: `x = ${n}`,
      state: "linked",
    };
    const unknown = { ...known, expression: `y = ${n}`, state: "unmatched" };
    const sites = [known, unknown].map((s) => ({ ...s, position: "1:1" }));
    const records = [
      {
        id: "A",
        status: "active" as const,
        anchors: [{ file: "a.ts", snippet: known.expression }],
      },
    ];
    const controls = calibrateDiscovery();
    const check = (
      rows = [known, unknown],
      observations = sites,
      calibration = controls
    ) => verifyDiscovery(rows, observations, records, calibration);
    expect(() => check()).not.toThrow();
    expect(() => check([known])).toThrow();
    expect(() => check([known, known])).toThrow();
    expect(() => check([{ ...known, state: "unmatched" }, unknown])).toThrow();
    expect(() =>
      check([known, unknown], [...sites, { ...known, position: "2:1" }])
    ).toThrow();
    expect(() =>
      check([known, unknown], sites, {
        ...controls,
        errors: [{ row: ["broken"], actual: [] }],
      })
    ).toThrow();
    expect(
      LOCAL_GATES.filter(
        (args) => args.join(" ") === "run decisions:discover --check"
      )
    ).toHaveLength(1);
  },
  { arbitrary: { runs: 5 } }
);

it.prop(
  "cold calibration belongs to exactly one complete ordered case inventory and input digest",
  { n: Schema.Int },
  ({ n }) => {
    const digest = String(n);
    const ids = ["a", "b"];
    const results = ids.map((id) => ({ id, passed: true }));
    const receipt = { digest, results };
    expect(() => validateCalibration(receipt, digest, ids)).not.toThrow();
    for (const changed of [
      null,
      { ...receipt, digest: `${digest}x` },
      { digest, results: [] },
      { digest, results: [results[0], results[0]] },
      { digest, results: [results[0], { id: "b", passed: false }] },
    ]) {
      expect(() => validateCalibration(changed, digest, ids)).toThrow();
    }
  }
);

it.prop(
  "separates exact evidence, scoped leads, repeated declarations and absent inputs",
  { n: Schema.Int },
  ({ n }) => {
    const file = "a.ts";
    const expression = `config.wait ?? ${n}`;
    const snippet = "export const pick =";
    const text = `${snippet} () => ${expression};\nconst other = x ?? 4;`;
    const examine = (anchor: string, body = text) =>
      reviewAnchors(
        [{ path: file, text: body }],
        [
          {
            id: "example",
            status: "active",
            anchors: [{ file, snippet: anchor }],
          },
        ]
      )[0];
    expect(examine(snippet)).toMatchObject({
      state: "scope",
      sites: [{ expression }],
    });
    expect(examine(expression)).toMatchObject({ state: "exact" });
    expect(examine(snippet, `${text}\n// ${snippet}`)).toMatchObject({
      state: "repeated",
    });
    expect(
      examine(snippet, `// ${snippet}\nconst other = x ?? 4;`)
    ).toMatchObject({ state: "unmodeled" });
    expect(examine("not present")).toMatchObject({ state: "missing" });
    expect(examine("config.wait")).toMatchObject({ state: "overlap" });
    expect(examine("const other =", text.replace("x ?? 4", "x"))).toMatchObject(
      { state: "unmodeled" }
    );
  }
);

it.prop(
  "recognizes each new mechanism in fresh contexts and excludes decoys",
  { n: Schema.Int },
  ({ n }) => {
    const key = `v${Math.abs(n)}`;
    for (const [path, text, kind] of [
      [
        "hold.ts",
        `function snapshot(){return structuredClone(${key}, options)}`,
        "snapshot_copy",
      ],
      ["hold.ts", `function f(){if(${key}){return true;}}`, "guard_boolean"],
      [
        "hold.ts",
        `if(${key}){throw new RangeError(${key});}`,
        "guard_rejection",
      ],
      ["hold.ts", `export const DEFAULT_${key} = 42`, "named_default"],
      ["hold.ts", `emit(${key} ? 'good' : 'bad')`, "status_choice"],
      ["hold.json", JSON.stringify({ query: { order: [key] } }), "ranking"],
    ] as const) {
      expect(decisionSites({ path, text }).map((s) => s.kind)).toEqual([kind]);
      expect(
        decisionSites({
          path,
          text:
            path === "hold.ts"
              ? `/* ${text} */`
              : JSON.stringify(["quote", JSON.parse(text)]),
        })
      ).toEqual([]);
    }
  }
);

it.prop(
  "the exported gap relation only removes records with actual leads and excludes inactive owners",
  { n: Schema.Int },
  ({ n }) => {
    const template = comparisonCases(suite.cases as BenchCase[])[0];
    const record = template?.decisions[0];
    if (!record) {
      throw new Error("Expected a calibration record");
    }
    const file = "example.ts";
    const sources = [
      {
        path: file,
        text: `const pick = () => value ?? ${n}; const none = value;`,
      },
    ];
    const records = ["const pick =", "const none ="].map((snippet, i) => ({
      ...record,
      id: `decision-${i}`,
      status: "active" as const,
      anchors: [{ file, snippet }],
    }));
    const all = [
      ...records,
      { ...record, id: "inactive", status: "superseded" as const },
    ];
    const reviews = reviewAnchors(sources, all);
    expect(
      evalQuery([
        ...decisionProgram(sources, all),
        ...reviewFacts(all, reviews),
        ["query", ["decision_gap", "?id"]],
      ])
    ).toEqual([{ id: "decision-1" }]);
  },
  { arbitrary: { runs: 5 } }
);

it.prop(
  "a declared relation links only to its own unquoted rule in the same program",
  { n: Schema.Int },
  ({ n }) => {
    const file = "policy.json";
    const name = `gate${Math.abs(n)}`;
    const declaration = ["relation", name, ["id"]];
    const rule = (head: string) => [
      "rule",
      [head, "?i"],
      ["seen", "?i"],
      ["not", ["missing", "?i"]],
    ];
    const records = [
      {
        id: "A",
        status: "active" as const,
        anchors: [{ file, snippet: JSON.stringify(declaration) }],
      },
    ];
    const inspect = (...forms: unknown[]) =>
      reviewAnchors(
        [{ path: file, text: JSON.stringify(["begin", ...forms]) }],
        records
      )[0];
    const prefix = JSON.stringify(declaration.slice(0, 2)).slice(0, -1);
    const source = {
      path: file,
      text: JSON.stringify(["begin", declaration, rule(name)]),
    };
    const partial = (snippet: string) =>
      reviewAnchors(
        [source],
        [{ id: "A", status: "active", anchors: [{ file, snippet }] }]
      )[0];
    expect(partial(prefix)?.state).toBe("scope");
    expect(partial(prefix.slice(0, -1))?.sites).toEqual([]);
    expect(inspect(declaration, rule(name), rule("another"))).toMatchObject({
      state: "scope",
      sites: [{ kind: "rule_filter", expression: JSON.stringify(rule(name)) }],
    });
    expect(
      inspect(declaration, ["quote", rule(name)], rule("another"))?.sites
    ).toEqual([]);
    expect(inspect(["quote", declaration], rule(name))?.sites).toEqual([]);
  }
);

it.prop(
  "mechanisms survive identifier changes and ignore quoted data, comments and strings",
  { n: Schema.Int },
  ({ n }) => {
    const id = `policy${Math.abs(n)}`;
    const check = (kind: string, text: string, json = false) => {
      const path = json ? "fresh.json" : "fresh.ts";
      expect(decisionSites({ path, text }).map((x) => x.kind)).toContain(kind);
      const decoy = json
        ? JSON.stringify(["quote", JSON.parse(text)])
        : `// ${text}\nconst sample=${JSON.stringify(text)};`;
      expect(decisionSites({ path, text: decoy })).toEqual([]);
    };
    check(
      "zero_required",
      `const state={ok: active && ${id}.issues.length===0};`
    );
    check("chain_step", `while(active){cursor=${id}.previousCursor;}`);
    check("history_retention", `snapshot(${id},{preserveHistory:false})`);
    check(
      "ownership_check",
      `if (active && !seen.has(${id})) { return own(${id}); }`
    );
    check("collection_copy", `const v={${id}:[...${id}]}`);
    check(
      "keyed_commit",
      `yielded.commit(${id},{expectedRevision:rev,idempotencyKey:${id}})`
    );
    check("write_before_publish", `function* ${id}(){yield* write;publish();}`);
    check(
      "precondition",
      `requireCondition(${id}.valid && check(), "required")`
    );
    check("missing_input", `const result=${id}===""?undefined:load(${id})`);
    check("size_threshold", `if(${id}.length<4) scan();`);
    check("byte_bound", `if(Buffer.byteLength(${id})<budget)send();`);
    check(
      "live_database",
      `function* f(){const ${id}=yield* LionDatabaseService;}`
    );
    check("trace_reuse", `cache?.find(${id}=>${id}.reads.every(check))`);
    check("form_dispatch", `if(input[0]==="${id}")return outcome;`);
    check(
      "fetch_receiver",
      `const ${id}=config.fetch;this.f=(${id}===undefined||${id}===globalThis.fetch?(...x)=>globalThis.fetch(...x):(...x)=>${id}(...x)) as F;`
    );
    check(
      "view_boundary",
      `if(${id}.top < rect.top || ${id}.bottom > rect.bottom) reset();`
    );
    check(
      "path_prefix",
      JSON.stringify(["string/startsWith", "value", ["quote", `${id}/`]]),
      true
    );
    check(
      "refinement_projection",
      JSON.stringify(["proof/prove", { concrete: {}, abstract: {}, map: id }]),
      true
    );
    check(
      "conditional_export",
      JSON.stringify({
        name: id,
        export: true,
        params: [],
        body: ["begin", ["cond", ["test", true], ["else", false]]],
      }),
      true
    );
    check(
      "rule_filter",
      JSON.stringify([
        "rule",
        [id, "?n", ["cond", ["a", 1], ["else", 0]]],
        ["value", "?n"],
      ]),
      true
    );
    check(
      "batch_partition",
      `for(let ${id}=0;${id}<end;${id}+=7){const part=a.slice(${id},${id}+7)}`
    );
    check("workspace_check", `["run","--cwd","${id}","verify"]`);
    check("field_omission", `const { ${id}: _, ...rest }=row;`);
    check("key_filter", `items.filter(x=>x.key===${id}.selected)`);
    check(
      "outcome_ladder",
      JSON.stringify(["cond", [["ready"], id], ["else", "stop"]]),
      true
    );
  },
  { arbitrary: { runs: 10 } }
);
