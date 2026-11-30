/**
 * Properties of `@lionlang/ui`:
 * - Every `ui/*` binding produces JSON-serializable `UiNode` values passing `ui/node?`.
 * - Children flatten nested lists and omit `null`/`false` (composing with `find`, `array/map`, `cond`).
 * - Interactive `dispatch` and streaming `step` mutate one live `LogicDatabase` and re-derive the UI.
 */
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { buildPublicArtifactHtml } from "../artifact.ts";
import { renderUi } from "../dom.ts";
import { createUiSession, makeUiBindings } from "../index.ts";
import { computeGraphLayout, sanitizeHref } from "../render-rich.ts";
import { isUiNode, UI_KINDS, type UiNode } from "../types.ts";

const OPTIONS = { arbitrary: { runs: 100 } };

const env = { ...stdlib, ...makeUiBindings() };

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const element = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(int(0, items.length - 1), (at) => items[at] as A);

const labelArb = element([
  "Total",
  "Nights",
  "Policy",
  "Status",
  "Margin",
  "Source",
]);

describe("@lionlang/ui bindings", () => {
  it.effect.prop(
    "every ui/* constructor returns a JSON-serializable node passing ui/node?",
    {
      kind: element(UI_KINDS),
      label: labelArb,
      value: int(-50, 500),
    },
    ({ kind, label, value }) =>
      Effect.gen(function* () {
        const expr =
          kind === "why" || kind === "proof"
            ? [`ui/${kind}`, { title: label }, { ok: true, value }]
            : [`ui/${kind}`, { label, value }, label];
        const node = yield* run(expr, env);
        expect(isUiNode(node)).toBe(true);
        const checked = yield* run(["ui/node?", ["quote", node]], env);
        expect(checked).toBe(true);
        // Round-trips cleanly through JSON.
        expect(JSON.parse(JSON.stringify(node))).toEqual(node);
      }),
    OPTIONS
  );

  it.effect.prop(
    "flattens lists from find/map and omits null/false children from cond",
    {
      items: Arbitrary.array(int(1, 50), { maxLength: 6, minLength: 1 }),
      showBanner: element([true, false]),
    },
    ({ items, showBanner }) =>
      Effect.gen(function* () {
        const program = [
          "begin",
          ["relation", "item", ["n"]],
          ["fact", ...items.map((n) => ["item", n])],
          [
            "ui/stack",
            ["cond", [showBanner, ["ui/badge", "active"]]],
            ["find", ["ui/text", ["number/toString", "?n"]], ["item", "?n"]],
          ],
        ];
        const node = (yield* run(program, env)) as UiNode;
        expect(isUiNode(node)).toBe(true);
        const unique = new Set(items).size;
        expect(node.children.length).toBe(unique + (showBanner ? 1 : 0));
        expect(node.children.every((child) => isUiNode(child))).toBe(true);
      }),
    OPTIONS
  );
});

describe("@lionlang/ui interactive & streaming sessions", () => {
  it.effect.prop(
    "dispatch updates keyed facts and re-derives the view immediately",
    {
      initialNights: int(1, 5),
      nextNights: int(1, 10),
      rate: int(50, 300),
    },
    ({ initialNights, nextNights, rate }) =>
      Effect.gen(function* () {
        const session = createUiSession();
        const program = [
          "begin",
          ["relation", "field", ["k", "v"], { key: ["k"] }],
          ["fact", ["field", "nights", initialNights]],
          [
            "define",
            "view",
            [
              "lambda",
              [],
              [
                "begin",
                [
                  "define",
                  "n",
                  ["array/head", ["find", "?v", ["field", "nights", "?v"]]],
                ],
                [
                  "ui/metric",
                  {
                    label: "Total",
                    value: ["number/multiply", "n", rate],
                  },
                ],
              ],
            ],
            { persist: true },
          ],
          ["view"],
        ];
        const first = (yield* session.load(program)) as UiNode;
        expect(first.$ui).toBe("metric");
        expect(first.props.value).toBe(initialNights * rate);

        const updated = (yield* session.dispatch(
          ["fact", ["field", "nights", "value"]],
          nextNights
        )) as UiNode;
        expect(updated.$ui).toBe("metric");
        expect(updated.props.value).toBe(nextNights * rate);
      }),
    OPTIONS
  );

  it.effect.prop(
    "step streams facts incrementally and automatically fires derived UI alerts",
    {
      a: int(80, 99),
      b: int(80, 99),
    },
    ({ a, b }) =>
      Effect.gen(function* () {
        const session = createUiSession();
        const init = [
          "begin",
          ["relation", "claim", ["src", "val"]],
          ["relation", "disputed", ["vals"]],
          [
            "rule",
            ["disputed", ["aggregate/unique", "?v"]],
            ["claim", "?s1", "?v"],
            ["claim", "?s2", "?v2"],
            ["not", ["=", "?v", "?v2"]],
          ],
          [
            "define",
            "view",
            [
              "lambda",
              [],
              [
                "ui/stack",
                [
                  "ui/metric",
                  {
                    label: "Claims",
                    value: [
                      "array/length",
                      ["find", "?s", ["claim", "?s", "?_"]],
                    ],
                  },
                ],
                [
                  "cond",
                  [
                    ["disputed", "?_"],
                    ["ui/alert", { tone: "warn", title: "Dispute" }],
                  ],
                ],
              ],
            ],
            { persist: true },
          ],
          ["view"],
        ];

        const v0 = (yield* session.load(init)) as UiNode;
        expect(v0.children.length).toBe(1);

        const v1 = (yield* session.step([
          "fact",
          ["claim", "s1", a],
        ])) as UiNode;
        expect((v1.children[0] as UiNode).props.value).toBe(1);
        expect(v1.children.length).toBe(1);

        const v2 = (yield* session.step([
          "fact",
          ["claim", "s2", b],
        ])) as UiNode;
        expect((v2.children[0] as UiNode).props.value).toBe(2);
        expect(v2.children.length).toBe(a === b ? 1 : 2);
      }),
    OPTIONS
  );
});

describe("@lionlang/ui rich elements & public artifact builder", () => {
  it.prop(
    "neutralizes unsafe URL schemes in ui/link and preserves safe schemes",
    {
      badScheme: element(["javascript:", "data:", "vbscript:", "file://"]),
      path: element(["docs", "graph/1", "artifact"]),
      safePrefix: element([
        "https://lionlang.dev/",
        "http://localhost/",
        "/",
        "#",
      ]),
    },
    ({ badScheme, path, safePrefix }) => {
      expect(sanitizeHref(`${badScheme}alert(1)`)).toBe("#");
      expect(sanitizeHref(`${safePrefix}${path}`)).toBe(`${safePrefix}${path}`);
    }
  );

  it.prop(
    "escapes </script> and HTML tags when building standalone public HTML artifacts",
    {
      payload: element([
        "</script><script>alert(1)</script>",
        "<b>Graph & Policy</b>",
        'quote "test" & <tag>',
      ]),
      theme: element(["dark", "light"] as const),
    },
    ({ payload, theme }) => {
      const html = buildPublicArtifactHtml({
        program: ["ui/hero", { title: payload }],
        theme,
        title: payload,
      });
      expect(html).toContain(`data-lion-theme="${theme}"`);
      expect(html).toContain('id="lion-artifact-program"');
      // Only the expected closing </script> tags for the program and runtime exist
      const scriptCloses = html.match(/<\/script>/gi) ?? [];
      expect(scriptCloses.length).toBe(2);
      expect(html).not.toContain("<script>alert(1)</script>");
    }
  );

  it.prop(
    "computeGraphLayout never overlaps node bounding boxes for layered or radial graphs",
    {
      count: int(2, 8),
      layout: element(["layered", "radial"] as const),
      labelLen: int(6, 22),
    },
    ({ count, layout, labelLen }) => {
      const nodes = Array.from({ length: count }, (_, i) => ({
        group: "node",
        id: `n${i}`,
        label: `Node ${i} ${"x".repeat(labelLen)}`,
        metric: "",
        subtitle: "entity",
        tone: "ok",
      }));
      const edges = Array.from({ length: count - 1 }, (_, i) => ({
        from: `n${i}`,
        label: `rel_${i}`,
        to: `n${i + 1}`,
        tone: "ok",
      }));
      const res = computeGraphLayout(nodes, edges, layout, 640, 220);
      const boxes = [...res.positions.values()];
      expect(boxes.length).toBe(count);
      for (let i = 0; i < boxes.length; i += 1) {
        const a = boxes[i];
        if (!a) {
          continue;
        }
        expect(a.x - a.w / 2).toBeGreaterThanOrEqual(0);
        expect(a.x + a.w / 2).toBeLessThanOrEqual(res.width);
        expect(a.y - a.h / 2).toBeGreaterThanOrEqual(0);
        expect(a.y + a.h / 2).toBeLessThanOrEqual(res.height);
        for (let j = i + 1; j < boxes.length; j += 1) {
          const b = boxes[j];
          if (!b) {
            continue;
          }
          const overlapX = Math.abs(a.x - b.x) < (a.w + b.w) / 2;
          const overlapY = Math.abs(a.y - b.y) < (a.h + b.h) / 2;
          expect(overlapX && overlapY).toBe(false);
        }
      }
    }
  );

  it.effect.prop(
    "ui/proof renders live SMT counterexample models, optimize witnesses, and expandable DPLL(T) lemmas",
    {
      cap: int(2, 12),
      price: int(50, 200),
    },
    ({ cap, price }) =>
      Effect.gen(function* () {
        interface FakeEl {
          append: (...nodes: (FakeEl | string)[]) => void;
          childNodes: FakeEl[];
          children: FakeEl[];
          className: string;
          dataset: Record<string, string>;
          removeAttribute: (k: string) => void;
          replaceChildren: (...nodes: (FakeEl | string)[]) => void;
          setAttribute: (k: string, v: string) => void;
          tagName: string;
          textContent: string;
        }
        const makeFakeEl = (tag: string): FakeEl => {
          const el: FakeEl = {
            append(...nodes) {
              for (const n of nodes) {
                if (typeof n === "string") {
                  el.textContent += n;
                } else {
                  el.children.push(n);
                  el.childNodes.push(n);
                }
              }
            },
            childNodes: [],
            children: [],
            className: "",
            dataset: {},
            removeAttribute() {
              // noop in minimal test DOM
            },
            replaceChildren(...nodes) {
              el.children = [];
              el.childNodes = [];
              el.textContent = "";
              el.append(...nodes);
            },
            setAttribute() {
              // noop in minimal test DOM
            },
            tagName: tag.toUpperCase(),
            textContent: "",
          };
          return el;
        };
        const collectText = (el: FakeEl): string =>
          [el.textContent, ...el.children.map(collectText)]
            .filter(Boolean)
            .join(" ");
        const findTag = (el: FakeEl, tag: string): FakeEl[] => [
          ...(el.tagName === tag ? [el] : []),
          ...el.children.flatMap((c) => findTag(c, tag)),
        ];
        const fakeDoc = {
          createElement: (tag: string) => makeFakeEl(tag),
          createElementNS: (_ns: string, tag: string) => makeFakeEl(tag),
          createTextNode: (t: string) => makeFakeEl(t),
        } as unknown as Document;

        const tree = (yield* run(
          [
            "begin",
            [
              "define",
              "opt",
              [
                "proof/optimize",
                "max",
                "?x",
                [
                  "and",
                  ["schema/fits?", "?x", "value/integer?"],
                  ["number/greaterThanOrEqualTo", "?x", 0],
                  ["number/lessThanOrEqualTo", "?x", cap],
                ],
              ],
            ],
            [
              "define",
              "satRes",
              [
                "proof/smt",
                [
                  "quote",
                  ["and", ["=", "p", price], ["<", "p", ["+", price, 10]]],
                ],
              ],
            ],
            [
              "define",
              "unsatRes",
              [
                "proof/smt",
                [
                  "quote",
                  [
                    "and",
                    [
                      "forall",
                      ["x"],
                      ["implies", [">=", "x", 0], [">=", ["f", "x"], 0]],
                    ],
                    [">=", "k", cap],
                    ["<", ["f", "k"], 0],
                  ],
                ],
              ],
            ],
            [
              "ui/stack",
              [
                "ui/proof",
                { title: "Opt", valid: ["proof/valid?", "opt"] },
                "opt",
              ],
              ["ui/proof", { title: "Model" }, "satRes"],
              [
                "ui/proof",
                { title: "Forall", valid: ["proof/valid?", "unsatRes"] },
                "unsatRes",
              ],
            ],
          ],
          env
        )) as UiNode;

        const container = Object.assign(makeFakeEl("div"), {
          firstElementChild: null,
          ownerDocument: fakeDoc,
        });
        renderUi(tree, container as unknown as HTMLElement);
        const text = collectText(container);
        expect(text).toContain(`MAX = ${cap}`);
        expect(text).toContain("Optimal Witness");
        expect(text).toContain("Live Counterexample Model");
        expect(text).toContain(String(price));
        const details = findTag(container, "DETAILS");
        expect(details.length).toBeGreaterThanOrEqual(1);
        expect(collectText(details[0] as FakeEl)).toContain("forall-inst");
      }),
    { arbitrary: { runs: 10 } }
  );
});
