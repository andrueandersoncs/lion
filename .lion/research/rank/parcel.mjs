import { check } from "./check.mjs";
import { question } from "./games.mjs";
import { answer, changes } from "./observe.mjs";

// A mixed example. The two destinations are hidden states, the
// two authorizations are editable public facts. Never exchange them.
export function parcel(sensor, hold, power, tamper = false) {
  const game = {
    states: 2,
    initial: [0, 1],
    answers: [[0], [1]],
    commands: [
      [
        [0, 0, 0],
        ...(sensor === "missing" ? [] : [[1, sensor === "clear" ? 1 : 0, 1]]),
      ],
    ],
  };
  const { program, plans } = question(game);
  const approval = program.length,
    stop = approval + 1,
    permit = stop + 1,
    a = permit + 1,
    b = a + 1;
  const names = [
    "Know the route",
    ...(sensor === "clear" ? ["Return East", "Return West"] : []),
    "Release parcel",
    "Hold",
    "Authorized",
    "Permit A",
    "Permit B",
  ];
  const worlds = [0, 1, 2, 3].map((mask) => {
    const p = [
      ...program,
      [[0, -1 - stop, permit]],
      hold === "clear" ? [] : hold === "active" ? [[]] : [[-1 - stop]],
      [[a], [b]],
      mask & 1 ? [[]] : [],
      mask & 2 ? [[]] : [],
    ];
    return { p, ...answer(p) };
  });
  const { p, answers, evidence } = worlds[power];
  const options = changes(
    worlds.map((w) => w.evidence),
    [power],
    approval
  );
  const offered = structuredClone(evidence);
  if (tamper) {
    offered[0][0] = 1;
  }
  const validProof = check(p, offered);
  const status = answers[approval].sign;
  const plan = validProof && status === 1 ? plans(offered) : null;
  return {
    names,
    approval,
    stop,
    permit,
    p,
    answers,
    offered,
    validProof,
    status,
    plan,
    options,
  };
}
if (import.meta.main) {
  console.log(
    JSON.stringify(
      parcel(
        process.argv[2] ?? "clear",
        process.argv[3] ?? "clear",
        Number(process.argv[4] ?? 0),
        process.argv[5] === "tamper"
      ),
      null,
      2
    )
  );
}
