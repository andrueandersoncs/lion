/** Read only completed public messages for a Codex source in this project. */
import { createReadStream } from "node:fs";
import { readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { type DomVChild, h, vnodeToHtml } from "@lionlang/ui/vdom";
import { Lexer, type Token, type Tokens } from "marked";
import { runGitSync } from "./factory-exec.ts";
import { isSecretBearingText } from "./intent-kernel.ts";
import { type FactoryDatabase, queryDb } from "./lion-runtime.ts";

const localThread =
  /^thread:\/\/([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})\?hostId=local$/u;
const idOf = (url: unknown) =>
  typeof url === "string" ? localThread.exec(url)?.[1] : undefined;
export const threadHref = (url: unknown) => {
  const id = idOf(url);
  return id ? `/project/?thread=${id}` : null;
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

interface SessionMetaEvent {
  readonly payload: {
    readonly cwd: string;
    readonly git?: { readonly repository_url?: string };
    readonly id: string;
  };
  readonly type: "session_meta";
}

interface ItemCompletedEvent {
  readonly payload: {
    readonly item: {
      readonly content: readonly {
        readonly text?: string;
        readonly type: string;
      }[];
      readonly phase?: "commentary" | "final_answer" | null;
      readonly type: "UserMessage" | "AgentMessage";
    };
    readonly thread_id: string;
    readonly turn_id: string;
    readonly type: "item_completed";
  };
  readonly timestamp: string;
  readonly type: "event_msg";
}

const isMetadata = (v: unknown): v is SessionMetaEvent => {
  if (!isRecord(v) || v.type !== "session_meta" || !isRecord(v.payload)) {
    return false;
  }
  const { id, cwd, git } = v.payload;
  if (typeof id !== "string" || typeof cwd !== "string") {
    return false;
  }
  if (git !== undefined) {
    if (!isRecord(git)) {
      return false;
    }
    if (
      git.repository_url !== undefined &&
      typeof git.repository_url !== "string"
    ) {
      return false;
    }
  }
  return true;
};

const isMessage = (v: unknown): v is ItemCompletedEvent => {
  if (
    !isRecord(v) ||
    v.type !== "event_msg" ||
    typeof v.timestamp !== "string" ||
    !isRecord(v.payload)
  ) {
    return false;
  }
  const p = v.payload;
  if (
    p.type !== "item_completed" ||
    typeof p.thread_id !== "string" ||
    typeof p.turn_id !== "string" ||
    !isRecord(p.item)
  ) {
    return false;
  }
  const item = p.item;
  if (item.type !== "UserMessage" && item.type !== "AgentMessage") {
    return false;
  }
  if (
    item.phase !== undefined &&
    item.phase !== null &&
    item.phase !== "commentary" &&
    item.phase !== "final_answer"
  ) {
    return false;
  }
  if (!Array.isArray(item.content)) {
    return false;
  }
  return item.content.every(
    (c) =>
      isRecord(c) &&
      typeof c.type === "string" &&
      (c.text === undefined || typeof c.text === "string")
  );
};

interface Turn {
  readonly progress: string[];
  readonly questions: string[];
  readonly replies: string[];
  readonly time: string;
}

const belongsToProject = (meta: unknown, id: string, root: string) => {
  if (!isMetadata(meta) || meta.payload.id !== id) {
    return false;
  }
  if (resolve(meta.payload.cwd) === resolve(root)) {
    return true;
  }
  const remote = meta.payload.git?.repository_url;
  if (!remote) {
    return false;
  }
  const origin = runGitSync(root, ["config", "--get", "remote.origin.url"]);
  return origin.ok && remote === origin.stdout.trim();
};

// Match only names below the two Codex session directories. No request value
// is joined into a file path. Reject links, including symlinked parents.
const sessionFile = async (home: string, id: string) => {
  for (const folder of ["sessions", "archived_sessions"]) {
    const base = resolve(home, folder);
    const entries = await readdir(base, {
      recursive: true,
      withFileTypes: true,
    }).catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") {
        return [];
      }
      throw err;
    });
    const file = entries.find(
      (entry) =>
        entry.isFile() &&
        entry.name.startsWith("rollout-") &&
        entry.name.endsWith(`-${id}.jsonl`)
    );
    if (file) {
      const path = join(file.parentPath, file.name);
      if ((await realpath(path)).startsWith((await realpath(base)) + sep)) {
        return path;
      }
    }
  }
  return undefined;
};

const annotationText = (raw: string) => {
  const block =
    /<response-annotations>([\s\S]*?)<\/response-annotations>/u.exec(raw)?.[1];
  if (!block) {
    return "";
  }
  try {
    const annotations: unknown = JSON.parse(block);
    if (
      Array.isArray(annotations) &&
      annotations.every(
        (n): n is { text: string; annotation: string } =>
          isRecord(n) &&
          typeof n.text === "string" &&
          typeof n.annotation === "string"
      )
    ) {
      return annotations
        .map(
          (note) =>
            `Selected text\n\n${note.text}\n\nUser comment\n\n${note.annotation}\n\n`
        )
        .join("");
    }
  } catch {
    return "[Malformed annotations]\n";
  }
  return "[Unsupported annotations]\n";
};

const visibleText = (raw: string, user: boolean) => {
  const text = user
    ? annotationText(raw) +
      raw
        .replace(
          /^\s*(?:## Referenced chats with Codex|# Files mentioned by the user|# Response annotations):[\s\S]*?^## My request:\s*/mu,
          ""
        )
        .trim()
    : raw.trim();
  if (!isSecretBearingText(text)) {
    return text;
  }
  if (
    text.includes("BEGIN PRIVATE KEY") ||
    text.includes("BEGIN RSA PRIVATE KEY")
  ) {
    return "[Private message withheld]";
  }
  // "sk-" is also the last part of ordinary words such as "risk-based".
  return text.replaceAll(
    /Bearer \S+|\bsk-\S+|(?:ghp_|github_pat_|AIza)\S+/gu,
    "[redacted]"
  );
};
const readTurns = async (file: string, id: string, root: string) => {
  const stream = createReadStream(file, { encoding: "utf8" });
  const turns = new Map<string, Turn>();
  let first = true;
  try {
    for await (const line of createInterface({
      input: stream,
      crlfDelay: Number.POSITIVE_INFINITY,
    })) {
      if (!line.trim()) {
        continue;
      }
      const event: unknown = JSON.parse(line);
      if (first) {
        if (!belongsToProject(event, id, root)) {
          return [];
        }
        first = false;
        continue;
      }
      if (!isMessage(event) || event.payload.thread_id !== id) {
        continue;
      }
      const { turn_id, item } = event.payload;
      const user = item.type === "UserMessage";
      if (!(user || item.phase)) {
        continue;
      }
      const text = visibleText(
        item.content
          .map((p) => {
            if (p.type === (user ? "text" : "Text")) {
              return p.text;
            }
            if (p.type === "image" || p.type === "local_image") {
              return "[Image attachment in Codex]";
            }
            return "";
          })
          .join("\n"),
        user
      );
      if (!text) {
        continue;
      }
      const turn: Turn = turns.get(turn_id) ?? {
        questions: [],
        progress: [],
        replies: [],
        time: event.timestamp,
      };
      const messages = user
        ? turn.questions
        : item.phase === "commentary"
          ? turn.progress
          : turn.replies;
      messages.push(text);
      turns.set(turn_id, turn);
    }
  } finally {
    stream.destroy();
  }
  return [...turns.values()];
};

// Markdown is parsed as data. Only these tags and vetted destinations can
// reach Lion UI's escaping serializer, including for raw HTML and images.
const markdown = (text: string, sources: ReadonlySet<string>) => {
  const render = (tokens: Token[]): DomVChild[] =>
    tokens.map((t): DomVChild => {
      const children = () =>
        "tokens" in t && t.tokens ? render(t.tokens) : [t.raw];
      switch (t.type) {
        case "space":
        case "def":
          return null;
        case "heading":
          return h(`h${Math.min(6, t.depth + 2)}`, {}, children());
        case "paragraph":
          return h("p", {}, children());
        case "blockquote":
        case "strong":
        case "em":
        case "del":
          return h(t.type, {}, children());
        case "hr":
        case "br":
          return h(t.type);
        case "code":
          return h("pre", {}, h("code", {}, t.text));
        case "codespan":
          return h("code", {}, t.text);
        case "list":
          return h(
            t.ordered ? "ol" : "ul",
            { attrs: t.ordered ? { start: t.start } : {} },
            render(t.items)
          );
        case "list_item":
          return h("li", {}, children());
        case "text":
          return t.tokens ? h("span", {}, children()) : t.text;
        case "image":
          return h("span", {}, `[Image: ${t.text}]`);
        case "link": {
          const local = threadHref(t.href);
          if (local && sources.has(t.href)) {
            return h("a", { attrs: { href: local } }, children());
          }
          const url = URL.parse(t.href);
          if (url && (url.protocol === "https:" || url.protocol === "http:")) {
            return h(
              "a",
              {
                attrs: {
                  href: url.href,
                  target: "_blank",
                  rel: "noopener noreferrer",
                },
              },
              children()
            );
          }
          return h("span", {}, children());
        }
        case "table": {
          const row = (cells: Tokens.TableCell[]) =>
            h(
              "tr",
              {},
              cells.map((c) => h(c.header ? "th" : "td", {}, render(c.tokens)))
            );
          return h(
            "div",
            { className: "thread-table", attrs: { tabindex: 0 } },
            h(
              "table",
              {},
              h("thead", {}, row(t.header)),
              h("tbody", {}, t.rows.map(row))
            )
          );
        }
        default:
          return t.raw;
      }
    });
  return render(Lexer.lex(text));
};

const renderTurn = (
  turn: Turn,
  index: number,
  sources: ReadonlySet<string>
) => {
  const body = (text: string) =>
    h("div", { className: "thread-copy" }, markdown(text, sources));
  const label = (name: string) => h("div", { className: "eyebrow" }, name);
  return h(
    "section",
    { className: "turn", attrs: { id: `turn-${index + 1}` } },
    h(
      "div",
      { className: "question" },
      h(
        "div",
        { className: "turn-label" },
        label(`You · ${index + 1}`),
        h("time", { attrs: { datetime: turn.time } }, turn.time.slice(0, 10))
      ),
      turn.questions.map(body)
    ),
    turn.progress.length
      ? h(
          "details",
          {},
          h(
            "summary",
            {},
            turn.progress.length === 1
              ? "1 progress update"
              : `${turn.progress.length} progress updates`
          ),
          turn.progress.map(body)
        )
      : null,
    h(
      "div",
      { className: "reply" },
      label("Codex"),
      turn.replies.length ? turn.replies.map(body) : "No completed reply."
    )
  );
};

export const threadView = async (
  database: FactoryDatabase,
  id: string,
  root: string,
  home = process.env.CODEX_HOME ?? join(homedir(), ".codex")
) => {
  const sources = queryDb(database, [
    "source",
    "?key",
    "?url",
    "?title",
    "?_",
    "?_",
    "?_",
  ]);
  const source = sources.find((s) => idOf(s.url) === id);
  const back = source
    ? "/project/?kind=research&item=" +
      encodeURIComponent(`research:${source.key}`)
    : "/project/?kind=research";
  const urls = new Set(sources.map((s) => String(s.url)));
  let turns: Turn[] = [];
  if (source) {
    try {
      const file = await sessionFile(home, id);
      if (file) {
        turns = await readTurns(file, id, root);
      }
    } catch {
      // The project can be opened on a machine without the referenced session.
      return unavailable(back);
    }
  }
  if (!(turns.length && source)) {
    return unavailable(back);
  }
  const nav = h(
    "nav",
    { className: "thread-nav", attrs: { "aria-label": "Questions" } },
    h("div", { className: "eyebrow" }, "In this thread"),
    turns.map((turn, index) =>
      h(
        "a",
        { attrs: { href: `#turn-${index + 1}` } },
        h("b", {}, String(index + 1)),
        h(
          "span",
          {},
          turn.questions[0]?.replaceAll(/\[([^\]]+)\]\([^)]*\)/gu, "$1") ??
            "Codex reply"
        )
      )
    )
  );
  const html = vnodeToHtml(
    h(
      "main",
      { className: "reader" },
      h(
        "header",
        {},
        h("a", { attrs: { href: back } }, "← Back to source"),
        h("span", { className: "tag" }, "Codex thread")
      ),
      h("h1", {}, String(source.title)),
      h(
        "div",
        { className: "thread-grid" },
        nav,
        h(
          "article",
          {},
          turns.map((turn, i) => renderTurn(turn, i, urls))
        )
      )
    )
  );
  return { status: 200, html };
};

const unavailable = (back: string) => ({
  status: 404,
  html: vnodeToHtml(
    h(
      "main",
      { className: "reader" },
      h("a", { attrs: { href: back } }, "← Back to research"),
      h("h1", {}, "Thread unavailable"),
      h(
        "p",
        {},
        "This project needs a linked Codex source and its matching local session. Open the project on the machine where the conversation took place."
      )
    )
  ),
});
