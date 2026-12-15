// Each bit enables one edit in program order. A refusal is an observation
// of the attempted edit. No rejected edit appears in committed history.

const fields = ["add", "remove", "noise", "retry", "challenge"];
const edits = [
  ["fact", ["entry", 1]],
  ["retract", ["entry", 1]],
  ["fact", ["marker", 9]],
  ["fact", ["entry", 1]],
  ["fact", ["entry", 2]],
];

function present(get) {
  return get("retry") || (get("add") && !get("remove"));
}

// Every successful change here contributes one transaction. A duplicate
// insertion, absent retraction or forbidden co-occurrence contributes zero.
function log(get) {
  const add = get("add");
  const removed = add && get("remove");
  const live = add && !removed;
  const restored = !live && get("retry");
  const accepted = !(live || restored) && get("challenge");
  return (
    Number(add) +
    Number(removed) +
    Number(get("noise")) +
    Number(restored) +
    Number(accepted)
  );
}

const readers = {
  present,
  two: (get) => get("challenge") && !present(get),
  marker: (get) => get("noise"),
  log,
  refused: (get) => get("challenge") && present(get),
  first: (get) => get("add") || (!get("noise") && get("retry")),
};

function evaluate(bits, createSession) {
  const db = createSession();
  db.evalSync([
    "begin",
    ["relation", "entry", ["id"]],
    ["relation", "marker", ["id"]],
    ["invariant", ["and", ["entry", 1], ["entry", 2]], { assert: "none" }],
  ]);
  let refused = false;
  for (const [i, edit] of edits.entries()) {
    if (!bits[i]) {
      continue;
    }
    try {
      db.evalSync(edit);
    } catch (error) {
      if (
        fields[i] !== "challenge" ||
        error?._tag !== "LogicError" ||
        !error.message.includes("breaks an invariant")
      ) {
        throw error;
      }
      refused = true;
    }
  }
  const entries = ["find", "?id", ["entry", "?id"]];
  const final = db.evalSync(entries);
  return {
    present: final.includes(1),
    two: final.includes(2),
    marker: db.evalSync(["find", "?id", ["marker", "?id"]]).includes(9),
    log: db.evalSync(["array/length", ["db/tx-log"]]),
    refused,
    first: db.evalSync(["db/as-of", 1, ["lambda", [], entries]]).includes(1),
  };
}

export async function history() {
  const { createSession } = await import("../../../packages/core/src/index.ts");
  return { fields, readers, native: (bits) => evaluate(bits, createSession) };
}
