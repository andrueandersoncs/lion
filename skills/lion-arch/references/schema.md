# `lion-arch` Separated Schema Reference

`lion-arch` stores architectural facts and code anchors in two sibling canonical Lion JSON files under `.lion/`:

- **`.lion/model.json`** — pure semantic architecture (declarative `relation`, `fact`, `rule`, `invariant` forms). Formatted deterministically by `lion fmt` so git diffs show only real architectural changes.
- **`.lion/evidence.json`** — verbatim code-snippet anchors (`anchor`, `known_anchor`) verified byte-for-byte by `lion anchor check`. Kept separate so refactors that only move code lines produce zero semantic noise in `model.json`.

---

## 1. Core Model Relations (`.lion/model.json`)

| Relation | Columns | Purpose |
| --- | --- | --- |
| `node` | `(id, label, kind, presence)` | An architectural component (`service`, `store`, `queue`, `external`, `library`, `ui`, `module`, `package`) with presence (`observed`, `planned`, `removed`). |
| `group` | `(id, label, parent)` | Logical or nested boundary (`""` parent for top-level groups). |
| `member` | `(node_id, group_id)` | Assigns a node to one or more groups. Hierarchical nesting renders nested boxes in `ui/graph`. |
| `edge` | `(src, tgt, kind, presence, via)` | Directed architectural relationship (`call`, `read`, `write`, `publish`, `consume`, `import`, `via`). Set `via` to `""` for direct edges or an intermediary node id (e.g. a broker/gateway/topic) for mediated edges. |
| `forbidden_edge` | `(src_group, tgt_group, reason)` | Optional team-owned layer boundary constraint checked transitively by `assets/arch-rules.json`. |

### Strict Allowlist Words (for Zero-Server `#deflate-raw` Share Links)

- `kind`: `service`, `store`, `queue`, `external`, `library`, `ui`, `module`, `package`, `call`, `read`, `write`, `publish`, `consume`, `import`, `via`
- `presence`: `observed`, `planned`, `removed`
- `ch` (diff status): `same`, `add`, `del`, `mod`

---

## 2. Evidence Relations (`.lion/evidence.json`)

| Relation | Columns | Purpose |
| --- | --- | --- |
| `anchor` | `(subject, path, snippet)` | Verbatim byte-for-byte code excerpt proving `subject` exists in `path`. Relative paths resolve from `--root`; leading `/` resolves from `.git` root. Rejects symlinks, `..`, backslashes, case mismatches, and paths inside `--deny-dir` (`.lion`). |
| `known_anchor` | `(subject, reason)` | Explicit operational/external anchor for elements not verifiable from repo source (e.g. managed cloud service). |

---

## 3. Beyond Static Diagrams: Lion Datalog Rules (`assets/arch-rules.json`)

Because the architecture model is a live Lion Datalog database, you immediately inherit:

- **Transitive reachability (`reaches`)** — multi-hop impact analysis across services, stores, and queues.
- **Cycle detection (`in_cycle`)** — flags circular dependencies automatically across arbitrary hop lengths.
- **Intermediary expansion (`via_hop`)** — derives both direct and broker-mediated edges from `via`.
- **Forbidden-layer detection (`layer_violation`)** — flags direct or transitive violations of `forbidden_edge` rules with `why` proof trees.
- **Counterfactual evaluation (`assuming`)** — test proposed refactors in memory before writing code.
- **Two-sided Reflexion (`lion anchor check --reflexion`)** — compares modeled edges against statically extracted TypeScript / `.lion.json` import edges, reporting `convergent`, `divergent` (unmodeled code edge), and `absent` (modeled edge without static import).
