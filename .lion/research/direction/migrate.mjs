import invariant from "node:assert/strict";
import { compiler } from "./lower.mjs";

export function migrate(files) {
  const programs = { ...files },
    stats = {};
  const restore = compiler();
  for (const file of ["compile", "model", "explain-plan", "terms"]) {
    const path = `packages/core/src/logic/${file}.ts`;
    let src = files[path];
    invariant.ok(src && !/\$(binds|directions|role|handler)\(/.test(src));
    function edit(from, to) {
      invariant.equal(src.split(from).length, 2, from);
      src = src.replace(from, () => to);
    }
    if (file === "compile") {
      const pos = src.indexOf(
        "  if (isForm(literal,",
        src.indexOf("const bindingPairs =")
      );
      const end = src.indexOf("\n  return [];", pos);
      invariant.ok(pos >= 0 && end > pos);
      edit(src.slice(pos, end), "  return $directions(literal);");
      edit(
        'const asSchema = term.form === "schema/fits?";',
        "const asSchema = term.form === $role(pattern);"
      );
      edit(
        'if (isForm(goal, "schema/fits?")) {',
        "if (isForm(goal, $role(pattern))) {"
      );
      edit(
        'if (isForm(literal, "in")) {\n    return known(second)',
        "if (isForm(literal, $role(each))) {\n    return known(second)"
      );
      edit(
        'if (isForm(literal, "=")) {\n    const [left, right]',
        "if (isForm(literal, $role(match))) {\n    const [left, right]"
      );
      edit(
        'return isForm(literal, "schema/fits?")\n    ? schemaFitReady',
        "return isForm(literal, $role(list))\n    ? schemaFitReady"
      );
      edit("known(second) && (free(first) || known(first))", "$probe(one)");
      edit(
        "const [left, right] = [known(first), known(second)];\n    return (left || free(first)) && (right || free(second)) && (left || right)",
        "return $probe(both)"
      );
      edit(
        "if (known(first)) {\n    return free(second, true) || known(second);",
        "if ($probe(test)) {\n    return $probe(value);"
      );
      edit(
        "free(first) &&\n    known(second) &&\n    (second instanceof LogicValue",
        "$probe(list) &&\n    (second instanceof LogicValue"
      );
    }
    if (file === "model") {
      ['"="', "in", '"schema/fits?"'].forEach((name, i) => {
        edit(`${name}: holdsBindingForm,`, `$handler(${i})`);
      });
      edit(
        'if (goal.form === "schema/fits?") {',
        "if (goal.form === $role(pattern)) {"
      );
      edit('if (goal.form === "=") {', "if (goal.form === $role(match)) {");
    }
    if (file === "terms") {
      edit(
        '  | "="\n  | "in"\n  | "find"',
        '  | $role(match)\n  | $role(each)\n  | "find"'
      );
      edit('  | "schema/fits?";', "  | $role(list);");
    }
    src = src.replace(
      /isForm\((\w+), "=", "in", "schema\/fits\?"\)/g,
      (_, x) => `$binds(${x})`
    );
    invariant.ok(restore(src) === files[path], file);
    programs[path] = src;
    const tally = (a) => src.split(`$${a}(`).length - 1;
    stats[file] = {
      schedules: tally("probe"),
      tables: tally("directions"),
      sets: tally("binds"),
      roles: tally("role"),
      handlers: tally("handler"),
    };
  }
  return { programs, stats };
}
