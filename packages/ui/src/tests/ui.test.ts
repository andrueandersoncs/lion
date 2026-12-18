/**
 * Properties of `@lionlang/ui`:
 * - Every `ui/*` binding produces JSON-serializable `UiNode` values passing `ui/node?`.
 * - Children flatten nested lists and omit `null`/`false` (composing with `find`, `array/map`, `cond`).
 * - Interactive `dispatch` and streaming `step` mutate one live `LogicDatabase` and re-derive the UI.
 */
import { describe, expect, it } from "@effect/vitest";
import {
  createKernel,
  isDataVal,
  type JsonExpr,
  type LinIneq,
  type ProofCert,
  type ProofClaim,
  RAT_NEG_ONE,
  RAT_ONE,
  rat,
  solveLIA,
  valToJson,
  verifyProof,
} from "@lionlang/core";
import { Arbitrary, Effect, Schema } from "effect";
import { buildPublicArtifactHtml } from "../artifact.ts";
import { renderUi } from "../dom.ts";
import { createUiSession, makeUiKernelBindings } from "../index.ts";
import { lowerUiToVNode } from "../lower-ui.ts";
import { computeGraphLayout, sanitizeHref } from "../render-rich.ts";
import { solveFormulaSmt } from "../smt-parse.ts";
import { isUiNode, UI_KINDS, type UiNode } from "../types.ts";
import { h, vnodeToHtml } from "../vdom.ts";
import { verifyDomVNode } from "../vdom-verify.ts";

const OPTIONS = { arbitrary: { runs: 100 } };
const ATTR_SELECTOR_RE = /^\[([^=\]]+)(?:=['"]?([^'"\]]+)['"]?)?\]$/;
const DASH_CHAR_RE = /-([a-z])/g;

const evalUi = (expr: JsonExpr): unknown => {
  const kernel = createKernel({ bindings: makeUiKernelBindings() });
  const out = kernel.eval(expr);
  if (out.tag !== "ok" || !isDataVal(out.value)) {
    throw new Error(
      out.tag === "err" ? out.error : `UI evaluation halted (${out.tag})`
    );
  }
  return valToJson(out.value);
};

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
  it.prop(
    "every ui/* constructor returns a JSON-serializable node passing ui/node?",
    {
      kind: element(UI_KINDS),
      label: labelArb,
      value: int(-50, 500),
    },
    ({ kind, label, value }) => {
      const expr: JsonExpr =
        kind === "why" || kind === "proof"
          ? [`ui/${kind}`, { title: ["quote", label] }, { ok: true, value }]
          : [
              `ui/${kind}`,
              { label: ["quote", label], value },
              ["quote", label],
            ];
      const node = evalUi(expr);
      expect(isUiNode(node)).toBe(true);
      const checked = evalUi(["ui/node?", ["quote", node as JsonExpr]]);
      expect(checked).toBe(true);
      // Round-trips cleanly through JSON.
      expect(JSON.parse(JSON.stringify(node))).toEqual(node);
    },
    OPTIONS
  );

  it.prop(
    "flattens lists from query/map and omits null/false children from if",
    {
      items: Arbitrary.array(int(1, 50), { maxLength: 6, minLength: 1 }),
      showBanner: element([true, false]),
    },
    ({ items, showBanner }) => {
      const program: JsonExpr = [
        "begin",
        ["rel", "item", ["quote", ["int"]]],
        ...items.map((n): JsonExpr => ["fact", "item", n]),
        [
          "ui/stack",
          ["if", showBanner, ["ui/badge", ["quote", "active"]], null],
          [
            "map",
            [
              "fn",
              ["row"],
              ["ui/text", ["json/encode", ["get", "row", ["quote", "?n"]]]],
            ],
            ["query", ["item", "?n"]],
          ],
        ],
      ];
      const node = evalUi(program) as UiNode;
      expect(isUiNode(node)).toBe(true);
      const unique = new Set(items).size;
      expect(node.children.length).toBe(unique + (showBanner ? 1 : 0));
      expect(node.children.every((child) => isUiNode(child))).toBe(true);
    },
    OPTIONS
  );
});

describe("@lionlang/ui interactive & streaming sessions", () => {
  it.effect.prop(
    "dispatch updates keyed store values and re-derives the view immediately",
    {
      initialNights: int(1, 5),
      nextNights: int(1, 10),
      rate: int(50, 300),
    },
    ({ initialNights, nextNights, rate }) =>
      Effect.promise(async () => {
        const session = createUiSession();
        const program: JsonExpr = [
          "begin",
          ["store/commit", ["store/rev"], { nights: initialNights }],
          [
            "fn",
            [],
            [
              "let",
              [["n", ["store/get", ["quote", "nights"]]]],
              [
                "ui/metric",
                {
                  label: ["quote", "Total"],
                  value: ["*", "n", rate],
                },
              ],
            ],
          ],
        ];
        const first = (await session.load(program)) as UiNode;
        expect(first.$ui).toBe("metric");
        expect(first.props.value).toBe(initialNights * rate);

        const updated = (await session.dispatch(
          ["store/commit", ["store/rev"], { nights: "value" }],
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
      Effect.promise(async () => {
        const session = createUiSession();
        const init: JsonExpr = [
          "begin",
          ["rel", "claim", ["quote", ["str", "int"]]],
          ["rel", "disputed", ["quote", ["int"]]],
          [
            "rule",
            "dispute",
            ["disputed", "?v"],
            ["claim", "?s1", "?v"],
            ["claim", "?s2", "?v2"],
            ["when", ["not", ["=", "?v", "?v2"]]],
          ],
          [
            "fn",
            [],
            [
              "ui/stack",
              [
                "ui/metric",
                {
                  label: ["quote", "Claims"],
                  value: ["len", ["query", ["claim", "?s", "?_"]]],
                },
              ],
              [
                "if",
                [">", ["len", ["query", ["disputed", "?_"]]], 0],
                [
                  "ui/alert",
                  { title: ["quote", "Dispute"], tone: ["quote", "warn"] },
                ],
                null,
              ],
            ],
          ],
        ];

        const v0 = (await session.load(init)) as UiNode;
        expect(v0.children.length).toBe(1);

        const v1 = (await session.step([
          "fact",
          "claim",
          ["quote", "s1"],
          a,
        ])) as UiNode;
        expect((v1.children[0] as UiNode).props.value).toBe(1);
        expect(v1.children.length).toBe(1);

        const v2 = (await session.step([
          "fact",
          "claim",
          ["quote", "s2"],
          b,
        ])) as UiNode;
        expect((v2.children[0] as UiNode).props.value).toBe(2);
        expect(v2.children.length).toBe(a === b ? 1 : 2);
      }),
    OPTIONS
  );

  it.effect.prop(
    "replenishes fuel per interaction turn while still halting single-turn runaway loops",
    {
      turns: int(8, 16),
    },
    ({ turns }) =>
      Effect.promise(async () => {
        const fuelBudget = 60;
        const session = createUiSession({ fuelBudget });
        const program: JsonExpr = [
          "begin",
          ["store/commit", ["store/rev"], { count: 0 }],
          [
            "fn",
            [],
            [
              "ui/metric",
              {
                label: ["quote", "Count"],
                value: ["store/get", ["quote", "count"]],
              },
            ],
          ],
        ];
        const v0 = (await session.load(program)) as UiNode;
        expect(v0.props.value).toBe(0);

        let lastValue = 0;
        for (let i = 1; i <= turns; i += 1) {
          const next = (await session.dispatch(
            ["store/commit", ["store/rev"], { count: "value" }],
            i
          )) as UiNode;
          expect(next.props.value).toBe(i);
          lastValue = i;
        }
        expect(lastValue).toBe(turns);

        await expect(
          session.dispatch([
            "begin",
            ["store/commit", ["store/rev"], { count: -1 }],
            [
              ["fn", ["f"], ["f", "f"]],
              ["fn", ["f"], ["f", "f"]],
            ],
          ])
        ).rejects.toThrow("outOfFuel");

        const afterRollback = (await session.render()) as UiNode;
        expect(afterRollback.props.value).toBe(turns);
      }),
    OPTIONS
  );
});

describe("@lionlang/ui rich elements & public artifact builder", () => {
  it.prop(
    "preserves a link's visible spelling and escapes its optional title",
    { label: labelArb, hint: Schema.Boolean },
    ({ label, hint }) => {
      const html = vnodeToHtml(
        lowerUiToVNode({
          $ui: "link",
          props: {
            label,
            href: "/project/",
            ...(hint ? { title: `Meaning of "${label}" & <example>` } : {}),
          },
          children: [],
        })
      );
      expect(html).toContain(`>${label}</a>`);
      if (hint) {
        expect(html).toContain(
          `title="Meaning of &quot;${label}&quot; &amp; &lt;example&gt;"`
        );
      } else {
        expect(html).not.toContain("title=");
      }
    }
  );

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

  it.prop(
    "computeGraphLayout packs disconnected layered graphs into a compact multi-column grid with hover tooltips and preserves ellipsis labels",
    {
      count: int(6, 40),
      ellipsis: element(["…", "..."] as const),
    },
    ({ count, ellipsis }) => {
      const nodes = Array.from({ length: count }, (_, idx) => ({
        fullLabel: `Full Task ${idx}: res-df-very-long-task-identifier-${idx}`,
        group: "",
        id: `res-df-very-long-task-identifier-${idx}`,
        label: `res-df-very-long-task-${idx}${ellipsis}`,
        metric: "M",
        subtitle: "open",
        tone: "accent",
      }));
      const res = computeGraphLayout(nodes, [], "layered", 960, 260);
      expect(res.positions.size).toBe(count);
      expect(res.height).toBeLessThan(count * 72);
      const boxes = [...res.positions.values()];
      for (let i = 0; i < boxes.length; i += 1) {
        const a = boxes[i];
        if (!a) {
          continue;
        }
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
      const html = vnodeToHtml(
        lowerUiToVNode({
          $ui: "graph",
          children: [],
          props: {
            edges: [],
            height: 260,
            layout: "layered",
            nodes,
            width: 960,
          },
        })
      );
      expect(html).toContain(
        "<title>Full Task 0: res-df-very-long-task-identifier-0</title>"
      );
      expect(html).toContain(
        'aria-label="Full Task 0: res-df-very-long-task-identifier-0"'
      );
      expect(html).toContain(`>res-df-very-long-task-0${ellipsis}</text>`);
    },
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "ui/proof renders live SMT counterexample models, optimize witnesses, and expandable DPLL(T) lemmas",
    {
      cap: int(2, 12),
      price: int(50, 200),
    },
    ({ cap, price }) => {
      interface FakeEl {
        addEventListener: () => void;
        append: (...nodes: (FakeEl | string)[]) => void;
        attrs: Record<string, string>;
        childNodes: FakeEl[];
        children: FakeEl[];
        className: string;
        dataset: Record<string, string>;
        getAttribute: (k: string) => string | null;
        nodeType: number;
        removeAttribute: (k: string) => void;
        replaceChildren: (...nodes: (FakeEl | string)[]) => void;
        setAttribute: (k: string, v: string) => void;
        style: { removeProperty: () => void; setProperty: () => void };
        tagName: string;
        textContent: string;
      }
      const makeFakeEl = (tag: string): FakeEl => {
        const el: FakeEl = {
          addEventListener() {
            // noop
          },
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
          attrs: {},
          childNodes: [],
          children: [],
          className: "",
          dataset: {},
          getAttribute(k) {
            return el.attrs[k] ?? null;
          },
          nodeType: tag === "#text" ? 3 : 1,
          removeAttribute(k) {
            delete el.attrs[k];
          },
          replaceChildren(...nodes) {
            el.children = [];
            el.childNodes = [];
            el.textContent = "";
            el.append(...nodes);
          },
          setAttribute(k, v) {
            el.attrs[k] = v;
          },
          style: {
            removeProperty() {
              // noop
            },
            setProperty() {
              // noop
            },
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
        activeElement: null,
        addEventListener() {
          // noop
        },
        createElement: (tag: string) => makeFakeEl(tag),
        createElementNS: (_ns: string, tag: string) => makeFakeEl(tag),
        createTextNode: (t: string) => {
          const n = makeFakeEl("#text");
          n.textContent = t;
          return n;
        },
      } as unknown as Document;

      // 1. Kernel-verified integer maximization (0 <= x <= cap => max = cap, duality UNSAT x >= cap + 1)
      const optDualSys: LinIneq[] = [
        { coeffs: [RAT_NEG_ONE], rhs: rat(0) },
        { coeffs: [RAT_ONE], rhs: rat(cap) },
        { coeffs: [RAT_NEG_ONE], rhs: rat(-(cap + 1)) },
      ];
      const optDual = solveLIA(optDualSys);
      expect(optDual.status).toBe("unsat");
      const optCert: ProofCert =
        optDual.status === "unsat"
          ? { cert: optDual.cert, tag: "farkasSplit" }
          : { inv: new Set(), tag: "inv" };
      const optClaim: ProofClaim = {
        domain: "int",
        sys: optDualSys,
        tag: "linUnsat",
      };
      const optValid = verifyProof(optCert, optClaim).ok;
      expect(optValid).toBe(true);
      const optData = {
        direction: "max",
        inclusive: true,
        kind: "optimize",
        optimal: cap,
        proof: [{ kind: "linear" }],
        status: "optimal",
        witness: { x: cap },
      };

      // 2. Live SAT model via `@lionlang/core` SMT
      const satSolve = solveFormulaSmt(
        ["and", ["=", "p", price], ["<", "p", ["+", price, 10]]],
        ["p"],
        "int"
      );
      expect(satSolve.status).toBe("sat");
      const satData = {
        model: satSolve.status === "sat" ? satSolve.model : {},
        satisfiable: satSolve.status === "sat",
      };

      // 3. Kernel-verified UNSAT refutation rendered with DPLL(T) lemmas
      const unsatSolve = solveFormulaSmt(
        ["and", [">=", "k", cap], ["<", "k", 0]],
        ["k"],
        "int"
      );
      expect(unsatSolve.status).toBe("unsat");
      expect(unsatSolve.status === "unsat" && unsatSolve.kernelValid).toBe(
        true
      );
      const unsatData = {
        proof: {
          kind: "dpll-t",
          lemmas: [
            { certificate: { kind: "forall-inst", substitution: { x: "k" } } },
            { certificate: { kind: "linear" } },
          ],
        },
        proved: unsatSolve.status === "unsat" && unsatSolve.kernelValid,
      };

      const tree = evalUi([
        "ui/stack",
        [
          "ui/proof",
          { title: ["quote", "Opt"], valid: optValid },
          ["quote", optData as JsonExpr],
        ],
        [
          "ui/proof",
          { title: ["quote", "Model"] },
          ["quote", satData as JsonExpr],
        ],
        [
          "ui/proof",
          { title: ["quote", "Forall"], valid: unsatData.proved },
          ["quote", unsatData as JsonExpr],
        ],
      ]) as UiNode;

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
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "preserves every interactive control's DOM identity in place across re-renders inside every container kind",
    {
      containerKind: element([
        "section",
        "card",
        "tabs",
        "accordion",
        "hero",
        "alert",
        "split",
        "stack",
        "row",
        "grid",
        "nav",
        "form",
        "dialog",
        "island",
      ] as const),
      controlKind: element([
        "slider",
        "input",
        "number",
        "textarea",
        "select",
        "checkbox",
        "toggle",
        "button",
      ] as const),
      firstVal: int(0, 40),
      secondVal: int(5, 45),
    },
    ({ containerKind, controlKind, firstVal, secondVal }) => {
      interface MiniEl {
        addEventListener: (type: string, fn: () => void) => void;
        append: (...nodes: (MiniEl | string)[]) => void;
        attrs: Record<string, string>;
        checked: boolean;
        childNodes: MiniEl[];
        children: MiniEl[];
        classList: {
          add: (c: string) => void;
          remove: (c: string) => void;
          toggle: (c: string, force?: boolean) => void;
        };
        className: string;
        dataset: Record<string, string>;
        readonly firstElementChild: MiniEl | null;
        getAttribute: (k: string) => string | null;
        hidden: boolean;
        insertBefore: (node: MiniEl, ref: MiniEl | null) => MiniEl;
        readonly lastChild: MiniEl | null;
        readonly lastElementChild: MiniEl | null;
        nodeType: number;
        parentNode: MiniEl | null;
        prepend: (...nodes: MiniEl[]) => void;
        querySelector: (selector: string) => MiniEl | null;
        remove: () => void;
        removeAttribute: (k: string) => void;
        replaceChild: (next: MiniEl, prev: MiniEl) => MiniEl;
        replaceChildren: (...nodes: MiniEl[]) => void;
        setAttribute: (k: string, v: string) => void;
        style: { setProperty: (k: string, v: string) => void };
        tabIndex: number;
        tagName: string;
        textContent: string;
        type: string;
        value: string;
      }

      const matchesSelector = (el: MiniEl, sel: string): boolean => {
        if (sel.startsWith(".")) {
          return el.className.split(" ").includes(sel.slice(1));
        }
        const attrMatch = sel.match(ATTR_SELECTOR_RE);
        if (attrMatch) {
          const [, rawName, expected] = attrMatch;
          const attrName = rawName ?? "";
          if (attrName.startsWith("data-")) {
            const camel = attrName
              .slice(5)
              .replace(DASH_CHAR_RE, (_, ch: string) => ch.toUpperCase());
            const actual = el.dataset[camel];
            return expected === undefined
              ? actual !== undefined
              : actual === expected;
          }
          const actual = el.attrs[attrName];
          return expected === undefined
            ? actual !== undefined
            : actual === expected;
        }
        return el.tagName.toLowerCase() === sel.toLowerCase();
      };

      const makeMiniEl = (tag: string): MiniEl => {
        const el: MiniEl = {
          addEventListener() {
            // noop
          },
          append(...nodes) {
            for (const n of nodes) {
              if (typeof n === "string") {
                el.textContent += n;
              } else {
                n.remove();
                n.parentNode = el;
                el.children.push(n);
                el.childNodes.push(n);
              }
            }
          },
          attrs: {},
          checked: false,
          childNodes: [],
          children: [],
          classList: {
            add(c) {
              const parts = new Set(el.className.split(" ").filter(Boolean));
              parts.add(c);
              el.className = [...parts].join(" ");
            },
            remove(c) {
              el.className = el.className
                .split(" ")
                .filter((p) => p && p !== c)
                .join(" ");
            },
            toggle(c, force) {
              const parts = new Set(el.className.split(" ").filter(Boolean));
              if (force === true || (force === undefined && !parts.has(c))) {
                parts.add(c);
              } else {
                parts.delete(c);
              }
              el.className = [...parts].join(" ");
            },
          },
          className: "",
          dataset: {},
          get firstElementChild() {
            return el.children[0] ?? null;
          },
          getAttribute(k) {
            return el.attrs[k] ?? null;
          },
          hidden: false,
          insertBefore(node, ref) {
            node.remove();
            node.parentNode = el;
            const idx = ref ? el.childNodes.indexOf(ref) : -1;
            if (idx === -1) {
              el.children.push(node);
              el.childNodes.push(node);
            } else {
              el.children.splice(idx, 0, node);
              el.childNodes.splice(idx, 0, node);
            }
            return node;
          },
          get lastChild() {
            return el.childNodes.at(-1) ?? null;
          },
          get lastElementChild() {
            return el.children.at(-1) ?? null;
          },
          nodeType: 1,
          parentNode: null,
          prepend(...nodes) {
            for (const n of [...nodes].reverse()) {
              el.insertBefore(n, el.childNodes[0] ?? null);
            }
          },
          querySelector(selector) {
            const direct = selector.startsWith(":scope > ");
            const raw = direct ? selector.slice(9).trim() : selector.trim();
            const parts = raw.split(" ").filter(Boolean);
            if (direct) {
              const first = parts[0] ?? "";
              const found = el.children.find((c) => matchesSelector(c, first));
              if (!found) {
                return null;
              }
              return parts.length > 1
                ? found.querySelector(parts.slice(1).join(" "))
                : found;
            }
            const walk = (node: MiniEl): MiniEl | null => {
              for (const child of node.children) {
                if (matchesSelector(child, raw)) {
                  return child;
                }
                const deep = walk(child);
                if (deep) {
                  return deep;
                }
              }
              return null;
            };
            return walk(el);
          },
          remove() {
            if (!el.parentNode) {
              return;
            }
            const p = el.parentNode;
            p.children = p.children.filter((c) => c !== el);
            p.childNodes = p.childNodes.filter((c) => c !== el);
            el.parentNode = null;
          },
          removeAttribute(k) {
            delete el.attrs[k];
          },
          replaceChild(next, prev) {
            const idx = el.childNodes.indexOf(prev);
            if (idx !== -1) {
              next.remove();
              next.parentNode = el;
              prev.parentNode = null;
              el.childNodes[idx] = next;
              el.children[idx] = next;
            }
            return prev;
          },
          replaceChildren(...nodes) {
            for (const c of [...el.children]) {
              c.remove();
            }
            el.append(...nodes);
          },
          setAttribute(k, v) {
            el.attrs[k] = v;
          },
          style: {
            setProperty() {
              // noop
            },
          },
          tabIndex: 0,
          tagName: tag.toUpperCase(),
          textContent: "",
          type: "",
          value: "",
        };
        return el;
      };

      const fakeDoc = {
        activeElement: null,
        addEventListener() {
          // noop
        },
        createElement: (tag: string) => makeMiniEl(tag),
        createElementNS: (_ns: string, tag: string) => makeMiniEl(tag),
        createTextNode: (t: string) => {
          const n = makeMiniEl("#text");
          n.nodeType = 3;
          n.textContent = t;
          return n;
        },
      } as unknown as Document;

      const rootContainer = Object.assign(makeMiniEl("div"), {
        ownerDocument: fakeDoc,
      });

      const controlSelectorByKind: Readonly<
        Record<typeof controlKind, string>
      > = {
        button: ".lion-ui-button",
        checkbox: "input",
        input: "input",
        number: "input",
        select: "[data-select-trigger]",
        slider: "input",
        textarea: "textarea",
        toggle: "input",
      };

      const makeControlNode = (val: number): UiNode => {
        const selectVal = val > 20 ? "high" : "low";
        return {
          $ui: controlKind,
          children: [],
          props: {
            checked: val % 2 === 0,
            id: "ctrl-target",
            label: "Control",
            max: 45,
            min: 0,
            onChange: ["quote", ["fact", ["ctrl", "v", "value"]]],
            onClick: ["quote", ["fact", ["ctrl", "v", 1]]],
            options: [
              { label: "Low", value: "low" },
              { label: "High", value: "high" },
            ],
            step: 5,
            value: controlKind === "select" ? selectVal : val,
          },
        };
      };

      const makeTree = (val: number): UiNode => ({
        $ui: containerKind,
        children: [makeControlNode(val)],
        props: {
          active: "a",
          badge: val > 20 ? "Loophole" : "Safe",
          closeAction: "close",
          open: true,
          subtitle: `Value ${val}`,
          tabs: [{ id: "a", label: "Rules" }],
          title: "Live Pricing Rules",
          tone: val > 20 ? "error" : "ok",
        },
      });

      const sel = controlSelectorByKind[controlKind];
      renderUi(makeTree(firstVal), rootContainer as unknown as HTMLElement);
      const firstControl = rootContainer.querySelector(sel);
      expect(firstControl).not.toBeNull();

      renderUi(makeTree(secondVal), rootContainer as unknown as HTMLElement);
      const secondControl = rootContainer.querySelector(sel);
      expect(secondControl).toBe(firstControl);
      expect(secondControl?.parentNode).not.toBeNull();
    },
    { arbitrary: { runs: 100 } }
  );

  it.prop(
    "verifies lowered DomVNode HTML/ARIA invariants for every UI kind and catches injected DOM defects",
    {
      defect: element([
        "none",
        "unsafe-href",
        "button-no-type",
        "dialog-no-aria",
        "unlabeled-input",
        "img-no-alt",
      ] as const),
      kind: element(UI_KINDS),
    },
    ({ defect, kind }) => {
      // Every lowered standard UiNode must satisfy all post-lowering HTML/ARIA Datalog rules
      const validNode: UiNode = {
        $ui: kind,
        children: kind === "divider" ? [] : ["Sample"],
        props: {
          closeAction: "close",
          data: { kind: "calc", proved: true },
          href: "https://lionlang.dev",
          id: `node-${kind}`,
          label: "Sample Control",
          open: true,
          title: "Sample Title",
        },
      };
      const lowered = lowerUiToVNode(validNode);
      const cleanReport = verifyDomVNode(lowered, "clean");
      expect(cleanReport.passed).toBe(true);

      // And injecting any concrete HTML/ARIA defect into a DomVNode is caught by Lion Datalog
      const brokenByDefect = {
        "button-no-type": h("button", {}, "Submit"),
        "dialog-no-aria": h("div", { attrs: { role: "dialog" } }, "Modal"),
        "img-no-alt": h("img", { attrs: { src: "/logo.png" } }),
        none: h("button", { type: "button" }, "Safe"),
        "unlabeled-input": h("input", { type: "text" }),
        "unsafe-href": h(
          "a",
          { attrs: { href: "javascript:alert(1)" } },
          "Bad"
        ),
      } as const;
      const expectedRuleByDefect = {
        "button-no-type": "vdom/button-missing-type",
        "dialog-no-aria": "vdom/dialog-missing-aria",
        "img-no-alt": "vdom/img-missing-alt",
        none: "",
        "unlabeled-input": "vdom/input-unlabeled",
        "unsafe-href": "vdom/unsafe-href",
      } as const;
      const report = verifyDomVNode(brokenByDefect[defect], "check");
      if (defect === "none") {
        expect(report.passed).toBe(true);
      } else {
        expect(report.passed).toBe(false);
        expect(
          report.violations.some((v) => v.rule === expectedRuleByDefect[defect])
        ).toBe(true);
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "vnodeToHtml escapes XSS payloads, sanitizes links, and never closes HTML5 void tags",
    {
      payload: element([
        '<script>alert("xss")</script>',
        '"><img src=x onerror=alert(1)>',
        "a & b < c > d",
      ] as const),
      unsafeHref: element([
        "javascript:alert(1)",
        "data:text/html,boom",
        "vbscript:msgbox(1)",
      ] as const),
    },
    ({ payload, unsafeHref }) => {
      const tree: UiNode = {
        $ui: "stack",
        children: [
          { $ui: "text", children: [payload], props: {} },
          {
            $ui: "link",
            children: [],
            props: { href: unsafeHref, label: payload },
          },
          { $ui: "divider", children: [], props: {} },
          {
            $ui: "slider",
            children: [],
            props: { label: payload, max: 10, min: 0, value: 5 },
          },
        ],
        props: {},
      };
      const html = vnodeToHtml(lowerUiToVNode(tree));
      expect(html).not.toContain("<script>");
      expect(html).not.toContain("<img ");
      expect(html).not.toContain('href="javascript:');
      expect(html).not.toContain('href="data:');
      expect(html).not.toContain('href="vbscript:');
      expect(html).toContain('href="#"');
      expect(html).not.toContain("</hr>");
      expect(html).not.toContain("</input>");
    },
    { arbitrary: { runs: 12 } }
  );
});
