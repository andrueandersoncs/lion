// GF.PIN. Replay the module membership observed in the original, unmodified
// 244-byte declaration run. Supply the facade to the declaration plugin before
// rendering. Do not rewrite or skip any file. exact.mjs pins the full build.
import invariant from "node:assert/strict";
import { build } from "tsdown";

export function observed(chunk) {
  const id = chunk.facadeModuleId;
  if (!id?.endsWith("/errors/index.d.ts") || chunk.moduleIds.includes(id)) {
    return chunk;
  }
  invariant.deepEqual(chunk.moduleIds, []);
  return { ...chunk, moduleIds: [id] };
}

export function inputOptions({ plugins }) {
  const entries = plugins
    .flat(Number.POSITIVE_INFINITY)
    .filter((p) => p?.name === "rolldown-plugin-dts:fake-js");
  invariant.equal(entries.length, 1);
  const [dts] = entries;
  const render = dts.renderChunk;
  dts.renderChunk = function withEntry(code, chunk, ...rest) {
    return render.call(this, code, observed(chunk), ...rest);
  };
}

if (import.meta.main) {
  await build({ inputOptions });
}
