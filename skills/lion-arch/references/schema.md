# `lion-arch` Separated Schema Reference (Canonical 5-in-1)

`lion-arch` stores architectural facts and code anchors in two sibling canonical 5-in-1 Lion JSON files under `.lion/`:

- **`.lion/model.json`** — pure semantic architecture using canonical `["rel", name, ["quote", [...]]]`, individual `["fact", rel, ...args]`, and named `["rule", id, head, ...body]` forms. Formatted deterministically by `lion fmt` so git diffs show only real architectural changes.
- **`.lion/evidence.json`** — verbatim code-snippet anchors (`["fact", "anchor", ...]`, `["fact", "known_anchor", ...]`). Kept separate via `lion fmt --separate-evidence` so refactors that only move code lines produce zero semantic noise in `model.json`.

> **Canonical 5-in-1 Syntax Rule:** Bare strings in expression position are symbols. Every string literal inside `fact`, `rule`, `query`, `why`, and `assuming` MUST be wrapped in `["quote", "..."]`. Each `fact` asserts one tuple (`["fact", rel, arg1, ...]`); do not batch multiple tuples into one `fact` form, and always give every `rule` a unique string ID (`["rule", id, head, ...body]`).

---

## 1. Core Model Relations (`.lion/model.json`)

| Relation | Declaration | Purpose |
| --- | --- | --- |
| `node` | `["rel", "node", ["quote", ["str", "str", "str", "str"]]]` | `(id, label, kind, presence)` — An architectural component (`service`, `store`, `queue`, `external`, `library`, `ui`, `module`, `package`) with presence (`observed`, `planned`, `removed`). |
| `group` | `["rel", "group", ["quote", ["str", "str", "str"]]]` | `(id, label, parent)` — Logical or nested boundary (`["quote", ""]` parent for top-level groups). |
| `member` | `["rel", "member", ["quote", ["str", "str"]]]` | `(node_id, group_id)` — Assigns a node to one or more groups. |
| `edge` | `["rel", "edge", ["quote", ["str", "str", "str", "str", "str"]]]` | `(src, tgt, kind, presence, via)` — Directed relationship (`call`, `read`, `write`, `publish`, `consume`, `import`, `via`). Set `via` to `["quote", ""]` for direct edges or an intermediary node id for mediated edges. |
| `forbidden_edge` | `["rel", "forbidden_edge", ["quote", ["str", "str", "str"]]]` | `(src_group, tgt_group, reason)` — Team-owned layer boundary constraint checked by `assets/arch-rules.json`. |

### Canonical Fact Example

```json
[
  "begin",
  ["fact", "group", ["quote", "frontend"], ["quote", "Frontend"], ["quote", ""]],
  ["fact", "group", ["quote", "storage"], ["quote", "Storage"], ["quote", ""]],
  ["fact", "node", ["quote", "web"], ["quote", "Web App"], ["quote", "ui"], ["quote", "observed"]],
  ["fact", "node", ["quote", "pg"], ["quote", "Postgres"], ["quote", "store"], ["quote", "observed"]],
  ["fact", "member", ["quote", "web"], ["quote", "frontend"]],
  ["fact", "member", ["quote", "pg"], ["quote", "storage"]],
  ["fact", "forbidden_edge", ["quote", "frontend"], ["quote", "storage"], ["quote", "UI must go through API"]]
]
```

### Strict Allowlist Words

- `kind`: `service`, `store`, `queue`, `external`, `library`, `ui`, `module`, `package`, `call`, `read`, `write`, `publish`, `consume`, `import`, `via`
- `presence`: `observed`, `planned`, `removed`
- `ch` (diff status): `same`, `add`, `del`, `mod`

---

## 2. Evidence Relations (`.lion/evidence.json`)

| Relation | Declaration | Purpose |
| --- | --- | --- |
| `anchor` | `["rel", "anchor", ["quote", ["str", "str", "str"]]]` | `(subject, path, snippet)` — Verbatim byte-for-byte code excerpt proving `subject` exists in `path`. Paths must resolve outside `.lion/` with no symlink traversal or hardcoded secrets. |
| `known_anchor` | `["rel", "known_anchor", ["quote", ["str", "str"]]]` | `(subject, reason)` — Explicit operational/external anchor for elements not verifiable from repo source (e.g. managed cloud service). |

```json
[
  "begin",
  ["rel", "anchor", ["quote", ["str", "str", "str"]]],
  ["rel", "known_anchor", ["quote", ["str", "str"]]],
  ["fact", "anchor", ["quote", "web"], ["quote", "packages/repl/src/main.ts"], ["quote", "createKernel()"]],
  ["fact", "known_anchor", ["quote", "pg"], ["quote", "Managed production database provisioned outside repo"]]
]
```

---

## 3. Derived Relations & Proof Surface (`assets/arch-rules.json`)

Because the architecture model runs inside the unified 5-in-1 `@lionlang/core` WFS Datalog+- kernel, you immediately inherit:

- **Group inheritance (`in_group`)** — transitive membership across nested `group` hierarchies.
- **Active edges (`active_edge`)** — edges whose `presence` is `"observed"` or `"planned"`.
- **Intermediary expansion (`via_hop`)** — derives broker/gateway-mediated hops `(src, via, tgt)` whenever `via != ""`.
- **Transitive reachability (`reaches`)** — multi-hop impact analysis across services, stores, and queues.
- **Cycle detection (`in_cycle`)** — flags circular dependencies automatically across arbitrary hop lengths.
- **Forbidden-layer detection (`layer_violation`)** — flags active edges crossing a `forbidden_edge` boundary, explainable via `["why", ["layer_violation", ...]]` and certifiable via `["prove", {"kind": ["quote", "wfs"], "rel": ["quote", "layer_violation"], "args": [...]}]`.
- **Counterfactual evaluation (`assuming`)** — test proposed refactors in memory (`["assuming", [[rel, ...args], ...], body]`) without mutating `.lion/model.json`.
