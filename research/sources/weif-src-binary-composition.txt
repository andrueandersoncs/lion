//! Complete, bounded GF(2) checking of one coordinate-restriction family.

use crate::{implementation_identity, ContentId};
use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};
use thiserror::Error;

const MAX_LABELS: usize = 64;
const MAX_BLOCKS: usize = 8;
const MAX_CELLS: usize = 64;
const MAX_ASSIGNMENTS: u64 = 65_536;
const MAX_JSON_BYTES: usize = 1 << 20;

/// Fixed semantics of this coordinate-equality verification family.
pub const RULE_ID: &str = "ergodis/necessary-coordinate";
pub const RULE_VERSION: u32 = 1;

/// Wire schema of [`VerificationRecord`]. Version 2 names the checker and the
/// contract identities as separate fields.
pub const RECORD_SCHEMA: u32 = 2;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Label {
    pub values: Vec<u8>,
    pub cost: u32,
}

/// Untrusted wire input. `Problem::new` checks it and canonicalizes duplicate
/// labels to their least cost in lexicographic label order.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProblemSpec {
    pub inner_rows: u32,
    pub inner_cols: u32,
    pub output_rows: u32,
    pub labels: Vec<Label>,
    pub blocks: Vec<Vec<u8>>,
    pub target: Vec<u8>,
}

/// Canonical complete finite GF(2) problem. Its representation is opaque so
/// callers cannot mint a problem without validation and canonicalization.
#[derive(Clone, Debug)]
/// ```compile_fail
/// let mut problem: ergodis_verify::binary_composition::Problem = todo!();
/// problem.inner_rows = 0;
/// ```
/// ```compile_fail
/// let _: ergodis_verify::binary_composition::Problem = serde_json::from_str("{}").unwrap();
/// ```
pub struct Problem {
    inner_rows: usize,
    inner_cols: usize,
    output_rows: usize,
    labels: Vec<Label>,
    blocks: Vec<Vec<u8>>,
    target: Vec<u8>,
    identity: ContentId,
    assignments: u64,
}

impl Problem {
    /// Decode at most one MiB before deserializing the untrusted wire document.
    pub fn from_json(bytes: &[u8]) -> Result<Self, VerificationError> {
        if bytes.len() > MAX_JSON_BYTES {
            return Err(VerificationError::InputLimit);
        }
        Self::new(serde_json::from_slice(bytes)?)
    }

    pub fn new(spec: ProblemSpec) -> Result<Self, VerificationError> {
        let inner_rows =
            usize::try_from(spec.inner_rows).map_err(|_| VerificationError::ShapeOrLimit)?;
        let inner_cols =
            usize::try_from(spec.inner_cols).map_err(|_| VerificationError::ShapeOrLimit)?;
        let output_rows =
            usize::try_from(spec.output_rows).map_err(|_| VerificationError::ShapeOrLimit)?;
        if !(1..=MAX_CELLS).contains(&inner_rows)
            || !(1..=MAX_CELLS).contains(&inner_cols)
            || !(1..=MAX_CELLS).contains(&output_rows)
            || inner_rows
                .checked_mul(inner_cols)
                .filter(|n| *n <= MAX_CELLS)
                .is_none()
            || output_rows
                .checked_mul(inner_cols)
                .filter(|n| *n <= MAX_CELLS)
                .is_none()
            || spec.labels.is_empty()
            || spec.labels.len() > MAX_LABELS
            || spec.blocks.is_empty()
            || spec.blocks.len() > MAX_BLOCKS
            || spec.target.len() != output_rows * inner_cols
            || spec.target.iter().any(|value| *value > 1)
        {
            return Err(VerificationError::ShapeOrLimit);
        }
        let label_cells = inner_rows * inner_cols;
        let block_cells = output_rows * inner_rows;
        if spec.labels.iter().any(|label| {
            label.values.len() != label_cells || label.values.iter().any(|value| *value > 1)
        }) || spec
            .blocks
            .iter()
            .any(|block| block.len() != block_cells || block.iter().any(|value| *value > 1))
        {
            return Err(VerificationError::ShapeOrLimit);
        }
        let mut labels = spec.labels;
        labels.sort_unstable_by(|left, right| left.values.cmp(&right.values));
        let mut canonical: Vec<Label> = Vec::with_capacity(labels.len());
        for label in labels {
            if canonical
                .last()
                .is_some_and(|last| last.values == label.values)
            {
                let last = canonical.last_mut().expect("last was checked");
                last.cost = last.cost.min(label.cost);
            } else {
                canonical.push(label);
            }
        }
        let mut assignments = 1_u64;
        for _ in &spec.blocks {
            assignments = assignments
                .checked_mul(canonical.len() as u64)
                .filter(|count| *count <= MAX_ASSIGNMENTS)
                .ok_or(VerificationError::ShapeOrLimit)?;
        }
        let mut hash = Sha256::new();
        hash.update(b"ergodis/binary-composition-problem/v1");
        hash.update((spec.blocks.len() as u64).to_le_bytes());
        for block in &spec.blocks {
            hash_matrix(&mut hash, output_rows, inner_rows, block);
        }
        hash.update((canonical.len() as u64).to_le_bytes());
        for label in &canonical {
            hash_matrix(&mut hash, inner_rows, inner_cols, &label.values);
            hash.update(label.cost.to_le_bytes());
        }
        hash_matrix(&mut hash, output_rows, inner_cols, &spec.target);
        Ok(Self {
            inner_rows,
            inner_cols,
            output_rows,
            labels: canonical,
            blocks: spec.blocks,
            target: spec.target,
            identity: hash.finalize().into(),
            assignments,
        })
    }
    pub fn identity(&self) -> ContentId {
        self.identity
    }
    pub fn assignments(&self) -> u64 {
        self.assignments
    }
    pub fn label_count(&self) -> usize {
        self.labels.len()
    }
    pub fn labels(&self) -> &[Label] {
        &self.labels
    }
    pub fn required_cell_updates(&self) -> u64 {
        checker_cell_bound(self)
    }
}

fn hash_matrix(hash: &mut Sha256, rows: usize, cols: usize, data: &[u8]) {
    hash.update((rows as u64).to_le_bytes());
    hash.update((cols as u64).to_le_bytes());
    hash.update(data);
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CoordinateRestriction {
    pub coordinate: u32,
    pub value: u8,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct VerificationBudget {
    pub max_assignments: u64,
    pub max_cell_updates: u64,
}

/// Portable evidence, never a capability. Replay independently checks every
/// binding and mints a fresh opaque `VerifiedRestriction` only on success.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct VerificationRecord {
    /// Wire schema for this record.
    pub schema: u32,
    /// Semantic rule version; replay rejects a different rule.
    pub rule_version: u32,
    pub problem: ContentId,
    pub restriction: CoordinateRestriction,
    /// Source identity of the checker package that accepted this restriction.
    pub checker: ContentId,
    /// Source identity of the contract package the checker admits against. It
    /// is named separately so a reader can tell a change to the formats and
    /// admission from a change to the checkers.
    pub contract: ContentId,
    pub examined_assignments: u64,
    pub feasible_assignments: u64,
    pub retained_labels: u32,
}

#[derive(Clone, Debug)]
/// ```compile_fail
/// let _ = ergodis_verify::binary_composition::VerifiedRestriction { record: todo!() };
/// ```
/// ```compile_fail
/// let _: ergodis_verify::binary_composition::VerifiedRestriction = serde_json::from_str("{}").unwrap();
/// ```
pub struct VerifiedRestriction {
    record: VerificationRecord,
}
impl VerifiedRestriction {
    pub fn record(&self) -> &VerificationRecord {
        &self.record
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Counterexample {
    pub choices: Vec<u32>,
    pub rejected_block: u32,
}
#[derive(Clone, Debug)]
pub enum Outcome {
    Verified(VerifiedRestriction),
    Refuted(Counterexample),
}

pub fn verify(
    problem: &Problem,
    restriction: CoordinateRestriction,
    budget: VerificationBudget,
) -> Result<Outcome, VerificationError> {
    let cells = problem.target.len();
    let blocks = problem.blocks.len();
    let labels = problem.labels.len();
    if problem.assignments > budget.max_assignments
        || checker_cell_bound(problem) > budget.max_cell_updates
    {
        return Err(VerificationError::Budget);
    }
    if restriction.value > 1
        || restriction.coordinate as usize >= problem.inner_rows * problem.inner_cols
    {
        return Err(VerificationError::Parameter);
    }
    let kept: Vec<_> = problem
        .labels
        .iter()
        .map(|label| label.values[restriction.coordinate as usize] == restriction.value)
        .collect();
    let mut contributions = vec![0_u8; blocks * labels * cells];
    for (block_index, block) in problem.blocks.iter().enumerate() {
        for (label_index, label) in problem.labels.iter().enumerate() {
            let offset = (block_index * labels + label_index) * cells;
            for row in 0..problem.output_rows {
                for col in 0..problem.inner_cols {
                    let mut value = 0;
                    for k in 0..problem.inner_rows {
                        value ^= block[row * problem.inner_rows + k]
                            & label.values[k * problem.inner_cols + col];
                    }
                    contributions[offset + row * problem.inner_cols + col] = value;
                }
            }
        }
    }
    let mut choices = vec![0_usize; blocks];
    let mut output = vec![0_u8; cells];
    let mut feasible = 0_u64;
    for _ in 0..problem.assignments {
        output.fill(0);
        for (block, choice) in choices.iter().enumerate() {
            let offset = (block * labels + choice) * cells;
            for (cell, value) in output.iter_mut().enumerate() {
                *value ^= contributions[offset + cell];
            }
        }
        if output == problem.target {
            feasible += 1;
            if let Some(block) = choices.iter().position(|choice| !kept[*choice]) {
                return Ok(Outcome::Refuted(Counterexample {
                    choices: choices.iter().map(|choice| *choice as u32).collect(),
                    rejected_block: block as u32,
                }));
            }
        }
        for choice in &mut choices {
            *choice += 1;
            if *choice < labels {
                break;
            }
            *choice = 0;
        }
    }
    Ok(Outcome::Verified(VerifiedRestriction {
        record: VerificationRecord {
            schema: RECORD_SCHEMA,
            rule_version: RULE_VERSION,
            problem: problem.identity,
            restriction,
            checker: implementation_identity(),
            contract: ergodis_contract::implementation_identity(),
            examined_assignments: problem.assignments,
            feasible_assignments: feasible,
            retained_labels: kept.iter().filter(|keep| **keep).count() as u32,
        },
    }))
}

pub fn replay(
    problem: &Problem,
    restriction: CoordinateRestriction,
    record: &VerificationRecord,
    budget: VerificationBudget,
) -> Result<VerifiedRestriction, VerificationError> {
    if record.rule_version != RULE_VERSION {
        return Err(VerificationError::Record);
    }
    match verify(problem, restriction, budget)? {
        Outcome::Verified(verified) if verified.record == *record => Ok(verified),
        _ => Err(VerificationError::Record),
    }
}

fn checker_cell_bound(problem: &Problem) -> u64 {
    let cells = problem.target.len() as u64;
    let blocks = problem.blocks.len() as u64;
    let labels = problem.labels.len() as u64;
    blocks * labels * cells * (problem.inner_rows as u64 + 2)
        + problem.assignments * cells * (blocks + 2)
        + cells
}

#[derive(Debug, Error)]
pub enum VerificationError {
    #[error("verification document exceeds the 1048576-byte input limit")]
    InputLimit,
    #[error("binary composition shape or bounded domain limit exceeded")]
    ShapeOrLimit,
    #[error("coordinate restriction is outside the declared label shape or field")]
    Parameter,
    #[error("independent checker budget is insufficient for the full declared domain")]
    Budget,
    #[error("record does not match independently replayed evidence")]
    Record,
    #[error(transparent)]
    Json(#[from] serde_json::Error),
}

#[cfg(test)]
mod tests {
    use super::*;

    fn problem() -> Problem {
        Problem::new(ProblemSpec {
            inner_rows: 1,
            inner_cols: 1,
            output_rows: 1,
            labels: vec![
                Label {
                    values: vec![1],
                    cost: 9,
                },
                Label {
                    values: vec![0],
                    cost: 4,
                },
                Label {
                    values: vec![1],
                    cost: 2,
                },
            ],
            blocks: vec![vec![1]],
            target: vec![0],
        })
        .unwrap()
    }

    #[test]
    fn canonical_problem_and_replay_are_solver_independent() {
        let problem = problem();
        assert_eq!(
            problem.labels(),
            &[
                Label {
                    values: vec![0],
                    cost: 4
                },
                Label {
                    values: vec![1],
                    cost: 2
                }
            ]
        );
        let budget = VerificationBudget {
            max_assignments: 2,
            max_cell_updates: problem.required_cell_updates(),
        };
        let Outcome::Verified(verified) = verify(
            &problem,
            CoordinateRestriction {
                coordinate: 0,
                value: 0,
            },
            budget,
        )
        .unwrap() else {
            panic!("expected verified restriction")
        };
        assert_eq!(verified.record().rule_version, RULE_VERSION);
        replay(
            &problem,
            CoordinateRestriction {
                coordinate: 0,
                value: 0,
            },
            verified.record(),
            budget,
        )
        .unwrap();
    }
}
