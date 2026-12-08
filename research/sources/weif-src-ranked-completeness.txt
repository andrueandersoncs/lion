//! An independent closure check for ranked relation certificates.
//!
//! Rule bodies are visited in source order with at most four nested loops and
//! fixed-size binding snapshots.
//! The first atom scans its relation; later atoms use indexes for the columns
//! fixed by preceding atoms. Each candidate is checked against a separately
//! compiled set of constants, first bindings, and equalities before its head
//! is tested for membership. Admission, relation storage, index probing, and
//! membership remain shared with the trace checker.

use crate::datalog_store::{JoinIndexes, RelationStore};
use ergodis_contract::datalog::{self, Admitted, AdmittedRule, Slot};

const _: () = assert!(datalog::MAX_BODY == 4);

#[derive(Clone, Copy)]
#[repr(C)]
struct ConstantCheck {
    value: u32,
    column: u8,
    _pad: [u8; 3],
}
const _: () = assert!(
    std::mem::size_of::<ConstantCheck>() == 8 && std::mem::align_of::<ConstantCheck>() == 4
);

#[derive(Clone, Copy)]
#[repr(C)]
struct VariableCheck {
    column: u8,
    variable: u8,
}
const _: () = assert!(
    std::mem::size_of::<VariableCheck>() == 2 && std::mem::align_of::<VariableCheck>() == 1
);

#[derive(Clone, Copy)]
#[repr(C, align(64))]
struct AtomPlan {
    constants: [ConstantCheck; datalog::MAX_ARITY],
    first: [VariableCheck; datalog::MAX_ARITY],
    equal: [VariableCheck; datalog::MAX_ARITY],
    relation: u32,
    mask: u8,
    constant_count: u8,
    first_count: u8,
    equal_count: u8,
    _pad: [u8; 8],
}
const _: () =
    assert!(std::mem::size_of::<AtomPlan>() == 64 && std::mem::align_of::<AtomPlan>() == 64);

impl AtomPlan {
    const EMPTY: Self = Self {
        constants: [ConstantCheck {
            value: 0,
            column: 0,
            _pad: [0; 3],
        }; datalog::MAX_ARITY],
        first: [VariableCheck {
            column: 0,
            variable: 0,
        }; datalog::MAX_ARITY],
        equal: [VariableCheck {
            column: 0,
            variable: 0,
        }; datalog::MAX_ARITY],
        relation: 0,
        mask: 0,
        constant_count: 0,
        first_count: 0,
        equal_count: 0,
        _pad: [0; 8],
    };
}

#[derive(Clone, Copy)]
#[repr(C, align(64))]
struct HeadPlan {
    weights: [u64; datalog::MAX_ARITY],
    constant_base: u64,
    variables: [u8; datalog::MAX_ARITY],
    count: u8,
    _pad: [u8; 19],
}
const _: () =
    assert!(std::mem::size_of::<HeadPlan>() == 64 && std::mem::align_of::<HeadPlan>() == 64);

fn compile(rule: &AdmittedRule, domain: u32) -> ([AtomPlan; datalog::MAX_BODY], HeadPlan) {
    let mut atoms = [AtomPlan::EMPTY; datalog::MAX_BODY];
    let mut prefix_bound = 0u8;
    for (position, atom) in rule.body.iter().enumerate() {
        let plan = &mut atoms[position];
        plan.relation = atom.relation;
        let mut local_bound = prefix_bound;
        for (column, slot) in atom.slots.iter().enumerate() {
            match *slot {
                Slot::Constant(value) => {
                    plan.mask |= 1 << column;
                    plan.constants[plan.constant_count as usize] = ConstantCheck {
                        value,
                        column: column as u8,
                        _pad: [0; 3],
                    };
                    plan.constant_count += 1;
                }
                Slot::Variable(variable) => {
                    let bit = 1u8 << variable;
                    let check = VariableCheck {
                        column: column as u8,
                        variable,
                    };
                    if prefix_bound & bit != 0 {
                        plan.mask |= 1 << column;
                    }
                    if local_bound & bit != 0 {
                        plan.equal[plan.equal_count as usize] = check;
                        plan.equal_count += 1;
                    } else {
                        plan.first[plan.first_count as usize] = check;
                        plan.first_count += 1;
                        local_bound |= bit;
                    }
                }
            }
        }
        prefix_bound = local_bound;
    }

    let mut head = HeadPlan {
        weights: [0; datalog::MAX_ARITY],
        constant_base: 0,
        variables: [0; datalog::MAX_ARITY],
        count: 0,
        _pad: [0; 19],
    };
    let mut weight = 1u64;
    for (position, slot) in rule.head.slots.iter().rev().enumerate() {
        match *slot {
            Slot::Constant(value) => head.constant_base += u64::from(value) * weight,
            Slot::Variable(variable) => {
                head.weights[head.count as usize] = weight;
                head.variables[head.count as usize] = variable;
                head.count += 1;
            }
        }
        if position + 1 < rule.head.slots.len() {
            weight *= u64::from(domain);
        }
    }
    (atoms, head)
}

#[inline(always)]
fn matches(plan: &AtomPlan, tuple: &[u32], values: &mut [u32; datalog::MAX_VARIABLES]) -> bool {
    for check in &plan.constants[..usize::from(plan.constant_count)] {
        if tuple[usize::from(check.column)] != check.value {
            return false;
        }
    }
    for check in &plan.first[..usize::from(plan.first_count)] {
        values[usize::from(check.variable)] = tuple[usize::from(check.column)];
    }
    for check in &plan.equal[..usize::from(plan.equal_count)] {
        if values[usize::from(check.variable)] != tuple[usize::from(check.column)] {
            return false;
        }
    }
    true
}

#[inline(always)]
fn missing_head(
    rule: &AdmittedRule,
    store: &RelationStore,
    head: &HeadPlan,
    values: &[u32; datalog::MAX_VARIABLES],
) -> bool {
    let mut key = head.constant_base;
    for term in 0..usize::from(head.count) {
        key += u64::from(values[usize::from(head.variables[term])]) * head.weights[term];
    }
    !store.contains(rule.head.relation, key)
}

/// The pruning level of a rule with no level to prune at.
const NO_PRUNE: usize = datalog::MAX_BODY;

/// The first body level, before the last, after which every head variable is
/// bound, or [`NO_PRUNE`].
fn prune_level(rule: &AdmittedRule) -> usize {
    let mut bound = 0u8;
    let head_bound = |bound: u8| {
        rule.head.slots.iter().all(|slot| match *slot {
            Slot::Constant(_) => true,
            Slot::Variable(variable) => bound & (1u8 << variable) != 0,
        })
    };
    for (level, atom) in rule
        .body
        .iter()
        .enumerate()
        .take(rule.body.len().saturating_sub(1))
    {
        for slot in &atom.slots {
            if let Slot::Variable(variable) = *slot {
                bound |= 1u8 << variable;
            }
        }
        if head_bound(bound) {
            return level;
        }
    }
    NO_PRUNE
}

/// Returns true if this rule has a body match whose head is absent.
///
/// **Present-head pruning.** `PRUNE` is the first body level, before the last,
/// after which every head variable is bound. A match up to it fixes the head
/// tuple and every completion of the deeper atoms yields that same tuple, so a
/// present head closes the whole subtree and it is skipped; an absent one still
/// descends, because the rule is unclosed only if some completion exists. The
/// level is a const generic, so the test is compiled into the one loop it
/// belongs to and [`NO_PRUNE`] compiles it out.
#[inline(never)]
fn unclosed<const BODY: usize, const PRUNE: usize>(
    rule: &AdmittedRule,
    store: &RelationStore,
    indexes: &JoinIndexes,
    atoms: &[AtomPlan; datalog::MAX_BODY],
    head: &HeadPlan,
) -> bool {
    let body: &[_; BODY] = rule
        .body
        .as_slice()
        .try_into()
        .expect("dispatched body length");
    for row0 in 0..store.count(atoms[0].relation) {
        let mut values0 = [u32::MAX; datalog::MAX_VARIABLES];
        if !matches(
            &atoms[0],
            store.tuple(atoms[0].relation, row0),
            &mut values0,
        ) {
            continue;
        }
        if BODY == 1 {
            if missing_head(rule, store, head, &values0) {
                return true;
            }
            continue;
        }
        if PRUNE == 0 && !missing_head(rule, store, head, &values0) {
            continue;
        }
        let rows1 = indexes.probe(store, &body[1], atoms[1].mask, &values0);
        let mut cursor1 = 0usize;
        while let Some(row1) = rows1.at(cursor1) {
            cursor1 += 1;
            let mut values1 = values0;
            if !matches(
                &atoms[1],
                store.tuple(atoms[1].relation, row1),
                &mut values1,
            ) {
                continue;
            }
            if BODY == 2 {
                if missing_head(rule, store, head, &values1) {
                    return true;
                }
                continue;
            }
            if PRUNE == 1 && !missing_head(rule, store, head, &values1) {
                continue;
            }
            let rows2 = indexes.probe(store, &body[2], atoms[2].mask, &values1);
            let mut cursor2 = 0usize;
            while let Some(row2) = rows2.at(cursor2) {
                cursor2 += 1;
                let mut values2 = values1;
                if !matches(
                    &atoms[2],
                    store.tuple(atoms[2].relation, row2),
                    &mut values2,
                ) {
                    continue;
                }
                if BODY == 3 {
                    if missing_head(rule, store, head, &values2) {
                        return true;
                    }
                    continue;
                }
                if PRUNE == 2 && !missing_head(rule, store, head, &values2) {
                    continue;
                }
                let rows3 = indexes.probe(store, &body[3], atoms[3].mask, &values2);
                let mut cursor3 = 0usize;
                while let Some(row3) = rows3.at(cursor3) {
                    cursor3 += 1;
                    let mut values3 = values2;
                    if matches(
                        &atoms[3],
                        store.tuple(atoms[3].relation, row3),
                        &mut values3,
                    ) && missing_head(rule, store, head, &values3)
                    {
                        return true;
                    }
                }
            }
        }
    }
    false
}

/// Every rule body match must have a head in the certificate's final store.
/// The first failing rule is reported in source order.
pub(crate) fn closed_world(
    admitted: &Admitted,
    store: &RelationStore,
    indexes: &mut JoinIndexes,
) -> Result<(), u32> {
    for (index, rule) in admitted.rules().iter().enumerate() {
        if rule.body.is_empty() || rule.body.len() > datalog::MAX_BODY {
            return Err(index as u32);
        }
        let (atoms, head) = compile(rule, store.domain());
        for atom in atoms.iter().take(rule.body.len()).skip(1) {
            indexes.build(store, atom.relation, atom.mask);
        }
        let missing = match (rule.body.len(), prune_level(rule)) {
            (1, _) => unclosed::<1, NO_PRUNE>(rule, store, indexes, &atoms, &head),
            (2, 0) => unclosed::<2, 0>(rule, store, indexes, &atoms, &head),
            (2, _) => unclosed::<2, NO_PRUNE>(rule, store, indexes, &atoms, &head),
            (3, 0) => unclosed::<3, 0>(rule, store, indexes, &atoms, &head),
            (3, 1) => unclosed::<3, 1>(rule, store, indexes, &atoms, &head),
            (3, _) => unclosed::<3, NO_PRUNE>(rule, store, indexes, &atoms, &head),
            (4, 0) => unclosed::<4, 0>(rule, store, indexes, &atoms, &head),
            (4, 1) => unclosed::<4, 1>(rule, store, indexes, &atoms, &head),
            (4, 2) => unclosed::<4, 2>(rule, store, indexes, &atoms, &head),
            (4, _) => unclosed::<4, NO_PRUNE>(rule, store, indexes, &atoms, &head),
            _ => return Err(index as u32),
        };
        if missing {
            return Err(index as u32);
        }
    }
    Ok(())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use ergodis_contract::datalog::{AdmittedRelation, AtomRef};
    use ergodis_contract::ranked::{
        encode_ranked_round_blocks, visit_ranked_round_blocks, RankRun, RankedRunsCertificate,
        RankedRunsRelation, RANKED_RUNS_SCHEMA,
    };

    fn admitted() -> Admitted {
        Admitted::from_parts_unchecked(ergodis_contract::datalog::AdmittedParts {
            domain: 2,
            relations: [("a", 2, true, 4), ("b", 1, true, 2), ("h", 1, false, 2)]
                .into_iter()
                .map(|(name, arity, input, universe)| AdmittedRelation {
                    name: name.to_owned(),
                    arity,
                    input,
                    universe,
                })
                .collect(),
            rules: vec![AdmittedRule {
                head: AtomRef {
                    relation: 2,
                    slots: vec![Slot::Variable(0)],
                },
                body: vec![
                    AtomRef {
                        relation: 0,
                        slots: vec![Slot::Variable(0), Slot::Variable(0)],
                    },
                    AtomRef {
                        relation: 1,
                        slots: vec![Slot::Variable(0)],
                    },
                    AtomRef {
                        relation: 1,
                        slots: vec![Slot::Variable(0)],
                    },
                    AtomRef {
                        relation: 1,
                        slots: vec![Slot::Variable(0)],
                    },
                ],
                variables: 1,
            }],
            facts: Vec::new(),
            tuples: Vec::new(),
            fact_count: 0,
            source_id: [0; 32],
        })
    }

    fn store(admitted: &Admitted, limit: u64, include_head: bool) -> RelationStore {
        let mut candidates = vec![vec![1, 3], vec![1], vec![1]];
        let mut store = RelationStore::new(admitted, &mut candidates, limit);
        assert!(store.insert(0, &[0, 1]));
        assert!(store.insert(0, &[1, 1]));
        assert!(store.insert(1, &[1]));
        if include_head {
            assert!(store.insert(2, &[1]));
        }
        store
    }

    #[test]
    fn repeated_variable_failure_does_not_bind_the_next_row() {
        let admitted = admitted();
        for limit in [0, u64::MAX] {
            let complete = store(&admitted, limit, true);
            let missing = store(&admitted, limit, false);
            let mut indexes = JoinIndexes::new(3, limit);
            assert_eq!(closed_world(&admitted, &complete, &mut indexes), Ok(()));
            let mut indexes = JoinIndexes::new(3, limit);
            assert_eq!(closed_world(&admitted, &missing, &mut indexes), Err(0));
        }
    }

    #[test]
    fn prepared_traversal_allocates_nothing() {
        let admitted = admitted();
        let rule = &admitted.rules()[0];
        assert_eq!(rule.body.len(), 4);
        for limit in [0, u64::MAX] {
            let store = store(&admitted, limit, true);
            let (atoms, head) = compile(rule, store.domain());
            let mut indexes = JoinIndexes::new(3, limit);
            for atom in atoms.iter().take(rule.body.len()).skip(1) {
                indexes.build(&store, atom.relation, atom.mask);
            }
            // The rule's head is bound by its first atom, so production runs
            // the pruned instantiation; the unpruned one walks every level.
            assert_eq!(prune_level(rule), 0);
            assert!(!unclosed::<4, 0>(rule, &store, &indexes, &atoms, &head));
            assert!(!unclosed::<4, NO_PRUNE>(
                rule, &store, &indexes, &atoms, &head
            ));
            let (_, allocations) = ergodis_test_alloc::counted(|| {
                for _ in 0..32 {
                    assert!(!std::hint::black_box(unclosed::<4, 0>(
                        std::hint::black_box(rule),
                        std::hint::black_box(&store),
                        std::hint::black_box(&indexes),
                        std::hint::black_box(&atoms),
                        std::hint::black_box(&head),
                    )));
                    assert!(!std::hint::black_box(unclosed::<4, NO_PRUNE>(
                        std::hint::black_box(rule),
                        std::hint::black_box(&store),
                        std::hint::black_box(&indexes),
                        std::hint::black_box(&atoms),
                        std::hint::black_box(&head),
                    )));
                }
            });
            assert_eq!(allocations, 0, "limit={limit}");
        }
    }

    #[test]
    fn round_blocks_visitor_allocates_nothing() {
        let admitted = admitted();
        let certificate = RankedRunsCertificate {
            schema: RANKED_RUNS_SCHEMA.to_owned(),
            source_id: admitted.source_id(),
            relations: vec![
                RankedRunsRelation {
                    tuples: Vec::new(),
                    runs: Vec::new(),
                },
                RankedRunsRelation {
                    tuples: Vec::new(),
                    runs: Vec::new(),
                },
                RankedRunsRelation {
                    tuples: vec![1],
                    runs: vec![RankRun { rank: 1, count: 1 }],
                },
            ],
        };
        let bytes = encode_ranked_round_blocks(&certificate, &admitted).unwrap();

        let (_, allocations) = ergodis_test_alloc::counted(|| {
            for _ in 0..32 {
                let mut visited = 0u32;
                let result = visit_ranked_round_blocks(&bytes, &admitted, |_, _, _| {
                    visited += 1;
                    Ok::<_, ()>(())
                });
                std::hint::black_box(&result);
                std::hint::black_box(visited);
                assert!(result.is_ok());
                assert_eq!(visited, 1);
            }
        });
        assert_eq!(allocations, 0);
    }
}
