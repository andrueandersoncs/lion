// Prior counterexamples in the finite language. JavaScript supplies the inputs
// and independent assertions. The expressions passed to evaluate are JSON.
import { deepStrictEqual as equal } from "node:assert/strict";
import { evaluate } from "./language.mjs";

function check(expression, inputs) {
  const result = evaluate(expression, inputs);
  equal(result.status, "complete");
  return result.value;
}

// SELECT.1. Every accepted request on an original plan must be met at
// that plan's price or less. Enumerate all retained subsets, including [].
const selection = [
  "let",
  [
    "subsets",
    [
      "fold",
      "$pool",
      ["list", ["list"]],
      [
        "fn",
        ["ss", "p"],
        [
          "concat",
          "$ss",
          ["$map", "$ss", ["fn", ["s"], ["$push", "$s", "$p"]]],
        ],
      ],
    ],
  ],
  [
    "matches",
    [
      "fn",
      ["p", "q"],
      [
        "$all",
        ["keys", "$q"],
        ["fn", ["k"], ["=", ["get", "$p", "$k"], ["get", "$q", "$k"]]],
      ],
    ],
  ],
  [
    "safe",
    [
      "fn",
      ["requests", "keep"],
      [
        "$all",
        "$requests",
        [
          "fn",
          ["q"],
          [
            "$all",
            "$pool",
            [
              "fn",
              ["p"],
              [
                "if",
                ["$matches", "$p", "$q"],
                [
                  "$any",
                  "$keep",
                  [
                    "fn",
                    ["r"],
                    [
                      "$and",
                      ["$matches", "$r", "$q"],
                      ["$not", ["<", "$p.price", "$r.price"]],
                    ],
                  ],
                ],
                true,
              ],
            ],
          ],
        ],
      ],
    ],
  ],
  [
    "witnesses",
    [
      "fn",
      ["q"],
      [
        "$map",
        ["$where", "$kept", ["fn", ["p"], ["$matches", "$p", "$q"]]],
        ["fn", ["p"], "$p.name"],
      ],
    ],
  ],
  {
    minima: [
      "$map",
      "$families",
      [
        "fn",
        ["requests"],
        [
          "get",
          [
            "$sort",
            [
              "$map",
              [
                "$where",
                "$subsets",
                ["fn", ["s"], ["$safe", "$requests", "$s"]],
              ],
              "$count",
            ],
            ["fn", ["n"], "$n"],
          ],
          0,
        ],
      ],
    ],
    independent: [
      "list",
      ["$witnesses", { future: true }],
      ["$witnesses", { noInheritance: true }],
    ],
    joint: ["$witnesses", { future: true, noInheritance: true }],
  },
];

function select() {
  const yes = [{}, { future: true }, { noInheritance: true }];
  const single = [...yes, { future: false }, { noInheritance: false }];
  const both = { future: true, noInheritance: true };
  const families = [
    [{}],
    [...yes, both],
    single,
    [
      ...single,
      both,
      { future: false, noInheritance: true },
      { future: true, noInheritance: false },
      { future: false, noInheritance: false },
    ],
  ];
  const i = {
    name: "individual",
    future: false,
    noInheritance: true,
    price: 2,
  };
  const d = { name: "direct", future: true, noInheritance: true, price: 2 };
  const h = { name: "inherit", future: true, noInheritance: false, price: 2 };
  const pool = [i, d, h];
  const pair = check(selection, { pool, families, kept: [i, h] });
  equal(pair, {
    minima: [1, 1, 2, 3],
    independent: [["inherit"], ["individual"]],
    joint: [],
  });
  equal(check(selection, { pool, families, kept: pool }).joint, ["direct"]);
  equal(check(selection, { pool, families, kept: [h] }).independent, [
    ["inherit"],
    [],
  ]);
  // The uniquely joint plan is now dearer than either separate plan.
  equal(
    check(selection, { pool: [i, { ...d, price: 3 }, h], families, kept: [] })
      .minima,
    [1, 3, 2, 3]
  );
  return pair;
}

// UNIFY.L and UNIFY.R. Compare every postcondition over the four successful
// pairs. Only the test harness knows the cardinalities of the input rows.
const profiles = [
  "$map",
  "$rows",
  [
    "fn",
    ["leaves"],
    [
      "let",
      [
        "tests",
        [
          "$map",
          "$predicates",
          [
            "fn",
            ["p"],
            [
              "$observe",
              "$leaves",
              ["fn", ["w", "a"], ["$member", "$p", ["list", "$w", "$a"]]],
            ],
          ],
        ],
      ],
      ["agree", ["$all", "$tests", ["fn", ["t"], ["=", "$t.may", "$t.must"]]]],
      ["some", ["$observe", "$leaves", ["fn", ["w", "a"], true]]],
      {
        agree: "$agree",
        single: ["$and", "$agree", "$some.may"],
        preserve: [
          "$map",
          "$bits",
          [
            "fn",
            ["w"],
            [
              "get",
              ["$observe", "$leaves", ["fn", ["v", "a"], ["=", "$w", "$v"]]],
              "must",
            ],
          ],
        ],
        constant: [
          "$map",
          "$bits",
          [
            "fn",
            ["b"],
            [
              "get",
              ["$observe", "$leaves", ["fn", ["v", "a"], ["=", "$a", "$b"]]],
              "must",
            ],
          ],
        ],
      },
    ],
  ],
];

const replacements = [
  "$bind",
  "$cases",
  [
    "fn",
    ["left"],
    [
      "$map",
      "$cases",
      [
        "fn",
        ["right"],
        {
          agree: ["$and", "$left.agree", "$right.agree"],
          single: ["$and", "$left.single", "$right.single"],
          pure: [
            "$and",
            [
              "$and",
              ["get", "$left.preserve", 0],
              ["get", "$right.preserve", 1],
            ],
            [
              "$any",
              "$bits",
              [
                "fn",
                ["b"],
                [
                  "$and",
                  ["get", "$left.constant", "$b"],
                  ["get", "$right.constant", "$b"],
                ],
              ],
            ],
          ],
        },
      ],
    ],
  ],
];

function progress() {
  const bits = [0, 1];
  const pairs = bits.flatMap((w) => bits.map((a) => [w, a]));
  const masks = (xs) =>
    Array.from({ length: 2 ** xs.length }, (_, i) =>
      xs.filter((_, k) => i & (2 ** k))
    );
  const predicates = masks(pairs);
  const rows = masks([
    ...pairs.map(([world, answer]) => ({ blocked: false, world, answer })),
    { blocked: true },
  ]).slice(1);
  const cases = check(profiles, { rows, predicates, bits });
  for (const [i, row] of rows.entries()) {
    equal(
      cases[i].preserve,
      bits.map((w) => row.every((l) => l.world === w))
    );
    equal(
      cases[i].constant,
      bits.map((b) => row.every((l) => l.answer === b))
    );
    equal(cases[i].agree, row.length === 1);
  }
  const results = check(replacements, { cases, bits });
  let missed = 0,
    pure = 0,
    index = 0;
  for (const left of rows) {
    for (const right of rows) {
      const r = results[index++];
      const single = [left, right].every(
        (row) => row.length === 1 && !row[0].blocked
      );
      // Independent criterion: equality to either constant return's two rows.
      const equivalent = bits.some((a) =>
        [left, right].every(
          (row, w) =>
            row.length === 1 && row[0].answer === a && row[0].world === w
        )
      );
      equal(r.single, single);
      equal(r.pure, equivalent);
      if (r.agree !== single) {
        missed++;
      }
      if (r.pure) {
        pure++;
      }
    }
  }
  equal([results.length, missed, pure], [961, 9, 2]);
  const read = check(replacements, { cases: [cases[0], cases[7]], bits });
  equal(read[1], { agree: true, single: true, pure: false });
  const duplicate = check(profiles, {
    rows: [rows[0].concat(rows[0])],
    predicates,
    bits,
  });
  equal(duplicate, [cases[0]]);
  return {
    relations: results.length,
    agreementErrors: missed,
    correctedErrors: 0,
    pure,
  };
}

// UNIFY.F. Inspect the old bit through the postcondition only. A read
// following a silent overwrite learns only the new bit.
const history = [
  "let",
  [
    "table",
    [
      "fn",
      ["cmd", "w"],
      [
        "if",
        ["=", "$cmd", "read"],
        ["list", { reply: "$w", world: "$w" }],
        ["list", { reply: null, world: false }],
      ],
    ],
  ],
  [
    "stages",
    [
      "$map",
      "$commands",
      [
        "fn",
        ["c"],
        [
          "fn",
          ["h"],
          [
            "if",
            ["=", "$c", "finish"],
            { done: true, answer: ["get", "$h", 0] },
            { done: false, command: "$c" },
          ],
        ],
      ],
    ],
  ],
  [
    "plan",
    ["$interpret", "$table", "$stages", ["fn", ["h"], ["get", "$h", "$index"]]],
  ],
  [
    "$map",
    "$starts",
    [
      "fn",
      ["old"],
      [
        "let",
        ["leaves", ["$plan", ["list"], "$old"]],
        {
          leaves: "$leaves",
          check: [
            "$observe",
            "$leaves",
            [
              "fn",
              ["v", "a"],
              ["$and", ["=", "$v", false], ["=", "$a", "$old"]],
            ],
          ],
        },
      ],
    ],
  ],
];

function remember() {
  for (const commands of [
    ["read", "clear"],
    ["clear", "read"],
    ["read"],
    ["read", "finish", "clear"],
  ]) {
    for (const starts of [[false, true], [false], [true]]) {
      const index = commands.indexOf("read");
      const got = check(history, { commands, starts, index });
      equal(
        got,
        starts.map((old) => {
          const answer = index === 0 && old;
          const world =
            (!commands.includes("clear") || commands.includes("finish")) && old;
          const valid = !world && answer === old;
          return {
            leaves: [{ answer, world, blocked: false }],
            check: { may: valid, must: valid },
          };
        })
      );
    }
  }
}

// Inputs study. The selected branch returns rows, even for a nonliteral
// guard. Hiding a witness by projection and by forming a set differ.
const binding = [
  "let",
  ["rows", ["$map", "$members", ["fn", ["id"], { x: "$id" }]]],
  ["guard", ["if", ["$member", "$members", "u"], true, true]],
  ["lookup", ["fn", ["test"], ["if", "$test", "$rows", ["list"]]]],
  [
    "accepted",
    ["$where", "$edges", ["fn", ["e"], ["$member", "$members", "$e.y"]]],
  ],
  ["project", ["fn", ["xs"], ["$map", "$xs", ["fn", ["e"], "$e.x"]]]],
  {
    literal: ["if", true, "$rows", "$rows"],
    question: ["if", "$guard", "$rows", "$rows"],
    throughName: ["$lookup", "$guard"],
    conditional: ["$lookup", ["$member", "$members", "u"]],
    direct: ["$project", "$accepted"],
    named: ["$distinct", ["$project", "$accepted"]],
    shared: ["$project", ["$distinct", ["concat", "$accepted", "$accepted"]]],
    separate: ["$project", ["concat", "$accepted", "$accepted"]],
  },
];

function members() {
  // A named collection has the same uncertainty as the inline collection.
  // A proof of membership survives both fills, a proof of cardinality one fails.
  const observations = check(
    [
      "$map",
      ["list", "a", "b"],
      [
        "fn",
        ["h"],
        [
          "let",
          ["xs", ["$distinct", ["list", "b", "$h"]]],
          {
            known: ["$member", "$xs", "b"],
            named: ["$count", "$xs"],
            inline: ["$count", ["$distinct", ["list", "b", "$h"]]],
          },
        ],
      ],
    ],
    {}
  );
  equal(observations, [
    { known: true, named: 2, inline: 2 },
    { known: true, named: 1, inline: 1 },
  ]);
  const common = [
    "fn",
    ["worlds"],
    [
      "$any",
      "$options",
      [
        "fn",
        ["a"],
        ["$all", "$worlds", ["fn", ["w"], ["$member", "$w", "$a"]]],
      ],
    ],
  ];
  const worlds = [
    [0, 1],
    [1, 2],
    [0, 2],
  ];
  const possible = (xs) => check([common, "$xs"], { xs, options: [0, 1, 2] });
  equal(possible(worlds), false);
  for (const w of worlds) {
    equal(possible(worlds.filter((x) => x !== w)), true);
  }
  const edges = [
    { x: "u", y: "u" },
    { x: "u", y: "v" },
  ];
  for (const members of [[], ["u"], ["v"], ["u", "v"]]) {
    const rows = members.map((x) => ({ x }));
    const values = members.map(() => "u");
    equal(check(binding, { members, edges }), {
      literal: rows,
      question: rows,
      direct: values,
      named: members.length ? ["u"] : [],
      throughName: rows,
      conditional: members.includes("u") ? rows : [],
      shared: values,
      separate: [...values, ...values],
    });
  }
}

// Evidence is a data contract. These checks model named support, exact
// snapshot equality and approval by an independent authority input only.
const proof = [
  "let",
  [
    "proofs",
    [
      "$map",
      ["$where", "$basis", ["fn", ["e"], ["=", "$e.member", "$claim"]]],
      ["fn", ["e"], { claim: "$claim", basis: "$basis", source: "$e.source" }],
    ],
  ],
  ["valid", ["$member", "$proofs", "$certificate"]],
  {
    truth: ["<", 0, ["$count", "$proofs"]],
    proofs: "$proofs",
    valid: "$valid",
    permitted: ["$and", "$valid", ["$member", "$authorities", "$actor"]],
  },
];

function evidence() {
  const alice = { member: "u", source: "alice" };
  const bob = { member: "u", source: "bob" };
  const first = [alice, bob];
  const certificate = { claim: "u", basis: first, source: "alice" };
  const ask = (basis, actor, cert = certificate) =>
    check(proof, {
      basis,
      claim: "u",
      certificate: cert,
      actor,
      authorities: ["reviewer"],
    });
  const approved = ask(first, "reviewer");
  const other = { ...certificate, source: "bob" };
  equal(approved, {
    truth: true,
    proofs: [certificate, other],
    valid: true,
    permitted: true,
  });
  equal(ask(first, "worker"), { ...approved, permitted: false });
  equal(ask(first, "reviewer", other), approved);
  for (const bad of [
    { ...certificate, claim: "v" },
    { ...certificate, source: "carol" },
  ]) {
    equal(ask(first, "reviewer", bad), {
      ...approved,
      valid: false,
      permitted: false,
    });
  }
  for (const basis of [[alice], [bob], [alice, alice], []]) {
    const stale = ask(basis, "reviewer");
    const proofs = basis.map((e) => ({ claim: "u", basis, source: e.source }));
    equal(stale, {
      truth: basis.length > 0,
      proofs,
      valid: false,
      permitted: false,
    });
    if (basis.length) {
      equal(ask(basis, "reviewer", proofs[0]), {
        ...stale,
        valid: true,
        permitted: true,
      });
    }
  }
}

export function laws() {
  const selection = select();
  const correction = progress();
  remember();
  members();
  evidence();
  return {
    selection,
    correction,
    history: true,
    bindings: true,
    evidence: true,
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(laws()));
}
