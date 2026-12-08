# Ergodis cheatsheet for AI agents

This guide is a concise operational reference for AI coding agents, reasoning
agents, and automated tool-use or Reinforcement Learning with Verifiable Rewards
(RLVR) loops calling Ergodis as an exact solver, front-end structure compiler,
or independent verification oracle.

## 1. When to call Ergodis (routing decision table)

Use Ergodis standalone when the problem fits one of its exact families, or sit
Ergodis **in front of general solvers** (Gurobi, HiGHS, OR-Tools CP-SAT, Z3,
Kissat) to compile structure and fail closed on the unstructured residual.

| Problem shape | Entry point | What you get back | When to hand off instead |
| :--- | :--- | :--- | :--- |
| Discrete choices under resource capacities / multi-budget grids | `ergodis schedule` or `ergodis` scheduler API | Exact assignment, aggregate loads, work counters, optimality certificates | Continuous variables or arbitrary side constraints → Gurobi / HiGHS / CP-SAT |
| Precedence DAG scheduling under shared budgets | `ergodis demo-app` (`"kind": "repair-dag"`) or `PrecedenceSurfaceKernel` | Minimum-round schedule + replayed plan across budget grids | Single tightly contended schedule with no reusable structure → CP-SAT |
| Recursive graph reachability, policy audits, min-plus rules | `ergodis-rules`, `ergodis-rel-driver`, or WASM Datalog module | Exact derived tuples + soundness-and-completeness certificate (proves omitted rows are unreachable) | Ad-hoc SQL analytics without recursion or proofs → DuckDB |
| Structured SAT / CNF parsing and algebraic checks | `ergodis-sat` (public CNF/SAT types) | Shared parsed CNF, typed refusals on unsupported shapes | General unstructured CDCL SAT (in progress) → Kissat / CryptoMiniSat / Z3 |
| Exact quantum CSS or binary linear code distance | `ergodis css-distance`, `ergodis binary-linear-distance` | Exact bounded distance, logical-operator witness, sharded ledger | — |
| Finite-field composition, coding theory, character sums | `ergodis compose`, `ergodis transfer*`, Python `Client` (`ergodis-rpc`) | Exact costs, coefficient witnesses, finite-field sums | Symbolic algebra outside finite fields → SymPy / Sage |
| Testing an agent-proposed shortcut, symmetry, or rewrite | `ergodis-verify` / `CampaignSession` / `ergodis css-automorphism` | In-memory admission proof, or a **concrete counterexample** refuting the proposal | Never trust an unchecked heuristic in an exact solve |

## 2. CLI cheatsheet (JSON stdin/stdout contract)

Every CLI subcommand reads JSON from `--input FILE` or `--input -` (standard
input) and writes structured JSON to standard output. Non-zero exit codes
indicate invalid input, budget exhaustion, or typed refusal; inspect stderr for
diagnostics.

```sh
# Build once with Rayon parallelism
cargo build --release --features parallel --bin ergodis
```

### Minimal copy-pasteable JSON inputs

**Capacitated discrete scheduling (`ergodis schedule --input -`):**

```json
{
  "capacities": [1, 1],
  "families": [
    [[1, 0], [0, 1]],
    [[1, 0], [0, 1]]
  ],
  "positive_grading": [1, 1]
}
```

In the JSON output, `"complete": true` means every demand was assigned
(`"unmatched_demands"` is empty). A partial assignment can still be optimal, for
example capacity `[1]` with two demands that each need one unit leaves one
demand unmatched at the maximum. The CLI output carries no optimality flag. To
confirm that `"repaired_count"` is the maximum, use the scheduling certificate
checkers `verify_certificate` and `verify_partition`
(see [verification.md](verification.md)).

**Precedence-DAG scheduling (`ergodis demo-app --input -`):**

```json
{
  "kind": "repair-dag",
  "capacities": [1, 1],
  "tasks": [
    { "predecessors": 0, "loads": [1, 0] },
    { "predecessors": 0, "loads": [0, 1] },
    { "predecessors": 3, "loads": [1, 1] }
  ],
  "budget": 1000
}
```

**Bundled working schemas:** Inspect `examples/data/*.json` before inventing a
JSON shape — every supported CLI schema has a tested example there (`schedule.json`,
`repair-dag.json`, `azure-repair-batch.json`, `ceph-repair.json`,
`gpu-checkpoint-recovery.json`, `qc-ldpc-search.json`, `vector-repair.json`,
`f4-scalar-separation.json`, `transfer-tower.json`).

**Common flags and contracts:**

- `--parallel --threads N` — enable Rayon workers (`compose`, `transfer-tower`, `schedule`, `css-distance`).
- Evidence / certificate output paths are **create-only**: Ergodis refuses to
  overwrite an existing evidence file. Pass a fresh path per run.
- `ergodis <subcommand> --help` is the authoritative flag reference.

## 3. Using Ergodis as an AI proposer-and-verifier loop

Ergodis enforces a strict split between **proposal** and **mathematical
authority**. This makes it safe to put an LLM or heuristic agent in the outer
loop:

1. **Propose:** The agent proposes a symmetry permutation, coordinate
   restriction, policy edit, or candidate reduction.
2. **Check:** Pass the proposal to `ergodis-verify` (or `ergodis css-automorphism`,
   `ergodis verify-hall`, or `CampaignSession::check`).
3. **Act on the verdict:**
   - **Admitted:** The reduction is proved safe for the stated source identity
     and query; run the faster exact solve.
   - **Refuted:** Ergodis returns a **concrete original-space counterexample**
     (e.g., the cheaper plan or violating path the shortcut would hide). Feed
     that counterexample back into the agent's next iteration.

For long-running native campaigns, connect an external agent or LLM wrapper as
a bounded proposer via `python/ergodis_client.py` (`ProposalRole.HEURISTIC`) or
`ergodis_command_provider.CommandProvider` over Unix sockets — see
[Python guide](../python/README.md#control-a-native-campaign) and
[CONTROL_PROTOCOL.md](../CONTROL_PROTOCOL.md).

## 4. Rust crate selection cheatsheet

| Need | Crate | Notes |
| :--- | :--- | :--- |
| Scheduling, allocation surfaces, finite fields, composition, CSS distance | `ergodis` | Enable `features = ["parallel"]` for Rayon; `large-css` above 384 qubits |
| Boolean Datalog & weighted min-plus rules | `ergodis-rules` | Emits soundness-and-completeness certificates |
| Rel source frontend & layered demand driver | `ergodis-rel-frontend`, `ergodis-rel-driver` | Bounded finite Rel evaluation with source-bound certificates |
| Shared CNF parsing & core SAT types | `ergodis-sat` | Public foundation for structured SAT pipelines |
| Independent verification (zero solver dependency) | `ergodis-verify`, `ergodis-contract` | Always call this to validate certificates or admissions |
| Browser WebAssembly workers | `wasm` (`wasm32-unknown-unknown`) | Runs the same Rust kernels and verifiers client-side |

## 5. Python client quickstart (`ergodis-rpc`)

```sh
nix run path:./nix#python -- my_agent_script.py
```

```python
from ergodis import CharacterSumQuery, Client, Polynomial

with Client() as client:
    chi = client.GF(5).quadratic_character
    batch = chi.sum_many([
        CharacterSumQuery("S", Polynomial([36, -108, 213, -246, 213, -108, 36])),
    ])
    print(batch["S"].value)
```

Use `Client.call()` for newly registered RPC methods; one persistent
`ergodis-rpc` worker stays alive across calls in the `with` block.

## 6. Critical rules and common agent pitfalls

- **Never trust a serialized receipt or hash as proof.** A JSON status field or
  saved file carries zero mathematical authority by itself; always invoke the
  matching verifier in `ergodis-verify` (or `ergodis verify-*`).
- **Always check completion / budget status.** An optimum, a feasible witness,
  and a budget-exhausted search are distinct results. Never report an
  incomplete run as proved optimal.
- **Do not confuse orbit/quotient counts with solution counts.** Symmetry and
  quotient reductions preserve existence and optimal values, not solution
  multiplicities.
- **Respect typed refusals.** When Ergodis refuses an unsupported shape or
  exceeds a presized workspace budget, do not retry blindly with the same
  parameters — either adjust the explicit budget or route the problem to a
  general solver (Gurobi, HiGHS, CP-SAT, Z3, Kissat).
- **Check exact schema files first.** Read `examples/data/*.json` and
  [verification.md](verification.md#checker-coverage) before generating inputs
  or claiming what a certificate proves.
