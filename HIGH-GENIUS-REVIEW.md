# High Genius Review

The question: "if you were incredibly high but also a genius, what suggestions would you make to improve this project?" Asked on 2026-12-09. Below is Claude's answer, word for word. The work it started is tracked in `history/notes/high-genius-review.json` (`bun run history plan high-genius-review`).

---

*leans back, stares at the ceiling for a long time*

Okay. So first I looked at the numbers, man:

- **1,719 commits to main in 7 days.** That's about 10 an hour, around the clock.
- **`packages/metrics` is 90k lines. `packages/core`, the actual language, is 59k.** The thing that watches the thing is bigger than the thing.
- **76 policy invariants, 612 history notes, 58 research runs, 125 blog posts.**
- AGENTS.md has **17 "Goals for Every Change,"** and one of them is a goal about which other goals to automate.

So here's what I think, and I mean it as love:

### 1. Lion built a bureaucracy and the bureaucracy is winning
Every feature needs a Lion proof, a TLA+ model, an injected-bug BMC counterexample, a Mission Control wire-up, a blog post, a friction entry, a history note and a proof of comprehensiveness. That's a tax on every change. A big enough tax means the only changes that get made are changes to the tax system. That's why metrics outgrew core. **Suggestion: put a budget on the overhead.** Pick a ratio, say tooling LOC ≤ 0.5 × core LOC, and enforce it with the policy machinery you already have. Let the machine eat itself until it fits.

### 2. Run the shrink ray on the scaffolding, not the language
You hill-climb "Power Density" P(R)/C(R) for the repo, but most of the C(R) is the climbing equipment. Run `shrink-code` on `packages/metrics` and `policy/invariants`. For each invariant, ask: has it ever caught anything? You have the history DB, so you can query that. An invariant that has never fired in 600 notes is a superstition. Delete it.

### 3. Who is the user?
"AI agents are Lion's primary user." Right now the agents are building Lion for agents building Lion. It's a closed loop with no outside pressure. **Get one external program that someone actually needs, written in Lion by someone who isn't a Lion worker.** One real user beats 125 blog posts. The examples folder has `amazon-ergo-circuit.json` and `cloud-cost-sla-optimizer.json`. Pick one, make it a real tool, and let its pain points drive the roadmap for a month.

### 4. Ten commits an hour is a smell, not a flex
With local qwen workers auto-landing onto main, the bottleneck has quietly moved from writing code to *reviewing* it, and nobody is reviewing. You just removed the manual QA gate. **Measure churn:** what fraction of last week's commits touched lines that another commit from last week also touched? If it's high, the swarm is writing and rewriting the same code and charging you for the round trips.

### 5. The comprehensiveness proofs could prove themselves vacuous
Your own memory notes list "vacuous proofs" as a Lion surprise. A proof over a universe you defined yourself, with partitions you wrote, is a tautology with a lot of extra steps. **The genius move: adversarial universes.** Have a separate agent, one that never saw the proof, build the scope universe, and only count the proof if it still holds against *that* universe.

### 6. The language itself (the actually fun part)
The real gem is underneath all of this. You have a JSON Lisp with Datalog±, `assuming`, `why`, an exact-rational solver and proofs, all in memory. Nobody else has that combination. Ideas I'd actually chase:
- **Make `why` the UI.** Every value anywhere (REPL, Mission Control, docs) is clickable and shows its derivation tree. Lion's killer feature should be the first thing anyone sees.
- **Time-travel `assuming`.** `assuming` over git history: "would this rule have held at commit X?" Your history DB is already a Lion model, so you're about 80% of the way there.
- **A Lion that writes its own invariants.** Mine candidate rules from the facts (rules that hold everywhere and have never been broken), then ask a human "is this a law or an accident?" Specification mining as a language primitive.

### 7. The mildest-sounding suggestion that would change the most
**Cut AGENTS.md from 17 goals to 3.** Something like:
1. Keep Lion a small, correct, in-memory JSON Lisp with logic.
2. Prove what matters, test the rest with properties.
3. Delete more than you add.

Everything else is a consequence of those three, or it's noise.

*…dude, what if the Conductor is just the language talking to itself?*

Anyway. If you want, I can turn #2 or #4 into a real measurement. Querying the history DB for invariants that never fired, or for last week's churn, would show whether this is genius or just the munchies.

---

## What happened next

Tracked in `history/notes/high-genius-review.json`; `bun run history plan high-genius-review` checks the built items.

| # | Suggestion | Status |
| --- | --- | --- |
| 1 | Budget the overhead | Built. `policy/invariants/tooling-file-size-ceiling.json` holds non-test lines of `packages/metrics` + `packages/history` to a shrink-only ceiling of 1.566× `packages/core` (target 0.5×). The change that added it deleted dead tooling to fit under it. |
| 2 | Shrink the scaffolding; delete invariants that never fire | Ledger built. Every `bun run policy` run now counts which invariants fired (`lion_policy_fires` in the shared project DB); `bun run policy --budget` lists those that never have. Before this, nothing recorded it, so "has it ever caught anything?" had no answer. Deletion waits for weeks of data. |
| 3 | One real external user | Open. Needs a person who is not a Lion agent. |
| 4 | Measure churn | Measured 2026-12-09: 798 non-merge commits in 7 days; the repo went from 1.56M to 4.0M lines (2,961 → 6,757 files). 62.5% of today's lines were written this week, yet 93.9% of the lines rewritten this week were this week's, so fresh code is rewritten about 9× as often as older code. |
| 5 | Adversarial proof universes | Open. |
| 6 | `why` as the UI, time-travel `assuming`, invariant mining | Open. |
| 7 | Three goals | Done. AGENTS.md has three goals. The invariants that enforced goals 4–17 still run, but they no longer check AGENTS.md's wording. |
