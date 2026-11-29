# What Can Lion Adopt from NVIDIA Auto Ontology?

**Source inspected:** [`NVIDIA/auto-ontology`](https://github.com/NVIDIA/auto-ontology) at commit `6725131` (2026-11-29), #1 on the BEAVER and BIRD-Interact text-to-SQL benchmarks and 0.856 on BEAM conversation memory.
**Lion baseline:** `@lionlang/core@0.22.0` / `@lionlang/cli@0.21.0` at commit `2054dda`.
**Model steps:** `steps/74-ao-frame.json`, `steps/75-ao-lion.json`, `steps/76-ao-sources.json`; **Probes:** `probes/ao-*.json` (`sources/lion-probes-ao-2026-11-29.txt`).

---

## Executive Verdict

`NVIDIA/auto-ontology` is a Python semantic layer + ReAct agent harness built around Postgres/pgvector. While its Postgres/LLM ingestion stack does not belong inside Lion's zero-I/O core, its **deterministic query guardrails** and **governed ontology metadata layer** target the exact failure modes LLM agents hit when querying multi-relation Lion databases over MCP and CLI.

| Candidate | Verdict | Stage | Gains | Why |
|---|---|---:|---:|---|
| **`join-fanout-lint`** | **worth adopting** | **1** | **3** | Lion silently returns `500` instead of `200` when summing `supplier.rate` joined with 5 repeating `shipment` rows (`ao-join-fanout.json`), and `lion check` emits `[]`. Lion already has declared `key` columns and live fact tables to detect join fanout statically with zero LLMs. |
| **`ontology-semantic-layer`** | **worth adopting** | **1** | **3** | Lion rejects `description`, `synonyms`, and `certified` on `relation` (`ao-relation-metadata.json`). Adding optional ontology metadata + curated semantic search + `check_answerable` pre-flight coverage + visibility guardrails directly upgrades `lion_inspect` and MCP. |
| **`empty-result-probe`** | **worth adopting** | **1** | **2** | Case (`"OPEN"` vs `"open"`) and type (`"1"` vs `1`) mismatches return `[]` and bare `{ absent }` in Lion (`ao-empty-filter.json`). Single-filter probing over Lion's in-memory database costs microseconds and gives self-correcting stored-value hints. |
| **`schema-fk-discovery`** | **worth adopting** | **1** | **2** | Lion has no declared foreign keys (`references`), no data-confirmed value-containment FK inference, and no `find_join_path(relA, relB)` routing for multi-relation agent queries. |
| **`ossie-model-interchange`** | **worth adopting in part** *(builds on `ontology-semantic-layer`)* | **2** | **1** | Portable Apache Ossie YAML import/export (`semantic_model.yaml`, `ontology.yaml`, `mapping.yaml`) in `@lionlang/cli`, once Lion holds ontology metadata. |
| **`conversation-revision-graph`** | **Lion does this already** | — | 0 | `ao-conversation-derive.json` proves Lion already expresses `derive.py`'s chained `supersedes` (preserving `3000 -> 4800 -> 3000` round-trips), same-turn `contradicts`, unrealized `target`/`proposed` exclusion, and exact `time/diff` event ordering in pure Datalog rules. |

---

## Key Empirical Findings from Lion Probes (`2054dda`)

1. **Silent aggregate join fanout (`ao-join-fanout.json`, overturns `ao-no-silent-fanout`)**
   - With `supplier(id, rate)` keyed on `id` (`s1=100, s2=100`) and `shipment(sid, supplier_id, qty)` keyed on `sid` (5 rows), `["rule", ["fanned_rate_sum", ["aggregate/sum", "?r"]], ["supplier", "?id", "?r"], ["shipment", "?sid", "?id", "?_"]]` silently yields **`500`** instead of **`200`**, and `lion check` prints **`[]`**.
   - Auto Ontology's `fanout.py` catches this exact shape deterministically from declared single-column keys and profiled `distinct_ratio < 1.0`, returning an actionable suggestion to pre-aggregate the detail relation before joining (refusing once per query so intentional detail-level sums can re-submit).

2. **Silent empty-result filter mismatches (`ao-empty-filter.json`, overturns `ao-empty-filter-gives-hints`)**
   - Querying `["order_row", "?id", "OPEN", "?_"]` against `"open"` or `["order_row", "?id", "?_", "1"]` against integer `1` returns `[]`, and `why` returns only `{"absent": [...], "because": []}`.
   - Auto Ontology's `empty_result.py` holds back a 0-row filtered answer once, runs each single-table literal predicate alone, and reports case-insensitive matches, type mismatches, or sample/range stored values.

3. **No relation-level ontology metadata or FK declarations (`ao-relation-metadata.json`, overturns `ao-relation-accepts-metadata`)**
   - Passing `description`, `synonyms`, or `references` to `relation` fails with: `Unknown relation option "description". Relation options are "key", "schema", "merge".`
   - Auto Ontology's semantic layer stores terms (descriptions, synonyms, certification), verified foreign keys (`semantic_fk.py` — confirmed by value containment and live join, skipping short `1..16` domains to avoid accidental collisions), shortest join paths (`find_join_path`), and exposes a curated MCP surface (`9` semantic tools instead of `87` raw OpenAPI endpoints) plus `check_answerable` pre-flight coverage.

4. **Where Lion already matches or beats Auto Ontology (`ao-conversation-derive.json`, `ao-provenance-why.json`)**
   - **Conversation revision & event ordering (`confirmed: ao-conversation-derive-already-works`)**: Auto Ontology found LLMs scored only `0.193` on event ordering (vs `0.788` published) and moved `supersedes` (chained runs handling `3000 -> 4800 -> 3000`), same-turn `contradicts`, `target`/`proposed` exclusion, and exact date ordering into deterministic code (`derive.py`), helping reach `0.856` on BEAM. Lion expresses all four natively in 25 lines of Datalog rules + `time/diff`.
   - **Derivation provenance**: Auto Ontology's `provenance.py` explicitly notes its SQL AST `reference` stage `"is still a heuristic, not proof the model followed the definition"`. Lion's `why` + `proof/facts` + `proof/valid?` already produce exact, kernel-verified derivation proofs (`ao-provenance-why.json`), leaving only an optional lint/audit for inline queries that bypass a certified metric relation.

---

## Caveats Documented by NVIDIA Auto Ontology

- **Intentional detail-level aggregation (`fanout.py`)**: A static fanout warning can fire when the user genuinely wants one parent value per detail row; Lion should emit it as a lint/advisory (or once-per-query MCP nudge) rather than a hard runtime error.
- **Short-domain FK collisions (`semantic_fk.py`)**: Value containment alone produces false FKs on dense small integers (`1..16`, boolean flags, small enum codes); inferred FKs must skip tiny domains and require a live join check.
- **Ossie single-table projection (`model_interchange/service.py`)**: Apache Ossie datasets back a single table, so exporting multi-table terms drops attributes on secondary tables.
- **SQL AST provenance limits (`provenance.py`)**: Checking whether a generated query matches a saved definition via AST/filters is heuristic; Lion should rely on its native `why` derivation trees and `ProofEnvelope` hashes rather than re-creating SQL AST heuristics.

---

## Recommended Implementation Order for Lion

1. **`join-fanout-lint` (Core `analysis/lint.ts` + MCP `lion_check`)** — Highest value-to-complexity ratio: pure deterministic lint using Lion's existing `key` declarations + optional `LogicDatabase` uniqueness ratios; zero schema changes, catches silent 2.5×–10× aggregation bugs immediately.
2. **`empty-result-probe` (CLI/MCP `lion_eval` diagnostics + optional `why` helper)** — Microsecond in-memory single-atom literal probing on 0-row queries surfacing exact case-insensitive, type-mismatch, and sample/range hints.
3. **`ontology-semantic-layer` + `schema-fk-discovery` (Core `relation` metadata `{ description, synonyms, references, certified }` + `joinPath` + MCP `lion_search` & `lion_answerable`)** — Unifies business semantics, declared/data-confirmed foreign keys, shortest join routes (reusing `graph/shortestPath`), and pre-flight answerability coverage right inside Lion's in-memory DB and MCP server.
4. **`ossie-model-interchange` (CLI `lion export --format ossie` / `lion import --format ossie`)** — Stage 2 once Lion relations carry ontology metadata.
