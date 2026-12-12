# Make this true

The receipt covers implementation commit `a9abcbf85` against local `main` at `e1bd11fe6`. Run `bun .lion/proofs/make-true/check.ts` from the repository root after a workspace build. Pass the local capture directory as an optional argument to verify every raw log digest. Only the small mutation and measurement captures are versioned here. The executable Lion receipt checks the outcome inventory. Its companion checks transcript hashes, the local gate list and every single-observation omission. These checks establish accounting over the recorded observations. Repeating `bun run verify` exercises the programs themselves.

## What was challenged

- The first changed-line mutation sample caught 8 of 20 faults. New tests cover malformed proposals, incorrect dispatch, missing approval and verification, exact batch boundaries and unknown fields. Rewrites also removed redundant guards. The final sample in `mutate3.log` covers 20 generated changes on the final diff. Its set differs from the first sample. It does not measure all possible mutations.
- The transition model uses shared initial, safety and transition predicates. Skipping verification violates safety at depth two. Replay after verification without approval violates safety at depth three. The tests inject both kinds of bad transition and check the normal path, its abstract projection and the initial and terminal truth sets. This concerns the modeled states. Host behavior is checked separately.
- The isolated package consumer exercises the public API under Bun and Node. The browser walkthrough covers sandbox replay, budget exhaustion, an impossible goal and a narrow viewport. No external model was invoked. No live accounts or workers were changed.

## Bounds and costs

On this machine, 11 warmed deployment probes gave median search plus internal reconstruction of 19.1 ms and independent rechecking of 14.8 ms. The serialized report was 7,440 bytes. These samples were collected alongside local checks. They are illustrative and cannot predict production latency or peak memory. The six-action no-solution case covered 1,957 prefixes with 873,171 serialized bytes. A seventh action hit the 2,048-prefix budget with an incomplete result. Search is factorial in the worst case.

The import probe used 959 runtime edges from 203 non-test core files and the induced graph on the errors and logic directories. It proposed rerouting the one dependency from errors to logic while preserving reachability in the other direction. That graph proof makes no claim that a particular source edit preserves capabilities. Typed-hole evidence covers the specified scalar candidates and examples. The caller must supply trusted programs, fresh facts and an authoritative revision.

Core source complexity and semantics were unchanged. All 25 documentation examples agreed with the comparison revision. Factory TypeScript outside tests grew by 1,060 lines including the independent checker and Studio. The application owns these semantics until they warrant a language-level commitment.
