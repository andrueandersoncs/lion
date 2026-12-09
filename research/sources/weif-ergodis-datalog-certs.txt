# Datalog certificates and verification records

The demand-driven Datalog evaluator in `ergodis-rules` (`Demand`) returns its
least model together with a certificate. The `ergodis-datalog-module` package
exposes that evaluator through the module ABI, and the checkers in `ergodis-verify`
accept or refuse that certificate without the evaluator. This page describes
what a certificate claims, what it is bound to, and how a checker's acceptance
is recorded and later confirmed. The grounded weighted-rule certificates are
described in [finite weighted rule contracts](rule-contract.md); the general
checker boundary in [independent verification](verification.md).

## What a certificate proves

For an admitted positive Boolean program with facts `F` and rules `P`, let
`M` be the facts together with the certificate's derived tuples. Acceptance
establishes both of these obligations:

- **Support:** every tuple in `M` is derivable from `F` using `P`.
- **Whole-model closure:** every match of every rule body over `M` has its
  head in `M`.

Support gives `M ⊆ lfp(P, F)`. Inclusion of the source facts and closure give
`lfp(P, F) ⊆ M`. Together they establish equality with the positive least
model, including relations a caller does not display. A proof of one displayed
tuple alone does not establish closure or the absence of missing answers.

All four encodings below establish this same claim. The links name the checking
functions; the [checker coverage matrix](verification.md) supplies their shared
trust boundary. The table describes certificate algorithms and encodings rather
than repeating that matrix.

| Encoding and schema | Support algorithm | Whole-model closure | Source and fact binding | Transferred record replay | Refusal semantics |
|---|---|---|---|---|---|
| Derivation JSON, `finite-boolean-derivation-certificate.v1` | [`derivation::check`](../crates/verify/src/derivation.rs) follows a supplied rule and premises for every derived tuple; premises name source facts or earlier derivations. | `derivation::closed_world` joins rule bodies over the final relations and requires every head. | Re-admits wire or prepared source; checks schema, `source_id` and source fact count; inserts source facts itself. | [`replay_derivation`](../crates/verify/src/datalog_record.rs) checks again and compares a fresh record. | Binding, premise order, unification, head, duplicate, coverage or closure errors reject. |
| Ranked JSON, `finite-boolean-ranked-certificate.v1` | [`ranked::check`](../crates/verify/src/ranked.rs) searches for a matching rule with strictly lower-rank premises for each listed tuple; source facts have rank zero. | [`ranked_completeness::closed_world`](../crates/verify/src/ranked_completeness.rs) independently compiles and matches every rule over the final relations. | Re-admits either source form; checks schema, `source_id`, relation count, row shape and positive derived ranks; inserts source facts itself. | [`replay_ranked`](../crates/verify/src/datalog_record.rs) checks again and compares a fresh record. | Binding, malformed rows/ranks, duplicates, unsupported tuples or incomplete closure reject. |
| Ranked-runs JSON, `finite-boolean-ranked-runs-certificate.v1` | [`ranked::check_runs`](../crates/verify/src/ranked.rs) reads increasing positive `(rank, count)` runs in producer row order and performs lower-rank support search. | The ranked closure implementation above, reached through `finish_store`. | Re-admits either source form; validates schema, identity, relation/tuple coverage and run metadata through the [ranked contract](../crates/contract/src/ranked.rs); inserts source facts itself. | [`replay_ranked_runs`](../crates/verify/src/datalog_record.rs) checks again and compares a fresh record. | Compact structure/capacity errors, duplicates, unsupported tuples or incomplete closure reject. |
| Round-block binary, `finite-boolean-ranked-round-blocks.v1` | [`ranked::check_round_blocks`](../crates/verify/src/ranked.rs) reads packed tuples sorted within each rank, with positive rank differences and canonical gap or bitmap blocks, then performs lower-rank support search. | The same ranked `finish_store` closure check as runs. | Re-admits either source form; the [block visitor](../crates/contract/src/ranked.rs) checks schema, identity, relation ordering, canonical bytes and complete consumption; inserts source facts itself. | [`replay_round_blocks`](../crates/verify/src/datalog_record.rs) checks again and compares a fresh record. | Noncanonical, truncated, trailing or over-budget compact input, duplicates, unsupported tuples or incomplete closure reject. |

Finite complement construction and inter-layer provenance are outside all four
encodings: the admitted language is positive. An input relation is a supplied
fact set, and its certificate does not justify how an upstream caller constructed
it. Each certificate covers one admitted source, without an inter-layer chain.

The trace and ranked checkers share admission, relation stores, index probing
and support-side helpers. Their closure implementations are separate. The two
compact ranked entries check directly without expanding an original ranked JSON
certificate. Round blocks can return a different row order because they sort
within a rank; the certified tuple set and ranks agree. Existing
[compact checker tests](../crates/verify/tests/ranked_compact.rs) exercise this
agreement, refusals and record replay.

## Expected source and changed inputs

The checker's [source admission](../crates/contract/src/datalog.rs) binds the
certificate to the supplied rules, facts, domain and relation declarations.
A certificate checked against a source with a different identity is refused.
This binds evidence to the source the checker received; a consumer requiring a
particular program or input set must independently supply that source or pin
its expected identity outside the producer's bundle. A self-consistent bundle
does not authorize its own inputs.

Changed rules, facts or domains require fresh admission and a full certificate
check against the resulting source. A stored record must be replayed in full;
unchanged output tuples do not preserve its source binding. These APIs promise
no cross-run incremental certificate reuse or dependency-based invalidation.

## Explanation and mechanized guarantees

Zhao, Subotić and Scholz's
[Soufflé provenance work](https://doi.org/10.1145/3379446) uses rule and height
annotations to produce minimal-height proof-tree fragments and guided why-not
explanations (sections 3.2–3.4). Our distinction is between explaining selected
tuples and checking the complete model: an explanation alone does not discharge
the closure obligation above.

Benzaken, Contejean and Dumbrava's
[SSReflect certification](https://doi.org/10.1007/978-3-319-66107-0_12) gives
mechanized soundness, termination, completeness and model-minimality proofs
for standard and stratified Datalog. Ergodis's acceptance is an executable Rust
check within the [documented trust boundary](verification.md); those antecedent
proofs do not prove this executable. Neither comparison establishes a performance
or novelty ranking.

## Preparing a program through the module

The module's PREPARE operation accepts either a bare program under the
Datalog schema, prepared with a row bound of 4,096 per derived relation, or a
`datalog-prepare-request.v1` envelope that names the bound:

```json
{"schema": "datalog-prepare-request.v1", "max_rows": 4000, "program": {...}}
```

`max_rows` may be from 1 up to the evaluator's `MAX_ROWS` ceiling, and the
embedded program meets the same 1 MiB byte limit as a bare one. The plan sizes
every derived relation's storage from that bound before evaluation, and
WORKSPACE refuses a plan whose whole reservation exceeds the instance's 64 MiB
budget before allocating it, so a larger bound never grows memory during
evaluation. Both forms give the same source identity, so certificates and
records do not depend on which form prepared the plan.

Static index sizing is also resolved during preparation: sparse fact density
and an estimated probe count below the key-space size select compressed
buckets. Hot Access indexes retain their existing plans. Derived row capacity,
membership storage, original premise witnesses and source identity keep the
same contracts. A smaller membership bucket table was rejected because it
increased collision-chain work; it is not part of this policy.

Native parallel workers park before their first published phase, then use the
existing bounded watch between phases. This avoids an initial watch when a
prepared plan starts a pool but every step remains below the parallel
threshold. Waiting between triangle phases remains a CPU cost. This native
worker policy does not add threads to the browser WASM evaluator. Internal
one/eight-worker guards preserve exact output and work, certificate checking
and zero allocation; they do not refresh the historical timings or memory
gaps in the [Datalog comparisons](../BENCHMARKS.md#datalog-against-soufflé).

PREPARE also accepts a source in the prepared form described below, as a
binary `datalog-prepared-request.v1` request: the tag's bytes, a zero byte,
`max_rows` as a little-endian `u32`, then the canonical prepared encoding.
The module admits the encoding with `decode_prepared`, which accepts only the
canonical bytes, so each relation's tuples must be strictly ascending and rule
variables numbered by first occurrence. The encoding may be up to 8 MiB;
decoding holds several times that while it admits the source. The plan keeps
the bytes, and the module's checker and record replay re-admit them, so the
records it issues name the prepared schema and the prepared identity. The
module's row bound, workspace budget and evaluation are the same for both
forms.

The browser pages that use the module send this form. Their worker writes
the encoding from each relation's facts held as one integer column, which
avoids the JSON serialization, parsing and per-fact name resolution of wire
admission; the pages keep their facts in the canonical order, so certificate
premises index the same fact list either way.

## Two languages, two source forms

The rule format carries two languages under one wire format, told apart by the
program's `schema` field:

| Schema | Language | Admitted by |
|---|---|---|
| `finite-min-plus-rules.v1` | grounded rules over the min-plus or Boolean carrier | grounding (`rule_contract::ground`) and the grounded evaluator and checkers |
| `finite-boolean-datalog-rules.v1` | positive Boolean Datalog: domain cardinality up to `u32::MAX` at arity one or two, 2,642,245 at arity three, and 65,536 at arity four; bodies of up to four atoms | Datalog admission (`datalog::admit`), `Demand::builder(...).build()`, and the Datalog checkers' wire entries |

Each door accepts exactly its own schema. Every other value, including another
version of either schema, is refused with `Error::Schema` by both, and neither
falls back to the other. A producer that wants the same rules evaluated both
ways writes the program twice, once under each schema.

A Datalog source reaches a checker in one of two forms.

- **Wire**: a `Program` under the Datalog schema. The checker re-admits the
  program itself.
- **Prepared**: the canonical binary encoding of a prepared source
  (`datalog::encode_prepared`, or `Demand::prepared_encoding` for a plan built
  with `Demand::prepared_builder(...).build()`). The checker decodes and re-admits the bytes
  itself (`datalog::decode_prepared`), and `Demand::encoded_builder` builds a
  plan from the same bytes.

Both forms admit the same language under the same budgets.

They differ in what admission costs. Wire admission resolves each fact's
relation by name, deduplicates facts in program order and hashes the canonical
JSON of the whole program, which spells out every fact's relation name and
fields; the caller also holds an owned record per fact, and a plan built from
the wire form keeps the program for its checker. Prepared admission takes each
relation's tuples as one flat integer slice, sorts and deduplicates them, and
hashes a binary encoding of one word per tuple value. A caller that already
holds facts as integer columns, such as a bulk loader or a compiler back end,
should hand them over in the prepared form: on large fact sets it admits
several times faster and holds a fraction of the memory. The wire form remains
the interchange format for JSON callers, and its identity is unchanged.

When a wire program lists only present, distinct facts, relation by relation in
declaration order and ascending tuple order, its fact numbering is the one
prepared admission assigns, so the two forms' certificates for that source
differ only in the source identity.

## Three identities

| Identity | What it identifies | Definition |
|---|---|---|
| Source identity | one source program | wire: `SHA-256("finite-boolean-datalog-rules.v1" ‖ 0x00 ‖ canonical JSON)`; prepared: `SHA-256("finite-boolean-prepared-rules.v1" ‖ 0x00 ‖ encoding)` |
| Contract identity | the formats, schemas, identity definitions and admission code a check ran | `ergodis_contract::implementation_identity()`, a digest of the contract package's sources |
| Checker identity | the checking code | `ergodis_verify::implementation_identity()`, a digest of the verifier package's sources |

The source identity is what a certificate binds to. The tags differ, so a wire
program and a prepared source never share an identity, nor do the grounded and
Datalog forms of the same rules. The contract and checker identities describe
source code, not a compiler or a build environment; they change whenever
their package's source changes.

## Provenance lives in the verification record

A certificate names no contract and no checker. Any such field would be
written by the producer, and a field the producer writes proves nothing about
what checked the certificate, or whether anything did. Which code checked a
certificate is recorded instead by the checker itself, in a
`datalog_record::VerificationRecord` that it issues only after a successful
check:

| Field | Meaning |
|---|---|
| `schema` | `finite-boolean-datalog-verification.v1` |
| `source_schema` | the door the source was re-admitted through: the Datalog wire schema or the prepared schema |
| `source_id` | the source identity the checker's own admission computed |
| `certificate_schema` | the certificate encoding schema |
| `certificate` | `SHA-256(certificate_schema ‖ 0x00 ‖ canonical JSON)` for JSON certificates, or `SHA-256(certificate_schema ‖ 0x00 ‖ canonical binary bytes)` for round blocks |
| `contract` | the contract identity of the build that checked |
| `checker` | the checker identity of the build that checked |

The derivation and original ranked checkers take a `datalog_record::Source`
(`Wire(&program)` or `Prepared(&bytes)`) through `check` and `check_bounded`.
The compact ranked entries are `ranked::check_runs` and
`ranked::check_round_blocks`, with corresponding `_bounded`, `_recorded`, and
`_admitted` variants. They re-admit either source form and return the
established relations. A recorded entry takes an explicit direct-addressing
budget and returns `Verified`; a refused certificate yields a rejection and no
record. The `_admitted` entries take the caller's already-admitted source and
issue no record, since a record from them would attest a re-admission that did
not happen. The compact checker limits the tuple-row and rank arrays to 1 GiB
before creating its relation store; that limit does not cover indexes or total
process memory.

## What a stored record is and is not

A serialized `VerificationRecord` is plain data: a receipt that names the
build that vouched for a certificate. It is not a capability and does not by
itself prove that any check happened. The result of a check, `Verified`,
carries the record and the relations; it has no public constructor and cannot
be deserialized, so holding one means this process checked.

A stored record is confirmed only by replay. `replay_derivation`,
`replay_ranked`, `replay_ranked_runs`, and `replay_round_blocks` check the
certificate against the source again, issue a fresh record, and require it to
equal the stored one, reporting the first field that differs. A record of
another schema version is refused before any checking. A record issued by a
different build names different `contract` or `checker`
identities and does not replay. Check the certificate again to obtain a record
of the current build, and keep the old record as history rather than rewriting
it.

## Storing records

Whether and where records are stored is the caller's choice; the checker
writes nothing. Typical placements are beside the encoded source and its
certificates in an on-disk result, in a tool's output next to the result it
vouches for, and in an evidence bundle that pairs a result with the run that
produced it. Wherever a record is kept, a reader who needs assurance replays
it, because a stored record can be edited or copied like any other file.

## Worked example

```rust
use ergodis_rules::Demand;
use ergodis_verify::datalog_record::{self, Source};
use ergodis_verify::{derivation, DIRECT_LIMIT};

// Producer: evaluate a program under the Datalog schema and emit a certificate.
let plan = Demand::builder(program.clone()).build()?;
let mut workspace = plan.workspace()?;
plan.evaluate_into(&mut workspace)?;
let certificate = plan.certificate(&workspace)?;

// Checker: re-admit the program, check the certificate, and receive the
// relations with a record of the check.
let verified = derivation::check_recorded(Source::Wire(&program), &certificate, DIRECT_LIMIT)?;
let stored: Vec<u8> = serde_json::to_vec(verified.record())?;

// Later, possibly in another process: decode the stored record and replay it
// against the same source and certificate.
let record = datalog_record::decode_verification_record(&stored)?;
let replayed =
    datalog_record::replay_derivation(Source::Wire(&program), &certificate, &record, DIRECT_LIMIT)?;
assert_eq!(replayed.relations(), verified.relations());
```

A plan built from a prepared source is checked the same way with
`Source::Prepared(&plan.prepared_encoding()?)`, and a ranked certificate with
`ranked::check_recorded` and `datalog_record::replay_ranked`.

For the compact ranked formats, call `plan.ranked_runs_certificate(&workspace)`
and pass the result to `ranked::check_runs_recorded`, or call
`plan.ranked_round_blocks(&workspace)` and pass those bytes to
`ranked::check_round_blocks_recorded`. The matching replay entries are
`datalog_record::replay_ranked_runs` and
`datalog_record::replay_round_blocks`. These producer calls run after
evaluation; the ordinary evaluator and its visible relation output are
unchanged when neither format is requested.

## Live checked deletion repair

The provider's `checked-repair` readout (selector 10) takes a prepared plan
and a `Policy` object: the access relation index, forbidden tuples and required
tuples. These are caller-supplied immutable obligations. It calls
`repair::produce`, then `repair::check` against that same original source and
policy before returning `datalog-checked-repair.v1`. The result names the
source, total original fact count, selected original fact IDs, unit deletion
cost, required tuple count and number of refuted lower budgets. Any production
or checking failure refuses the readout. It supports the existing bounded
four-candidate, two-clause reduction only.

This is a live check result, not a transferable certificate or a replayable
verification record. The access page pins the source and obligation identities
independently and displays an optimum only after the full check succeeds.
On its frozen organisation, deleting facts 64,336 and 66,080 has minimum
cost two over all 66,094 original facts, keeps every required access tuple and
removes every forbidden tuple. The claim assumes unit deletion costs and fixed
rules and obligations; it does not optimize collateral loss or cover another
organisation.
