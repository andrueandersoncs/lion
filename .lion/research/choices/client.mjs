// Actual authored source of the client. Inputs are the typed switches and
// relation rows of GF.REQUEST. The body uses ordinary unchanged Lion.
export function client({ left, right, b, shared, delayed, inactive, nested }) {
  const bind = (question) => ["exists", ["?y"], question];
  const l = ["left", "?x", "?y"],
    r = ["right", "?x", "?y"];
  const definitions = [
    ["#fact", ["grant", "a"]],
    ["#test", ["proof/valid?", "old", ["quote", "#fact"]]],
    [
      "#guard",
      delayed ? ["cond", [["grant", "b"], true], ["else", true]] : true,
    ],
    [
      "#check",
      [
        "cond",
        ["#guard", "#test"],
        ["else", inactive ? ["number/divide", 1, 0] : false],
      ],
    ],
    ["#goal", shared ? bind(["or", l, r]) : ["or", bind(l), bind(r)]],
    ["#why", ["why", "#fact"]],
  ];
  const inspection = {
    grant: "#fact",
    guard: "#guard",
    valid: "#check",
    truth: "#goal",
    rows: ["query", "#goal"],
    values: ["find", "?x", "#goal"],
    why: "#why",
  };
  if (nested) {
    inspection.inner = [
      "assuming",
      ["fact", "#fact"],
      { grant: "#fact", valid: "#check", why: "#why" },
    ];
    inspection.restored = "#fact";
  }
  return [
    definitions,
    [
      "begin",
      ["relation", "grant", ["who"]],
      ["relation", "left", ["x", "y"]],
      ["relation", "right", ["x", "y"]],
      [
        "fact",
        "#fact",
        ...(b ? [["grant", "b"]] : []),
        ...left.map((row) => ["left", ...row]),
        ...right.map((row) => ["right", ...row]),
      ],
      ["define", "old", ["proof/prove", "#fact"]],
      {
        before: "#test",
        preview: ["assuming", ["retract", "#fact"], inspection],
        after: "#fact",
      },
    ],
  ];
}
