// Executable fragment of Lion JSON. Only already-ground, explicitly named
// tuples are interned. The finite world is fixed: facts become unconditional
// clauses, so adding facts does not allocate a power set of editable worlds.
import { interpret } from "./language.mjs";

// The relation declaration rule from schemas/evaluation.ts forbids binding
// any special form. No standard library is installed by this front end.
const reserved = new Set(
  "begin define eval quote lambda cond match relation schema rule fact retract query find assuming exists forall some why was not and or implies = != in snapshot invariant set! delay __proto__".split(
    " "
  )
);
function requireForm(ok, why) {
  if (!ok) {
    throw new TypeError(`Unsupported ground Lion program: ${why}`);
  }
}

export function compileGround(program) {
  requireForm(
    Array.isArray(program) && program[0] === "begin" && program.length >= 3,
    "expected begin with declarations and one terminal query"
  );
  const declared = new Map(),
    ids = new Map(),
    rules = [];
  function data(value) {
    const quoted =
      Array.isArray(value) && value.length === 2 && value[0] === "quote";
    const v = quoted ? value[1] : value;
    if (typeof v === "string") {
      requireForm(
        quoted || !(v.startsWith("?") || v.includes("/") || declared.has(v)),
        "quote logic-variable spellings, qualified names and relation names used as data"
      );
    } else {
      requireForm(
        v === null || typeof v === "boolean" || Number.isFinite(v),
        "expected a scalar constant"
      );
    }
    return v;
  }
  function atom(form) {
    requireForm(
      Array.isArray(form) && declared.has(form[0]),
      "expected a declared atom"
    );
    const [name, ...values] = form;
    requireForm(values.length === declared.get(name), "wrong relation arity");
    const key = JSON.stringify([name, ...values.map(data)]);
    if (!ids.has(key)) {
      // language.mjs encodes the two polarities as signed 32-bit indices.
      requireForm(
        ids.size < 2 ** 31,
        "atom index exceeds signed 32-bit representation"
      );
      ids.set(key, ids.size);
    }
    return ids.get(key);
  }
  function literal(form) {
    if (Array.isArray(form) && form[0] === "not") {
      requireForm(form.length === 2, "not requires one ground atom");
      return ~atom(form[1]);
    }
    return atom(form);
  }
  for (const form of program.slice(1, -1)) {
    requireForm(Array.isArray(form), "expected a declaration, fact or rule");
    const [head, ...args] = form;
    if (head === "relation") {
      const [name, columns] = args;
      requireForm(
        !rules.length && args.length === 2,
        "put plain relation declarations before facts and rules"
      );
      requireForm(
        typeof name === "string" &&
          name.length &&
          !name.startsWith("?") &&
          !reserved.has(name) &&
          !declared.has(name),
        "expected a fresh ordinary relation name"
      );
      requireForm(
        Array.isArray(columns) &&
          columns.every((c) => typeof c === "string") &&
          new Set(columns).size === columns.length,
        "expected distinct column names"
      );
      declared.set(name, columns.length);
    } else if (head === "fact") {
      requireForm(args.length > 0, "empty fact");
      for (const item of args) {
        rules.push([atom(item)]);
      }
    } else {
      requireForm(
        head === "rule" && args.length >= 2,
        "expected rule with a head and at least one premise"
      );
      rules.push([atom(args[0]), ...args.slice(1).map(literal)]);
    }
  }
  const last = program.at(-1);
  requireForm(
    Array.isArray(last) && last.length === 2 && last[0] === "query",
    "expected one terminal query without options"
  );
  const goal = last[1];
  const either = Array.isArray(goal) && goal[0] === "or";
  if (either) {
    requireForm(goal.length === 3, "expected excluded middle");
  }
  const requested = literal(either ? goal[1] : goal);
  if (either) {
    requireForm(
      literal(goal[2]) === ~requested,
      "expected opposite signs of the same atom"
    );
  }
  return { basis: { atoms: ids.size, inputs: [], rules }, requested, either };
}

export function ground(program) {
  const { basis, requested, either } = compileGround(program);
  const truth = interpret(basis).truth(
    0,
    requested < 0 ? ~requested : requested
  );
  return (either ? truth !== 0 : truth === (requested < 0 ? -1 : 1))
    ? [{}]
    : [];
}

if (import.meta.main) {
  try {
    requireForm(process.argv.length === 3, "pass one JSON program");
    console.log(JSON.stringify(ground(JSON.parse(process.argv[2]))));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
