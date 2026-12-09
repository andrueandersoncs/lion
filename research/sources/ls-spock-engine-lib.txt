//! Spock's engine (RFD0004): it compiles a checked model, a [`spock_ir::Program`], to
//! register bytecode over machine words, and checks it breadth first on every core, with one
//! lock-free set of the states seen so far.

pub mod hash;
pub mod probability;
pub mod report;
pub mod seen;
pub(crate) mod store;
pub mod word;

mod bitvec;
pub(crate) mod branch;
pub(crate) mod clock;
pub(crate) mod code;
pub(crate) mod compile;
pub mod cover;
pub(crate) mod hoist;
pub(crate) mod layout;
pub(crate) mod live;
pub(crate) mod order;
pub(crate) mod past;
pub(crate) mod properties;
pub mod requires;
pub(crate) mod rt;
pub(crate) mod search;
pub(crate) mod split;
pub(crate) mod symmetry;
pub(crate) mod threads;
pub mod trace;
pub(crate) mod types;
pub(crate) mod vm;
pub mod writes;

pub use report::{Coverage, Ending, Options, Outcome, Report, State, Status, Value};
pub use rt::MAX_ELEMENTS;
pub use search::Seed;

/// What runs a model's compiled code (RFD0004, RFD0011). Both give the same answers; the
/// machine code is faster.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Backend {
    /// Machine code, which Cranelift makes at run time. There is none in wasm, where no code
    /// may be made at run time.
    MachineCode,
    /// The VM's loop, which runs the bytecode an instruction at a time.
    Vm,
}

impl Default for Backend {
    /// In wasm, always the VM. Natively, `SPOCK_VM=1` selects the VM; unset, empty,
    /// or exactly `0` selects machine code. Other nonempty values also select the VM.
    fn default() -> Backend {
        let wasm = cfg!(target_family = "wasm");
        let flag = if wasm { None } else { std::env::var_os("SPOCK_VM") };
        Self::automatic(wasm, flag.as_deref())
    }
}

impl Backend {
    fn automatic(wasm: bool, flag: Option<&std::ffi::OsStr>) -> Self {
        if wasm || flag.is_some_and(|value| !value.is_empty() && value != "0") {
            Self::Vm
        } else {
            Self::MachineCode
        }
    }
}

/// Checks `program` on `options.workers` cores. Everything the engine can't do, from a
/// construct it doesn't compile yet to an error while checking, is an [`Outcome::Error`].
pub fn check(program: &spock_ir::Program, options: &Options) -> Report {
    check_on(program, options, Backend::default())
}

/// [`check`], with the code run by `backend`.
pub fn check_on(program: &spock_ir::Program, options: &Options, backend: Backend) -> Report {
    search::check(program, options, backend)
}

/// [`check`], and then, if nothing was violated, the actions of `next` with a shortest
/// behavior ending in a step of each, and those no reachable state takes (RFD0016).
/// A failed check has no coverage. A state-limit stop retains partial coverage: consult
/// [`Coverage::complete`] before interpreting a missing witness. Constraints qualify
/// unreachability; under symmetry witnesses retain the concrete atoms actually explored.
pub fn cover_actions(program: &spock_ir::Program, options: &Options) -> (Report, Option<Coverage>) {
    search::cover_actions(program, options, Backend::default())
}

/// Evaluates `program`'s constants, assumptions, and initial states (checking `TypeOK`,
/// invariants, and state constraints on every initial state with full TLC parity), returning
/// either a finished [`Report`] or the decoded constants and initial frontier states for an
/// alternate backend (such as `spock_gpu`).
pub fn seed(program: &spock_ir::Program, options: &Options) -> Seed {
    search::seed(program, options, Backend::default())
}

/// Checks a trace of a system's run against `program`'s model (RFD0008): whether some
/// behavior of the model matches every event of `trace`, and if none does, the first event no
/// behavior explains and why. Everything that stops the check before it has an answer is a
/// [`trace::Outcome::Error`].
pub fn validate(
    program: &spock_ir::Program,
    trace: &spock_ir::Trace,
    options: &trace::Options,
) -> trace::Report {
    validate_on(program, trace, options, Backend::default())
}

/// [`validate`], with the code run by `backend`.
pub fn validate_on(
    program: &spock_ir::Program,
    trace: &spock_ir::Trace,
    options: &trace::Options,
    backend: Backend,
) -> trace::Report {
    crate::trace::validate(program, trace, options, backend)
}

#[cfg(test)]
mod backend_tests {
    use std::ffi::OsStr;

    use super::Backend;

    #[test]
    fn native_vm_flag_is_off_when_unset_empty_or_zero() {
        for flag in [None, Some(""), Some("0")] {
            assert_eq!(Backend::automatic(false, flag.map(OsStr::new)), Backend::MachineCode);
        }
    }

    #[test]
    fn native_vm_flag_accepts_nonempty_values_other_than_zero() {
        for flag in ["1", "true", "legacy", "00"] {
            assert_eq!(Backend::automatic(false, Some(OsStr::new(flag))), Backend::Vm);
        }
    }

    #[test]
    fn wasm_always_selects_vm() {
        for flag in [None, Some(""), Some("0"), Some("1")] {
            assert_eq!(Backend::automatic(true, flag.map(OsStr::new)), Backend::Vm);
        }
    }
}
