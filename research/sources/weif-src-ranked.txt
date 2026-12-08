//! A support-searching check of a ranked-relation certificate.
//!
//! The certificate record and its refusals are `ergodis_contract::ranked`. The
//! producer states only a rank per derived tuple (facts have rank zero), and
//! the checker finds the justification itself: for a tuple of rank `r` it
//! enumerates, through join indexes, the body matches of every rule with that
//! head, and accepts the first
//! whose premises all have rank below `r`. Well-founded ranks plus local
//! fixedness is the `WeightedRules.Support` argument once more; the search
//! replaces the trace.
//!
//! The ranked checker searches for support, while the derivation checker
//! follows the certificate's supplied trace. They share source admission,
//! relation stores, index probing, and support-side unification, head matching,
//! and bound-mask helpers. Its completeness pass independently compiles and
//! matches rule bodies in source order.
//!
//! The search per tuple is bounded by the join degree: for a binary body the
//! checker probes both atom orders' index buckets and walks the smaller one.
//! Checking cost is therefore one derivation-like pass plus the closed-world
//! pass.
//!
//! The stores are the direct-addressed ones of `datalog_store`: a membership
//! array per relation mapping a packed tuple key to its row, a rank column
//! indexed by row, and CSR join indexes built by counting sort. A premise's
//! rank is therefore read from the row a probe already returned, and no tuple
//! is ever packed twice.

use crate::datalog_record::{self, Source, Verified};
use crate::datalog_store::{checker_direct_limit, JoinIndexes, RelationStore, Rows, DIRECT_LIMIT};
use crate::derivation::{self, head_matches, unify, Relations};
use crate::ranked_completeness;
use ergodis_contract::datalog::{self, Admitted, AtomRef};
use ergodis_contract::derivation::MAX_CERTIFICATE_BYTES;
use ergodis_contract::ranked::{
    self as ranked_contract, RankedCertificate, RankedCompactError, RankedRunsCertificate,
    Rejection, VisitError, RANKED_ROUND_BLOCKS_SCHEMA, RANKED_RUNS_SCHEMA, RANKED_SCHEMA,
};

/// The relations a ranked certificate lists, with the rank of every row.
struct Store {
    relations: RelationStore,
    indexes: JoinIndexes,
    /// The rank of each row, parallel to the store's rows; facts are rank
    /// zero. A premise's rank is read by row, never by packing its tuple.
    ranks: Vec<Vec<u32>>,
}

impl Store {
    fn rank(&self, relation: u32, row: u32) -> u32 {
        self.ranks[relation as usize][row as usize]
    }

    fn probe(&self, atom: &AtomRef, mask: u8, bindings: &[u32]) -> Rows<'_> {
        self.indexes.probe(&self.relations, atom, mask, bindings)
    }
}

/// The variables the head of `rule` binds, as the unbound-sentinel marker array
/// the masks are read against.
fn head_bound(rule: &datalog::AdmittedRule) -> [u32; datalog::MAX_VARIABLES] {
    let mut bound = [u32::MAX; datalog::MAX_VARIABLES];
    derivation::mark_bound(&rule.head, &mut bound);
    bound
}

/// The visit order the search uses once it has chosen `first` as the atom to
/// scan: that atom, then the rest in body order.
fn visit_order(body: usize, first: usize) -> ([usize; datalog::MAX_BODY], usize) {
    let mut order = [0usize; datalog::MAX_BODY];
    order[0] = first;
    let mut count = 1usize;
    for position in 0..body {
        if position != first {
            order[count] = position;
            count += 1;
        }
    }
    (order, count)
}

/// The column masks every search step can need, so indexes are built once
/// before the search: for each rule, each atom under the head bindings — which
/// is what the choice of the atom to scan probes — and then, for each such
/// choice, the remaining atoms in body order under everything bound before
/// them.
fn needed_indexes(admitted: &Admitted) -> Vec<(u32, u8)> {
    let mut needed = Vec::new();
    for rule in admitted.rules() {
        let body = rule.body.len();
        let start = head_bound(rule);
        for atom in &rule.body {
            needed.push((atom.relation, derivation::fixed_mask(atom, &start)));
        }
        for first in 0..body {
            let (order, count) = visit_order(body, first);
            let mut bound = start;
            for &position in &order[..count] {
                let atom = &rule.body[position];
                needed.push((atom.relation, derivation::fixed_mask(atom, &bound)));
                derivation::mark_bound(atom, &mut bound);
            }
        }
    }
    needed
}

/// Whether some body match of `rule` derives `tuple` from premises of rank
/// below `rank`.
///
/// The atom scanned first is the one with the smallest candidate set under the
/// head bindings, and the rest follow in body order. For a body of two atoms
/// that is exactly the shipped choice — walk the smaller of the two orders'
/// candidate sets — and for a body of one it is that atom; the general form
/// reproduces both rather than special-casing them. A body of three or four
/// atoms descends on an explicit, presized frame stack of at most
/// `MAX_BODY - 1` levels.
fn justified(store: &Store, rule: &datalog::AdmittedRule, tuple: &[u32], rank: u32) -> bool {
    let mut head_bindings = [u32::MAX; datalog::MAX_VARIABLES];
    if !unify(&rule.head.slots, tuple, &mut head_bindings) {
        return false;
    }
    let body = rule.body.len();
    let mut first = 0usize;
    let mut smallest = usize::MAX;
    for (position, atom) in rule.body.iter().enumerate() {
        let mask = derivation::fixed_mask(atom, &head_bindings);
        let len = store.probe(atom, mask, &head_bindings).len();
        if len < smallest {
            smallest = len;
            first = position;
        }
    }
    let (order, _) = visit_order(body, first);
    // The mask of each atom in the visit order, under everything bound before
    // it. The head bindings are known, so these are the same masks
    // `needed_indexes` built and a probe can never meet an unbuilt index.
    let mut masks = [0u8; datalog::MAX_BODY];
    let mut bound = head_bound(rule);
    for (&position, mask) in order[..body].iter().zip(masks.iter_mut()) {
        let atom = &rule.body[position];
        *mask = derivation::fixed_mask(atom, &bound);
        derivation::mark_bound(atom, &mut bound);
    }
    let mut frame = [[u32::MAX; datalog::MAX_VARIABLES]; datalog::MAX_BODY];
    let mut rows = [Rows::One(None); datalog::MAX_BODY];
    let mut cursor = [0usize; datalog::MAX_BODY];
    frame[0] = head_bindings;
    rows[0] = store.probe(&rule.body[order[0]], masks[0], &head_bindings);
    cursor[0] = 0;
    let mut level = 0usize;
    loop {
        let Some(row) = rows[level].at(cursor[level]) else {
            if level == 0 {
                return false;
            }
            level -= 1;
            continue;
        };
        cursor[level] += 1;
        let atom = &rule.body[order[level]];
        let mut bindings = frame[level];
        if !unify(
            &atom.slots,
            store.relations.tuple(atom.relation, row),
            &mut bindings,
        ) {
            continue;
        }
        if store.rank(atom.relation, row) >= rank {
            continue;
        }
        if level + 1 == body {
            if head_matches(&rule.head.slots, &bindings, tuple) {
                return true;
            }
            continue;
        }
        level += 1;
        frame[level] = bindings;
        rows[level] = store.probe(&rule.body[order[level]], masks[level], &bindings);
        cursor[level] = 0;
    }
}

/// Check a ranked certificate against a wire program or canonical prepared
/// encoding and return the final relations it establishes. This checker
/// re-admits the producer's source; the certificate's identity must be the
/// source's own. Support search shares
/// the trace checker's unification, head matching, and bound-mask helpers;
/// completeness has a separate implementation over the shared store.
pub fn check(source: Source<'_>, certificate: &RankedCertificate) -> Result<Relations, Rejection> {
    check_bounded(source, certificate, DIRECT_LIMIT)
}

/// `check` with an explicit direct-addressing budget, in array entries per
/// relation and per join index. A relation whose tuple universe or an index
/// whose key space exceeds it is held in the sorted representation instead;
/// the verdict and the returned relations are the same either way.
pub fn check_bounded(
    source: Source<'_>,
    certificate: &RankedCertificate,
    direct_limit: u64,
) -> Result<Relations, Rejection> {
    let admitted = source.admit()?;
    check_admitted_bounded(&admitted, certificate, direct_limit)
}

/// Check either source form and issue a verification record on success. The
/// source is admitted here, so the record's source identity is this checker's own;
/// a rejection issues no record.
pub fn check_recorded(
    source: Source<'_>,
    certificate: &RankedCertificate,
    direct_limit: u64,
) -> Result<Verified, Rejection> {
    let admitted = source.admit()?;
    let relations = check_admitted_bounded(&admitted, certificate, direct_limit)?;
    Ok(Verified::issue(
        &source,
        admitted.source_id(),
        RANKED_SCHEMA,
        datalog_record::ranked_digest(certificate),
        relations,
    ))
}

/// `check` against a source already admitted: the in-process fast path for a
/// producer checking its own certificate against its own admitted form. The
/// search is the same; the two `Source` forms are this
/// with an admission in front, and a party that did not produce the source
/// checks through one of them. It issues no verification record, because it
/// admits nothing.
pub fn check_admitted(
    admitted: &Admitted,
    certificate: &RankedCertificate,
) -> Result<Relations, Rejection> {
    check_admitted_bounded(admitted, certificate, DIRECT_LIMIT)
}

pub fn check_admitted_bounded(
    admitted: &Admitted,
    certificate: &RankedCertificate,
    direct_limit: u64,
) -> Result<Relations, Rejection> {
    let direct_limit = checker_direct_limit(admitted, direct_limit);
    if certificate.schema != RANKED_SCHEMA
        || certificate.source_id != admitted.source_id()
        || certificate.relations.len() != admitted.relations().len()
    {
        return Err(Rejection::Binding);
    }
    let relation_count = admitted.relations().len();
    // The keys each relation can hold, which the sorted fallback needs before
    // the first insert: the present facts and every listed tuple.
    let mut candidates = vec![Vec::new(); relation_count];
    for (r, relation) in admitted.relations().iter().enumerate() {
        if relation.universe <= direct_limit {
            continue;
        }
        let arity = usize::from(relation.arity);
        let listed = &certificate.relations[r].tuples;
        for fact in admitted.facts().iter().filter(|f| f.relation as usize == r) {
            candidates[r].push(admitted.pack(admitted.tuple(fact)));
        }
        if listed.len().is_multiple_of(arity) && listed.iter().all(|&v| v < admitted.domain()) {
            candidates[r].extend(listed.chunks(arity).map(|tuple| admitted.pack(tuple)));
        }
    }
    let mut store = Store {
        relations: RelationStore::new(admitted, &mut candidates, direct_limit),
        indexes: JoinIndexes::new(relation_count, direct_limit),
        ranks: vec![Vec::new(); relation_count],
    };
    let mut expected = vec![0usize; relation_count];
    for fact in admitted.facts() {
        expected[fact.relation as usize] += 1;
    }
    for (r, relation) in admitted.relations().iter().enumerate() {
        expected[r] += certificate.relations[r].tuples.len() / usize::from(relation.arity);
        store.relations.reserve(r as u32, expected[r]);
        store.ranks[r].reserve(expected[r]);
    }
    for fact in admitted.facts() {
        if store.relations.insert(fact.relation, admitted.tuple(fact)) {
            store.ranks[fact.relation as usize].push(0);
        }
    }
    // Admit every listed tuple before any search, since a justification may
    // use a tuple listed later in the same relation or in another one.
    for (r, listed) in certificate.relations.iter().enumerate() {
        let relation = r as u32;
        let arity = store.relations.arity(relation);
        let count = listed.tuples.len() / arity;
        if listed.tuples.len() % arity != 0
            || listed.ranks.len() != count
            || listed.tuples.iter().any(|&v| v >= admitted.domain())
            || listed.ranks.contains(&0)
        {
            return Err(Rejection::Coverage(relation));
        }
        if count > 0 && admitted.relations()[r].input {
            return Err(Rejection::Duplicate(relation, 0));
        }
        for (i, tuple) in listed.tuples.chunks(arity).enumerate() {
            if !store.relations.insert(relation, tuple) {
                return Err(Rejection::Duplicate(relation, i as u32));
            }
            store.ranks[r].push(listed.ranks[i]);
        }
    }
    for (relation, mask) in needed_indexes(admitted) {
        store.indexes.build(&store.relations, relation, mask);
    }
    let rules_by_head: Vec<Vec<usize>> = (0..relation_count)
        .map(|r| {
            admitted
                .rules()
                .iter()
                .enumerate()
                .filter(|(_, rule)| rule.head.relation as usize == r)
                .map(|(i, _)| i)
                .collect()
        })
        .collect();
    for (r, listed) in certificate.relations.iter().enumerate() {
        let arity = store.relations.arity(r as u32);
        for (i, tuple) in listed.tuples.chunks(arity).enumerate() {
            let rank = listed.ranks[i];
            if !rules_by_head[r]
                .iter()
                .any(|&rule| justified(&store, &admitted.rules()[rule], tuple, rank))
            {
                return Err(Rejection::Unjustified(r as u32, i as u32));
            }
        }
    }
    let Store {
        relations,
        mut indexes,
        ..
    } = store;
    ranked_completeness::closed_world(admitted, &relations, &mut indexes)
        .map_err(Rejection::Incomplete)?;
    Ok(relations.into_rows())
}

/// Check a ranked-runs certificate against a wire program or prepared source.
pub fn check_runs(
    source: Source<'_>,
    certificate: &RankedRunsCertificate,
) -> Result<Relations, Rejection> {
    check_runs_bounded(source, certificate, DIRECT_LIMIT)
}

/// Check ranked runs with an explicit direct-addressing budget.
pub fn check_runs_bounded(
    source: Source<'_>,
    certificate: &RankedRunsCertificate,
    direct_limit: u64,
) -> Result<Relations, Rejection> {
    let admitted = source.admit()?;
    check_runs_admitted_bounded(&admitted, certificate, direct_limit)
}

/// Check and record a ranked-runs certificate after re-admitting its source.
pub fn check_runs_recorded(
    source: Source<'_>,
    certificate: &RankedRunsCertificate,
    direct_limit: u64,
) -> Result<Verified, Rejection> {
    let admitted = source.admit()?;
    let relations = check_runs_admitted_bounded(&admitted, certificate, direct_limit)?;
    Ok(Verified::issue(
        &source,
        admitted.source_id(),
        RANKED_RUNS_SCHEMA,
        datalog_record::ranked_runs_digest(certificate),
        relations,
    ))
}

/// Check ranked runs against a source already admitted by the caller.
pub fn check_runs_admitted(
    admitted: &Admitted,
    certificate: &RankedRunsCertificate,
) -> Result<Relations, Rejection> {
    check_runs_admitted_bounded(admitted, certificate, DIRECT_LIMIT)
}

/// Check ranked runs against an admitted source with a direct-addressing
/// budget. The compact path never expands the runs into a v1 certificate.
pub fn check_runs_admitted_bounded(
    admitted: &Admitted,
    certificate: &RankedRunsCertificate,
    direct_limit: u64,
) -> Result<Relations, Rejection> {
    let direct_limit = checker_direct_limit(admitted, direct_limit);
    ranked_contract::validate_ranked_runs_certificate(certificate, admitted)
        .map_err(Rejection::Codec)?;

    let relation_count = admitted.relations().len();
    let fact_counts = compact_fact_counts(admitted)?;
    let arities: Vec<u8> = admitted
        .relations()
        .iter()
        .map(|relation| relation.arity)
        .collect();
    let row_rank_strides = compact_row_rank_strides(&arities)?;
    let mut listed_counts = vec![0u32; relation_count];
    let mut row_rank_bytes =
        compact_row_rank_bytes(&row_rank_strides, &fact_counts, &listed_counts)?;
    let mut candidates = vec![Vec::new(); relation_count];
    for (r, (listed, relation)) in certificate
        .relations
        .iter()
        .zip(admitted.relations())
        .enumerate()
    {
        let arity = usize::from(relation.arity);
        let count = listed.tuples.len() / arity;
        let count = u32::try_from(count)
            .map_err(|_| Rejection::Codec(RankedCompactError::LengthOverflow))?;
        add_compact_listed_rows(
            &row_rank_strides,
            &fact_counts,
            &mut listed_counts,
            &mut row_rank_bytes,
            r,
            count,
        )?;
    }
    for (r, (listed, relation)) in certificate
        .relations
        .iter()
        .zip(admitted.relations())
        .enumerate()
    {
        let arity = usize::from(relation.arity);
        if relation.universe > direct_limit {
            for tuple in listed.tuples.chunks_exact(arity) {
                candidates[r].push(admitted.pack(tuple));
            }
        }
    }
    let (mut store, fact_counts) =
        compact_store(admitted, candidates, &listed_counts, direct_limit)?;
    let mut listed_indices = vec![0u32; relation_count];
    for (r, listed) in certificate.relations.iter().enumerate() {
        let arity = usize::from(admitted.relations()[r].arity);
        let mut tuple_offset = 0usize;
        for run in &listed.runs {
            let count = usize::try_from(run.count)
                .map_err(|_| Rejection::Codec(RankedCompactError::LengthOverflow))?;
            for _ in 0..count {
                let end = tuple_offset
                    .checked_add(arity)
                    .ok_or(Rejection::Codec(RankedCompactError::LengthOverflow))?;
                let tuple = listed
                    .tuples
                    .get(tuple_offset..end)
                    .ok_or(Rejection::Codec(RankedCompactError::TupleCoverage))?;
                insert_compact_tuple(&mut store, &mut listed_indices, r as u32, run.rank, tuple)?;
                tuple_offset = end;
            }
        }
        if tuple_offset != listed.tuples.len() {
            return Err(Rejection::Codec(RankedCompactError::TupleCoverage));
        }
    }
    if listed_indices != listed_counts {
        return Err(Rejection::Codec(RankedCompactError::TupleCoverage));
    }
    finish_store(admitted, store, &fact_counts)
}

/// Check canonical ranked round-block bytes against a wire or prepared source.
pub fn check_round_blocks(source: Source<'_>, bytes: &[u8]) -> Result<Relations, Rejection> {
    check_round_blocks_bounded(source, bytes, DIRECT_LIMIT)
}

/// Check canonical round-block bytes with an explicit direct-addressing budget.
pub fn check_round_blocks_bounded(
    source: Source<'_>,
    bytes: &[u8],
    direct_limit: u64,
) -> Result<Relations, Rejection> {
    let admitted = source.admit()?;
    check_round_blocks_admitted_bounded(&admitted, bytes, direct_limit)
}

/// Check and record canonical round-block bytes after re-admitting their source.
pub fn check_round_blocks_recorded(
    source: Source<'_>,
    bytes: &[u8],
    direct_limit: u64,
) -> Result<Verified, Rejection> {
    let admitted = source.admit()?;
    let relations = check_round_blocks_admitted_bounded(&admitted, bytes, direct_limit)?;
    Ok(Verified::issue(
        &source,
        admitted.source_id(),
        RANKED_ROUND_BLOCKS_SCHEMA,
        datalog_record::round_blocks_digest(bytes),
        relations,
    ))
}

/// Check canonical round-block bytes against a source already admitted.
pub fn check_round_blocks_admitted(
    admitted: &Admitted,
    bytes: &[u8],
) -> Result<Relations, Rejection> {
    check_round_blocks_admitted_bounded(admitted, bytes, DIRECT_LIMIT)
}

/// Check canonical round-block bytes against an admitted source. The first
/// visitor pass validates the entire payload and gathers only sparse keys and
/// counts; the second inserts tuples and their absolute ranks into the store.
pub fn check_round_blocks_admitted_bounded(
    admitted: &Admitted,
    bytes: &[u8],
    direct_limit: u64,
) -> Result<Relations, Rejection> {
    let direct_limit = checker_direct_limit(admitted, direct_limit);
    let relation_count = admitted.relations().len();
    let fact_counts = compact_fact_counts(admitted)?;
    let arities: Vec<u8> = admitted
        .relations()
        .iter()
        .map(|relation| relation.arity)
        .collect();
    let row_rank_strides = compact_row_rank_strides(&arities)?;
    let mut listed_counts = vec![0u32; relation_count];
    let mut row_rank_bytes =
        compact_row_rank_bytes(&row_rank_strides, &fact_counts, &listed_counts)?;
    let mut candidates = vec![Vec::new(); relation_count];
    ranked_contract::visit_ranked_round_blocks_keys(bytes, admitted, |relation, _, key| {
        let relation_index = relation as usize;
        let Some(metadata) = admitted.relations().get(relation_index) else {
            return Err(VisitError::Visitor(Rejection::Codec(
                RankedCompactError::RelationOrder,
            )));
        };
        add_compact_listed_rows(
            &row_rank_strides,
            &fact_counts,
            &mut listed_counts,
            &mut row_rank_bytes,
            relation_index,
            1,
        )
        .map_err(VisitError::Visitor)?;
        if metadata.universe > direct_limit {
            candidates[relation_index].push(key);
        }
        Ok(())
    })
    .map_err(round_blocks_visit_rejection)?;

    let (mut store, fact_counts) =
        compact_store(admitted, candidates, &listed_counts, direct_limit)?;
    let mut listed_indices = vec![0u32; relation_count];
    ranked_contract::visit_ranked_round_blocks(bytes, admitted, |relation, rank, tuple| {
        insert_compact_tuple(&mut store, &mut listed_indices, relation, rank, tuple)
    })
    .map_err(round_blocks_visit_rejection)?;
    if listed_indices != listed_counts {
        return Err(Rejection::Codec(RankedCompactError::TupleCoverage));
    }
    finish_store(admitted, store, &fact_counts)
}

fn round_blocks_visit_rejection(error: VisitError<Rejection>) -> Rejection {
    match error {
        VisitError::Codec(error) => Rejection::Codec(error),
        VisitError::Visitor(rejection) => rejection,
    }
}

/// Count facts before the compact first pass so the row budget includes both
/// source roots and listed derived tuples.
fn compact_fact_counts(admitted: &Admitted) -> Result<Vec<u32>, Rejection> {
    let mut fact_counts = vec![0u32; admitted.relations().len()];
    for fact in admitted.facts() {
        let relation = fact.relation as usize;
        let count = fact_counts
            .get_mut(relation)
            .ok_or(Rejection::Coverage(fact.relation))?;
        *count = count
            .checked_add(1)
            .ok_or(Rejection::Coverage(fact.relation))?;
    }
    Ok(fact_counts)
}

/// Lower-bound bytes for compact tuple rows plus their parallel rank column.
/// This policy bounds those output arrays; it does not bound relation keys,
/// join indexes, or total process RSS.
fn compact_row_rank_strides(arities: &[u8]) -> Result<Vec<usize>, Rejection> {
    arities
        .iter()
        .map(|&arity| {
            usize::from(arity)
                .checked_mul(std::mem::size_of::<u32>())
                .and_then(|tuple_bytes| tuple_bytes.checked_add(std::mem::size_of::<u32>()))
                .ok_or(Rejection::Codec(RankedCompactError::LengthOverflow))
        })
        .collect()
}

fn compact_row_rank_bytes(
    row_rank_strides: &[usize],
    fact_counts: &[u32],
    listed_counts: &[u32],
) -> Result<usize, Rejection> {
    if row_rank_strides.len() != fact_counts.len() || fact_counts.len() != listed_counts.len() {
        return Err(Rejection::Binding);
    }
    let mut total = 0usize;
    for relation in 0..row_rank_strides.len() {
        let rows = fact_counts[relation]
            .checked_add(listed_counts[relation])
            .ok_or(Rejection::Coverage(relation as u32))?;
        let relation_bytes = usize::try_from(rows)
            .ok()
            .and_then(|rows| rows.checked_mul(row_rank_strides[relation]))
            .ok_or(Rejection::Codec(RankedCompactError::LengthOverflow))?;
        total = total
            .checked_add(relation_bytes)
            .ok_or(Rejection::Codec(RankedCompactError::LengthOverflow))?;
        if total > MAX_CERTIFICATE_BYTES {
            return Err(Rejection::Codec(RankedCompactError::InputLimit));
        }
    }
    Ok(total)
}

/// Add listed rows to a compact first-pass budget without rescanning other
/// relations. Refuse before growing candidate-key buffers when the row plus
/// rank output arrays cross their byte ceiling.
fn add_compact_listed_rows(
    row_rank_strides: &[usize],
    fact_counts: &[u32],
    listed_counts: &mut [u32],
    total_bytes: &mut usize,
    relation: usize,
    added: u32,
) -> Result<(), Rejection> {
    let (Some(&stride), Some(&facts), Some(listed)) = (
        row_rank_strides.get(relation),
        fact_counts.get(relation),
        listed_counts.get_mut(relation),
    ) else {
        return Err(Rejection::Coverage(relation as u32));
    };
    let next_listed = listed
        .checked_add(added)
        .ok_or(Rejection::Coverage(relation as u32))?;
    facts
        .checked_add(next_listed)
        .ok_or(Rejection::Coverage(relation as u32))?;
    let added_bytes = if added == 1 {
        stride
    } else {
        usize::try_from(added)
            .ok()
            .and_then(|rows| rows.checked_mul(stride))
            .ok_or(Rejection::Codec(RankedCompactError::LengthOverflow))?
    };
    let next_total = total_bytes
        .checked_add(added_bytes)
        .ok_or(Rejection::Codec(RankedCompactError::LengthOverflow))?;
    if next_total > MAX_CERTIFICATE_BYTES {
        return Err(Rejection::Codec(RankedCompactError::InputLimit));
    }
    *listed = next_listed;
    *total_bytes = next_total;
    Ok(())
}

/// Prepare a relation store only after listed counts have passed the row-id
/// budget. Facts are inserted first so compact rows can retain their ranks in
/// parallel with the append-only relation rows.
fn compact_store(
    admitted: &Admitted,
    mut candidates: Vec<Vec<u64>>,
    listed_counts: &[u32],
    direct_limit: u64,
) -> Result<(Store, Vec<u32>), Rejection> {
    let relation_count = admitted.relations().len();
    if candidates.len() != relation_count || listed_counts.len() != relation_count {
        return Err(Rejection::Binding);
    }
    let fact_counts = compact_fact_counts(admitted)?;
    let arities: Vec<u8> = admitted
        .relations()
        .iter()
        .map(|relation| relation.arity)
        .collect();
    let row_rank_strides = compact_row_rank_strides(&arities)?;
    let _row_rank_bytes = compact_row_rank_bytes(&row_rank_strides, &fact_counts, listed_counts)?;
    let mut expected = Vec::with_capacity(relation_count);
    let mut has_sorted = false;
    for r in 0..relation_count {
        let rows = usize::try_from(fact_counts[r])
            .ok()
            .and_then(|facts| {
                usize::try_from(listed_counts[r])
                    .ok()
                    .and_then(|listed| facts.checked_add(listed))
            })
            .filter(|&rows| rows <= u32::MAX as usize)
            .ok_or(Rejection::Coverage(r as u32))?;
        rows.checked_mul(usize::from(admitted.relations()[r].arity))
            .ok_or(Rejection::Coverage(r as u32))?;
        expected.push(rows);
        has_sorted |= admitted.relations()[r].universe > direct_limit;
    }

    if has_sorted {
        for (r, relation) in admitted.relations().iter().enumerate() {
            if relation.universe > direct_limit {
                candidates[r].reserve(fact_counts[r] as usize);
            }
        }
        #[cfg(test)]
        let _guard = fact_tests::SourceInsertionGuard::enter();
        for fact in admitted.facts() {
            if admitted.relations()[fact.relation as usize].universe > direct_limit {
                candidates[fact.relation as usize].push(admitted.pack(admitted.tuple(fact)));
            }
        }
    }

    let mut store = Store {
        relations: RelationStore::new(admitted, &mut candidates, direct_limit),
        indexes: JoinIndexes::new(relation_count, direct_limit),
        ranks: vec![Vec::new(); relation_count],
    };
    for (r, &rows) in expected.iter().enumerate() {
        store.relations.reserve(r as u32, rows);
        store.ranks[r].reserve(rows);
    }
    {
        #[cfg(test)]
        let _guard = fact_tests::SourceInsertionGuard::enter();
        for fact in admitted.facts() {
            if !store.relations.insert(fact.relation, admitted.tuple(fact)) {
                return Err(Rejection::Duplicate(fact.relation, 0));
            }
            store.ranks[fact.relation as usize].push(0);
        }
    }
    Ok((store, fact_counts))
}

fn insert_compact_tuple(
    store: &mut Store,
    listed_indices: &mut [u32],
    relation: u32,
    rank: u32,
    tuple: &[u32],
) -> Result<(), Rejection> {
    let relation_index = relation as usize;
    let arity = store.relations.arity(relation);
    if tuple.len() != arity
        || tuple.iter().any(|&value| value >= store.relations.domain())
        || rank == 0
    {
        return Err(Rejection::Coverage(relation));
    }
    let index = *listed_indices
        .get(relation_index)
        .ok_or(Rejection::Coverage(relation))?;
    let next_index = index.checked_add(1).ok_or(Rejection::Coverage(relation))?;
    listed_indices[relation_index] = next_index;
    if !store.relations.insert(relation, tuple) {
        return Err(Rejection::Duplicate(relation, index));
    }
    store.ranks[relation_index].push(rank);
    Ok(())
}

/// Finish either compact representation through the independent support search
/// and ranked closed-world pass. The v1 checker keeps its original loop.
fn finish_store(
    admitted: &Admitted,
    store: Store,
    fact_counts: &[u32],
) -> Result<Relations, Rejection> {
    let relation_count = admitted.relations().len();
    if fact_counts.len() != relation_count {
        return Err(Rejection::Binding);
    }
    let mut store = store;
    for (relation, mask) in needed_indexes(admitted) {
        store.indexes.build(&store.relations, relation, mask);
    }
    let rules_by_head: Vec<Vec<usize>> = (0..relation_count)
        .map(|r| {
            admitted
                .rules()
                .iter()
                .enumerate()
                .filter(|(_, rule)| rule.head.relation as usize == r)
                .map(|(i, _)| i)
                .collect()
        })
        .collect();
    for r in 0..relation_count {
        let relation = r as u32;
        let first = fact_counts[r];
        for row in first..store.relations.count(relation) {
            let tuple = store.relations.tuple(relation, row);
            let rank = store.rank(relation, row);
            if !rules_by_head[r]
                .iter()
                .any(|&rule| justified(&store, &admitted.rules()[rule], tuple, rank))
            {
                let index = row
                    .checked_sub(first)
                    .ok_or(Rejection::Coverage(relation))?;
                return Err(Rejection::Unjustified(relation, index));
            }
        }
    }
    let Store {
        relations,
        mut indexes,
        ..
    } = store;
    ranked_completeness::closed_world(admitted, &relations, &mut indexes)
        .map_err(Rejection::Incomplete)?;
    Ok(relations.into_rows())
}

#[cfg(test)]
#[path = "../tests/unit/ranked_facts.rs"]
mod fact_tests;

#[cfg(test)]
mod compact_budget_tests {
    use super::*;

    #[test]
    fn compact_row_rank_budget_refuses_before_crossing_one_gibibyte() {
        let strides = compact_row_rank_strides(&[2]).unwrap();
        let facts = [0];
        let mut listed = [0];
        let mut bytes = compact_row_rank_bytes(&strides, &facts, &listed).unwrap();
        let rows_at_limit = (MAX_CERTIFICATE_BYTES / strides[0]) as u32;

        add_compact_listed_rows(&strides, &facts, &mut listed, &mut bytes, 0, rows_at_limit)
            .unwrap();
        assert_eq!(bytes, rows_at_limit as usize * strides[0]);
        assert!(bytes <= MAX_CERTIFICATE_BYTES);

        let listed_before = listed;
        assert_eq!(
            add_compact_listed_rows(&strides, &facts, &mut listed, &mut bytes, 0, 1,),
            Err(Rejection::Codec(RankedCompactError::InputLimit))
        );
        assert_eq!(listed, listed_before);
        assert_eq!(bytes, rows_at_limit as usize * strides[0]);
    }
}
