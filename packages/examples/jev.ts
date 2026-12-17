import { encodeWire, isDataVal, type JsonExpr } from "@lionlang/core";
import {
  makeTypeSafeKernelBindings,
  runWithTypeSafeEffects,
} from "@lionlang/typesafe-ai";
import program from "./jev.json";

export const typeSafeBindingNames = Object.keys(makeTypeSafeKernelBindings());

if (import.meta.main) {
  const out = await runWithTypeSafeEffects(program as JsonExpr);
  if (out.tag !== "ok" || !isDataVal(out.value)) {
    throw new Error(
      out.tag === "err" ? out.error : `jev.json halted (${out.tag})`
    );
  }
  console.log(JSON.stringify(encodeWire(out.value), null, 2));
}
