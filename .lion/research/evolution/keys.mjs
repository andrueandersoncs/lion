import invariant from "node:assert/strict";
export function checkKeys(items) {
  const keys = new Set();
  for (const { kind, id } of items) {
    invariant.ok(
      typeof kind === "string" && kind && typeof id === "string" && id
    );
    const key = JSON.stringify([kind, id]);
    invariant.ok(!keys.has(key), `Duplicate project item ${key}`);
    keys.add(key);
  }
  invariant.ok(keys.size > 0, "No project items");
  return keys.size;
}
