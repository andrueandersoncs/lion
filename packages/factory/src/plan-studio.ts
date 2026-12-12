import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { evalLionSync } from "@lionlang/core";
import { approveChange, type ChangeProposal, makeTrue } from "./make-true.ts";
import { type MakeTrueProblem, requireCondition } from "./plan-world.ts";
import { sendJson } from "./studio-http.ts";

const base = JSON.parse(
  readFileSync(join(import.meta.dirname, "lion", "deployment.json"), "utf8")
) as MakeTrueProblem;
const headline = JSON.parse(
  readFileSync(join(import.meta.dirname, "lion", "plan-ui.json"), "utf8")
);
const goals = [
  { label: "Let Bo deploy", atom: base.goal },
  { label: "Let Bo publish", atom: ["can", "bo", "publish"] as const },
  { label: "Let Ana deploy", atom: ["can", "ana", "deploy"] as const },
];
const guards = ["Bo cannot publish", "Ana can deploy", "Ana can publish"];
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
    enabled: number(`allow${i}`, params.has("goal") ? 0 : 1, 0, 1) === 1,
  }));
  const actions = options.flatMap(({ enabled, ...a }) => (enabled ? [a] : []));
  const p = {
    ...base,
    actions,
    goal: goal.atom,
    budget: number("budget", base.budget, 0, 2048),
  };
  return { p, options, index };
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
  const title = evalLionSync([headline, q.status, !!w, q.cost]) as string;
  const blocked = q.visits
    .filter((v) => v.state === "blocked")
    .map(
      (v) =>
        `${v.path.map((i) => p.actions[i]?.id).join(" → ")} violates “${guards[v.failed]}”`
    );
  return `<div class="line"><small>Plan / ${q.status}</small>${q.cost === null ? "" : `<span class="badge">Cost ${q.cost}</span>`}</div>
 <h2>${htmlEscape(title)}</h2>
 <p>${q.visits.length} of ${p.budget} prefixes checked${q.coverage ? ` · ${q.coverage.obligations} coverage checks passed` : " · Increase the budget to continue"}</p>
 ${
   w?.steps
     .map((step, i) => {
       const before = i ? w.steps[i - 1]?.observed : w.initial;
       const effects = step.observed.flatMap((v, j) =>
         before?.[j] === v ? [] : [`${observe[j]} → ${v ? "yes" : "no"}`]
       );
       return `<div class="step"><b>${i + 1}</b><div><strong>${htmlEscape(step.action.id)}</strong> · ${step.action.cost}<p>${htmlEscape(effects.join(" · "))}</p><span class="safe">All ${step.invariants.length} conditions hold</span></div></div>`;
     })
     .join("") ?? ""
 }
 ${blocked.length ? `<aside>${blocked.map(htmlEscape).join("<br>")}</aside>` : ""}
 ${q.status === "optimal" && w?.steps.length ? `<button id="approve" data-digest="${q.digest}">Approve &amp; replay in sandbox</button><div role="status" id="notice"></div>` : ""}
 <details><summary>Inspect search and proofs</summary><pre>${json(q)}</pre></details>`;
};
const page = ({ p, options, index }: ReturnType<typeof configure>) => {
  const why = evalLionSync([...p.program, ["why", p.goal]]);
  const q = makeTrue(p);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Make this true · Lion Factory</title><style>${style}</style></head>
 <body><main><nav><strong><span class="marker"></span>Lion / Software Factory</strong><a href="/">← Back to Studio</a></nav>
 <header><small>Deployment policy / sandbox</small><h1>Make this true<span>.</span></h1><p>Find the least expensive sequence that keeps every condition true at every step.</p></header>
 <div class="grid"><form method="get" action="/plan/"><small>Desired outcome</small>
 <select aria-label="Desired outcome" name="goal">${goals.map((g, i) => `<option value="${i}" ${i === index ? "selected" : ""}>${g.label}</option>`).join("")}</select>
 <details><summary>Why ${index === 2 ? "is this true" : "is this blocked"}?</summary><pre>${json(why)}</pre></details><hr>
 <div class="line"><small>Allowed changes</small><small>Cost</small></div>
 ${options.map((a, i) => `<div class="line"><label><input type="checkbox" name="allow${i}" value="1" ${a.enabled ? "checked" : ""}>${htmlEscape(a.id)}</label><input type="number" required min="1" max="1000" aria-label="Cost of ${htmlEscape(a.id)}" name="cost${i}" value="${a.cost}"></div>`).join("")}
 <hr><small>Keep true throughout</small>${guards.map((g) => `<span class="safe">${g}</span>`).join("")}
 <hr><div class="line"><label for="budget">Search budget</label><input id="budget" type="number" name="budget" min="0" max="2048" required value="${p.budget}"></div>
 <button>Make this true →</button></form><section aria-live="polite">${results(q, p)}
 <hr><small>Local simulation</small><p>Replay creates a new in-memory snapshot. No worker runs and no permissions change.</p></section></div></main>
 <script>
 const button=document.getElementById("approve");
 document.querySelector("form").oninput=()=>{if(button)button.disabled=true};
 if(button)button.onclick=async()=>{
 button.disabled=true;
 const notice=document.getElementById("notice");
 try{
 const response=await fetch(location.href,{method:"POST",headers:{"X-Lion-Ops":"1","X-Lion-Approval":button.dataset.digest}});
 if(!response.ok)throw Error();
 const {snapshot}=await response.json();
 notice.textContent="Verified and replayed in isolation.";
 const details=document.createElement("details"),summary=document.createElement("summary"),pre=document.createElement("pre");
 summary.textContent="Inspect new snapshot";pre.textContent=JSON.stringify(snapshot,null,2);
 details.append(summary,pre);notice.append(details);
 }catch{notice.textContent="Replay declined. Run a fresh search."}
 };
 </script></body></html>`;
};
export const servePlan = (
  req: IncomingMessage,
  res: ServerResponse,
  url: URL
) => {
  if (url.pathname !== "/plan/") {
    return false;
  }
  try {
    const config = configure(url.searchParams);
    res.setHeader("cache-control", "no-store");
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
