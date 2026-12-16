import ts from "typescript";

// A single module, lexical resolution only. The annotation is an exact
// textual role. Imported functions and indirect calls cannot be abbreviated.
export function scope(text) {
  const file = ts.createSourceFile("in.ts", text, ts.ScriptTarget.Latest, true);
  if (file.parseDiagnostics.length) {
    throw new Error("Invalid source");
  }
  const options = {
    noLib: true,
    noResolve: true,
    moduleDetection: ts.ModuleDetectionKind.Force,
  };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = (name) => (name === "in.ts" ? file : undefined);
  const checker = ts.createProgram(["in.ts"], options, host).getTypeChecker();
  const binding = (id) => checker.getSymbolAtLocation(id);
  function roles(node) {
    if (
      !ts.isIdentifier(node.expression) ||
      node.arguments.some(ts.isSpreadElement)
    ) {
      return;
    }
    const symbol = binding(node.expression);
    let f = symbol?.valueDeclaration;
    if (!f || symbol.declarations.length !== 1) {
      return;
    }
    if (
      ts.isVariableDeclaration(f) &&
      f.initializer &&
      f.parent.flags & ts.NodeFlags.Const
    ) {
      f = f.initializer;
    }
    if (
      !(
        ts.isFunctionDeclaration(f) ||
        ts.isArrowFunction(f) ||
        ts.isFunctionExpression(f)
      )
    ) {
      return;
    }
    if (
      !(f.body && f.parameters.length) ||
      f.parameters.some(
        (x) =>
          x.dotDotDotToken ||
          x.initializer ||
          x.questionToken ||
          x.name.getText() === "this"
      )
    ) {
      return;
    }
    const env = new Map();
    for (let place = node.parent; place; place = place.parent) {
      if (!ts.isFunctionLike(place)) {
        continue;
      }
      for (const p of place.parameters) {
        if (!(p.type && ts.isIdentifier(p.name))) {
          continue;
        }
        const key = p.type.getText();
        const here = checker.resolveName(
          p.name.text,
          node,
          ts.SymbolFlags.Value,
          false
        );
        if (!here || here !== binding(p.name)) {
          continue;
        }
        env.set(key, env.has(key) ? null : p.name.getText());
      }
    }
    return f.parameters.map((p) => (p.type ? env.get(p.type.getText()) : null));
  }
  return { file, roles };
}

export function compile(text) {
  const { file, roles } = scope(text);
  const additions = [];
  function visit(n) {
    if (ts.isCallExpression(n)) {
      const args = n.arguments,
        slots = roles(n);
      if (slots && args.length < slots.length) {
        const missing = slots.filter(Boolean).length;
        if (args.length + missing !== slots.length) {
          throw new Error("Incomplete application");
        }
        const first = args[0];
        const gap = first ? text.slice(args.pos, first.getStart()) : "";
        const sep = gap.includes("\n") && /^\s*$/.test(gap) ? `,${gap}` : ", ";
        let i = 0,
          pending = [];
        for (const slot of slots) {
          if (slot) {
            pending.push(slot);
          } else {
            if (pending.length) {
              additions.push([args[i].getStart(), pending.join(sep) + sep]);
            }
            pending = [];
            i++;
          }
        }
        if (pending.length) {
          additions.push([
            args.at(-1)?.end ?? args.end,
            (args.length ? sep : "") + pending.join(sep),
          ]);
        }
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(file);
  let out = "",
    at = 0;
  for (const [pos, s] of additions.sort(([a], [b]) => a - b)) {
    out += text.slice(at, pos) + s;
    at = pos;
  }
  return out + text.slice(at);
}
