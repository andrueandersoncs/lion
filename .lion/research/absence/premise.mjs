import { direction } from "./search.mjs";

// The input question already scopes its own local variables. This operation
// introduces no binder. The enclosing rule keeps all its external bindings.
export function premise(request, question) {
  if (!Array.isArray(question) || typeof question[0] !== "string") {
    throw new TypeError("Expected a scoped question");
  }
  return direction(request) ? question : ["not", question];
}
