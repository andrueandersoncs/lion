//! SMT-backed bounded symbolic checking and automatic inductive proofs for spock (RFD0009).
//!
//! Translates [`spock_ir::Program`] into typed SMT-LIB2 and checks it with an external solver
//! (`z3` by default, or `cvc5`):
//!
//! - [`check_symbolic`]: bounded symbolic model checking up to `depth` steps (Apalache's niche).
//! - [`prove`]: automatic inductive-invariant proofs split per `(action, conjunct)` in parallel,
//!   with decoded two-state counterexamples to induction (TLAPS's common case).
//! - [`prove_with_progress`] and [`triage_failure_ctis_with_progress`]: the same, reporting
//!   typed live progress (phases, the obligation plan, each obligation's outcome, triage depths)
//!   to a caller's observer.

mod cache;
mod cdcl;
mod decode;
mod encode;
mod epr;
mod evidence;
mod progress;
mod prove;
mod sexp;
mod solver;
mod source;
mod stack;
mod symbolic;

pub use decode::DecodedState;
pub use encode::EncodeError;
pub use evidence::{CtiReachability, ObligationKind};
pub use progress::{
    ObligationId, ObligationOutcome, ObligationPlan, ProofSource, ProveEvent, ProveObserver,
    ProvePhase, TriageEvent, TriageObserver, TriageVerdict,
};
pub use prove::{
    Cti, Failure, ProveOptions, ProveOutcome, ProveReport, UnknownObligation, prove,
    prove_with_progress,
};
pub use solver::Solver;
pub use symbolic::{
    SymbolicOptions, SymbolicOutcome, SymbolicReport, TriageOptions, check_symbolic,
    triage_cti_reachability, triage_failure_ctis, triage_failure_ctis_with_progress,
};
