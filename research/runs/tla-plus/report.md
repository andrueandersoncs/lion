# What Can Lion Adopt from TLA+ (TLC, Apalache, and TLAPS)?

**Run:** `tla-plus` (steps `70-tl-frame` to `72-tl-sources`)  
**Lion version probed:** `@lionlang/core` 0.21.0 / `@lionlang/cli` 0.20.0 at commit `81d6542`  
**Sources:** 7 primary and secondary TLA+ / TLC / Apalache / TLAPS sources (`lamport-hlv`, `apalache-invariants`, `tlaps-home`, `tlaps-tutorial`, `learntla-fairness`, `learntla-actions`, `learntla-symmetry`) + 6 executable Lion probes (`research/probes/tl-*.json`, saved in `research/sources/lion-probes-tl-2026-11-28.txt`).

## Executive Answer

Lion 0.21.0 can already express finite state reachability as Datalog rules, check bounded runs with `array/reductions`, and — as proved by `tl-symbolic-transition.json` and `tl-refinement.json` — prove symbolic inductive invariants and single-step stuttering refinement manually over unbounded integers with kernel-checked certificates (`proof/valid?: true`). Weighing six TLA+ ecosystem mechanisms against Lion 0.21.0 yields a clear priority order:

| Rank (in run) | Candidate | Gains | Independent Publishers | Verdict | Primary Caveat |
|---|---|---|---|---|---|
| 1 | **`fairness-and-leads-to`** — Weak fairness (`WF`), strong fairness (`SF`), & temporal liveness despite stuttering | 3 | 2 | Worth adopting | Single-threaded liveness checking overhead |
| 2 (tie) | **`action-properties`** — Two-state box action invariants (`[][A]_v`) across database commits | 2 | 2 | Worth adopting | — |
| 2 (tie) | **`stuttering-refinement`** — Stuttering-invariant module refinement (`Impl => Abstract`) | 2 | 2 | Worth adopting | — |
| 4 (tie) | **`apalache-symbolic-bmc`** — Declarative state/action/trace invariants & symbolic Init/Next/Safety orchestration | 2 | 1 | Worth adopting | Trace invariants are for bounded testing, not unbounded verification |
| 4 (tie) | **`symmetry-reduction`** — Symmetry sets (`Permutations(S)`) & quotient canonicalization | 2 | 1 | Worth adopting | Unsound when checking liveness properties |
| 4 (tie) | **`tlaps-structured-proofs`** — Hierarchical structured proof obligations & failing-branch attribution | 2 | 1 | Worth adopting | TLAPS itself lacks full temporal reasoning |

## What the Lion Probes Proved at `81d6542`

1. **Stuttering breaks liveness without fairness (`tl-fairness-liveness.json`)**: Even on a 2-state machine (`idle -> done` with a stuttering self-loop `stutter`), Lion's bounded-run check returns `false` because infinite/repeated stuttering satisfies the transition relation. Adding **weak fairness (`WF`)** and **strong fairness (`SF`)** with lasso/SCC liveness checks (`fairness-and-leads-to`) makes concurrent liveness (`P ~> Q`) expressible without artificial bounds.
2. **Unmerged database commits lack two-state action invariants (`tl-action-property.json`)**: Upserting `["epoch", "writer", 3]` after `["epoch", "writer", 5]` silently lowers the epoch to `3`. Supporting **box action invariants** (`[][epoch' >= epoch]_epoch`, comparing pre- and post-commit database views inside `invariant`) directly enforces monotonic writer epochs, non-decreasing counters, and lock handoff rules at runtime and in `proof/prove` — directly reinforcing Lion's distributed WAL & quorum consensus work!
3. **Symbolic unbounded inductive invariants ALREADY work under the hood (`tl-symbolic-transition.json`)**: Lion's `proof/prove` + `proof/valid?` proved both `Init => Inv` and `Inv /\ (Deposit \/ Withdraw \/ Stutter) => Inv'` over unbounded integers (`bal`, `epoch`, `amt`) with valid certificates (`true`). An Apalache-style declarative `spec` / `check` wrapper (`apalache-symbolic-bmc`) can orchestrate `Init`/`Next`/`ActionInv`/`TraceInv` automatically on top of Lion's existing solver.
4. **Single-step stuttering refinement ALREADY works manually (`tl-refinement.json`)**: Lion proved a concrete buffered counter refines `[Inc]_c` (`c' = c \/ c' = c + 1`) with `proof/valid?: true`. Adding first-class **stuttering-invariant refinement mappings** (`stuttering-refinement`) lets Lion verify its own distributed protocols (Prolly sync, WAL quorum consensus) against concise abstract state machines.
5. **Symmetric concurrent state spaces blow up without quotienting (`tl-symmetry-blowup.json`)**: Even a 3-node mutual-exclusion model generates **20** raw reachable states vs. **7** canonical equivalence classes modulo `S_3` (`2.86×` at `N=3`, growing as `N!`). Adding opt-in **symmetry sets** (`symmetry-reduction`) strictly for safety/invariant checking (never liveness, per TLC's soundness rule) shrinks explicit-state Datalog exploration dramatically.
6. **Multi-action inductive failures lack branch attribution (`tl-structured-obligations.json`)**: When 1 of 3 actions (`x' = x - 5`) breaks `x' >= 0`, `proof/prove` returns `{ "?x": 0, "?x2": -5 }` without naming which action branch failed or decomposing/caching sibling obligations independently (`tlaps-structured-proofs`).

## Assumptions Tested

- **Overturned (`tl-liveness-works-with-stutter`, witness `tl-p1`)**: Stuttering trivially breaks liveness without fairness conditions.
- **Overturned (`tl-action-invariants-exist`, witness `tl-p8`)**: Lion's database does not yet enforce two-state monotonic transition constraints on unmerged keyed relations.
- **Overturned (`tl-symmetry-safe-for-liveness`, witness `tl-s16`)**: Symmetry reduction cannot be used safely with temporal liveness checks.
- **Confirmed (`tl-symbolic-inductive-works`)**: Lion's `proof/prove` + `proof/valid?` already verify Apalache-style symbolic inductive invariants over unbounded integer transitions with stuttering.

## Recommended Build Sequence for Lion

1. **Two-State Action Invariants (`action-properties`)** — tiny surface addition to Lion's `invariant` (reading pre-commit vs. post-commit database snapshots, already available in `maintain.ts` / `journal.ts`!) with immediate value for database safety, monotonic epochs, and quorum WAL consensus.
2. **Weak/Strong Fairness & Leads-To Liveness (`fairness-and-leads-to`)** — SCC/Tarjan fair-lasso liveness over finite transition relations, cleanly separated from safety checking.
3. **Declarative Transition Specs, Refinement Mappings, & Structured Obligations (`stuttering-refinement`, `apalache-symbolic-bmc`, `tlaps-structured-proofs`)** — built directly atop Lion's already-proven `proof/prove` + `proof/valid?` kernel, with opt-in `symmetry-reduction` for safety-only finite exploration.
