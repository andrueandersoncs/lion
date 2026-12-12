# Change synthesis evidence

Implementation `0a373f67a` was checked against `ab48da3e1`. From the repository root after building the workspace, run the following commands.

```sh
bun .lion/proofs/synthesis/check.ts
bun .lion/proofs/synthesis/oracle.ts
bun packages/examples/make-true.ts
bun run verify
```

The checker matches the receipt to the repository’s local verification commands and the SHA-256 digest of each observation. The Lion proof checks for missing, extra, conflicting or unsuccessful observations. The checker removes every observation in turn and injects unlisted, failing and duplicate entries. A verified receipt establishes that the recorded evidence is accounted for. It cannot establish the truth of an arbitrary log. Pass a local capture directory to the checker to rehash all raw logs. Short captures are included here.

The independent oracle enumerates every desired truth table over two fact insertions, every initially safe forbidden-state table, and the two cost orders plus ties. Across 384 cases the independently calculated answers included 93 impossible goals, 192 already satisfied and 99 requiring changes. Cutting one prefix from each complete run yielded 384 incomplete reports with no replay. This finite test complements the per-request coverage proof, the independent traversal and the approval protocol model in `packages/factory/src/lion/plan-model.json`. The protocol tests inject skipped verification and skipped approval.

The initial mutation sample detected 12 of 20 changes. The final sample detected 20 of 20, including ordinary evaluation errors being mistaken for rejected writes, removal of read-only checks, collapse of the independent inventories and weakened proof checks. It is a sample of modified lines. Clean-context review also found lost constraints on database copies, lossy number parsing and self-referential planner rules. Regression tests now cover all three.

The deployment probe measured 24.0 ms median for planning with internal reconstruction and 19.1 ms for verification over 11 local samples. Its report occupied 19,073 serialized bytes. A six-edit impossible problem visited 1,957 prefixes and used 873,171 serialized bytes. Seven edits reached 2,048 prefixes without finishing. Serialized report size excludes runtime heap use. The search remains factorial in the worst case. Relative to the previous main, core grew by 1,162 non-test lines and 285 paths through functions. The interop grid gained 16 matches and no new exceptions.

The guarantee covers the permitted edits, positive costs, complete declared input view and explicit constraints. Scoped plans exclude consumer relations. The architecture example preserves declared import reachability and does not certify arbitrary TypeScript rewrites. The program example checks only the submitted cases. Factory projects route deletions onto a copy and runs the full Factory verifier. An optimal graph repair can still be refused by that second check. Approval produces an in-memory result and cannot write the workflow, grant permissions or start a worker. The decision review used an independent local reviewer. No external model or paid worker ran.
