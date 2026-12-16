// One monitored router. Sensor 20 is reporting in every starting database.
// The lowest numbered reporting sensor supplies the first successful witness.
// Clearing the alert while the router is armed requires silencing *all* reports.
import { isDeepStrictEqual as same } from "node:util";
import { createSession } from "@lionlang/core";

const armed = ["armed", "router"],
  watched = ["monitored", "router"],
  alert = ["alert", "router"],
  clear = ["clear", "router"];
const alarm = (id) => ["alarm", "router", id];
const inputs = [armed, alarm(10), alarm(30)];
const query = (atom) => ["query", atom];
const quote = (value) => ["quote", value];
const answer = query(["alert", "?device"]);
const judgment = [
  "rule",
  ["alert", "?device"],
  ["armed", "?device"],
  ["alarm", "?device", "?source"],
];
const facts = {
  answer,
  evidence: ["proof/prove", alert],
  why: ["why", alert],
};
const replayView = {
  answer,
  clear: query(clear),
  monitored: query(watched),
  armed: query(armed),
  reports: query(alarm("?source")),
};
const prices = [2, 3, 5];

// Each source is executable ordinary Lion. The query and evidence clients
// omit the monitor and clear declarations that only planning requires.
export function programs(mask, costs = prices) {
  const active = inputs.filter((_, i) => mask & (1 << i));
  const common = [
    "begin",
    ["relation", "alarm", ["device", "source"]],
    ["relation", "armed", ["device"]],
    ["relation", "alert", ["device"]],
    ["fact", alarm(20), ...active],
    judgment,
  ];
  const actions = [10, 20, 30].map((id, i) => ({
    id: String(id),
    cost: costs[i],
    edit: ["retract", alarm(id)],
  }));
  const request = {
    goal: clear,
    preserve: [{ atom: watched, holds: true }],
    budget: 128,
    actions,
  };
  return {
    query: [...common, answer],
    explained: [...common, facts],
    combined: [
      ...common,
      ["relation", "monitored", ["device"]],
      ["relation", "clear", ["device"]],
      ["fact", watched],
      [
        "rule",
        ["clear", "?device"],
        ["monitored", "?device"],
        ["not", ["alert", "?device"]],
      ],
      ["define", "prior", facts.evidence],
      ["define", "request", quote(request)],
      ["define", "proposal", ["plan/make-true", "request"]],
      [
        "define",
        "before",
        {
          answer,
          evidence: "prior",
          why: facts.why,
          valid: ["proof/valid?", "prior"],
          preview: ["assuming", actions[1].edit, answer],
          restored: answer,
          proposal: "proposal",
          verified: ["plan/verify?", "request", "proposal"],
          // Synthetic in-memory replay only. No external approval or write.
          next: [
            "plan/replay",
            "request",
            "proposal",
            ["object/get", "proposal", quote("digest")],
          ],
        },
      ],
      actions[0].edit,
      {
        before: "before",
        withdraw: { answer, valid: ["proof/valid?", "prior"], why: facts.why },
      },
    ],
    replayView,
  };
}

// The full proposal and replay program are consumed by the public operations.
// Compare their price, ordered actions, acceptance and final database queries,
// leaving out the session-specific revision and digest.
export function probe(source, create = createSession) {
  const simple = create().evalSync(source.query);
  const explained = create().evalSync(source.explained);
  const { before, withdraw } = create().evalSync(source.combined);
  const { proposal, next, ...observed } = before;
  const replay = create();
  replay.evalSync(next);
  return {
    ...observed,
    agrees:
      same(simple, observed.answer) &&
      same(explained, {
        answer: observed.answer,
        evidence: observed.evidence,
        why: observed.why,
      }),
    status: proposal.status,
    price: proposal.cost,
    path: proposal.witness.steps.map((s) => s.action.id),
    replay: replay.evalSync(source.replayView),
    withdraw,
  };
}

// Independent for this domain. Inputs are bits 0, 1, 2 in order. When
// disarmed no edit is necessary. Otherwise every present sensor must be
// removed, each exactly once at positive prices. Several orders can tie.
export function inspect(row, mask, costs = prices) {
  const on = Boolean(mask & 1);
  const reports = [20, ...(mask & 2 ? [10] : []), ...(mask & 4 ? [30] : [])];
  const chosen = mask & 2 ? 10 : 20;
  const expected = on ? [{ device: "router" }] : [];
  const required = on ? reports : [];
  const why = (id) =>
    on
      ? {
          fact: alert,
          rule: judgment,
          because: [armed, alarm(id)].map((fact) => ({ fact, given: true })),
        }
      : {
          absent: alert,
          because: [
            {
              rule: judgment,
              because: [],
              but: { absent: armed, because: [] },
            },
          ],
        };
  const proof = on
    ? { proved: true, proof: why(chosen), facts: [alarm(chosen), armed] }
    : { proved: false, reason: why(chosen), assumptions: [armed] };
  return {
    answer: row.agrees && same(row.answer, expected),
    evidence:
      same(row.evidence, proof) &&
      same(row.why, why(chosen)) &&
      row.valid === on,
    hypothetical:
      same(row.preview, mask & 6 ? expected : []) &&
      same(row.restored, expected),
    withdrawal: same(row.withdraw, {
      answer: expected,
      valid: on && chosen !== 10,
      why: why(20),
    }),
    plan:
      row.verified === true &&
      row.status === "optimal" &&
      same(row.path.toSorted(), required.map(String).sort()) &&
      row.price === required.reduce((sum, id) => sum + costs[id / 10 - 1], 0),
    replay: same(row.replay, {
      answer: [],
      clear: [{}],
      monitored: [{}],
      armed: on ? [{}] : [],
      reports: on ? [] : reports.map((source) => ({ source })),
    }),
  };
}

function nodes(value) {
  if (Array.isArray(value)) {
    return 1 + value.reduce((n, x) => n + nodes(x), 0);
  }
  if (value && typeof value === "object") {
    return 1 + Object.values(value).reduce((n, x) => n + 1 + nodes(x), 0);
  }
  return 1;
}

// Compact UTF-8 JSON including every input, quoted record, key and edit.
// These count the client expressions, excluding host and generated results.
function measure(source) {
  return {
    nodes: nodes(source),
    bytes: Buffer.byteLength(JSON.stringify(source)),
  };
}

export function client(create = createSession) {
  const rows = Array.from({ length: 8 }, (_, mask) =>
    probe(programs(mask), create)
  );
  const checks = rows.map((r, mask) => inspect(r, mask));
  return {
    inputs,
    prices,
    rows,
    checks: Object.fromEntries(
      Object.keys(checks[0]).map((key) => [key, checks.every((r) => r[key])])
    ),
    sizes: Object.fromEntries(
      Object.entries(programs(7)).map(([name, source]) => [
        name,
        measure(source),
      ])
    ),
  };
}

if (import.meta.main) {
  console.log(
    JSON.stringify(process.argv.includes("--programs") ? programs(7) : client())
  );
}
