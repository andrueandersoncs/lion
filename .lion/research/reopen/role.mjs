// The role of the enclosing scope at a waiting child. Ordinary host effects
// already have a continuation. A final expression has its own enclosing scope.
export function plan(role) {
  if (role !== "sequence" && role !== "choose" && role !== "construct") {
    throw new RangeError("Unknown scope role");
  }
  return { reopen: role !== "construct", ask: role !== "sequence" };
}
