//! Bounded, target-specific admission of discovered label restrictions.
//!
//! This cold path checks the complete Cartesian product of an authoritative
//! binary composition problem. Training labels, origin, and serialized proof
//! status have no authority. An admission is an opaque, in-memory capability;
//! restoring its receipt reruns the checker. The existing composition kernel
//! consumes a restricted cost table without changes to its hot loop.
//!
//! This first family proves only a coordinate equality for every local label
//! occurring in a solution of one finite problem. It is not a general theorem
//! language, a checkpoint format, or an unbounded proof system.

use crate::{CompositionAnswer, CompositionError, CompositionTable, CostTable, Matrix};
use ergodis_verify::binary_composition as verifier;
use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};
use thiserror::Error;

pub type ContentId = ergodis_verify::ContentId;

pub use ergodis_contract::SearchMode;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum OriginKind {
    Human,
    Imported,
    Generated,
    Evolved,
    Composed,
}

/// Declared origin, not an attestation or validation result. The generator
/// identifies source/operator material; the run identifies its generating context.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Origin {
    pub kind: OriginKind,
    pub parents: Vec<ContentId>,
    pub generator: ContentId,
    pub run: ContentId,
}

impl Origin {
    fn validate(&self) -> Result<(), AdmissionError> {
        if self.parents.len() > 16
            || (self.kind == OriginKind::Evolved && self.parents.is_empty())
            || (self.kind == OriginKind::Composed && self.parents.len() < 2)
        {
            return Err(AdmissionError::Origin);
        }
        Ok(())
    }
}

/// Parameters of the fixed necessary-coordinate-equality theorem family.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CoordinateParameters {
    pub coordinate: u32,
    pub value: u8,
}

/// Untrusted proposal. The theorem's origin and its parameters' origin are
/// independent; modifying either creates a different candidate identity.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReductionCandidate {
    pub parameters: CoordinateParameters,
    pub theorem_origin: Origin,
    pub parameter_origin: Origin,
}

const CANDIDATE_IDENTITY_DOMAIN: &[u8] = b"ergodis/necessary-coordinate/v1";

impl ReductionCandidate {
    pub fn identity(&self) -> Result<ContentId, AdmissionError> {
        #[cfg(test)]
        let _allocation_guard = ergodis_test_alloc::HotLoopAllocationGuard::enter();
        self.theorem_origin.validate()?;
        self.parameter_origin.validate()?;
        if self.parameters.value > 1 {
            return Err(AdmissionError::Parameter);
        }
        let mut hash = Sha256::new();
        hash.update(CANDIDATE_IDENTITY_DOMAIN);
        hash.update(serde_json::to_vec(self)?);
        Ok(hash.finalize().into())
    }
}

/// Cold canonicalization workspace. Origins are serialized once; only the
/// parameter object changes between candidates. All fragments come from the
/// same Serde schemas as `ReductionCandidate::identity`.
struct PreparedCandidateIdentity {
    canonical: Vec<u8>,
    parameter_range: std::ops::Range<usize>,
    parameters: Vec<u8>,
}

impl PreparedCandidateIdentity {
    fn new(candidate: &ReductionCandidate) -> Result<Self, AdmissionError> {
        candidate.theorem_origin.validate()?;
        candidate.parameter_origin.validate()?;
        let canonical = serde_json::to_vec(candidate)?;
        let mut parameters = serde_json::to_vec(&candidate.parameters)?;
        let start = canonical
            .windows(parameters.len())
            .position(|window| window == parameters)
            .expect("candidate contains its serialized parameters");
        let parameter_range = start..start + parameters.len();
        // A u32 coordinate needs at most ten decimal digits. This also covers
        // any initial coordinate width without relying on Vec's growth policy.
        parameters.reserve(u32::BITS as usize);
        Ok(Self {
            canonical,
            parameter_range,
            parameters,
        })
    }

    fn canonical_parts(
        &mut self,
        parameters: CoordinateParameters,
    ) -> Result<[&[u8]; 3], AdmissionError> {
        if parameters.value > 1 {
            return Err(AdmissionError::Parameter);
        }
        self.parameters.clear();
        serde_json::to_writer(&mut self.parameters, &parameters)?;
        Ok([
            &self.canonical[..self.parameter_range.start],
            &self.parameters,
            &self.canonical[self.parameter_range.end..],
        ])
    }

    fn identity(&mut self, parameters: CoordinateParameters) -> Result<ContentId, AdmissionError> {
        #[cfg(test)]
        let _allocation_guard = ergodis_test_alloc::HotLoopAllocationGuard::enter();
        let mut hash = Sha256::new();
        hash.update(CANDIDATE_IDENTITY_DOMAIN);
        for part in self.canonical_parts(parameters)? {
            hash.update(part);
        }
        Ok(hash.finalize().into())
    }
}

/// Authoritative complete finite problem, not a caller-labelled training sample.
/// The verifier receives a separately canonicalized primitive copy; native
/// matrices remain here solely for the existing composition solver.
#[derive(Clone, Debug)]
pub struct CompositionProblem {
    blocks: Vec<Matrix>,
    entries: Vec<(Matrix, u32)>,
    target: Matrix,
    verifier_problem: verifier::Problem,
}

impl CompositionProblem {
    pub fn new(
        blocks: Vec<Matrix>,
        inner: &CostTable,
        target: Matrix,
    ) -> Result<Self, AdmissionError> {
        let (inner_rows, inner_cols) = inner.shape();
        // Keep the original cheap native preflight before extracting entries or
        // copying any raw matrix data into the portable verifier representation.
        if blocks.is_empty()
            || blocks.len() > 8
            || inner.len() > 64
            || inner_rows == 0
            || inner_cols == 0
            || inner_rows.saturating_mul(inner_cols) > 64
            || target.rows() == 0
            || target.cols() != inner_cols
            || target.as_slice().len() > 64
            || blocks
                .iter()
                .any(|block| block.rows() != target.rows() || block.cols() != inner_rows)
        {
            return Err(AdmissionError::ShapeOrLimit);
        }
        target.ensure_field::<crate::Prime<2>>()?;
        for block in &blocks {
            block.ensure_field::<crate::Prime<2>>()?;
        }
        let entries = inner.entries::<2>()?;
        let spec = verifier::ProblemSpec {
            inner_rows: u32::try_from(inner_rows).map_err(|_| AdmissionError::ShapeOrLimit)?,
            inner_cols: u32::try_from(inner_cols).map_err(|_| AdmissionError::ShapeOrLimit)?,
            output_rows: u32::try_from(target.rows()).map_err(|_| AdmissionError::ShapeOrLimit)?,
            labels: entries
                .iter()
                .map(|(label, cost)| verifier::Label {
                    values: label.as_slice().to_vec(),
                    cost: *cost,
                })
                .collect(),
            blocks: blocks
                .iter()
                .map(|block| block.as_slice().to_vec())
                .collect(),
            target: target.as_slice().to_vec(),
        };
        let verifier_problem = verifier::Problem::new(spec).map_err(map_verifier_error)?;
        if verifier_problem.identity() != problem_identity_legacy(&blocks, &entries, &target) {
            return Err(AdmissionError::ShapeOrLimit);
        }
        Ok(Self {
            blocks,
            entries,
            target,
            verifier_problem,
        })
    }
    pub fn identity(&self) -> ContentId {
        self.verifier_problem.identity()
    }
    pub fn assignments(&self) -> u64 {
        self.verifier_problem.assignments()
    }
    pub fn label_count(&self) -> usize {
        self.verifier_problem.label_count()
    }
    fn kept(&self, candidate: &ReductionCandidate) -> Result<Vec<bool>, AdmissionError> {
        candidate.identity()?;
        let coordinate = candidate.parameters.coordinate as usize;
        if coordinate >= self.entries[0].0.as_slice().len() {
            return Err(AdmissionError::Parameter);
        }
        Ok(self
            .entries
            .iter()
            .map(|(label, _)| label.as_slice()[coordinate] == candidate.parameters.value)
            .collect())
    }
}

// This is an adapter invariant only: the leaf crate is the authority for the
// actual identity. Keeping the legacy encoding here makes accidental drift loud.
fn problem_identity_legacy(
    blocks: &[Matrix],
    entries: &[(Matrix, u32)],
    target: &Matrix,
) -> ContentId {
    use sha2::{Digest as _, Sha256};
    fn matrix(hash: &mut Sha256, matrix: &Matrix) {
        hash.update((matrix.rows() as u64).to_le_bytes());
        hash.update((matrix.cols() as u64).to_le_bytes());
        hash.update(matrix.as_slice());
    }
    let mut hash = Sha256::new();
    hash.update(b"ergodis/binary-composition-problem/v1");
    hash.update((blocks.len() as u64).to_le_bytes());
    for block in blocks {
        matrix(&mut hash, block);
    }
    hash.update((entries.len() as u64).to_le_bytes());
    for (label, cost) in entries {
        matrix(&mut hash, label);
        hash.update(cost.to_le_bytes());
    }
    matrix(&mut hash, target);
    hash.finalize().into()
}

fn map_verifier_error(error: verifier::VerificationError) -> AdmissionError {
    match error {
        verifier::VerificationError::InputLimit | verifier::VerificationError::ShapeOrLimit => {
            AdmissionError::ShapeOrLimit
        }
        verifier::VerificationError::Parameter => AdmissionError::Parameter,
        verifier::VerificationError::Budget => AdmissionError::Budget,
        verifier::VerificationError::Record => AdmissionError::Receipt,
        verifier::VerificationError::Json(_) => AdmissionError::ShapeOrLimit,
    }
}

#[derive(Clone, Copy, Debug)]
pub struct CheckBudget {
    pub max_assignments: u64,
    /// Conservative bound on cell arithmetic, scratch initialization/stores,
    /// output clearing and comparisons. Not an instruction or wall-time bound;
    /// metadata and allocations are independently bounded by the fixed input caps.
    pub max_cell_updates: u64,
}

/// Portable, untrusted evidence record. There is intentionally no deserializer
/// for Admission; call replay_admission with the original problem and candidate.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AdmissionReceipt {
    pub schema: u32,
    pub problem: ContentId,
    pub candidate: ContentId,
    /// Source identity of the checker package that accepted the restriction.
    pub checker: ContentId,
    /// Source identity of the contract package the checker admits against.
    pub contract: ContentId,
    pub examined_assignments: u64,
    pub feasible_assignments: u64,
    pub retained_labels: u32,
}

#[derive(Clone, Debug)]
pub struct Admission {
    verified: verifier::VerifiedRestriction,
    receipt: AdmissionReceipt,
}

impl Admission {
    pub fn receipt(&self) -> &AdmissionReceipt {
        &self.receipt
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Counterexample {
    /// Canonical CostTable entry indices for a feasible tuple rejected by the candidate.
    pub choices: Vec<u32>,
    pub rejected_block: u32,
}

/// An admitted outcome carries the verification record and the receipt, which
/// are two content identities wider than a refutation's counterexample. One
/// outcome is produced per independent check, never inside a loop, so the
/// variant is held inline rather than behind an allocation.
#[derive(Clone, Debug)]
#[allow(clippy::large_enum_variant)]
pub enum AdmissionOutcome {
    Admitted(Admission),
    Refuted(Counterexample),
}

/// Execute the independent finite checker. The leaf verifier recomputes every
/// Cartesian tuple by direct GF(2) arithmetic and has no solver dependency.
pub fn check_reduction(
    problem: &CompositionProblem,
    candidate: &ReductionCandidate,
    budget: CheckBudget,
) -> Result<AdmissionOutcome, AdmissionError> {
    check_budget(problem, budget)?;
    let candidate_id = candidate.identity()?;
    check_prepared_reduction(problem, candidate.parameters, candidate_id, budget)
}

fn check_prepared_reduction(
    problem: &CompositionProblem,
    parameters: CoordinateParameters,
    candidate_id: ContentId,
    budget: CheckBudget,
) -> Result<AdmissionOutcome, AdmissionError> {
    match verifier::verify(
        &problem.verifier_problem,
        verifier::CoordinateRestriction {
            coordinate: parameters.coordinate,
            value: parameters.value,
        },
        verifier::VerificationBudget {
            max_assignments: budget.max_assignments,
            max_cell_updates: budget.max_cell_updates,
        },
    )
    .map_err(map_verifier_error)?
    {
        verifier::Outcome::Verified(verified) => {
            let record = verified.record();
            let receipt = AdmissionReceipt {
                schema: record.schema,
                problem: problem.identity(),
                candidate: candidate_id,
                checker: record.checker,
                contract: record.contract,
                examined_assignments: record.examined_assignments,
                feasible_assignments: record.feasible_assignments,
                retained_labels: record.retained_labels,
            };
            Ok(AdmissionOutcome::Admitted(Admission { verified, receipt }))
        }
        verifier::Outcome::Refuted(counterexample) => {
            Ok(AdmissionOutcome::Refuted(Counterexample {
                choices: counterexample.choices,
                rejected_block: counterexample.rejected_block,
            }))
        }
    }
}

fn check_budget(problem: &CompositionProblem, budget: CheckBudget) -> Result<(), AdmissionError> {
    if problem.assignments() > budget.max_assignments
        || problem.verifier_problem.required_cell_updates() > budget.max_cell_updates
    {
        Err(AdmissionError::Budget)
    } else {
        Ok(())
    }
}

/// Source identity of the leaf checker implementation. Existing v1 receipts
/// deliberately fail replay and must be independently rechecked.
pub fn checker_identity() -> ContentId {
    ergodis_verify::implementation_identity()
}

/// Source identity of the contract the leaf checker admits against. A receipt
/// names it beside the checker identity, so a change to the wire formats and
/// admission is distinguishable from a change to the checkers.
pub fn contract_identity() -> ContentId {
    ergodis_contract::implementation_identity()
}

#[derive(Debug)]
pub struct DiscoveryTrial {
    pub parameters: CoordinateParameters,
    pub receipt: Option<AdmissionReceipt>,
    pub counterexample: Option<Counterexample>,
}

#[derive(Debug)]
pub struct DiscoveredReduction {
    pub candidate: ReductionCandidate,
    pub admission: Admission,
}

#[derive(Debug)]
pub struct DiscoveryRun {
    pub trials: Vec<DiscoveryTrial>,
    pub best: Option<DiscoveredReduction>,
}

/// Run the existing ranked evolution driver over a bounded coordinate grammar.
/// This pilot is one finite generation, not open-ended autonomous synthesis.
/// The budget covers the worst-case aggregate checker work for ALL candidates;
/// it is not renewed independently for each trial. Refutations are retained.
pub fn discover_coordinate_reduction(
    problem: &CompositionProblem,
    theorem_origin: Origin,
    parameter_generator: ContentId,
    run: ContentId,
    budget: CheckBudget,
) -> Result<DiscoveryRun, AdmissionError> {
    theorem_origin.validate()?;
    let parameter_origin = Origin {
        kind: OriginKind::Generated,
        parents: Vec::new(),
        generator: parameter_generator,
        run,
    };
    let coordinates = problem.entries[0].0.as_slice().len();
    let candidate_count = coordinates * 2;
    let per_trial_cells = problem.verifier_problem.required_cell_updates();
    if problem.assignments() * candidate_count as u64 > budget.max_assignments
        || per_trial_cells * candidate_count as u64 > budget.max_cell_updates
    {
        return Err(AdmissionError::Budget);
    }
    let mut candidate = ReductionCandidate {
        parameters: CoordinateParameters {
            coordinate: 0,
            value: 0,
        },
        theorem_origin,
        parameter_origin,
    };
    let seeds = (0..coordinates).flat_map(|coordinate| {
        (0..=1).map(move |value| CoordinateParameters {
            coordinate: coordinate as u32,
            value,
        })
    });
    // Canonicalization and owned output preparation precede numerical trials.
    let mut identity = PreparedCandidateIdentity::new(&candidate)?;
    let mut candidate_ids = Vec::with_capacity(candidate_count);
    for parameters in seeds.clone() {
        candidate_ids.push(identity.identity(parameters)?);
    }
    let mut refutations = vec![[0u32; 8]; candidate_count];
    let mut trials = Vec::with_capacity(candidate_count);
    let summary = crate::evolve_ranked_streaming(
        seeds,
        crate::EvolutionConfig {
            generations: 1,
            beam_width: 1,
            max_candidates: candidate_count,
        },
        |_parameters, _children| {},
        |parameters| {
            let index = parameters.coordinate as usize * 2 + parameters.value as usize;
            check_prepared_reduction(problem, *parameters, candidate_ids[index], budget)
                .map_err(|error| error.to_string())
        },
        |left, right| {
            let retained = |score: &Result<AdmissionOutcome, String>| match score {
                Ok(AdmissionOutcome::Admitted(admission)) => admission.receipt.retained_labels,
                _ => u32::MAX,
            };
            retained(left).cmp(&retained(right))
        },
        |score| matches!(score, Ok(AdmissionOutcome::Admitted(_))),
        |trial| {
            #[cfg(test)]
            let _allocation_guard = ergodis_test_alloc::HotLoopAllocationGuard::enter();
            let (receipt, counterexample) = match &trial.score {
                Ok(AdmissionOutcome::Admitted(admission)) => {
                    (Some(admission.receipt.clone()), None)
                }
                Ok(AdmissionOutcome::Refuted(counterexample)) => {
                    let row = &mut refutations[trials.len()][..counterexample.choices.len()];
                    crate::slice_ops::copy_bytes_inline(
                        bytemuck::cast_slice_mut(row),
                        bytemuck::cast_slice(&counterexample.choices),
                    );
                    (
                        None,
                        Some(Counterexample {
                            choices: Vec::new(),
                            rejected_block: counterexample.rejected_block,
                        }),
                    )
                }
                Err(error) => return Err(error.clone()),
            };
            trials.push(DiscoveryTrial {
                parameters: trial.candidate,
                receipt,
                counterexample,
            });
            Ok(())
        },
    )
    .map_err(|error| AdmissionError::Discovery(error.to_string()))?;
    // Materialize the public, owned refutations only after evaluation ends.
    for (trial, choices) in trials.iter_mut().zip(refutations) {
        if let Some(counterexample) = &mut trial.counterexample {
            counterexample.choices = choices[..problem.blocks.len()].to_vec();
        }
    }
    let best = summary.best_admitted.and_then(|trial| match trial.score {
        Ok(AdmissionOutcome::Admitted(admission)) => {
            candidate.parameters = trial.candidate;
            Some(DiscoveredReduction {
                candidate,
                admission,
            })
        }
        _ => None,
    });
    Ok(DiscoveryRun { trials, best })
}

pub fn replay_admission(
    problem: &CompositionProblem,
    candidate: &ReductionCandidate,
    receipt: &AdmissionReceipt,
    budget: CheckBudget,
) -> Result<Admission, AdmissionError> {
    check_budget(problem, budget)?;
    let candidate_id = candidate.identity()?;
    let record = verifier::VerificationRecord {
        schema: receipt.schema,
        rule_version: verifier::RULE_VERSION,
        problem: receipt.problem,
        restriction: verifier::CoordinateRestriction {
            coordinate: candidate.parameters.coordinate,
            value: candidate.parameters.value,
        },
        checker: receipt.checker,
        contract: receipt.contract,
        examined_assignments: receipt.examined_assignments,
        feasible_assignments: receipt.feasible_assignments,
        retained_labels: receipt.retained_labels,
    };
    let verified = verifier::replay(
        &problem.verifier_problem,
        record.restriction,
        &record,
        verifier::VerificationBudget {
            max_assignments: budget.max_assignments,
            max_cell_updates: budget.max_cell_updates,
        },
    )
    .map_err(map_verifier_error)?;
    if receipt.problem != problem.identity() || receipt.candidate != candidate_id {
        return Err(AdmissionError::Receipt);
    }
    Ok(Admission {
        verified,
        receipt: receipt.clone(),
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Coverage {
    CompleteFiniteProblem,
    RestrictedOnly,
}

#[derive(Debug)]
pub struct ReductionRun {
    pub mode: SearchMode,
    pub coverage: Coverage,
    pub answer: Option<CompositionAnswer>,
    pub retained_labels: usize,
    pub transitions: u64,
}

/// Compile the candidate's retained labels into the existing solver. The full
/// problem and candidate identities are checked again when consuming Admission.
/// A heuristic run can use an admitted theorem too; mode is not evidence status.
/// Without admission, an absent result is only absence in the restricted search.
pub fn solve_reduction(
    problem: &CompositionProblem,
    candidate: &ReductionCandidate,
    mode: SearchMode,
    admission: Option<&Admission>,
) -> Result<ReductionRun, AdmissionError> {
    solve_bound_reduction(problem, candidate, mode, admission, false)
}

/// Same scoped admission boundary with the existing parallel composition backend.
#[cfg(feature = "parallel")]
pub fn solve_reduction_parallel(
    problem: &CompositionProblem,
    candidate: &ReductionCandidate,
    mode: SearchMode,
    admission: Option<&Admission>,
) -> Result<ReductionRun, AdmissionError> {
    solve_bound_reduction(problem, candidate, mode, admission, true)
}

fn solve_bound_reduction(
    problem: &CompositionProblem,
    candidate: &ReductionCandidate,
    mode: SearchMode,
    admission: Option<&Admission>,
    _parallel: bool,
) -> Result<ReductionRun, AdmissionError> {
    let candidate_id = candidate.identity()?;
    let coverage = if let Some(admission) = admission {
        if admission.receipt.problem != problem.identity()
            || admission.receipt.candidate != candidate_id
            || admission.verified.record().problem != problem.identity()
            || admission.verified.record().checker != checker_identity()
            || admission.verified.record().contract != contract_identity()
            || admission.verified.record().restriction
                != (verifier::CoordinateRestriction {
                    coordinate: candidate.parameters.coordinate,
                    value: candidate.parameters.value,
                })
        {
            return Err(AdmissionError::Binding);
        }
        Coverage::CompleteFiniteProblem
    } else if mode == SearchMode::ProofGenerating {
        return Err(AdmissionError::MissingAdmission);
    } else {
        Coverage::RestrictedOnly
    };
    let kept = problem.kept(candidate)?;
    let entries: Vec<_> = problem
        .entries
        .iter()
        .zip(kept)
        .filter(|(_, keep)| *keep)
        .map(|(entry, _)| entry.clone())
        .collect();
    let retained_labels = entries.len();
    let (answer, transitions) = if entries.is_empty() {
        (None, 0)
    } else {
        let first = &entries[0].0;
        let inner = CostTable::from_entries::<2>(first.rows(), first.cols(), entries)?;
        #[cfg(feature = "parallel")]
        let table = if _parallel {
            CompositionTable::compose_parallel::<2>(&problem.blocks, &inner)?
        } else {
            CompositionTable::compose::<2>(&problem.blocks, &inner)?
        };
        #[cfg(not(feature = "parallel"))]
        let table = CompositionTable::compose::<2>(&problem.blocks, &inner)?;
        (table.answer::<2>(&problem.target)?, table.transitions())
    };
    Ok(ReductionRun {
        mode,
        coverage,
        answer,
        retained_labels,
        transitions,
    })
}

#[derive(Debug, Error)]
pub enum AdmissionError {
    #[error("binary composition shape or bounded domain limit exceeded")]
    ShapeOrLimit,
    #[error("candidate parameter is outside the declared label shape or field")]
    Parameter,
    #[error("candidate derivation has invalid or unbounded ancestry")]
    Origin,
    #[error("independent checker budget is insufficient for the full declared domain")]
    Budget,
    #[error("proof-generating execution requires an independently checked admission")]
    MissingAdmission,
    #[error("admission does not bind this problem and candidate")]
    Binding,
    #[error("receipt does not match independently replayed evidence")]
    Receipt,
    #[error(transparent)]
    Composition(#[from] CompositionError),
    #[error(transparent)]
    Matrix(#[from] crate::MatrixError),
    #[error(transparent)]
    Serialization(#[from] serde_json::Error),
    #[error("candidate discovery failed: {0}")]
    Discovery(String),
}

#[cfg(test)]
mod tests;
