// A source is ordinary JSON with a finite, ordered set of substitutions.
// References are whole strings. Each name is chosen fresh for its template.
// A use always expands to fresh syntax, even below a binder or quote.
// The empty environment copies any Lion program, without interpreting it.
export function expand([bindings, result]) {
  const terms = new Map();
  function copy(t) {
    if (typeof t === "string" && terms.has(t)) {
      return structuredClone(terms.get(t));
    }
    if (Array.isArray(t)) {
      return t.map(copy);
    }
    if (t && typeof t === "object") {
      return Object.fromEntries(
        Object.entries(t).map(([k, v]) => [k, copy(v)])
      );
    }
    return t;
  }
  for (const [name, term] of bindings) {
    if (typeof name !== "string" || terms.has(name)) {
      throw new TypeError("Invalid source binder");
    }
    terms.set(name, copy(term));
  }
  return copy(result);
}
