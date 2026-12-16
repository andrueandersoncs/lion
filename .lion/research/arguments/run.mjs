import { inventory } from "../implicit/inventory.mjs";
import { migrate } from "./migrate.mjs";
export function all() {
  const input = inventory(),
    programs = {},
    counts = {},
    rows = {};
  for (const [f, text] of Object.entries({ ...input.core, ...input.tool })) {
    try {
      const r = migrate(text);
      programs[f] = r.source;
      rows[f] = r.counts;
      for (const [k, v] of Object.entries(r.counts)) {
        counts[k] = (counts[k] ?? 0) + v;
      }
    } catch (e) {
      console.error(f);
      throw e;
    }
  }
  return { programs, counts, rows };
}
if (import.meta.main) {
  console.log(JSON.stringify(all().counts));
}
