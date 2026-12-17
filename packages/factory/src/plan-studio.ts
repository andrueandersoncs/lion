import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import {
  type Atom,
  approveChange,
  type ChangeProposal,
  type Goal,
  type MakeTrueProblem,
  makeTrue,
} from "./lion-planner.ts";
import {
  evalLionSync,
  loadFactoryDb,
  quoteFactTuple,
  whyDb,
} from "./lion-runtime.ts";
import { planWorkflow } from "./plan-workflow.ts";
import { requireCondition } from "./plan-world.ts";
import { sendJson } from "./studio-http.ts";

const base = JSON.parse(
  readFileSync(join(import.meta.dirname, "lion", "deployment.json"), "utf8")
) as MakeTrueProblem;
const headline = JSON.parse(
  readFileSync(join(import.meta.dirname, "lion", "plan-ui.json"), "utf8")
);
const goals: readonly { label: string; atom: Atom; negative?: boolean }[] = [
  { label: "Let Bo deploy", atom: base.goal as Atom },
  { label: "Let Bo publish", atom: ["can", "bo", "publish"] as const },
  { label: "Let Ana deploy", atom: ["can", "ana", "deploy"] as const },
  {
    label: "Ana cannot publish",
    atom: ["can", "ana", "publish"],
    negative: true,
  },
];
const permission = (atom: Goal, holds: boolean) =>
  `${atom[1] === "ana" ? "Ana" : "Bo"} can${holds ? "" : "not"} ${String(atom[2])}`;
const guards = (p: MakeTrueProblem) =>
  p.preserve.map((g) => permission(g.atom, g.holds));
const observe = [
  "Bo suspended",
  "Bo has release role",
  "Bo can deploy",
  "Bo can publish",
  "Ana can publish",
  "Ana can deploy",
];
const htmlEscape = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const json = (v: unknown) => htmlEscape(JSON.stringify(v, null, 2));
// The browser supplies only indices and integers for this packaged scenario. Never evaluate a request program.
const configure = (params: URLSearchParams) => {
  const keys = [
    "goal",
    "budget",
    "keep",
    "submitted",
    ...base.actions.flatMap((_, i) => [`cost${i}`, `allow${i}`]),
  ];
  for (const key of params.keys()) {
    requireCondition(
      keys.includes(key) && params.getAll(key).length === 1,
      "Unexpected parameter"
    );
  }
  const number = (key: string, fallback: number, min: number, max: number) => {
    const raw = params.get(key) ?? String(fallback);
    const n = Number(raw);
    requireCondition(
      String(n) === raw && Number.isSafeInteger(n) && n >= min && n <= max,
      `Invalid ${key}`
    );
    return n;
  };
  const index = number("goal", 0, 0, goals.length - 1);
  const goal = goals[index];
  requireCondition(goal, "Missing goal");
  const options = base.actions.map((a, i) => ({
    ...a,
    cost: number(`cost${i}`, a.cost, 1, 1000),
    enabled: number(`allow${i}`, params.has("submitted") ? 0 : 1, 0, 1) === 1,
  }));
  const actions = options.flatMap(({ enabled, ...a }) => (enabled ? [a] : []));
  const keep = number("keep", number("submitted", 0, 0, 1) ? 0 : 1, 0, 1) === 1;
  const same = (a: Goal, b: Goal) => JSON.stringify(a) === JSON.stringify(b);
  const preserve = keep
    ? [...base.preserve, { atom: base.goal, holds: false }].filter(
        (g) => !same(g.atom, goal.atom)
      )
    : [];
  const p: MakeTrueProblem = {
    ...base,
    actions,
    goal: goal.negative ? ["not", goal.atom] : goal.atom,
    preserve,
    protect: keep ? [{ relation: "can", except: [goal.atom] }] : [],
    budget: number("budget", base.budget, 0, 2048),
  };
  return { p, options, index, keep, atom: goal.atom };
};

const style = `
*{box-sizing:border-box}body{margin:0;background:#f5f4ee;color:#172e29;font:15px/1.48 system-ui,sans-serif}main{max-width:1140px;margin:auto;padding:28px 36px 56px}
nav,.line,summary{display:flex;align-items:center;justify-content:space-between;gap:10px}nav{padding-bottom:18px;border-bottom:1px solid #d6dbd2}nav strong{font-size:16px;letter-spacing:-.03em}
.marker{display:inline-block;background:#d95b30;transform:rotate(-10deg);width:15px;height:15px;margin-right:9px;border-radius:4px}
a{color:inherit;text-decoration:none}a:hover{text-decoration:underline}small,th{font:600 11px/1.4 ui-monospace,monospace;letter-spacing:.1em;text-transform:uppercase;color:#537268}
header{margin:32px 0 26px}h1,h2,p{margin:0}h1{font:normal clamp(42px,6vw,68px)/1.15 Georgia,serif;letter-spacing:-.045em}h1 span{color:#d95b30}p{color:#55655e;margin-top:7px}
.grid{display:grid;grid-template-columns:minmax(325px, .9fr) minmax(0,1.35fr);gap:24px;align-items:start}section,form{background:#fffefa;border:1px solid #d8ddd4;border-radius:16px;padding:26px;min-width:0}
h2{font-size:24px;letter-spacing:-.035em;line-height:1.25;margin:7px 0}label{display:flex;align-items:center;gap:9px}
input,select,button{font:inherit;color:inherit;border:1px solid #c9d4ca;border-radius:8px;padding:8px;background:#fff}input[type=number]{width:75px;text-align:right;font-variant-numeric:tabular-nums}input[type=checkbox]{width:17px;height:17px;accent-color:#16634f;margin:0}select,button{width:100%;padding:12px;margin-top:9px}button{background:#174d40;color:white;font-weight:600;border:none;cursor:pointer}button:hover{background:#23715d}button:disabled{opacity:.6}
hr{border:0;border-top:1px solid #e5e6de;margin:20px 0}.line{margin:9px 0}.safe{color:#16634f;font-weight:500;display:block;margin-top:6px}.safe:before{content:'✓';margin-right:9px}aside{border-left:3px solid #dd6738;background:#fff1e6;padding:12px;margin:14px 0;color:#734324;border-radius:0 8px 8px 0}
.badge{background:#e6f3e8;padding:5px 10px;border-radius:18px;color:#236042;white-space:nowrap;font-weight:600}.step{display:flex;gap:14px;margin:18px 0}.step b{background:#e8eee5;border-radius:50%;display:grid;place-items:center;width:30px;height:30px;flex:none}
details{margin-top:15px;border-top:1px solid #e6e7e0;padding-top:12px}summary{cursor:pointer;font-weight:550}summary:after{content:'+'}details[open]>summary:after{content:'−'}pre{max-height:290px;overflow:auto;font-size:12px;background:#f3f5f0;padding:14px;border-radius:8px}code{font-size:12px}
@media(max-width:780px){.grid{grid-template-columns:1fr}main{padding:18px 14px}section,form{padding:18px}.line{flex-wrap:wrap}nav{font-size:13px}}
`;
const results = (q: ChangeProposal, p: MakeTrueProblem) => {
  const w = q.witness;
  const title = evalLionSync([
    headline,
    ["quote", q.status],
    Boolean(w),
    q.cost,
  ]) as string;
  const blocked = q.visits
    .filter((v) => v.state === "blocked")
    .map(
      (v) =>
        `${v.path.map((i) => p.actions[i]?.id).join(" → ")} violates “${v.rejection ?? (v.conflict ? JSON.stringify(v.conflict) : v.failed === undefined ? "constraint" : guards(p)[v.failed])}”`
    );
  return `<div class="line"><small>Plan / ${q.status}</small>${q.cost === null ? "" : `<span class="badge">Cost ${q.cost}</span>`}</div>
 <h2>${htmlEscape(title)}</h2>
 <p>${q.visits.length} of ${p.budget} prefixes checked${q.coverage ? ` · ${q.coverage.obligations} coverage obligations verified` : " · Increase the budget to continue"}</p>
 ${
   w?.steps
     .map((step, i) => {
       const before = i ? w.steps[i - 1]?.observed : w.initial;
       const effects = step.observed.flatMap((v, j) =>
         before?.[j] === v ? [] : [`${observe[j]} → ${v ? "yes" : "no"}`]
       );
       return `<div class="step"><b>${i + 1}</b><div><strong>${htmlEscape(step.action.id)}</strong> · ${step.action.cost}<p>${htmlEscape(effects.join(" · "))}</p><span class="safe">Verified against all constraints</span><details><summary>Every change at this step</summary><pre>${json(step.delta)}</pre></details></div></div>`;
     })
     .join("") ?? ""
 }
 ${w ? `<details open><summary>All consequences · +${w.delta.added.length} −${w.delta.removed.length}</summary><pre>${htmlEscape([...w.delta.added.map((a) => `+ ${a.join(" ")}`), ...w.delta.removed.map((a) => `− ${a.join(" ")}`)].join("\n") || "No changes")}</pre></details>` : ""}
 ${blocked.length ? `<aside>${blocked.map(htmlEscape).join("<br>")}</aside>` : ""}
 ${q.status === "optimal" && w?.steps.length ? `<button id="approve" data-digest="${q.digest}">Approve &amp; replay in sandbox</button><div role="status" id="notice"></div>` : ""}
 <details><summary>Inspect search and proofs</summary><pre>${json(q)}</pre></details>`;
};
const approvalScript = ` <script>
 const button=document.getElementById("approve");
 const form=document.querySelector("form");if(form)form.oninput=()=>{if(button)button.disabled=true};
 if(button)button.onclick=async()=>{
 button.disabled=true;
 const notice=document.getElementById("notice");
 try{
 const response=await fetch(location.href,{method:"POST",headers:{"X-Lion-Ops":"1","X-Lion-Approval":button.dataset.digest}});
 if(!response.ok)throw Error();
 const {snapshot,blueprint}=await response.json();
 notice.textContent="Verified and replayed in isolation.";
 const details=document.createElement("details"),summary=document.createElement("summary"),pre=document.createElement("pre");
 summary.textContent="Inspect new snapshot";pre.textContent=JSON.stringify(blueprint??snapshot,null,2);
 details.append(summary,pre);notice.append(details);
 }catch{notice.textContent="Replay declined. Run a fresh search."}
 };
 </script>`;
const page = ({
  p,
  options,
  index,
  keep,
  atom,
}: ReturnType<typeof configure>) => {
  const why = whyDb(loadFactoryDb(p.program), quoteFactTuple(atom));
  const q = makeTrue(p);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Make this true · Lion Factory</title><style>${style}</style></head>
 <body><main><nav><strong><span class="marker"></span>Lion / Software Factory</strong><a href="/plan/workflow/">Live workflow</a><a href="/">← Back to Studio</a></nav>
 <header><small>Deployment policy / sandbox</small><h1>Make this true<span>.</span></h1><p>Find the least expensive sequence that keeps every condition true at every step.</p></header>
 <div class="grid"><form method="get" action="/plan/"><input name="submitted" value="1" type="hidden"><small>Desired outcome</small>
 <select aria-label="Desired outcome" name="goal">${goals.map((g, i) => `<option value="${i}" ${i === index ? "selected" : ""}>${g.label}</option>`).join("")}</select>
 <details><summary>Why ${index === 3 ? "can Ana publish" : index === 2 ? "is this true" : "is this blocked"}?</summary><pre>${json(why)}</pre></details><hr>
 <div class="line"><small>Allowed changes</small><small>Cost</small></div>
 ${options.map((a, i) => `<div class="line"><label><input type="checkbox" name="allow${i}" value="1" ${a.enabled ? "checked" : ""}>${htmlEscape(a.id)}</label><input type="number" required min="1" max="1000" aria-label="Cost of ${htmlEscape(a.id)}" name="cost${i}" value="${a.cost}"></div>`).join("")}
 <hr><small>Keep true throughout</small><label><input type="checkbox" name="keep" value="1" ${keep ? "checked" : ""}>Keep all other permissions unchanged</label>${guards(
   p
 )
   .map((g) => `<span class="safe">${g}</span>`)
   .join("")}
 <hr><div class="line"><label for="budget">Search budget</label><input id="budget" type="number" name="budget" min="0" max="2048" required value="${p.budget}"></div>
 <button>Make this true →</button></form><section aria-live="polite">${results(q, p)}
 <hr><small>Local simulation</small><p>Replay creates a new in-memory snapshot. No worker runs and no permissions change.</p></section></div></main>
 ${approvalScript}</body></html>`;
};
const workflow = async (
  req: IncomingMessage,
  res: ServerResponse,
  factoryDir: string,
  url: URL
) => {
  if (url.search) {
    return sendJson(res, 400, { error: "Unexpected query" });
  }
  if (req.method === "POST") {
    const approval = req.headers["x-lion-approval"];
    if (typeof approval === "string") {
      try {
        return sendJson(res, 200, await planWorkflow(factoryDir, approval));
      } catch {
        return sendJson(res, 409, { error: "Refresh proposal" });
      }
    }
    return sendJson(res, 409, { error: "Approval required" });
  }
  if (req.method !== "GET") {
    return sendJson(res, 405, { error: "Unsupported method" });
  }
  const report = await planWorkflow(factoryDir);
  const q = report.proposal;
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Verify Factory routes</title><style>${style}</style></head><body><main>
 <nav><strong>Lion / Software Factory</strong><a href="/plan/">Deployment policy</a><a href="/inspect/">Inspector</a></nav>
 <header><small>Live workflow / factory.yaml</small><h1>Keep required gates<span>.</span></h1>
 <p>Every route to a protected stage must pass its required gates. Preserve every stage and a path to completion. Worker assignments stay fixed in Studio. Only conditional branches with alternatives can be removed. Each removal costs one.</p></header>
 <div class="grid"><section><small>Workflow synthesis / ${q.status}</small><h2>${htmlEscape(evalLionSync([headline, ["quote", q.status], Boolean(q.witness), q.cost]) as string)}</h2>
 <p>${q.visits.length + q.refinement.previous.reduce((n, r) => n + r.proposal.visits.length, 0)} prefixes checked · ${q.refinement.previous.length} rejected proposals · ${report.permitted} permitted edits · Cost ${q.cost ?? "unknown"}</p>
 ${q.coverage?.cuts ? `<p>Verified family certificate · ${q.coverage.cuts.nodes.length} decision nodes · ${q.coverage.obligations} checks</p>` : ""}
 <p>${report.verified ? "Factory verification passed" : "No independently verified repair"}</p>
 ${report.patch.length ? `<pre>${json(report.patch)}</pre>` : ""}
 ${report.verified && report.patch.length ? `<button id="approve" data-digest="${q.digest}">Approve &amp; replay in sandbox</button><div id="notice" role="status"></div>` : ""}
 <p>Replay returns an isolated blueprint. No file or task changes.</p></section>
 <section><small>Evidence</small><h2>All consequences</h2><pre>${json(q.witness?.delta ?? null)}</pre>
 <details><summary>Inspect routes, proofs and verification</summary><pre>${json(report)}</pre></details></section></div></main>${approvalScript}</body></html>`);
};
export const servePlan = async (
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  factoryDir: string
) => {
  if (url.pathname !== "/plan/" && url.pathname !== "/plan/workflow/") {
    return false;
  }
  try {
    res.setHeader("cache-control", "no-store");
    if (url.pathname === "/plan/workflow/") {
      await workflow(req, res, factoryDir, url);
      return true;
    }
    const config = configure(url.searchParams);
    if (req.method === "GET") {
      const html = page(config);
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(html);
    } else if (req.method === "POST") {
      const approved = req.headers["x-lion-approval"];
      const q = makeTrue(config.p);
      if (
        typeof approved !== "string" ||
        approved !== q.digest ||
        q.status !== "optimal"
      ) {
        sendJson(res, 409, { error: "Refresh proposal" });
      } else {
        sendJson(res, 200, { snapshot: approveChange(config.p, q, approved) });
      }
    } else {
      sendJson(res, 405, { error: "Unsupported method" });
    }
  } catch {
    sendJson(res, 400, { error: "Cannot verify this request" });
  }
  return true;
};
