import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { assess, verifyAssessments } from "../discovery/assess.ts";
import { decisionSites } from "../discovery/collect.ts";

it.prop(
  "repeated defaults retain distinct source evidence and no semantic verdict",
  { n: Schema.Int },
  ({ n }) => {
    const path = "packages/example/src/repeat.ts";
    const text = ["first", "second"]
      .map((k) => `const ${k} = value ?? "${n}";`)
      .join("\n");
    const source = { path, text };
    const sites = decisionSites(source).map((s) => ({ ...s, file: path }));
    const rows = assess([source], sites);
    expect(rows.map((r) => r.context)).toEqual(["first", "second"]);
    expect(rows.map((r) => r.observation)).toEqual(
      new Array(2).fill(
        `nullish input selects "${n}" instead of passing the input through`
      )
    );
    expect(rows.map((r) => r.verdict)).toEqual([
      "insufficient",
      "insufficient",
    ]);
    expect(() => assess([source], [...sites, ...sites])).toThrow();
    expect(() =>
      assess(
        [source],
        sites.map((s) => ({ ...s, expression: "wrong" }))
      )
    ).toThrow();
  }
);

it.prop(
  "opaque calls remain unevaluated and branch labels retain their direction",
  { n: Schema.Int },
  ({ n }) => {
    const path = "packages/example/src/opaque.ts";
    const source = {
      path,
      text: `const a = x ?? crash(); const b = ok ? "${n}" : "other";`,
    };
    const rows = assess(
      [source],
      decisionSites(source).map((s) => ({ ...s, file: path }))
    );
    expect(rows.map((r) => r.observation)).toEqual([
      "nullish input evaluates crash()",
      `truthy selects "${n}", falsy selects "other"`,
    ]);
    expect(rows.map((r) => r.verdict)).toEqual([
      "insufficient",
      "insufficient",
    ]);
  }
);

it.prop(
  "rejects dropped, displaced and fabricated assessments even when counts agree",
  { n: Schema.Int },
  ({ n }) => {
    const path = "packages/example/src/span.ts";
    const source = {
      path,
      text: `const a = x ?? "${n}"; const b = x ?? "${n}";`,
    };
    const sites = decisionSites(source).map((s) => ({ ...s, file: path }));
    const rows = assess([source], sites);
    expect(() => verifyAssessments([source], [], rows)).not.toThrow();
    expect(() => verifyAssessments([source], [], rows.slice(1))).toThrow();
    expect(() =>
      verifyAssessments(
        [source],
        [],
        rows.map((r) => ({ ...r, position: "1:1" }))
      )
    ).toThrow();
    expect(() =>
      verifyAssessments(
        [source],
        [],
        rows.map((r) => ({ ...r, observation: "" }))
      )
    ).toThrow();
    const records = [
      {
        status: "active" as const,
        anchors: [{ file: path, snippet: `x ?? "${n}"` }],
      },
    ];
    expect(() => verifyAssessments([source], records, [])).not.toThrow();
    expect(() => verifyAssessments([source], records, rows)).toThrow();
  }
);
