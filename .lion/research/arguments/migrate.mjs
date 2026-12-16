import invariant from "node:assert/strict";
import ts from "typescript";
import { compile, scope } from "./language.mjs";

export function migrate(text) {
  const { file, roles } = scope(text);
  const edits = [];
  const counts = {
    eligible: 0,
    offers: 0,
    conflicts: 0,
    layout: 0,
    calls: 0,
    removed: 0,
    empty: 0,
  };
  function visit(n) {
    if (!ts.isCallExpression(n)) {
      return ts.forEachChild(n, visit);
    }
    const slots = roles(n);
    const args = n.arguments;
    if (slots && slots.length === args.length) {
      counts.eligible++;
      const marked = slots.flatMap((s, i) => (s ? [i] : []));
      if (marked.length) {
        counts.offers++;
        const first = args[0].getStart(),
          gap = text.slice(args.pos, first);
        const sep = gap.includes("\n") ? `,${gap}` : ", ";
        const valid = marked.every(
          (i) => ts.isIdentifier(args[i]) && args[i].getText() === slots[i]
        );
        const layout =
          !args.hasTrailingComma &&
          /^\s*$/.test(gap) &&
          args.every(
            (x, i) => !i || text.slice(args[i - 1].end, x.getStart()) === sep
          );
        if (!valid) {
          counts.conflicts++;
        } else if (!layout || (marked.length === args.length && gap)) {
          counts.layout++;
        } else {
          counts.calls++;
          counts.removed += marked.length;
          const kept = args.filter((_, i) => !slots[i]);
          if (kept.length) {
            let at = first;
            for (const term of kept) {
              if (at < term.getStart()) {
                edits.push([at, term.getStart()]);
              }
              at = term.end + sep.length;
            }
            if (kept.at(-1).end < args.end) {
              edits.push([kept.at(-1).end, args.end]);
            }
          } else {
            edits.push([first, args.end]);
            counts.empty++;
          }
        }
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(file);
  let out = "",
    at = 0;
  for (const [start, end] of edits.sort(([a], [b]) => a - b)) {
    invariant.ok(start >= at);
    out += text.slice(at, start);
    at = end;
  }
  const source = out + text.slice(at);
  const expanded = compile(source);
  if (expanded !== text) {
    let at = 0;
    while (text[at] === expanded[at]) {
      at++;
    }
    throw new Error(
      JSON.stringify([
        text.slice(at - 75, at + 75),
        expanded.slice(at - 75, at + 75),
      ])
    );
  }
  return { source, counts };
}
