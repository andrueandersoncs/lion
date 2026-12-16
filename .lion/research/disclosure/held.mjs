// Independent GF.DISCLOSURE cases. The implication is an argument of a
// Boolean consumer, so its evaluation must precede application of that
// consumer. The converse has precisely one integer counterexample, zero.
export function held(evalLionSync) {
  const rows = [];
  function run(id, program) {
    let value;
    try {
      value = evalLionSync(program);
    } catch (error) {
      value = { tag: error._tag ?? error.name, message: error.message };
    }
    rows.push({ id, program, value });
  }
  run("integer", [
    "begin",
    ["define", "counter", ["lambda", ["b"], ["boolean/not", "b"]]],
    [
      "query",
      [
        "and",
        ["schema/fits?", "?x", "value/integer?"],
        [
          "counter",
          [
            "implies",
            ["number/greaterThan", "?x", 0],
            ["number/greaterThanOrEqualTo", "?x", 0],
          ],
        ],
      ],
    ],
  ]);
  const pending = ["clear", "bob"];
  const gate = ["gate", "team"];
  const policy = [
    "forall",
    ["?m"],
    ["implies", ["member", "?m"], ["clear", "?m"]],
  ];
  const setup = [
    "begin",
    ["relation", "member", ["name"]],
    ["relation", "clear", ["name"]],
    ["relation", "gate", ["group"]],
    ["fact", ["member", "ann"], ["member", "bob"], ["clear", "ann"]],
    ["rule", pending, ["not", pending]],
    ["rule", gate, policy],
  ];
  for (const [id, form] of [
    ["query", ["query", gate]],
    ["proof", ["proof/prove", policy]],
    ["why", ["why", gate]],
  ]) {
    run(id, [...setup, form]);
    run(`grant-${id}`, [...setup, ["assuming", ["fact", pending], form]]);
  }
  return rows;
}
