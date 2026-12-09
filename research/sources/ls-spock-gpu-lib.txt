//! GPU-accelerated bit-packed exact-state model checking for Spock (RFD0010).
//!
//! Lowers typed `spock_ir::Program` into a fixed-width bit-packed state machine (`PackedProgram`)
//! with 100% exact states (zero lossy fingerprints), verifies semantics via a packed CPU oracle,
//! and JIT-compiles directly to Apple Silicon Metal Shading Language (MSL 3.2) compute kernels.

pub mod cuda;
pub mod eval;
pub mod layout;
pub mod lower;
pub mod msl;
mod source;

#[cfg(target_os = "macos")]
pub mod metal_rt;

#[cfg(all(target_os = "linux", not(target_env = "musl")))]
pub mod cuda_rt;

use std::time::Instant;

use spock_engine::{Options, Outcome, Report, Seed};
use spock_ir::Program;

use crate::{
    eval::{PackedOutcome, run_packed_cpu},
    layout::{Ineligible, PackError},
    lower::lower,
};

#[cfg(target_os = "macos")]
pub use crate::metal_rt::GpuStats;

#[cfg(not(target_os = "macos"))]
#[derive(Clone, Debug, Default)]
pub struct GpuStats {
    pub compile_ms: f64,
    pub bfs_ms: f64,
    pub expand_ms: f64,
    pub claim_ms: f64,
    pub commit_ms: f64,
    pub rehash_ms: f64,
    pub grow_ms: f64,
    pub levels: u32,
    pub rehashes: u32,
    pub table_cap: usize,
    pub slab_cap: usize,
    pub state_words: usize,
    pub flat_actions: usize,
    pub max_tg_expand: usize,
}

/// Which execution backend to use for `PackedProgram`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Backend {
    /// Automatic native GPU backend: Apple Metal on macOS, NVIDIA CUDA on Linux.
    Auto,
    /// Native Metal GPU (macOS).
    Metal,
    /// Native NVIDIA CUDA GPU via `libcuda.so.1` (Linux).
    Cuda,
    /// Bit-packed CPU reference oracle (1:1 semantic verifier).
    PackedCpu,
}

/// Runs a lowered `PackedProgram` directly on the host platform's native GPU (Metal on macOS,
/// CUDA on Linux), bypassing CPU replay. Useful for raw GPU parity verification and benchmarks.
pub fn run_native_gpu(
    prog: &lower::PackedProgram,
    init_packed: &[Vec<u32>],
    init_generated: u64,
    max_distinct: Option<u64>,
) -> Result<(PackedOutcome, GpuStats), String> {
    #[cfg(target_os = "macos")]
    {
        metal_rt::run_metal(prog, init_packed, init_generated, max_distinct)
    }
    #[cfg(all(target_os = "linux", not(target_env = "musl")))]
    {
        cuda_rt::run_cuda(prog, init_packed, init_generated, max_distinct)
    }
    #[cfg(all(target_os = "linux", target_env = "musl"))]
    {
        let _ = (prog, init_packed, init_generated, max_distinct);
        Err("CUDA requires a dynamically linked Linux (glibc) build; install via `cargo install spock-cli`"
            .to_owned())
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = (prog, init_packed, init_generated, max_distinct);
        Err("no native GPU backend on this platform".to_owned())
    }
}

/// Result of attempting a GPU/packed check.
#[derive(Debug)]
#[allow(clippy::large_enum_variant)]
pub enum GpuCheckResult {
    /// Completed on the packed/GPU backend (or replayed via `spock_engine` on violation).
    Checked { report: Report, stats: GpuStats, int_bits: u32, replayed_on_cpu: bool },
    /// Model is outside the GPU-eligible subset; caller should fall back to `spock_engine::run`.
    Ineligible(Ineligible),
}

/// Extra GPU-specific options beyond `spock_engine::Options`.
#[derive(Clone, Copy, Debug, Default)]
pub struct GpuOptions {
    /// If true, check safety invariants, step properties, constraints, and deadlock on GPU
    /// even when the model also declares temporal liveness properties.
    pub skip_liveness: bool,
}

/// Runs model checking on `program` using the selected packed/GPU backend.
///
/// Automatically seeds initial states via `spock_engine::seed` (guaranteeing 100% TLC parity on
/// constants, assumptions, and initial-state checks), auto-widens signed `Int` fields across
/// `8 -> 16 -> 32` bits if needed, and replays on `spock_engine::run` if a violation or runtime
/// evaluation error occurs so the returned `Report` carries the exact shortest trace.
pub fn check(
    program: &Program,
    options: &Options,
    backend: Backend,
) -> Result<GpuCheckResult, String> {
    check_with_options(program, options, GpuOptions::default(), backend)
}

/// Same as [`check`], with explicit [`GpuOptions`].
pub fn check_with_options(
    program: &Program,
    options: &Options,
    gpu_options: GpuOptions,
    backend: Backend,
) -> Result<GpuCheckResult, String> {
    let t_total = Instant::now();
    if let Err(why) = lower::bitvec_eligibility(program) {
        return Ok(GpuCheckResult::Ineligible(why));
    }
    if let Err(why) = lower::nat_eligibility(program) {
        return Ok(GpuCheckResult::Ineligible(why));
    }
    if let Err(why) = lower::probability_eligibility(program) {
        return Ok(GpuCheckResult::Ineligible(why));
    }
    // Reject obvious GPU-ineligible models before seeding (P2-AP: avoids silently bypassing
    // liveness/unchecked handling or reporting "checked on GPU" for models that never ran there).
    if !program.model.symmetry.is_empty() {
        return Ok(GpuCheckResult::Ineligible(Ineligible::new(
            "symmetry sets are not yet supported on GPU",
        )));
    }
    if program.model.view.is_some() {
        return Ok(GpuCheckResult::Ineligible(Ineligible::new(
            "view functions are not yet supported on GPU",
        )));
    }
    if let Err(why) = lower::branching_eligibility(program) {
        return Ok(GpuCheckResult::Ineligible(why));
    }
    let seed = spock_engine::seed(program, options);
    let (consts, init_states, init_generated) = match seed {
        Seed::Done(_) => {
            return Ok(GpuCheckResult::Ineligible(Ineligible::new(
                "decided at the initial states",
            )));
        }
        Seed::Ready { consts, init_states, init_generated } => {
            (consts, init_states, init_generated)
        }
    };

    const INT_WIDTHS_SIGNED: &[u32] = &[6, 8, 16, 32];
    const INT_WIDTHS_U3: &[u32] = &[3, 6, 8, 16, 32];
    let int_widths = if lower::program_prefers_unsigned3(program, &init_states) {
        INT_WIDTHS_U3
    } else {
        INT_WIDTHS_SIGNED
    };
    const SEQ_CAPS: [u32; 4] = [3, 7, 15, 31];
    let mut int_idx = 0usize;
    let mut seq_idx = 0usize;

    loop {
        let int_bits = int_widths[int_idx];
        let seq_cap = SEQ_CAPS[seq_idx];
        // Defence in depth (P1-S, P1-Y): lower on a scoped thread with the engine's 256 MiB
        // stack, so lowering reaches its nesting limit (`MAX_LOWER_NESTING`), and falls back
        // to the CPU, long before the stack runs out.
        let lower_res = std::thread::scope(|s| {
            std::thread::Builder::new()
                .name("spock-gpu-lower".into())
                .stack_size(256 * 1024 * 1024)
                .spawn_scoped(s, || {
                    lower(
                        program,
                        &consts,
                        &init_states,
                        int_bits,
                        seq_cap,
                        gpu_options.skip_liveness,
                    )
                })
                .map_err(|e| Ineligible::new(format!("failed to spawn GPU lowering thread: {e}")))
                .and_then(|h| {
                    h.join().map_err(|_| Ineligible::new("GPU lowering panicked")).and_then(|r| r)
                })
        });
        let prog = match lower_res {
            Ok(p) => p,
            Err(inel) => return Ok(GpuCheckResult::Ineligible(inel)),
        };

        let mut widen_int = false;
        let mut widen_seq = false;
        let pack_res: Result<Vec<Vec<u32>>, PackError> = if init_states.len() >= 16_384 {
            let n_threads =
                std::thread::available_parallelism().map(usize::from).unwrap_or(4).min(12);
            let chunk_size = init_states.len().div_ceil(n_threads).max(1);
            let layout = &prog.layout;
            let chunks: Vec<Result<Vec<Vec<u32>>, PackError>> = std::thread::scope(|s| {
                let handles: Vec<_> = init_states
                    .chunks(chunk_size)
                    .map(|chunk| {
                        s.spawn(move || {
                            let mut out = Vec::with_capacity(chunk.len());
                            for st in chunk {
                                out.push(layout.pack_state(st)?);
                            }
                            Ok(out)
                        })
                    })
                    .collect();
                handles.into_iter().map(|h| h.join().expect("pack worker")).collect()
            });
            let mut merged = Vec::with_capacity(init_states.len());
            let mut err: Option<PackError> = None;
            for c in chunks {
                match c {
                    Ok(mut v) => merged.append(&mut v),
                    Err(e) => {
                        err = Some(e);
                        break;
                    }
                }
            }
            match err {
                Some(e) => Err(e),
                None => Ok(merged),
            }
        } else {
            let mut out = Vec::with_capacity(init_states.len());
            let mut err: Option<PackError> = None;
            for st in &init_states {
                match prog.layout.pack_state(st) {
                    Ok(words) => out.push(words),
                    Err(e) => {
                        err = Some(e);
                        break;
                    }
                }
            }
            match err {
                Some(e) => Err(e),
                None => Ok(out),
            }
        };
        let init_packed = match pack_res {
            Ok(v) => v,
            Err(PackError::IntOverflow { .. }) => {
                widen_int = true;
                Vec::new()
            }
            Err(PackError::SeqOverflow { .. }) => {
                widen_seq = true;
                Vec::new()
            }
            Err(PackError::RangeViolation { .. }) => {
                return Ok(GpuCheckResult::Ineligible(Ineligible::new(
                    "initial state violates field range",
                )));
            }
            Err(PackError::Unsupported(msg)) => {
                return Ok(GpuCheckResult::Ineligible(Ineligible::new(msg)));
            }
        };
        if widen_int {
            if int_idx + 1 < int_widths.len() {
                int_idx += 1;
                continue;
            }
            return Ok(GpuCheckResult::Ineligible(Ineligible::new(
                "unbounded Int field exceeded 32-bit GPU slot width",
            )));
        }
        if widen_seq {
            if seq_idx + 1 < SEQ_CAPS.len() {
                seq_idx += 1;
                continue;
            }
            return Ok(GpuCheckResult::Ineligible(Ineligible::new(
                "Seq<T> exceeded maximum GPU capacity 31",
            )));
        }

        let (outcome, stats) = match backend {
            Backend::PackedCpu => {
                let t = Instant::now();
                let out = run_packed_cpu(&prog, &init_packed, init_generated, options.max_distinct);
                let st = GpuStats {
                    bfs_ms: t.elapsed().as_secs_f64() * 1000.0,
                    state_words: prog.layout.words,
                    flat_actions: prog.actions.len(),
                    ..GpuStats::default()
                };
                (out, st)
            }
            Backend::Auto => {
                match run_native_gpu(&prog, &init_packed, init_generated, options.max_distinct) {
                    Ok(res) => res,
                    Err(reason) => {
                        return Ok(GpuCheckResult::Ineligible(Ineligible::new(format!(
                            "GPU execution failed: {reason}"
                        ))));
                    }
                }
            }
            Backend::Metal => {
                #[cfg(target_os = "macos")]
                {
                    match metal_rt::run_metal(
                        &prog,
                        &init_packed,
                        init_generated,
                        options.max_distinct,
                    ) {
                        Ok(res) => res,
                        Err(reason) => {
                            return Ok(GpuCheckResult::Ineligible(Ineligible::new(format!(
                                "Metal execution failed: {reason}"
                            ))));
                        }
                    }
                }
                #[cfg(not(target_os = "macos"))]
                {
                    return Ok(GpuCheckResult::Ineligible(Ineligible::new(
                        "Metal backend is only available on macOS",
                    )));
                }
            }
            Backend::Cuda => {
                #[cfg(all(target_os = "linux", not(target_env = "musl")))]
                {
                    match cuda_rt::run_cuda(
                        &prog,
                        &init_packed,
                        init_generated,
                        options.max_distinct,
                    ) {
                        Ok(res) => res,
                        Err(reason) => {
                            return Ok(GpuCheckResult::Ineligible(Ineligible::new(format!(
                                "CUDA execution failed: {reason}"
                            ))));
                        }
                    }
                }
                #[cfg(all(target_os = "linux", target_env = "musl"))]
                {
                    return Ok(GpuCheckResult::Ineligible(Ineligible::new(
                        "CUDA requires a dynamically linked Linux (glibc) build; install via `cargo install spock-cli`",
                    )));
                }
                #[cfg(not(target_os = "linux"))]
                {
                    return Ok(GpuCheckResult::Ineligible(Ineligible::new(
                        "CUDA backend is only available on Linux",
                    )));
                }
            }
        };

        if std::env::var_os("SPOCK_GPU_DEBUG").is_some() {
            eprintln!(
                "spock_gpu debug: total_bits={} words={} acts={} max_tg={} levels={} rehashes={} table_cap={} slab_cap={} | jit={:.1}ms bfs={:.1}ms (expand={:.1} claim={:.1} commit={:.1} rehash={:.1} grow={:.1})",
                prog.layout.total_bits,
                stats.state_words,
                stats.flat_actions,
                stats.max_tg_expand,
                stats.levels,
                stats.rehashes,
                stats.table_cap,
                stats.slab_cap,
                stats.compile_ms,
                stats.bfs_ms,
                stats.expand_ms,
                stats.claim_ms,
                stats.commit_ms,
                stats.rehash_ms,
                stats.grow_ms,
            );
        }

        match outcome {
            PackedOutcome::IntOverflow => {
                if int_idx + 1 < int_widths.len() {
                    int_idx += 1;
                    continue;
                }
                return Ok(GpuCheckResult::Ineligible(Ineligible::new(
                    "unbounded Int field exceeded 32-bit GPU slot width",
                )));
            }
            PackedOutcome::SeqOverflow => {
                if seq_idx + 1 < SEQ_CAPS.len() {
                    seq_idx += 1;
                    continue;
                }
                return Ok(GpuCheckResult::Ineligible(Ineligible::new(
                    "Seq<T> exceeded maximum GPU capacity 31",
                )));
            }
            PackedOutcome::SetDomainExceeded => {
                return Ok(GpuCheckResult::Ineligible(Ineligible::new(
                    "runtime set element exceeded finite GPU bitset domain",
                )));
            }
            PackedOutcome::LoopBudgetExceeded => {
                return Ok(GpuCheckResult::Ineligible(Ineligible::new(
                    "a loop with runtime bounds exceeded the GPU per-thread loop budget",
                )));
            }
            PackedOutcome::Ok { distinct, generated, depth } => {
                let report = Report {
                    outcome: Outcome::Ok,
                    distinct,
                    generated,
                    depth,
                    elapsed: t_total.elapsed(),
                    unchecked: Vec::new(),
                };
                return Ok(GpuCheckResult::Checked {
                    report,
                    stats,
                    int_bits,
                    replayed_on_cpu: false,
                });
            }
            PackedOutcome::MaxDistinctExceeded { distinct, generated, depth } => {
                let max = options.max_distinct.unwrap_or(distinct);
                let report = Report {
                    outcome: Outcome::Error {
                        message: format!("stopped after {distinct} distinct states (limit {max})"),
                        span: None,
                        trace: Vec::new(),
                    },
                    distinct,
                    generated,
                    depth,
                    elapsed: t_total.elapsed(),
                    unchecked: Vec::new(),
                };
                return Ok(GpuCheckResult::Checked {
                    report,
                    stats,
                    int_bits,
                    replayed_on_cpu: false,
                });
            }
            PackedOutcome::InvariantViolated { .. }
            | PackedOutcome::StepPropertyViolated { .. }
            | PackedOutcome::Deadlock { .. }
            | PackedOutcome::EvalError => {
                // Violation or runtime eval error: replay via Cranelift CPU for exact trace.
                let report = spock_engine::check(program, options);
                return Ok(GpuCheckResult::Checked {
                    report,
                    stats,
                    int_bits,
                    replayed_on_cpu: true,
                });
            }
        }
    }
}
