# Design Lion from first principles and measure what genuinely gets simpler

**GREENFIELD.1 · Proposed research goal** · [Mathematical foundation](unified.md) · [Studies and counterexamples](report.md)

Design and implement the simplest executable Lion that realizes its purpose. Use the common mathematics of questions and programs to eliminate independent rules for querying, explaining, verifying and changing things. Show exactly how much simpler Lion becomes at equal capability. Require evidence for every extra primitive. If a simplification fails, preserve the smallest example that explains why.

## What Lion aims to be

Let someone ask what follows from what they know, see why an answer is justified, explore what would change it and check the consequences before acting. A program may choose using information it has actually received. A guarantee must hold in every situation compatible with that information.

Treat existing Lion as a source of demanding use cases and a comparison baseline. Derive the design from the purpose above. Reconsider every primitive, spelling, abstraction and implementation strategy. Start with JSON Lisp and in-memory execution to control for notation and deployment. If a different representation could change the conclusion, evaluate it separately. Keep the experiment isolated. Preserve production semantics, prior evidence, user work and recorded decisions.

## Start from the completed research

Work in a checkout containing `GREENFIELD.1` on `codex/lion-foundations` or a descendant with these records. The research commit is `63b6bb12c93eac2fe88585173db8f9ba42c8494d`. The experiments used the Lion implementation at `081721ec48e9253b2f1f0053904eb6c1df39e9e1`. Record the actual revision you compare. Check active work and reuse existing evidence before starting anything new.

1. Run `bun run knowledge` from the repository root. It lists `UNIFY.1` and `GREENFIELD.1` before installation. Read `AGENTS.md` and `guidelines/workflow.md`. For a new checkout run `bun install --frozen-lockfile` and `bun x turbo build --filter=@lionlang/factory --filter=@lionlang/cli`. Run `bun run knowledge --check` for the public inventory. Query the project's links and follow the findings to their reports, studies and reviews. Read `S30`, `S29.A1`, `UNIFY.scope`, `SELECT.result`, `UNIFY.composition`, `UNIFY.basis`, `UNIFY.history`, `UNIFY.logic` and `UNIFY.progress`. Record the design experiments in Lion under `GREENFIELD.1`. For current work, include the private task journal via `openProjectDatabase` as described in the workflow.
2. Read `.lion/research/behaviour/unified.md`, then `composition.md` and `selection.md` alongside it. Inspect `.lion/proofs/unified/{Core,Structure,Outcomes,Bridges,Examples,History,Logic,Progress}.lean`. The report links primary sources and replay commands. The six studies used Bun 1.4.3 and Lean 4.21.0.
3. Trace the [first-principles review](../../first-principles/analysis.md) and the [possible-states proposal](../../possible-states/design.md). Read [the observation prototype](../../observations/language.md) and run or inspect its four programs, interpreter and adapters. This earlier prototype is a competing design. Read [the capability audit](../../kernel-audit/report.md) and use [its inventory](../../kernel-audit/rows.json) as an independent coverage check. Its 1,668 entries overlap. They check coverage. Count independent primitives separately.

This read-only query lists the findings linked to the new goal in the committed project. Follow `UNIFY.1` in the same way for the earlier studies.

```bash
bun run packages/cli/src/bin.ts --read-only --database factory/project.json -e '["query",["and",["project_link",["quote","goal"],"GREENFIELD.1",["quote","research"],"?id"],["finding","?id","?title","?_","?source"],["source","?source","?path","?_","?_","?_","?_"]]]'
```

Replay the six studies with Lean 4.21.0 on PATH in a built checkout with Git history. Run the four comparison programs with Bun alone.

```bash
for study in selection/replay unified/replay unified/basis unified/history unified/logic unified/progress
do
  bun ".lion/proofs/$study.mjs" || break
done
for example in bisim engineering ontology consensus
do
  bun .lion/observations/run.mjs "$example" || break
done
```

After the build, `bun .lion/observations/check.mjs` also compares the prototype with today’s Lion on varied inputs.

The four earlier `verify.mjs` scripts under `.lion/{first-principles,possible-states,kernel-audit,observations}` check the historical revision. Keep those checks pinned. Treat their receipts as historical evidence. Verify any new claims against the revision you use.

Check the [Lion proof of the project links](../../proofs/greenfield/links.lion.json) against the current database. Compare the [recorded result](../../proofs/greenfield/evidence.log) and [input hashes](../../proofs/greenfield/transcript.jsonl). The claim for S30 must be valid and nonvacuous. The wrong request must fail, and removing the link to the correction must leave no result. This verifies the links. The six replays test the underlying research.

```bash
bun run packages/cli/src/bin.ts --read-only --database factory/project.json -e "$(cat .lion/proofs/greenfield/links.lion.json)"
```

## What the prior work established

Assume ordinary typed data, functions and well-founded recursion. A question Q(w,a) specifies which public answers a are valid in world w. An interface T(c,w,r,v) specifies which public replies r and successor worlds v are possible for command c. A program returns a value or issues a command and continues using its reply. Its correctness condition is a question about what must hold at entry.

For possibility, one successful path suffices. For guarantee, each call needs at least one outcome and all continuations must succeed. Two programs are observationally equivalent when every permitted test gives the same result. Specify the permitted tests before discarding a distinction.

Programs compose in a Kleisli category. Possibility and guarantee pull questions backward. The Grothendieck construction gives verified arrows between questions at a fixed interface. Lean proves how the required intermediate question follows from a later goal and a program. Logical quantification, evidence projection, conditional planning and safe early selection have precise derivations and assumptions. This is a sufficiency result for well-founded interactions. It does not prescribe surface syntax, a minimal evaluator, a search strategy or a semantics of unrestricted recursion.

Carry these results into executable tests.

- Existence in every world need not supply one usable witness. Separate witnesses need not satisfy a joint request. Three equal-cost deployment plans require keeping one, two or three depending on permitted follow-ups.
- A reliable read can determine an answer without being a pure function of public input. For all final-state and answer tests, pure substitution requires guaranteed state preservation and a common guaranteed answer for each public input.
- Clearing a flag and reporting its **old** value requires preserving the reading. After a silent overwrite no continuation can recover which bit was there without other information.
- A certificate justifies its claim only with a sound check on the right basis. Proof identity, multiplicity and authority can all matter independently of truth.
- Four of 87 prior forecasts failed for one reason. A blocked program makes possibility and guarantee agree by rejecting every success test. Require some success as well to establish one distinct successful result. Preserve the original counterexample and the correction.

## Research loop

Repeat until the evidence supports a defensible language design and comparison.

1. Name the design decision at stake. Follow AG.18 before choosing a question. Search outside the current framing, compare competing explanations and prioritize tests whose outcomes change the design. Follow AG.17 before proposing a hypothesis. Cite primary prior art, reconstruct its assumptions, predict its implications for Lion and isolate what remains open.
2. Record the question, alternatives, research basis, falsifiable predictions, baseline and rejection criteria in Lion before measuring. Implement the smallest discriminating experiment. Check positive, negative, mixed and vacuous cases. Retain failed predictions and minimal counterexamples.
3. After **each** result, explicitly critique the question, method and direction. Record what changed in the procedure, apply that change and reprioritize. Revisit the mathematical foundation if a counterexample warrants it. Formalize new load-bearing semantic laws in Lean and connect the executable interpretation to them. Distinguish proofs from finite tests.

## What to build and compare

- Write a small language specification and runnable reference interpreter. Show what programmers actually write. Separate semantic primitives, derived library definitions, syntax, execution strategies and host services. For each primitive, try removing it. Provide a derivation or the smallest example that loses an important capability. Mark unresolved necessity honestly.
- Begin with one end-to-end task combining incomplete knowledge, a shared witness, a hypothetical change, evidence and a conditional plan. Reuse the same definitions across these tasks. Then port the four earlier examples covering bisimulation, engineering impact, shipment splitting and consensus. Show today's Lion, the earlier proposal where applicable, and the new language side by side on identical inputs. Include one independently chosen held-out problem after the initial design is fixed.
- Freeze the required observations for each task before comparing. Check returned values, distinctions between possible and guaranteed outcomes, proof obligations, effects, failure and incomplete search where applicable. Include inputs that refute an attractive simplification. Report mismatches as intended differences, defects or unknowns with evidence. A Boolean verdict alone cannot replace a promised certificate.
- Map the independent capability inventory to primitive, derived, host responsibility, deliberately changed, unsupported or unresolved. Separate implemented, proved, tested and sketched coverage. Use gaps to challenge the design. Do not spend the study reproducing incidental evaluator quirks.

## How to decide whether Lion became simpler

Prioritize semantic fidelity and usefulness, then independent rules a programmer must learn and interactions they must reason about. Measure implementation and runtime costs separately. Compare the same supported scope on each side.

Before prototyping, define counting rules and record a baseline for independent semantic rules, special cases, surface forms, program AST size, library and adapter definitions, trusted host operations and proof obligations. Track how much machinery is shared versus specific to one example. Report raw counts and deltas by task and across the corpus. Include runtime or search costs where a simplification could be impractical. Explain how each complexity reduction was achieved, including work moved to users, libraries, solvers, host code or weaker guarantees. Do not equate fewer keywords with a simpler language.

## Finish when

Deliver the language specification, interpreter, runnable examples, derivation and coverage matrix, Lean proofs, reproducible comparisons, and a decision record explaining the results, rejected alternatives, tradeoffs and remaining uncertainties. Verify the documented replay commands from a fresh process. End with the smallest basis justified by evidence, what genuinely disappeared, what moved, what was lost, and whether Lion should adopt, revise or reject the design. A negative result is valid. Production migration is a separate decision.
