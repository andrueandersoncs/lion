// One ordered question for both contexts. Each leaf is a request to the
// existing proof kernel. The host must provide the named operations.
// A child loses the enclosing claim. A wrapper forwards it to its child.
export function judgment(current, checkVacuity = true) {
  const stop = ["return", "false"];
  const yes = (e) => ["return", e];
  const when = (q, ...then) => ["if", q, ...then];
  const unclaimed = ["===", "claim", "undefined"];
  const record = ["!", ["isPlainObject", "proof"]];
  const reject = checkVacuity
    ? ["||", record, ["===", "proof.vacuous", "true"]]
    : record;
  const nonempty = [
    "&&",
    [">", "proof.length", "0"],
    ["proof.every", current ? "verifySub" : "verifyProofValue"],
  ];
  const head = [
    when(
      ["Array.isArray", "proof"],
      yes(current ? ["&&", unclaimed, nonempty] : nonempty)
    ),
    when(reject, stop),
  ];
  const has = (k) => ["in", JSON.stringify(k), "proof"];
  const kind = has("kind");
  const extra = ["satisfiable", "constraints"];
  const group = (e) => ["group", e];
  const absent = has("absent"),
    fact = has("fact");
  if (!current) {
    return [
      ...head,
      when(
        [
          "&&",
          group(["||", absent, fact]),
          group([
            "||",
            ["someKey", "kind", "proof", ...extra],
            group(["&&", absent, fact]),
          ]),
        ],
        stop
      ),
      [
        "let",
        "kindVerifier",
        [
          "?",
          [
            "&&",
            ["===", ["typeof", "proof.kind"], '"string"'],
            ["Object.hasOwn", "KINDED_PROOF_VERIFIERS", "proof.kind"],
          ],
          ["at", "KINDED_PROOF_VERIFIERS", "proof.kind"],
          "undefined",
        ],
      ],
      yes([
        "?",
        ["===", "kindVerifier", "undefined"],
        ["&&", ["!", group(kind)], ["verifyUnkindedProofRecord", "proof"]],
        ["kindVerifier", "proof"],
      ]),
    ];
  }
  const local = ["verifyProof", "proof", "claim"];
  const children = (k, check) =>
    when(
      ["===", "proof.kind", JSON.stringify(k)],
      yes(["&&", unclaimed, [check, "proof", "verifySub"]])
    );
  return [
    ...head,
    when(
      ["isWrapper", "proof"],
      when(["isSolverResult", "proof"], yes(local)),
      when(["someKey", "fact", "absent", ...extra], stop),
      yes(["verifyProofAt", "proof.proof", "claim", "db"])
    ),
    children("cases", "verifyCasesProof"),
    children("lemma", "verifyLemmaProof"),
    yes(["?", kind, local, ["verifyCurrent", "proof", "claim", "db"]]),
  ];
}
