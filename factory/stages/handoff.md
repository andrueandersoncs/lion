# Handoff Stage

1. Report the verified head SHA, all passing `verify:ci` gates, measured `@lionlang/core` complexity/speed deltas (if core changed), and signed `ProofEnvelope` digest.
2. Cite every satisfied user intent ID from `factory/intent/intent-db.json`.
3. Deliver via local verified merge onto the target branch (never open PRs or trigger GitHub Actions): low-risk changes passing all gates auto-merge locally; high-risk changes require explicit human approval recorded on the verified head SHA.
