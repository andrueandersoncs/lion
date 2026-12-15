const fields = ["group", "a", "b", "direct", "blocked", "other"];
const readers = {
  allowed: (get) =>
    ((get("group") && (get("a") || get("b"))) || get("direct")) &&
    !get("blocked"),
  reason(get) {
    if (get("blocked")) {
      return null;
    }
    if (get("direct")) {
      return "direct";
    }
    if (!get("group")) {
      return null;
    }
    if (get("a")) {
      return "a";
    }
    return get("b") ? "b" : null;
  },
  // Count independent positive sources, even when the veto denies access.
  count: (get) =>
    Number(get("direct")) +
    (get("group") ? Number(get("a")) + Number(get("b")) : 0),
};

const goal = ["permitted", "alice"];
const on = (key) => ["enabled", key];
const via = (name) => ["active", name];

function setup(bits) {
  const facts = fields.filter((_, i) => bits[i]).map(on);
  return [
    "begin",
    ["relation", "enabled", ["key"]],
    ["relation", "active", ["source"]],
    ["relation", "permitted", ["person"]],
    ...(facts.length ? [["fact", ...facts]] : []),
    ["rule", via("direct"), on("direct")],
    ["rule", via("a"), on("group"), on("a")],
    ["rule", via("b"), on("group"), on("b")],
    ...["direct", "a", "b"].map((source) => [
      "rule",
      goal,
      via(source),
      ["not", on("blocked")],
    ]),
  ];
}

const observe = {
  allowed: goal,
  proof: ["why", goal],
  count: ["aggregate/count", ["find", "?source", via("?source")]],
};
function project({ allowed, proof, count }) {
  // Preserve the source selected by Lion's proof, including ties.
  const reason = allowed
    ? proof.because.find((step) => step.fact?.[0] === "active").fact[1]
    : null;
  return { allowed, reason, count };
}
export async function live(bits) {
  const { createSession } = await import("../../../packages/core/src/index.ts");
  const s = createSession();
  s.evalSync(setup(bits));
  return (field, value) => {
    if (field !== undefined) {
      s.evalSync([value ? "fact" : "retract", on(field)]);
    }
    return project(s.evalSync(observe));
  };
}

export async function rules() {
  const { evalLionSync } = await import("../../../packages/core/src/index.ts");
  return {
    fields,
    readers,
    native: (bits) => project(evalLionSync([...setup(bits), observe])),
  };
}
