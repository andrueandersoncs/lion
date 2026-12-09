//! The `spock` command. `check`, `prove`, `test` and bare `spock` run the same model suite
//! (RFD0021): recursive `./spec` discovery or explicit paths, selection, one worker budget,
//! and typed expectation assessment. `--ignore-expect` gives raw actual-outcome exits.
//! `check`/`prove --json` keep each engine's actual report as JSON lines; `test --json` keeps
//! the version-1 aggregate contract. `trace` never grades conformance by model expectations.

mod fmt_cmd;
mod generate;
mod proof_progress;
mod prove;
mod source;
mod specs;
mod suite;
mod test_cmd;
mod trace;
mod types_cmd;

use std::process::ExitCode;

use clap::Parser as _;
use spock_ir::Program;
use spock_report::{Sources, json};
use spock_syntax::Span;

/// The exit code for an error in the spec, as TLC's.
const SPEC_ERROR: u8 = 150;

/// spock's skill for coding agents, which `spock skill` prints.
const SKILL: &str = include_str!("../SKILL.md");

/// 🖖 Spock: a modern, statically typed, natively compiled model checking and proof language.
///
/// With no subcommand, runs `spock test` across `.spock` files under `./spec`
/// (or any paths and test options passed directly, as `spock`, `spock specs/`, or
/// `spock --filter foo`).
#[derive(clap::Parser)]
#[command(name = "spock", version, args_conflicts_with_subcommands = true)]
struct Cli {
    #[command(subcommand)]
    command: Option<Command>,
    #[command(flatten)]
    test: test_cmd::TestArgs,
}

#[derive(clap::Subcommand)]
enum Command {
    /// Check every selected model against its expectation; defaults to recursive ./spec.
    ///
    /// --ignore-expect gives raw actual-outcome exits. --symbolic runs bounded symbolic
    /// checking via SMT; eligible abstract models are automatically proved otherwise.
    Check(CheckArgs),
    /// Format .spock files; without paths, recursively format ./spec.
    ///
    /// Use --check for CI, or - to format stdin to stdout. Invalid source is never written.
    Fmt(fmt_cmd::Args),
    /// Prove every selected model by induction; defaults to recursive ./spec.
    ///
    /// Reports actual obligations, CTIs and unchecked requirements, and assesses each model's
    /// expectation. --ignore-expect preserves raw proof outcome exits.
    Prove(prove::ProveArgs),
    /// Check a trace of a system's run against a model of a `.spock` file (RFD0008).
    ///
    /// The trace is JSON lines, as `spock check --json` writes a behavior's steps, or a
    /// behavior as `spock check` prints one. What a state of the trace leaves out is unknown,
    /// and so is `_` (`null` in JSON). The exit code is 0 when a behavior of the model matches
    /// the trace, 12 or 13 when one does and an invariant or a property fails on it, 14 when
    /// none does, 16 when it matches but misses a coverage gate, and 150 for an error in the
    /// spec or the trace, or while checking it.
    Trace(trace::TraceArgs),
    /// Emit TypeScript types for the JSON trace of a model of a `.spock` file.
    Types(types_cmd::TypesArgs),
    /// Discover model-derived test opportunities; search explicitly or select one ID.
    Generate(generate::Args),
    /// Check every model in `.spock` files and directories against its `expect` setting.
    ///
    /// Models run in parallel, with the cache. Without `expect = ..;`, a model expects `ok`;
    /// bug models can declare `expect = invariant(State::safe);`, `expect = property;`,
    /// `expect = deadlock;`, and so on. Exits 0 when every model matches and 1 when any fails.
    Test(test_cmd::TestArgs),
    /// Print spock's skill for coding agents: how to write, check and trace specs.
    ///
    /// It is a SKILL.md, whose name and description tell an agent when to read it. To install
    /// it: mkdir -p ~/.agents/skills/spock && spock skill > ~/.agents/skills/spock/SKILL.md
    Skill,
}

#[derive(clap::Args)]
struct CheckArgs {
    #[command(flatten)]
    suite: suite::SuiteArgs,
    /// Stop with an error once N distinct states are found.
    #[arg(long, value_name = "N")]
    max_distinct: Option<u64>,
    /// Print the selected models' IR instead of checking them.
    #[arg(long, conflicts_with_all = ["json", "quiet"])]
    ir: bool,
    /// Run GPU-accelerated bit-packed exact-state model checking when eligible (RFD0010),
    /// falling back to the CPU engine otherwise.
    #[arg(long, conflicts_with = "symbolic")]
    gpu: bool,
    /// Run bounded symbolic model checking via SMT instead of explicit-state search (RFD0009).
    #[arg(long)]
    symbolic: bool,
    /// Maximum step depth for `--symbolic` [default: 10].
    #[arg(long, value_name = "N", default_value_t = 10)]
    depth: usize,
    /// SMT solver for `--symbolic` (`z3` or `cvc5`).
    #[arg(long, value_enum, default_value_t = prove::SolverArg::Z3)]
    solver: prove::SolverArg,
    /// Per-query solver timeout in seconds for `--symbolic` [default: 30].
    #[arg(long, value_name = "SECS", default_value_t = 30)]
    timeout: u64,
    /// Print the SMT-LIB2 transcript when running `--symbolic`.
    #[arg(long)]
    dump_smt: bool,
}

fn main() -> ExitCode {
    let cli = Cli::parse();
    match cli.command {
        Some(Command::Check(args)) => check(args),
        Some(Command::Fmt(args)) => fmt_cmd::run(args),
        Some(Command::Prove(args)) => prove::run(args),
        Some(Command::Trace(args)) => trace::run(args),
        Some(Command::Types(args)) => types_cmd::run(args),
        Some(Command::Generate(args)) => generate::run(args),
        Some(Command::Test(args)) => test_cmd::run(args),
        Some(Command::Skill) => {
            print!("{SKILL}");
            ExitCode::SUCCESS
        }
        None => test_cmd::run(cli.test),
    }
}

/// A spec that didn't load: what to print for people, and the first error, for a report.
struct NotLoaded {
    /// Every error, rendered.
    text: String,
    message: String,
    location: Option<json::Location>,
}

/// Single-model tools use the same fixed import-root policy as suites (RFD0020).
fn load_with_root(
    spec: &str,
    model: Option<&str>,
    root: Option<&std::path::Path>,
) -> Result<(String, Program), NotLoaded> {
    let source = std::fs::read_to_string(spec).map_err(|err| NotLoaded {
        text: format!("{spec}: {err}\n"),
        message: err.to_string(),
        location: None,
    })?;
    let root = match root {
        Some(dir) => spock_types::SourceRoot::new(dir),
        None => spock_types::SourceRoot::infer_on_disk(spec).map_err(|error| NotLoaded {
            text: format!("{spec}: {error}\n"),
            message: error.to_string(),
            location: None,
        })?,
    };
    let constants = spock_types::Constants::Bound;
    let loaded = spock_types::load_entry(
        spock_types::Entry { path: spec, source: &source, root: &root, files: &spock_report::Disk },
        model,
        constants,
    )
    .map(|loaded| loaded.program);
    let diagnostics = match loaded {
        Ok(program) => return Ok((source, program)),
        Err(diagnostics) => diagnostics,
    };
    let text = spock_report::diagnostics(&diagnostics, spec, &source, in_color(&std::io::stderr()));
    // A report has one outcome, the first error; the text has every one.
    let Some(first) = diagnostics.first() else {
        return Err(NotLoaded {
            text: format!("{spec}: model loading failed without a diagnostic\n"),
            message: "model loading failed without a diagnostic".to_owned(),
            location: None,
        });
    };
    let location = Some(match &first.file {
        Some(path) if path != spec => {
            location(path, &std::fs::read_to_string(path).unwrap_or_default(), first.span)
        }
        _ => location(spec, &source, first.span),
    });
    Err(NotLoaded { text, message: first.message.clone(), location })
}

fn check(args: CheckArgs) -> ExitCode {
    if args.ir {
        return suite::inspect(args.suite, args.symbolic);
    }
    let engine = if args.symbolic {
        suite::run::Engine::Symbolic(suite::run::SymbolicSettings {
            solver: args.solver.into(),
            depth: args.depth,
            timeout: std::time::Duration::from_secs(args.timeout),
            dump_smt: args.dump_smt,
        })
    } else {
        suite::run::Engine::Explicit {
            gpu: args.gpu,
            max_distinct: args.max_distinct,
            proof: suite::run::ProofSettings::default(),
        }
    };
    suite::execute(args.suite, engine, suite::CommandKind::Check)
}

/// Where `span` is in the spec or a file it uses, for a report.
fn span_location(sources: &Sources, span: spock_ir::Span) -> Option<json::Location> {
    let (path, source) = sources.source(span)?;
    Some(location(&path, &source, Span { lo: span.lo, hi: span.hi }))
}

/// Whether to print to `stream` in color: when it's a terminal, unless `NO_COLOR` is set.
fn in_color(stream: &impl std::io::IsTerminal) -> bool {
    stream.is_terminal() && std::env::var_os("NO_COLOR").is_none()
}

fn location(path: &str, source: &str, span: Span) -> json::Location {
    json::Location::at(path, source, span.lo)
}
