/** The host supplies a fresh, isolated view on each read, including at approval. */
import {
  approveChange,
  createSession,
  type MakeTrueProblem,
  makeTrue,
  type PlanRequest,
  readJson,
  verifyChange,
  writeJson,
} from "@lionlang/core";
import { Effect } from "effect";
import { h } from "./vdom.ts";

const read = <T = unknown>(text: string) => Effect.runSync(readJson(text)) as T;
const write = (value: unknown, space?: number) =>
  Effect.runSync(writeJson(value, space));
type Basis = Pick<MakeTrueProblem, "program" | "revision">;
type ReadView = () => Basis | Promise<Basis>;
const sources = new WeakMap<Element, ReadView>();
export const bindPlanSource = (host: Element, read: ReadView) => {
  sources.set(host, read);
};
export const planSource = (text: string, revision: number): Basis => {
  const session = createSession({
    limits: {
      maxSteps: 250_000,
      maxFacts: 50_000,
      maxSlots: 250_000,
      maxDurationMs: 1500,
    },
  });
  session.evalSync(read(text));
  return {
    revision: String(revision),
    program: session.snapshot() as readonly unknown[],
  };
};
const sourceOf = (button: Element): ReadView | undefined => {
  for (
    let element: Element | null = button;
    element;
    element = element.parentElement
  ) {
    const source = sources.get(element);
    if (source) {
      return source;
    }
  }
  return undefined;
};
const style = `
.lion-planner{color-scheme:light;box-sizing:border-box;width:min(670px,94vw);max-height:90dvh;padding:24px;border:1px solid #cdd7cf;border-radius:16px;background:#fbfcf8;color:#16362b;font:15px/1.45 system-ui,sans-serif;box-shadow:0 20px 70px #0b352c30}
.lion-planner::backdrop{background:#0c241f7a}
.lion-planner h2{font-size:24px;margin:0 0 8px;color:inherit}
.lion-planner p{font:inherit;color:inherit;margin:10px 0}
.lion-planner label{display:block;color:inherit;font-weight:600;margin:10px 0}
.lion-planner textarea,.lion-planner pre{display:block;box-sizing:border-box;white-space:pre-wrap;overflow-wrap:anywhere;resize:vertical;font:13px/1.5 ui-monospace,monospace;width:100%;padding:9px;border:1px solid #ccd7ce;border-radius:6px;margin:3px 0;background:white;color:#122b24;max-height:230px;overflow:auto}
.lion-planner button,.lion-plan-trigger{cursor:pointer;font:600 13px system-ui,sans-serif;padding:7px 11px;border:1px solid #cad3ca;border-radius:8px;background:#e7efe8;color:#143e30;margin:3px}
.lion-planner button.primary{background:#15543d;color:white;padding:11px 15px}
.lion-planner button:disabled{opacity:.55;cursor:default}
.lion-planner summary{cursor:pointer;font-weight:600;padding:6px 0}
.lion-planner .close{float:right}
.lion-planner .result{border-top:1px solid #ccd7ce;margin:12px 0}
`;
const json = (data: unknown) => write(data, 2);
const suggestion = (data: unknown) =>
  Array.isArray(data) && typeof data[0] === "string" ? data : [];
const facts = (program: readonly unknown[]) =>
  program.flatMap((form) =>
    Array.isArray(form) && form[0] === "fact" ? form.slice(1) : []
  );
const unwrap = (x: unknown) =>
  Array.isArray(x) && x[0] === "quote" ? x[1] : x;

export function openPlanner(
  button: Element,
  atom: unknown,
  source = sourceOf(button)
) {
  const doc = button.ownerDocument;
  const node = <T extends keyof HTMLElementTagNameMap>(tag: T, text = "") => {
    const el = doc.createElement(tag);
    el.textContent = text;
    return el;
  };
  const dialog = node("dialog");
  dialog.className = "lion-planner";
  dialog.setAttribute("aria-label", "Make this true");
  const action = (label: string, fn: () => void, cls = "") => {
    const b = node("button", label);
    b.type = "button";
    b.className = cls;
    b.onclick = fn;
    return b;
  };
  const field = (name: string, value: unknown, rows: number) => {
    const label = node("label", name);
    const input = node("textarea");
    input.value = write(value);
    input.rows = rows;
    input.spellcheck = false;
    label.append(input);
    dialog.append(label);
    return input;
  };
  const disclosure = (title: string, body: unknown) => {
    const el = node("details");
    el.append(node("summary", title), node("pre", json(body)));
    return el;
  };
  dialog.append(
    node("style", style),
    action("Close", () => dialog.close(), "close"),
    node("h2", "Make this true"),
    node(
      "p",
      "Use Lion goals and ground fact edits. Only the listed edits are permitted. Each can be used once. The original database stays unchanged."
    )
  );
  const manual = source
    ? undefined
    : field("Lion database program", ["begin"], 4);
  const basis = () => (source ? source() : planSource(manual?.value ?? "", 0));
  const goal = field("Desired outcome", suggestion(atom), 2);
  const edits = field("Allowed edits and positive costs", [], 3);
  const choices = node("details");
  choices.append(node("summary", "Choose facts to change"));
  dialog.append(choices);
  const protect = field("Preserve relations except these rows", [], 2);
  const keep = field("Conditions at every step", [], 2);
  const budget = field("Maximum prefixes · 0 to 2048", 64, 1);
  const result = node("section");
  result.className = "result";
  result.setAttribute("aria-live", "polite");
  const fail = (error: unknown) => {
    result.replaceChildren(node("p", String(error)));
  };
  const appendEdit = (op: "fact" | "retract", row: unknown) => {
    try {
      const list = read<unknown[]>(edits.value);
      list.push({
        id: `${op} ${write(row)}`,
        cost: 1,
        edit: [op, row],
      });
      edits.value = json(list);
      result.replaceChildren();
    } catch (e) {
      fail(e);
    }
  };
  choices.ontoggle = async () => {
    if (!choices.open) {
      return;
    }
    try {
      const { program } = await basis();
      const options = facts(program);
      choices.replaceChildren(
        node("summary", "Choose facts to change"),
        action("Allow asserting the target", () => {
          try {
            appendEdit("fact", read(goal.value));
          } catch (e) {
            fail(e);
          }
        }),
        node(
          "p",
          "Or retract a given fact. You can edit any row and cost above."
        )
      );
      for (const f of options.slice(0, 100)) {
        const row = f.map(unwrap);
        choices.append(
          action(`Remove ${write(row)}`, () => appendEdit("retract", row))
        );
      }
      if (options.length > 100) {
        choices.append(
          node("p", "Showing the first 100 facts. Enter other edits above.")
        );
      }
      choices.append(disclosure("Database program", program));
    } catch (e) {
      fail(e);
    }
  };
  const current = async (): Promise<MakeTrueProblem> => {
    const active = await basis();
    const request: PlanRequest = {
      goal: read<PlanRequest["goal"]>(goal.value),
      actions: read<PlanRequest["actions"]>(edits.value),
      preserve: read<PlanRequest["preserve"]>(keep.value),
      protect: read<NonNullable<PlanRequest["protect"]>>(protect.value),
      budget: read<PlanRequest["budget"]>(budget.value),
    };
    return { ...active, ...request };
  };
  const search = action(
    "Make this true",
    async () => {
      result.replaceChildren(node("p", "Checking ordered changes…"));
      search.disabled = true;
      try {
        const p = await current();
        const q = makeTrue(p);
        if (!verifyChange(p, q)) {
          throw new Error("The independent check failed.");
        }
        const w = q.witness;
        const title =
          q.status === "impossible"
            ? "No safe plan in the permitted set"
            : q.status === "incomplete"
              ? "Search incomplete"
              : q.cost === 0
                ? "Already true"
                : "Verified minimum";
        result.replaceChildren(
          node("h3", title),
          node(
            "p",
            q.visits.length +
              " prefixes checked" +
              (q.cost === null ? "" : ` · Cost ${q.cost}`)
          )
        );
        if (q.coverage?.cuts) {
          result.append(
            node(
              "p",
              `Verified family certificate · ${p.actions.length} permitted edits · ${q.coverage.cuts.nodes.length} decision nodes`
            ),
            disclosure("Inspect certificate", q.coverage)
          );
        }
        if (w) {
          for (const [i, step] of w.steps.entries()) {
            result.append(
              node(
                "p",
                String(i + 1) +
                  ". " +
                  step.action.id +
                  " · Cost " +
                  step.action.cost
              ),
              disclosure("Changes at this step", step.delta)
            );
          }
          result.append(
            node("p", `All changes across ${w.relations.join(", ")}`),
            node("pre", json(w.delta))
          );
        }
        result.append(disclosure("Inspect proofs and rejected paths", q));
        if (q.status === "optimal" && w?.steps.length) {
          const replay = action(
            "Approve and replay in sandbox",
            async () => {
              replay.disabled = true;
              try {
                const snapshot = approveChange(await current(), q, q.digest);
                result.append(
                  node("p", "Replayed in isolation."),
                  disclosure("New database snapshot", snapshot)
                );
              } catch {
                fail("The proposal is stale or invalid. Run a fresh search.");
              }
            },
            "primary"
          );
          result.append(replay);
        }
      } catch (e) {
        fail(e);
      } finally {
        search.disabled = false;
      }
    },
    "primary"
  );
  dialog.oninput = () => result.replaceChildren();
  dialog.append(search, result);
  dialog.onclose = () => dialog.remove();
  doc.body.append(dialog);
  dialog.showModal();
}

export const openPlanTarget = (el: Element, source?: ReadView) =>
  openPlanner(el, read(el.getAttribute("data-plan-goal") ?? "[]"), source);
const show = (event: Event, el: Element) => {
  event.preventDefault();
  event.stopPropagation();
  openPlanTarget(el);
};
export const planTrigger = (atom: unknown, visible: boolean) =>
  visible
    ? h(
        "button",
        {
          className: "lion-plan-trigger",
          attrs: { type: "button" },
          dataset: { planGoal: write(atom) },
          events: { click: show },
        },
        "Make this true"
      )
    : null;
