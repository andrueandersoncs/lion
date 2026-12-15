// Keep the example's rules and view intact. Vary only input facts.
import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { createDatabase, evalLion, query, safeStdlib } from "@lionlang/core";
import { makeUiBindings } from "@lionlang/ui/bindings";

export const path = "packages/examples/governed-enterprise-ontology.json";
const environment = { ...safeStdlib, ...makeUiBindings() };
const byId = (a, b) => a.id.localeCompare(b.id);

async function observe(source, region, northstar, alpen) {
  const program = structuredClone(source);
  const facts = program.find(([tag]) => tag === "fact");
  const set = (id, units) => {
    facts.find(([tag, key]) => tag === "shipment" && id === key)[3] = units;
  };
  set("sh3", northstar[0]);
  set("sh5", alpen);
  if (northstar.length === 2) {
    facts.push(["shipment", "sh6", "s2", northstar[1]]);
  }
  facts.find(([tag]) => tag === "filter")[2] = region;

  const database = createDatabase();
  const screen = await evalLion(program, { database, environment });
  const grid = screen.children.find((node) => node.$ui === "grid");
  const units = grid.children.find(
    (node) => node.props.label === "Units Shipped"
  ).props.value;
  const totals = await query(database, [
    "shipped_per_supplier",
    "?id",
    "?units",
  ]);
  const supplierUnits = totals.sort(byId).map((r) => r.units);
  const lines = await query(database, [
    "and",
    [
      "supplier",
      "?sid",
      "?name",
      region === "all" ? "?rid" : region,
      "?budget",
    ],
    ["shipment", "?id", "?sid", "?units"],
  ]);
  const detail = lines.sort(byId).flatMap((r) => [r.id, r.units]);

  // Independent selection and addition on the input rows, without Lion's join.
  const raw = facts.slice(1).filter(([tag]) => tag === "shipment");
  const selected = new Set(
    facts
      .slice(1)
      .filter(
        ([tag, , , rid]) =>
          tag === "supplier" && (region === "all" || region === rid)
      )
      .map(([, id]) => id)
  );
  const visible = raw.filter(([, , sid]) => selected.has(sid));
  deepStrictEqual(
    detail,
    visible.flatMap(([, id, , n]) => [id, n])
  );
  strictEqual(
    units,
    visible.reduce((sum, row) => sum + row[3], 0)
  );
  deepStrictEqual(supplierUnits, [
    75,
    northstar[0] + (northstar[1] ?? 0),
    80 + alpen,
  ]);

  // Global features, fixed ID order s1..s3 and sh1..sh6. Null means absent.
  const shipmentUnits = raw.map((row) => row[3]);
  if (raw.length === 5) {
    shipmentUnits.push(null);
  }
  return {
    id: [region, northstar.join("+"), alpen].join("/"),
    features: [region, supplierUnits, raw.length, shipmentUnits],
    answers: [units, detail],
  };
}

export async function load() {
  const source = await Bun.file(path).json();
  const rows = [];
  for (const region of ["all", "na", "eu"]) {
    for (const alpen of [50, 51]) {
      for (const northstar of [[25], [26], [10, 15], [12, 13], [10, 16]]) {
        rows.push(await observe(source, region, northstar, alpen));
      }
    }
  }
  strictEqual(new Set(rows.map((r) => r.id)).size, 30);
  return {
    name: "shipments",
    fields: ["region", "supplierUnits", "shipmentCount", "shipmentUnits"],
    targets: ["selectedUnits", "selectedLines"],
    rows,
  };
}
