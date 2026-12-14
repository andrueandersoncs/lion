import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { evalLion, type LogicDatabase, safeStdlib } from "@lionlang/core";
import { makeUiBindings } from "@lionlang/ui/bindings";
import { renderUiToHtml } from "@lionlang/ui/ssr";
import type { UiNode } from "@lionlang/ui/types";
import { allowLocalView } from "./inspector.ts";
import { openProjectDatabase } from "./project.ts";
import { threadHref, threadView } from "./project-thread.ts";
import { sendJson } from "./studio-http.ts";

const program: unknown = JSON.parse(
  readFileSync(join(import.meta.dirname, "lion/project-ui.json"), "utf8")
);

// Source fields hold exact addresses. In prose the surrounding punctuation
// belongs to the sentence, including an unmatched closing parenthesis.
const webParts = (value: unknown) => {
  if (typeof value !== "string") {
    return [{ text: value }];
  }
  const parts: { text: string; href?: string; thread?: boolean }[] = [];
  let start = 0;
  for (const match of value.matchAll(
    /\b(?:https?|thread):\/\/[^\s<>"“”`]+/giu
  )) {
    let text = match[0];
    if (text !== value) {
      text = text.replace(/[.,;:!?'’]+$/u, "");
      if (
        text.endsWith(")") &&
        text.split(")").length > text.split("(").length
      ) {
        text = text.slice(0, -1);
      }
    }
    const thread = threadHref(text);
    const url = URL.parse(text);
    if (
      !(
        url &&
        (thread ||
          ((url.protocol === "http:" || url.protocol === "https:") &&
            /[a-z0-9]/iu.test(url.hostname)))
      )
    ) {
      continue;
    }
    if (match.index > start) {
      parts.push({ text: value.slice(start, match.index) });
    }
    if (thread) {
      parts.push({
        href: thread,
        text: text === value ? "View Codex thread →" : "Codex thread",
        thread: true,
      });
    } else {
      parts.push({ href: url.href, text });
    }
    start = match.index + text.length;
  }
  if (start < value.length) {
    parts.push({ text: value.slice(start) });
  }
  return parts;
};

const bindings = {
  ...makeUiBindings(),
  "project/webParts": webParts,
  "project/definitionHref": (id: unknown) =>
    `/project/?kind=definition&item=${encodeURIComponent(`definition:${id}`)}`,
};

export const projectTree = async (
  database: LogicDatabase,
  params: URLSearchParams
) => {
  const view = {
    category: params.get("category") ?? "",
    item: params.get("item") ?? "",
    kind: params.get("kind") ?? "methodology",
    layout: params.get("layout") ?? "",
    q: params.get("q") ?? "",
    sort: params.get("sort") ?? "",
  };
  return (await evalLion(program, {
    database,
    environment: { ...safeStdlib, ...bindings, view },
  })) as UiNode;
};

export const projectCss = `
* { box-sizing:border-box }
[hidden] { display:none !important }
[class*="lion-ui-"] { min-width:0; overflow-wrap:anywhere }
:root { color-scheme:light; --ink:#1b302e; --green:#145448; --muted:#526763; --line:#dce3de; --tint:#e6f2ec; --paper:#f6f8f5 }
body { margin:0; font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; color:var(--ink); background:var(--paper) }
p,h1,h2 { margin:0; overflow-wrap:anywhere }
button,input,a { color:inherit; font:inherit }
button,a { cursor:pointer; text-decoration:none }
button { background:none; border:0; padding:0; text-align:left; overflow-wrap:anywhere }
button:focus-visible,input:focus-visible,a:focus-visible { outline:3px solid #bf6939; outline-offset:2px }
.project { display:grid; grid-template-columns:222px 1fr; height:100dvh }
.sidebar { display:flex; flex-direction:column; padding:27px 17px; background:#122f2c; color:#f7fcf9; overflow:auto }
.brand,.page-title,.toolbar,.nav-item,.facets,.related,.meta,.view { display:flex; align-items:center; gap:10px }
.brand { margin:0 9px 36px }
.mark { background:#edb77f; color:#142d27; font:bold 27px/36px Georgia,serif; width:36px; text-align:center; border-radius:12px 12px 12px 2px }
.brand-name { font:600 28px/1 Georgia,serif; letter-spacing:-1px }
.eyebrow { font-size:11px; font-weight:650; text-transform:uppercase; letter-spacing:1.4px; color:var(--muted) }
.sidebar .eyebrow { margin:0 10px 12px; color:#afc4bd }
.nav-item,.save,.view { width:100%; padding:11px 10px; border-radius:7px; margin:2px 0; justify-content:space-between }
.count { font:12px ui-monospace,monospace; color:#b9d0c9 }
.nav-item:hover,.save:hover,.view:hover,.studio:hover { background:#21433e }
.nav-item.selected { background:#32574f; box-shadow:inset 3px 0 #edb77f }
.selected .count { color:white }
.views { margin:24px 0; border-top:1px solid #3e5853; padding-top:24px }
.save { border:1px dashed #79918b; color:#dcf0e9; text-align:center }
.save::before { content:"+"; margin-right:6px }
.view button:first-child { flex:1 }
.view button:last-child { font-size:18px; color:#bdd2ca; padding:0 5px }
.studio { margin-top:auto; padding:10px; border-radius:6px; color:#d1e5df }
.main { display:flex; flex-direction:column; min-height:0; padding:28px clamp(18px,3vw,54px); gap:16px }
h1,h2 { font-family:Georgia,serif; letter-spacing:-.025em; font-weight:500; line-height:1.16 }
h1 { font-size:clamp(28px,3vw,40px) }
.total { color:var(--muted); margin-left:4px; font-size:13px }
.page-title .tool { margin-left:auto; background:transparent }
.lion-ui-field { flex:1 }
.lion-ui-field-head { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%) }
input,.tool,.chip,.link { padding:10px 15px; border:1px solid #ced9d3; border-radius:8px; background:white }
input { width:100%; font-size:15px }
input::placeholder { color:#62736f }
.tool,.chip { font-weight:500; white-space:nowrap; overflow-x:hidden }
.tool:hover,.chip:hover,.link:hover { border-color:var(--green); background:var(--tint) }
.facets { flex-wrap:wrap; gap:6px; max-height:20vh; overflow:auto; padding:3px }
.chip,.tag { font-size:13px; padding:5px 13px; border-radius:24px }
.chip::first-letter,.tag::first-letter { text-transform:uppercase }
.chip.selected,.tool.selected { background:var(--green); color:white; border-color:var(--green) }
.workspace { flex:1; display:grid; grid-template-columns:minmax(275px,42fr) minmax(320px,58fr); gap:20px; min-height:0 }
.results,.detail,.empty { background:white; border-radius:13px; border:1px solid var(--line); overflow:auto; scrollbar-width:thin }
.record { display:block; width:100%; padding:17px 20px; border-bottom:1px solid var(--line) }
.compact { padding-block:9px }
.compact .record-title { -webkit-line-clamp:1 }
.record:hover { background:#f4f8f6 }
.record.selected { background:var(--tint); box-shadow:inset 4px 0 var(--green) }
.record-meta,.identifier,.option-id,.snippet,.path { font:12px/1.5 ui-monospace,SFMono-Regular,monospace; color:var(--green); white-space:pre-wrap }
.record-title { margin-top:4px; font-size:15px; font-weight:600; line-height:1.4 }
.excerpt,.record-title { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden }
.excerpt { font-size:13px; color:var(--muted); margin-top:5px }
.detail,.empty { padding:clamp(22px,3vw,42px) }
.meta,.related { flex-wrap:wrap }
.definition-link,.web-link { color:var(--green); text-decoration:underline; text-decoration-color:#88b3a6; text-decoration-thickness:1px; text-underline-offset:.18em; border-radius:2px }
.web-link { text-decoration-color:currentColor }
.detail h2 .definition-link { color:inherit }
.detail a:hover,.detail a:focus-visible { background:var(--tint); text-decoration-color:currentColor }
.detail a:focus-visible { outline:2px solid #bf6939; outline-offset:2px }
.tag { background:#f8ebdc; color:#814424; font-weight:600 }
h2 { font-size:clamp(25px,2.3vw,34px); margin:18px 0 }
.detail h2,.summary { white-space:pre-wrap }
.summary { font-size:16px; line-height:1.65 }
.fit,.outside { padding:17px 20px; margin-top:16px; border-left:4px solid #38815d; border-radius:5px; background:var(--tint) }
.outside { background:#fbf0e6; border-color:#bb7344 }
.fit .eyebrow { color:#19583b }
.outside .eyebrow { color:#87451f }
.field,.relations,.decision>.eyebrow { margin-top:23px; padding-top:18px; border-top:1px solid var(--line) }
.value,.related,.anchor { margin-top:8px }
.value,.snippet { white-space:pre-wrap; line-height:1.6 }
.link { padding:6px 10px; color:var(--green); font-size:13px }
.anchor { padding:13px; border-radius:8px; background:var(--paper) }
.snippet { color:var(--muted); margin-top:5px }
.mitigation { margin-top:12px; padding:15px 18px; border-radius:8px; background:var(--paper) }
.tradeoff-label { font-weight:600; font-size:13px; color:#814424 }
.tradeoff,.option-summary { margin-top:4px; font-weight:500; white-space:pre-wrap }
.mitigation ul { margin:10px 0 0; padding-inline-start:19px }
.mitigation li { padding-left:3px; white-space:pre-wrap }
.mitigation li+li { margin-top:7px }
.mitigation li::marker { color:var(--green) }

.thread-link { display:inline-block; padding:9px 15px; font-weight:600; border-radius:8px; color:white; background:var(--green) }
.detail .thread-link:hover,.detail .thread-link:focus-visible { background:#0a3a32; text-decoration:underline; text-underline-offset:3px }
.reader { max-width:1180px; margin:auto; padding:28px clamp(16px,4vw,54px) 72px; overflow-wrap:anywhere }
.reader header,.turn-label { display:flex; align-items:center; justify-content:space-between; gap:16px }
.reader a,.reader summary { color:var(--green); text-decoration:underline; text-underline-offset:3px; cursor:pointer }
.reader header a { font-weight:600; text-decoration:none }
.reader h1 { font-size:clamp(30px,4vw,46px); max-width:22em; margin:26px 0 34px }
.thread-grid { display:grid; grid-template-columns:minmax(180px,23%) minmax(0,1fr); gap:clamp(18px,4vw,54px) }
.thread-nav { position:sticky; top:24px; align-self:start; max-height:calc(100dvh - 48px); overflow:auto }
.thread-nav a { display:flex; align-items:baseline; gap:11px; padding:14px 4px; text-decoration:none; border-bottom:1px solid var(--line); line-height:1.5 }
.thread-nav a:hover { background:var(--tint) }
.thread-nav b { font:600 12px ui-monospace,monospace; color:var(--muted) }
.thread-nav span { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:3; overflow:hidden }
.turn { scroll-margin:20px; background:white; border-radius:14px; margin-bottom:30px; border:1px solid var(--line); overflow:hidden }
.turn:target { border-color:#5a9181 }
.question,.reply,.reader details { padding:clamp(18px,3vw,34px) }
.question { background:var(--tint) }
.question .eyebrow { color:var(--green) }
.turn-label time { font-size:12px; color:var(--muted) }
.reader details { border-bottom:1px solid var(--line); padding-block:12px; color:var(--muted) }
.reader summary { font-size:13px; font-weight:500; text-decoration:none }
.thread-copy { margin-top:10px; font-size:15px; line-height:1.65 }
.thread-copy > * { margin:0 0 1em }
.thread-copy > :last-child { margin-bottom:0 }
.thread-copy h3,.thread-copy h4,.thread-copy h5 { margin:1.45em 0 .65em; line-height:1.25; font:500 23px/1.23 Georgia,serif }
.thread-copy h3 { font-size:28px }
.thread-copy h5 { font-size:20px }
.thread-copy :first-child { margin-top:0 }
.thread-copy ul,.thread-copy ol { padding-left:1.4em }
.thread-copy li+li { margin-top:.6em }
.thread-copy blockquote { margin-left:0; padding-left:1em; border-left:3px solid var(--green) }
.thread-copy pre,.thread-copy code { background:var(--paper); font:13px/1.55 ui-monospace,monospace; border-radius:5px }
.thread-copy pre { padding:16px; overflow:auto }
.thread-table { overflow:auto; border:1px solid var(--line); border-radius:8px }
.thread-table table { border-collapse:collapse; width:100%; font-size:14px; line-height:1.5 }
.thread-table th,.thread-table td { min-width:6em; text-align:left; padding:10px 12px; vertical-align:top }
.thread-table th { background:var(--paper); font-weight:600 }
.thread-table td { border-top:1px solid var(--line) }
.thread-table td:not(:first-child) { min-width:10em }
@media(max-width:760px) {
  .thread-grid { display:block }
  .thread-nav { position:static; max-height:none; margin-bottom:24px }
  .thread-nav span { -webkit-line-clamp:2 }
}
#notice { position:fixed; bottom:20px; right:20px; background:#772e26; color:white; padding:14px; border-radius:6px }
@media(max-width:980px) {
  .project { grid-template-columns:185px 1fr }
  .sidebar { padding:20px 10px }
  .workspace { grid-template-columns:1fr 1.15fr; gap:12px }
  .main { padding:18px }
  .record { padding:14px }
}
@media(max-width:760px) {
  .project { display:block; height:auto }
  .brand { margin:0 0 12px }
  .sidebar { padding:12px 16px }
  .sidebar .eyebrow { display:none }
  .collections,.views,.saved { display:flex; gap:6px; overflow:auto; align-items:center }
  .collections { flex-wrap:wrap; gap:2px }
  .collections .nav-item { font-size:12px; padding:5px 8px }
  .nav-item,.view,.save { flex:none; width:auto; padding:7px 10px; font-size:13px }
  .views { padding:5px 0 0; margin:6px 0 0 }
  .studio { position:absolute; top:10px; right:12px; font-size:13px }
  .main { gap:12px; padding:16px 12px }
  .toolbar,.page-title { flex-wrap:wrap; gap:6px }
  .lion-ui-field { flex-basis:100% }
  input { font-size:16px }
  .tool { padding:7px 11px; font-size:13px }
  .workspace { display:flex; flex-direction:column }
  .results { max-height:40dvh }
  .detail { min-height:36dvh }
  .facets { flex-wrap:nowrap; max-height:none }
  .chip { flex:none }
}
`;

// Browser responsibilities are history, focus and named query preferences.
// Lion recomputes every result, facet and link from the current revision.
const browser = `
const root = document.querySelector("main");
const key = "lion.views." + root.dataset.project;
const notice = document.querySelector("#notice");
const showError = message => { notice.hidden=false; notice.textContent=message };
let pending, delay;
const params = () => new URLSearchParams(location.search);
const views = () => new Map(JSON.parse(localStorage.getItem(key) || "[]"));
function write(data) {
  try { localStorage.setItem(key,JSON.stringify([...data])); saved(); }
  catch { showError("Could not save preferences in this browser.") }
}
function saved() {
  const target = root.querySelector(".saved");
  target.replaceChildren();
  try {
    for (const [name, query] of views()) {
      const row = document.createElement("div");
      row.className = "view";
      const pick = document.createElement("button");
      pick.textContent = name;
      pick.onclick = () => load(new URLSearchParams(query));
      const remove = document.createElement("button");
      remove.setAttribute("aria-label", "Delete view " + name);
      remove.textContent = "×";
      remove.onclick = () => {
        const data = views();
        data.delete(name);
        write(data);
      };
      row.append(pick,remove);
      target.append(row);
    }
  } catch { showError("Saved views unavailable in this browser.") }
}
function showDetail() {
  if (matchMedia("(max-width:760px)").matches) root.querySelector(".detail")?.scrollIntoView();
}
function positionResults(top) {
  const list=root.querySelector(".results");
  const selected=root.querySelector(".record.selected");
  if(list && selected) list.scrollTop=top ?? selected.offsetTop-list.firstElementChild.offsetTop;
}
async function load(p, mode="push", action="", restore=null) {
  clearTimeout(delay);
  pending?.abort();
  pending = new AbortController();
  const url = new URL(location.href);
  url.search = p.toString();
  const before = root.querySelector(".results")?.scrollTop || 0;
  const cursor = root.querySelector("input")?.selectionStart || 0;
  const focus = document.activeElement?.dataset?.uxAction;
  notice.hidden=true;
  root.setAttribute("aria-busy","true");
  try {
    const response = await fetch(url,{signal:pending.signal,headers:{"X-Lion-Fragment":"1"}});
    if(!response.ok) throw new Error();
    const page = new DOMParser().parseFromString(await response.text(),"text/html");
    const next = page.querySelector("main");
    root.replaceChildren(...next.childNodes);
    saved();
    if(mode==="push") history.pushState(null,"",url);
    if(mode==="replace") history.replaceState(null,"",url);
    positionResults(restore?.results ?? (action==="item" || action==="refresh" ? before : null));
    if(restore) {
      const detail=root.querySelector(".detail");
      if(detail) detail.scrollTop=restore.top;
      root.querySelectorAll(".definition-link")[restore.index]?.focus({preventScroll:true});
      window.scrollTo(0,restore.y);
    } else if(action==="jump") {
      const heading=root.querySelector(".detail h2");
      if(heading) {
        heading.tabIndex=-1;
        heading.focus({preventScroll:true});
      }
    } else if(action==="search") {
      const input=root.querySelector("input");
      input.focus({preventScroll:true});
      input.setSelectionRange(cursor,cursor);
    } else if(focus) {
      [...root.querySelectorAll("[data-ux-action]")].find(x=>x.dataset.uxAction===focus)?.focus({preventScroll:true});
    }
    if (!restore && (action==="item" || action==="jump")) showDetail();
  } catch(e) { if(e.name!=="AbortError") showError("Cannot load project data. Refresh to try again.") }
  finally { if(!pending.signal.aborted) root.removeAttribute("aria-busy"); }
}
root.addEventListener("input", e=>{
  if(!e.target.matches("input")) return;
  clearTimeout(delay);
  pending?.abort();
  const p=params();
  p.set("q",e.target.value);
  p.delete("item");
  delay=setTimeout(()=>load(p,"replace","search"),160);
});
root.addEventListener("click",e=>{
  const link=e.target.closest("a.definition-link");
  if(link) {
    if(e.defaultPrevented || e.button!==0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    history.replaceState({
      index:[...root.querySelectorAll(".definition-link")].indexOf(link),
      top:root.querySelector(".detail").scrollTop,
      results:root.querySelector(".results").scrollTop,
      y:window.scrollY
    },"");
    return load(new URL(link.href).searchParams,"push","jump");
  }
  const a=e.target.closest("button")?.dataset.uxAction;
  if(!a) return;
  const [action,...rest]=a.split(":");
  const value=rest.join(":");
  const p=params();
  const term=root.querySelector("input").value;
  if(term!== (p.get("q")||"")) {p.set("q",term);p.delete("item");}
  if(action==="save"){
    const name=prompt("Name this view")?.trim();
    if(!name) return;
    const savedViews=views();
    if(savedViews.has(name) && !confirm("Replace this saved view?"))return;
    p.delete("item");
    savedViews.set(name,p.toString());
    write(savedViews);
    return;
  }
  if(action==="refresh") return load(p,"none",action);
  if(action==="kind" || action==="jump"){
    p.set("kind",action==="jump"?value.split(":")[0]:value);
    p.delete("category");
    p.delete("q");
    p.delete("item");
    if(action==="jump") p.set("item",value);
  }
  if(action==="category"){ p.set("category",value); p.delete("item"); }
  if(action==="item") p.set("item",value);
  if(action==="reset"){ p.delete("q");p.delete("category");p.delete("item"); }
  if(action==="sort") p.set("sort",p.get("sort")==="title"?"":"title");
  if(action==="layout") p.set("layout",p.get("layout")==="compact"?"":"compact");
  load(p,"push",action);
});
addEventListener("popstate",e=>load(params(),"none","jump",e.state));
saved();
if(params().has("item")) {
  positionResults();
  showDetail();
}
`;

export const serveProject = async (
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  checkpoint: string,
  runtimeDir: string
) => {
  if (!allowLocalView(req, res)) {
    return;
  }
  const nonce = randomBytes(16).toString("hex");
  const project = createHash("sha256").update(checkpoint).digest("hex");
  try {
    const database = await openProjectDatabase(checkpoint, runtimeDir);
    const thread = url.searchParams.get("thread");
    const reader =
      thread === null
        ? null
        : await threadView(database, thread, dirname(dirname(checkpoint)));
    const html =
      reader?.html ??
      renderUiToHtml(await projectTree(database, url.searchParams));
    res.writeHead(reader?.status ?? 200, {
      "Cache-Control": "no-store",
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'`,
    });
    if (!reader && req.headers["x-lion-fragment"] === "1") {
      res.end(`<main>${html}</main>`);
      return;
    }
    const body = reader
      ? html
      : `<main data-project="${project}">${html}</main><div id="notice" role="alert" hidden></div><script nonce="${nonce}">${browser}</script>`;
    res.end(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Lion · ${reader ? "Codex thread" : "Project database"}</title><style nonce="${nonce}">${projectCss}</style></head><body>${body}</body></html>`
    );
  } catch {
    sendJson(res, 500, { error: "Unable to read the Lion project database." });
  }
};
