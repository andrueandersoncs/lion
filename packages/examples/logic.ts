import {
  createKernel,
  encodeWire,
  isDataVal,
  type JsonExpr,
} from "@lionlang/core";
import program from "./logic.json";

const out = createKernel().eval(program as JsonExpr);
if (out.tag !== "ok" || !isDataVal(out.value)) {
  throw new Error(
    out.tag === "err" ? out.error : `logic.json halted (${out.tag})`
  );
}

console.log(JSON.stringify(encodeWire(out.value), null, 2));
