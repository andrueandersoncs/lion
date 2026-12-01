/**
 * Property-based CLI tests for `lion ui verify`, `lion ui compile`, and
 * `lion ui calibrate`.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";

const BIN = join(import.meta.dirname, "..", "bin.ts");

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const pick = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(int(0, items.length - 1), (i) => items[i] as A);

const makeSpecJson = (touchTarget: number, id = "cli-settings") => ({
  budgets: {
    maxNavDepth: 3,
    maxNavItems: 7,
    maxPrimaryCtas: 1,
    maxSimultaneousDialogs: 1,
    minBodyFontSize: 16,
    requireConfirmDestructive: true,
  },
  id,
  layout: {
    breakpoint: 540,
    columns: 2,
    gap: 16,
    minColumnWidth: 240,
    padding: 16,
    touchTargetHeight: touchTarget,
    touchTargetWidth: touchTarget,
    viewportMax: 2560,
    viewportMin: 320,
  },
  title: "CLI Settings",
  tokens: {
    colors: {
      accent: "#f59e0b",
      accentFg: "#0b0c10",
      bg: "#0b0c10",
      border: "#3f3f46",
      fg: "#f8f7f4",
      surface: "#14161f",
    },
    contrastPairs: [
      { bg: "bg", fg: "fg", id: "body", level: "AA" },
      { bg: "accent", fg: "accentFg", id: "cta", level: "AA" },
    ],
    minTouchTarget: touchTarget,
    spacingBase: 4,
    spacingScale: [4, 8, 12, 16, 24],
    typeScale: { body: 16, h1: 32, h2: 24, h3: 20 },
    zLayers: { base: 0, dialog: 300, dropdown: 200, sticky: 100 },
  },
  views: [
    {
      id: "main",
      title: "Main",
      tree: {
        $ui: "stack",
        children: [
          {
            $ui: "heading",
            children: ["Settings"],
            props: { id: "h1", level: 1 },
          },
          {
            $ui: "button",
            children: [],
            props: { id: "save", label: "Save changes", variant: "primary" },
          },
        ],
        props: { id: "root" },
      },
    },
  ],
});

describe("lion ui CLI subcommands", () => {
  it.prop(
    "lion ui verify and compile gate output on formal verification across targets",
    {
      target: pick(["react", "html", "lion-artifact"] as const),
      valid: pick([true, false]),
    },
    ({ target, valid }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-cli-ui-"));
      const specFile = join(dir, "spec.json");
      const outDir = join(dir, "out");
      writeFileSync(specFile, JSON.stringify(makeSpecJson(valid ? 44 : 28)));

      const verified = spawnSync(
        "bun",
        [
          BIN,
          "ui",
          "verify",
          specFile,
          "--skill",
          "wcag-aa,nielsen-heuristics",
        ],
        { encoding: "utf8" }
      );
      const compiled = spawnSync(
        "bun",
        [
          BIN,
          "ui",
          "compile",
          specFile,
          "--target",
          target,
          "--out-dir",
          outDir,
          "--skill",
          "wcag-aa",
        ],
        { encoding: "utf8" }
      );

      if (valid) {
        expect(verified.status).toBe(0);
        expect(JSON.parse(verified.stdout).hardPassed).toBe(true);
        expect(compiled.status).toBe(0);
        const manifest = JSON.parse(compiled.stdout);
        expect(manifest.hardPassed).toBe(true);
        if (target === "react") {
          const tsx = readFileSync(join(outDir, "CliSettings.tsx"), "utf8");
          expect(tsx).toContain("export function CliSettings");
        } else {
          const html = readFileSync(join(outDir, "cli-settings.html"), "utf8");
          expect(html).toContain("<!doctype html>");
        }
      } else {
        expect(verified.status).not.toBe(0);
        expect(compiled.status).not.toBe(0);
      }
    },
    { arbitrary: { runs: 6 } }
  );

  it.prop(
    "lion ui calibrate validates good & bad suites via CLI",
    { passSuite: pick([true, false]) },
    ({ passSuite }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-cli-cal-"));
      const suiteFile = join(dir, "suite.json");
      writeFileSync(
        suiteFile,
        JSON.stringify({
          bad: [
            {
              expectedRules: ["tokens/touch-target-too-small"],
              reason: "Touch target too small",
              spec: makeSpecJson(passSuite ? 28 : 44, "bad-spec"),
            },
          ],
          good: [makeSpecJson(44, "good-spec")],
          skills: ["wcag-aa", "nielsen-heuristics"],
        })
      );
      const res = spawnSync("bun", [BIN, "ui", "calibrate", suiteFile], {
        encoding: "utf8",
      });
      if (passSuite) {
        expect(res.status).toBe(0);
        expect(JSON.parse(res.stdout).calibrated).toBe(true);
      } else {
        expect(res.status).not.toBe(0);
      }
    },
    { arbitrary: { runs: 4 } }
  );

  it.prop(
    "lion ui verify directly verifies interpreted Lion UI programs without a separate UiUxSpec",
    { hasEmoji: pick([false, true]) },
    ({ hasEmoji }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-cli-ui-prog-"));
      const progFile = join(dir, "app.json");
      writeFileSync(
        progFile,
        JSON.stringify([
          "begin",
          [
            "define",
            "view",
            [
              "lambda",
              [],
              [
                "ui/stack",
                { id: "root" },
                ["ui/heading", { id: "h1", level: 1 }, "Interpreted App"],
                [
                  "ui/button",
                  {
                    id: "go",
                    label: hasEmoji ? "🚀 Launch" : "Launch",
                    variant: "primary",
                  },
                ],
              ],
            ],
            { persist: true },
          ],
        ])
      );

      const res = spawnSync("bun", [BIN, "ui", "verify", progFile], {
        encoding: "utf8",
      });

      if (hasEmoji) {
        expect(res.status).not.toBe(0);
        const parsed = JSON.parse(res.stdout);
        expect(
          parsed.violations.some(
            (v: { rule: string }) => v.rule === "icons/emoji-as-ui-icon"
          )
        ).toBe(true);
      } else {
        expect(res.status).toBe(0);
        expect(JSON.parse(res.stdout).hardPassed).toBe(true);
      }
    },
    { arbitrary: { runs: 4 } }
  );
});
