import invariant from "node:assert/strict";
import { compile } from "./language.mjs";
import { migrate } from "./migrate.mjs";

export function checks() {
  const f = "function get(a: World) {return a} ";
  const run = (s) => compile(f + s).slice(f.length);
  const before = "function read(current: World) {return get()}";
  const explicit = before.replace("get()", "get(current)");
  invariant.equal(run(before), explicit);
  const other = before.replace("get()", "get(old)");
  invariant.equal(run(other), other);
  invariant.equal(migrate(f + other).source, f + other);
  const nested = before.replace("get()", "((current: World)=>get())(old)");
  invariant.equal(run(nested), nested.replace("get()", "get(current)"));
  const errors = [
    "function read(){return get()}",
    "function read(current: World, old: World){return get()}",
    "function read(current: World){{const current=0;return get()}}",
    "function read(current: World){return ((old: World)=>get())(0)}",
    "function read(current: World){return ((current: View)=>get())(0)}",
    "function read(current: World){function sum(a:World,x:number){return x} return sum()}",
    "function read(x: number){function sum(a:World,x:number){return x} return sum()}",
  ];
  for (const bad of errors) {
    invariant.throws(() => run(bad), /Incomplete application/);
  }
  const choose = "function read(current: World){return get(old)}";
  const shadow =
    "function read(current: World){return ((current: World)=>get())(old)}";
  const observe = (s) =>
    Function(
      "old",
      `function get(a){return a} return (${run(s).replaceAll(": World", "")})(5)`
    )(9);
  const values = [before, choose, shadow].map(observe);
  invariant.deepEqual(values, [5, 9, 9]);
  const left =
    "function pair(a: World, b: View){return [a,b]} function read(w: World){return pair(x)}";
  const right = left.replace("w: World", "v: View");
  invariant.equal(run(left), left.replace("pair(x)", "pair(w, x)"));
  invariant.equal(run(right), right.replace("pair(x)", "pair(x, v)"));
  return { errors: errors.length, values, shifted: true };
}
