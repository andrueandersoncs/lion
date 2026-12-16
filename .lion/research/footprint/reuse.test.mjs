import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { intervention, observe, reuse, transitions } from "./reuse.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const study = reuse();
const names = Object.keys(study.roles);
const variant = Schema.Literals(names);
const index = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 7 }));
const witness = observe("marker").result.cases;
it.prop(
  "the edit phases and control conditions distinguish independent changes of maintenance and validation",
  { variant, index },
  (flags) => {
    const role = study.roles[flags.variant];
    const row = role.rows[flags.index];
    const [edge, arity, context] = row.id.split("/");
    const captured = arity === "claim" && context === "guard";
    const visible = edge === "explicit" || captured;
    const opaque = ["marker", "selective"].includes(flags.variant);
    const clear = flags.variant.startsWith("goal");
    const cold = flags.variant.startsWith("global");
    const recheck = flags.variant.toLowerCase().endsWith("recheck");
    expect(role.unknown).toEqual([]);
    expect(row.valid && row.unrelated).toBe(true);
    expect(row.ground).toBe(captured || opaque || clear || cold);
    expect(row.scan).toBe(visible || opaque || cold);
    expect(row.invariant).toBe(visible || opaque || recheck);
    expect(row.restoredGround).toBe(!clear || visible);
    expect(row.restoredScan).toBe(true);
    const [onlyPoint, withScan] = role.histories;
    expect(onlyPoint.at(-1)).toEqual([{}]);
    expect(withScan.at(-1)).toEqual(clear ? [] : [{}]);
    expect(withScan[2]).toEqual(opaque || cold || clear ? [] : [{}]);
    expect(onlyPoint[2]).toEqual(withScan[2]);
    expect(role.host).toEqual({
      before: [{ x: 1 }],
      after: [],
      restored: [{ x: 1 }],
      refusal: "LogicError",
      final: [{}],
    });
  },
  options
);

it.prop(
  "stale withdrawal and restoration observations are independently detected even with an unchanged result label",
  {
    index,
    fault: Schema.Literals([
      "ground",
      "scan",
      "restoredGround",
      "restoredScan",
      "invariant",
      "unrelated",
    ]),
  },
  ({ index, fault }) => {
    const c = structuredClone(witness[index]);
    const good = transitions(c);
    expect(good[fault]).toBe(true);
    if (fault === "invariant") {
      c.invariant.edit.error = "OtherError";
    } else if (fault === "unrelated") {
      c.ground.unrelated.row = [];
    } else if (fault.startsWith("restored")) {
      c[fault === "restoredGround" ? "ground" : "all"].restored.row = [];
    } else {
      const x = c[fault === "ground" ? "ground" : "all"];
      x.changed.row = x.before.row;
    }
    expect(transitions(c)).toEqual({ ...good, [fault]: false });
  },
  options
);

it.prop(
  "the small working annotation changes observations while aggressive eviction loses the original bound",
  { variant },
  ({ variant }) => {
    const { metrics, successes, roles, witnesses, price } = study;
    expect(metrics).toEqual({
      goal: true,
      rows: true,
      recheck: true,
      global: true,
      separate: true,
      marker: true,
      selective: true,
      preserved: false,
      quarter: false,
    });
    expect(successes).toEqual(["globalRecheck", "marker", "selective"]);
    expect(witnesses.wrongMarker.sameAsBaseline).toBe(true);
    expect(witnesses.wrongMarker.counts).toEqual(roles.normal.counts);
    expect(witnesses.normal.invariant.bound).toEqual([]);
    expect(witnesses.marker.invariant.error).toBe("LogicError");
    const drop = variant.startsWith("global") || variant === "selective";
    expect(roles[variant].work.allRead).toEqual({
      reported: 2,
      minimum: drop ? 3 : 2,
      retained: !drop,
    });
    const a = price.changes[variant];
    expect(Object.keys(a.modules)).toEqual(Object.keys(intervention(variant)));
    for (const k of ["sites", "nodes", "bytes"]) {
      const delta = Object.values(a.modules).reduce(
        (n, x) => n + x.after[k] - x.before[k],
        0
      );
      expect(a[k]).toBe(price.baseline[k] + delta);
    }
  },
  options
);
