// GF.STAGE. Static arity fixes the call frames, operand order and payload slots.
// Read the stopping input and result of each role from the Lean profile. Check
// the whole product, even unreachable positions, before using a specialization.
import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { generate as forms } from "../forms/generate.mjs";

const frame = readFileSync(new URL("./logic.ts.txt", import.meta.url), "utf8");
const bits = [false, true];

function role(rows, op, positions = bits) {
  const many = op === "and" || op === "or";
  const at = (first, open, reply) =>
    rows.find(
      (r) =>
        r.op === op && r.first === first && r.open === open && r.reply === reply
    );
  const on = bits.find(
    (b) => at(positions[0], false, String(b))?.action === "stop"
  );
  invariant.notEqual(on, undefined, op);
  const { decisive } = at(positions[0], false, String(on));
  invariant.equal(typeof decisive, "boolean");
  const stopOpen =
    many && at(positions[0], true, String(on))?.action === "stop";
  // A variable-length frame can use emptiness as its state only when all
  // neutral booleans disappear. Fixed frames retain both original operands.
  for (const first of positions) {
    for (const open of bits) {
      const actions = {
        invalid: "reject",
        symbolic: "keep",
        [on]: open && !stopOpen ? "keep" : "stop",
        [!on]: many ? "drop" : "keep",
      };
      for (const [reply, action] of Object.entries(actions)) {
        invariant.deepEqual(at(first, open, reply), {
          op,
          first,
          open,
          reply,
          action,
          decisive,
        });
      }
    }
  }
  return { op, on, decisive, stopOpen, flip: on !== decisive };
}

const eq = (x, y) => `${x} === ${y}`;
const bool = (x) => eq(`typeof ${x}`, '"boolean"');
const both = (x, y) => `${x} && ${y}`;
const choose = (test, yes, no) => `${test} ? ${yes} : ${no}`;
const evidence = (op, args) => `new LogicForm(${op}, ${args})`;
function select(pair, field) {
  const hits = pair.filter((r) => r[field]);
  invariant.equal(hits.length, 1, field);
  return eq("form", JSON.stringify(hits[0].op));
}

export function generate(rows) {
  invariant.ok(
    Array.isArray(rows) && rows.length === 80,
    "expected all 80 cells"
  );
  const unary = [role(rows, "not"), role(rows, "was")];
  const variadic = [role(rows, "and"), role(rows, "or")];
  const premise = role(rows, "implies", [true]);
  const conclusion = role(rows, "implies", [false]);
  // Canonical unary orientation. Each pair shares a single branch test.
  invariant.ok(unary.every((r) => r.decisive));
  invariant.equal(premise.decisive, conclusion.decisive);
  const [a, b] = variadic;
  invariant.equal(a.flip, b.flip);
  invariant.equal(a.stopOpen, b.stopOpen);

  const empty = eq("goals.length", 0);
  const hit = eq("value", a.flip ? "!decides" : "decides");
  const neutral = eq("value", a.flip ? "decides" : "!decides");
  const slots = {
    invalid: "!isGoal",
    plainUnary: bool("made"),
    unaryResult: choose(select(unary, "flip"), "!made", "made"),
    unaryEvidence: evidence("form", "[made]"),
    decisive: select(variadic, "decisive"),
    finish: choose(empty, "!decides", evidence("form", "goals")),
    stop: a.stopOpen ? hit : both(hit, empty),
    stopValue: "decides",
    kept: choose(neutral, "goals", "[...goals, value]"),
    premise: eq("prem", premise.on),
    premiseResult: premise.decisive,
    plainPair: both(bool("prem"), bool("concl")),
    conclusion: conclusion.flip ? "!concl" : "concl",
    pairEvidence: evidence('"implies"', "[prem, concl]"),
  };
  return {
    ...forms(),
    "src/evaluation/special-forms/logic.ts": frame.replace(
      /\$(\w+)/g,
      (_, key) => {
        invariant.ok(Object.hasOwn(slots, key), key);
        return String(slots[key]);
      }
    ),
  };
}
