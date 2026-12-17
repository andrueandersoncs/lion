/** The host supplies a fresh, isolated view on each read, including at approval. */
import {
  createKernel,
  isPlainObject,
  type JsonExpr,
  saveDatabase,
} from "@lionlang/core";
import { h } from "./vdom.ts";
import {
  type MakeTrueProblem,
  type PlanRequest,
  type Proposal,
  parseJsonExact,
  solvePlan,
  writeJsonExact,
} from "./why-answers.ts";

const read = <T = unknown>(text: string): T => parseJsonExact<T>(text);
const write = (value: unknown, space?: number): string =>
  writeJsonExact(value, space);
type Basis = Pick<MakeTrueProblem, "program" | "revision">;
type ReadView = () => Basis | Promise<Basis>;
type StartWorker = () => Worker;
const sources = new WeakMap<
  Element,
  { read: ReadView; start?: StartWorker | undefined }
>();
export const bindPlanSource = (
  host: Element,
  readFn: ReadView,
  start?: StartWorker
) => {
  sources.set(host, { read: readFn, start });
};
export const planSource = (text: string, revision: number): Basis => {
  const kernel = createKernel({ fuelBudget: 250_000 });
  const outcome = kernel.eval(read<JsonExpr>(text));
  if (outcome.tag !== "ok") {
    throw new Error(
      outcome.tag === "err"
        ? outcome.error
        : `Plan source evaluation stopped (${outcome.tag})`
    );
  }
  return {
    program: saveDatabase(kernel.state.db),
    revision: String(revision),
  };
};
const sourceOf = (button: Element) => {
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
.lion-planner{margin:auto;color-scheme:light;box-sizing:border-box;width:min(670px,94vw);max-height:90dvh;padding:24px;border:1px solid #cdd7cf;border-radius:16px;background:#fbfcf8;color:#16362b;font:15px/1.45 system-ui,sans-serif;box-shadow:0 20px 70px #0b352c30}
.lion-planner::backdrop{background:#0c241f7a}
.lion-planner h2{font-size:24px;margin:0 0 8px;color:inherit}
.lion-planner p,.lion-planner button{white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%}
.lion-planner input,.lion-planner select{margin:4px 0;display:block;box-sizing:border-box;width:100%;padding:8px;border-radius:6px;border:1px solid #537567;color:#142f25;background:white;font:inherit}
.lion-planner p{font:inherit;color:inherit;margin:10px 0}
.lion-planner label{display:block;color:inherit;font-weight:600;margin:10px 0}
.lion-planner textarea,.lion-planner pre{display:block;box-sizing:border-box;white-space:pre-wrap;overflow-wrap:anywhere;resize:vertical;font:13px/1.5 ui-monospace,monospace;width:100%;padding:9px;border:1px solid #ccd7ce;border-radius:6px;margin:3px 0;background:white;color:#122b24;max-height:230px;overflow:auto}
.lion-planner button,.lion-plan-trigger{cursor:pointer;font:600 13px system-ui,sans-serif;padding:7px 11px;border:1px solid #cad3ca;border-radius:8px;background:#e7efe8;color:#143e30;margin:3px}
.lion-planner button.primary{background:#15543d;color:white;padding:11px 15px}
.lion-planner button:disabled{opacity:.55;cursor:default}
.lion-planner summary{cursor:pointer;font-weight:600;padding:6px 0}
.lion-planner .close{float:right}
.lion-planner .fields{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(min(100%,130px),1fr))}
.lion-planner h3{margin:12px 0 6px;font-size:17px}
.lion-planner .result{border-top:1px solid #ccd7ce;margin:12px 0}
`;
const json = (data: unknown) => write(data, 2);
export const planFromSnapshot = (encoded: string, revision: number): Basis => ({
  program: read<JsonExpr>(encoded),
  revision: String(revision),
});
const goalOf = (tree: unknown): unknown =>
  isPlainObject(tree) ? (tree.absent ?? tree.fact ?? tree.undecided) : tree;
const ground = (v: unknown) =>
  typeof v === "boolean" ||
  Number.isSafeInteger(v) ||
  (typeof v === "string" && !v.startsWith("?"));
const atomOf = (a: unknown): a is unknown[] =>
  Array.isArray(a) && typeof a[0] === "string" && a.slice(1).every(ground);
const unwrap = (x: unknown) =>
  Array.isArray(x) && x[0] === "quote" ? x[1] : x;
const candidates = (data: unknown): unknown[] => {
  if (!isPlainObject(data)) {
    return [];
  }
  const children = [
    ...(Array.isArray(data.because) ? data.because : []),
    data.but,
  ].flatMap(candidates);
  return children.length ? children : atomOf(data.absent) ? [data.absent] : [];
};
export function openPlanner(
  button: Element,
  tree: unknown,
  source = sourceOf(button)?.read,
  start = sourceOf(button)?.start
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
  const advanced = node("details");
  advanced.append(node("summary", "Advanced · edit as Lion JSON"));
  const field = (name: string, value: unknown, rows: number) => {
    const label = node("label", name);
    const input = node("textarea");
    input.value = write(value);
    input.rows = rows;
    input.spellcheck = false;
    label.append(input);
    advanced.append(label);
    return input;
  };
  const disclosure = (title: string, body: unknown) => {
    const el = node("details");
    const pre = node("pre", json(body));
    pre.tabIndex = 0;
    el.append(node("summary", title), pre);
    return el;
  };
  dialog.append(
    node("style", style),
    action("Close", () => dialog.close(), "close"),
    node("h2", "Make this true"),
    node(
      "p",
      "Choose the changes Lion may try. Approval replays a plan in an isolated copy. Your source and original data stay unchanged."
    )
  );
  let observed: string | undefined;
  const manual = source
    ? undefined
    : field("Lion database program", ["begin"], 4);
  if (manual?.parentElement) {
    dialog.append(manual.parentElement);
  }
  const basis = () => (source ? source() : planSource(manual?.value ?? "", 0));
  const initial = goalOf(tree);
  const goal = field("Desired outcome", initial ?? [], 2);
  const edits = field("Allowed edits and positive costs", [], 3);
  const protect = field("Preserve relations except these rows", [], 2);
  const keep = field("Conditions at every step", [], 2);
  const budget = field("Maximum prefixes · 0 to 2048", 64, 1);
  const guide = node("div");
  const outcome = node("p");
  const allowed = node("p");
  const locks = node("p");
  const result = node("section");
  result.className = "result";
  result.setAttribute("aria-live", "polite");
  dialog.append(guide, outcome, allowed, locks, advanced);
  const fail = (e: unknown) => result.replaceChildren(node("p", String(e)));
  const refresh = () => {
    result.replaceChildren();
    outcome.textContent = `Goal · ${goal.value}`;
    try {
      const permissions = read<PlanRequest["actions"]>(edits.value);
      allowed.textContent = `Permitted changes · ${permissions.map((e) => `${e.id} (cost ${e.cost})`).join(", ") || "none"}`;
      const safeguards = read<NonNullable<PlanRequest["protect"]>>(
        protect.value
      );
      locks.textContent = `Protected relations · ${safeguards.map((e) => e.relation).join(", ") || "none"}`;
    } catch (e) {
      allowed.textContent = "";
      locks.textContent = "";
      fail(e);
    }
  };
  const edit = (op: "fact" | "retract", row: unknown) => {
    try {
      if (!atomOf(row)) {
        throw new Error("Choose a relation and fill in its values first.");
      }
      const list = read<PlanRequest["actions"]>(edits.value);
      const id = `${op} ${write(row)}`;
      if (!list.some((e) => e.id === id)) {
        edits.value = write([...list, { id, cost: 1, edit: [op, row] }]);
      }
      refresh();
    } catch (e) {
      fail(e);
    }
  };
  const load = async () => {
    const captured = await basis();
    observed = write(captured);
    const { program, revision } = captured;
    const rows = new Map<string, unknown[]>();
    const names = new Map<string, string[]>();
    const forms = Array.isArray(program) ? program : [];
    for (const form of forms) {
      if (!Array.isArray(form)) {
        continue;
      }
      if (form[0] === "rel" && typeof form[1] === "string") {
        const cols = unwrap(form[2]);
        if (Array.isArray(cols)) {
          names.set(
            form[1],
            cols.map((col, idx) =>
              typeof col === "string" ? `${col}${idx}` : `col${idx}`
            )
          );
        }
      }
      if (
        (form[0] === "fact" || form[0] === "retract") &&
        typeof form[1] === "string"
      ) {
        const row = [form[1], ...form.slice(2).map(unwrap)];
        if (form[0] === "fact") {
          rows.set(write(row), row);
        } else {
          rows.delete(write(row));
        }
      }
    }
    const available = [...rows.values()].filter(atomOf);
    const selected = Array.isArray(initial)
      ? initial
      : (available[0] ??
        [...names].map(([name, columns]) => [
          name,
          ...columns.map((k) => `?${k}`),
        ])[0]);
    if (!selected) {
      throw new Error(
        "No relations were declared. Run a program with a relation to use the guided editor."
      );
    }
    guide.replaceChildren(node("h3", `Revision ${revision} · Desired outcome`));
    const inputs = node("div");
    inputs.className = "fields";
    const target = node("select");
    target.setAttribute("aria-label", "Target relation");
    const choose = (row: unknown[]) => {
      target.value = String(row[0]);
      goal.value = write(row);
      inputs.replaceChildren();
      const fields = names.get(target.value);
      if (fields) {
        const values = row.slice(1);
        for (const [i, col] of fields.entries()) {
          const label = node("label", col);
          const input = node("input");
          const before = values[i];
          input.value = ground(before) ? String(before) : "";
          input.placeholder = `Enter ${col}`;
          input.oninput = () => {
            const text = input.value;
            let value: unknown = text || `?${col}`;
            if (
              (text && typeof before !== "string") ||
              (typeof before === "string" && before.startsWith("?") && text)
            ) {
              try {
                value = read(text);
              } catch {
                value = text;
              }
            }
            values[i] = value;
            goal.value = write([row[0], ...values]);
            refresh();
          };
          label.append(input);
          inputs.append(label);
        }
      }
      refresh();
    };
    if (!names.has(String(selected[0]))) {
      target.append(node("option", String(selected[0])));
    }
    for (const name of names.keys()) {
      target.append(node("option", name));
    }
    target.onchange = () => {
      const name = target.value;
      choose(
        name === selected[0]
          ? selected
          : (available.find((row) => row[0] === name) ?? [
              name,
              ...(names.get(name) ?? []).map((k) => `?${k}`),
            ])
      );
    };
    guide.append(target, inputs, node("h3", "Candidate edits · cost 1 each"));
    choose(selected);
    const describe = (row: unknown[]) => {
      const fields = names.get(String(row[0]));
      return [
        row[0],
        ...row.slice(1).map((value, i) => `${fields?.[i] ?? i}=${value}`),
      ].join(" · ");
    };
    const suggestions = new Set(candidates(tree).map((a) => write(a)));
    for (const value of suggestions) {
      guide.append(
        action(`Allow missing fact · ${describe(read(value))}`, () =>
          edit("fact", read(value))
        )
      );
    }
    const choices = node("details");
    choices.append(node("summary", "Choose a fact to remove or use as a goal"));
    for (const row of available) {
      const item = node("div");
      item.append(
        action(`Use ${describe(row)}`, () => choose(row)),
        action(`Remove ${describe(row)}`, () => edit("retract", row))
      );
      choices.append(item);
    }
    const protectedRows = node("details");
    protectedRows.append(
      node("summary", "Protect a relation from all changes")
    );
    for (const name of names.keys()) {
      protectedRows.append(
        action(`Protect ${name}`, () => {
          try {
            const list = read<NonNullable<PlanRequest["protect"]>>(
              protect.value
            );
            if (!list.some((entry) => entry.relation === name)) {
              protect.value = write([...list, { relation: name, except: [] }]);
            }
            refresh();
          } catch (e) {
            fail(e);
          }
        })
      );
    }
    guide.append(
      action("Allow adding the goal as a fact", () => {
        try {
          edit("fact", read(goal.value));
        } catch (e) {
          fail(e);
        }
      }),
      choices,
      protectedRows,
      action("Clear permissions", () => {
        edits.value = "[]";
        protect.value = "[]";
        refresh();
      }),
      disclosure("Evaluated database", program)
    );
    search.disabled = false;
  };
  let pending: Worker | undefined;
  const submit = async <T>(
    problem: MakeTrueProblem,
    approved?: Proposal
  ): Promise<T> => {
    if (!start) {
      return solvePlan(problem, approved) as T;
    }
    const worker = start();
    pending = worker;
    try {
      const message = await new Promise<string>((resolve, reject) => {
        worker.onmessage = (event) => resolve(event.data);
        worker.onerror = (event) =>
          reject(new Error(event.message || "Planner worker failure"));
        worker.postMessage(
          write({ problem, ...(approved ? { approved } : {}) })
        );
      });
      const response = read<{ error: string } | { result: T }>(message);
      if ("error" in response) {
        throw new Error(response.error);
      }
      return response.result;
    } finally {
      worker.terminate();
      pending = undefined;
    }
  };
  const current = async (): Promise<MakeTrueProblem> => {
    const active = await basis();
    if (observed !== write(active)) {
      throw new Error(
        "The evaluated revision changed. Close and reopen the plan."
      );
    }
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
        const q = await submit<Proposal>(p);
        if (write(p) !== write(await current())) {
          throw new Error("The proposal is stale. Search again.");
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
          const changes = node("pre", json(w.delta));
          changes.tabIndex = 0;
          result.append(
            node("p", `All changes across ${w.relations.join(", ")}`),
            changes
          );
        }
        result.append(disclosure("Inspect proofs and rejected paths", q));
        if (q.status === "optimal" && w?.steps.length) {
          const replay = action(
            "Approve and replay in sandbox",
            async () => {
              replay.disabled = true;
              try {
                const pNow = await current();
                const snapshot = await submit(pNow, q);
                if (write(pNow) !== write(await current())) {
                  throw new Error("Stale");
                }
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
  advanced.oninput = refresh;
  search.disabled = true;
  dialog.append(search, result);
  dialog.onclose = () => {
    pending?.terminate();
    dialog.remove();
    // Native focus restoration precedes the queued close event. Respect a
    // subsequent Tab or pointer action that already moved to another control.
    if (doc.activeElement === doc.body && button instanceof HTMLElement) {
      button.focus();
    }
  };
  doc.body.append(dialog);
  dialog.showModal();
  if (source) {
    load().catch(fail);
  } else {
    dialog.prepend(action("Load database", () => load().catch(fail)));
  }
}

export const openPlanTarget = (
  el: Element,
  source?: ReadView,
  start?: StartWorker
) =>
  openPlanner(
    el,
    read(
      el.getAttribute("data-plan-tree") ??
        el.getAttribute("data-plan-goal") ??
        "[]"
    ),
    source,
    start
  );
const show = (event: Event, el: Element) => {
  event.preventDefault();
  event.stopPropagation();
  openPlanTarget(el);
};
export const planTrigger = (atom: unknown, visible: boolean, tree?: unknown) =>
  visible
    ? h(
        "button",
        {
          className: "lion-plan-trigger",
          attrs: { type: "button" },
          dataset: {
            planGoal: write(atom),
            ...(tree ? { planTree: write(tree) } : {}),
          },
          events: { click: show },
        },
        "Make this true"
      )
    : null;
