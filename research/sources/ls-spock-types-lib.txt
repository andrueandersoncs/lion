//! Names, types and lowering (RFD0001): from a parsed `.spock` file and one of its models to
//! a [`spock_ir::Program`] the engine compiles.
//!
//! The checker computes each expression's type from its parts, and checks it against the
//! type its position declares. Nothing is inferred: there are no type variables, and an
//! empty literal (`{}`, `[]`, `None`) needs a position that says its type.
//!
//! [`trace()`] reads a trace of a system's run, typed against a program's model, for the engine
//! to check (RFD0008).

mod files;
mod lower;
mod order;
mod trace;

use std::fmt;

use spock_syntax::{Diagnostic, ast};

pub use lower::{
    lower, lower_abstract, lower_with_expect, lower_with_expect_abstract, lower_with_expect_files,
};
pub use spock_syntax::{Disk, FileIdentity, FileIdentityError, Files, SourceRoot, SourceRootError};
pub use trace::trace;

#[inline(always)]
pub(crate) fn grow_stack<R>(f: impl FnOnce() -> R) -> R {
    #[cfg(not(target_arch = "wasm32"))]
    {
        stacker::maybe_grow(128 * 1024, 2 * 1024 * 1024, f)
    }
    #[cfg(target_arch = "wasm32")]
    {
        f()
    }
}

/// What outcome `spock test` expects a model to produce. Without `expect = ..;`, a model
/// expects [`Expect::Ok`].
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum Expect {
    #[default]
    Ok,
    Deadlock,
    /// Any false assumption, or the one named.
    Assumption(Option<String>),
    /// Any violated invariant (including range checks), or the one named.
    Invariant(Option<String>),
    /// Any violated step property, or the one named.
    StepProperty(Option<String>),
    /// Any violated temporal property, or the one named.
    Property(Option<String>),
}

impl fmt::Display for Expect {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Expect::Ok => f.write_str("ok"),
            Expect::Deadlock => f.write_str("deadlock"),
            Expect::Assumption(None) => f.write_str("assumption"),
            Expect::Assumption(Some(n)) => write!(f, "assumption({n})"),
            Expect::Invariant(None) => f.write_str("invariant"),
            Expect::Invariant(Some(n)) => write!(f, "invariant({n})"),
            Expect::StepProperty(None) => f.write_str("step_property"),
            Expect::StepProperty(Some(n)) => write!(f, "step_property({n})"),
            Expect::Property(None) => f.write_str("property"),
            Expect::Property(Some(n)) => write!(f, "property({n})"),
        }
    }
}

/// A lowered model and what `spock test` expects of it.
#[derive(Clone, Debug)]
pub struct Loaded {
    pub program: spock_ir::Program,
    pub expect: Expect,
}

/// The names of the file's models, in order.
pub fn models(file: &ast::File) -> Vec<String> {
    file.items
        .iter()
        .filter_map(|item| match item {
            ast::Item::Model(m) => Some(m.name.text.clone()),
            _ => None,
        })
        .collect()
}

/// Parses `source` and lowers `model` (or its only model) to a program, or gives the first
/// error, in the order the file is written.
pub fn load(
    path: &str,
    source: &str,
    model: Option<&str>,
) -> Result<spock_ir::Program, Diagnostic> {
    load_all(path, source, model).map_err(|mut errors| errors.remove(0))
}

/// Parses `source` and lowers `model` (or its only model) to a program, or gives the errors
/// lowering finds, in the order the file is written: one for each constant, function and
/// action with an error in its value or body. A parse error stops at the first. The modules
/// the file uses are read from disk, under the root [`SourceRoot::infer`] finds for `path`.
pub fn load_all(
    path: &str,
    source: &str,
    model: Option<&str>,
) -> Result<spock_ir::Program, Vec<Diagnostic>> {
    let root = SourceRoot::infer(path);
    let entry = Entry { path, source, root: &root, files: &Disk };
    load_entry(entry, model, Constants::Bound).map(|loaded| loaded.program)
}

/// As [`load_all`], reading modules through `files` under [`SourceRoot::infer`].
/// Use [`load_entry`] to supply an explicit root.
pub fn load_all_with(
    path: &str,
    source: &str,
    model: Option<&str>,
    files: &dyn Files,
) -> Result<spock_ir::Program, Vec<Diagnostic>> {
    let root = SourceRoot::infer(path);
    let entry = Entry { path, source, root: &root, files };
    load_entry(entry, model, Constants::Bound).map(|loaded| loaded.program)
}

/// A source graph's entry file, and where the modules it uses are found (RFD0020).
#[derive(Clone, Copy)]
pub struct Entry<'a> {
    /// The entry's path, as diagnostics name it, and as `files` reads it.
    pub path: &'a str,
    /// The entry's text.
    pub source: &'a str,
    /// Where every `use` of the graph, in the entry or in a module it uses, names its module
    /// from.
    pub root: &'a SourceRoot,
    /// Reads the modules: [`Disk`], or a reader that never touches the disk.
    pub files: &'a dyn Files,
}

/// What a model must give the abstract types and constants it leaves to models.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Constants {
    /// Every one has a value, for checking states.
    Bound,
    /// Any may stay abstract, for `spock prove` and `spock check --symbolic` (RFD0009).
    Abstract,
}

/// Parses `entry` and lowers `model` (or its only model), with every module it uses, to a
/// program, as [`load_all`] does; and also returns what the model's `expect` setting expects
/// of it.
pub fn load_entry(
    entry: Entry<'_>,
    model: Option<&str>,
    constants: Constants,
) -> Result<Loaded, Vec<Diagnostic>> {
    let file = spock_syntax::parse(entry.source).map_err(|d| vec![d])?;
    let origin = lower::Origin { path: entry.path, root: entry.root, files: entry.files };
    lower::lower_graph(&file, &origin, model, constants == Constants::Abstract)
}

/// As [`load_all`], and also returns what the model's `expect` setting expects of it.
pub fn load_with_expect(
    path: &str,
    source: &str,
    model: Option<&str>,
) -> Result<Loaded, Vec<Diagnostic>> {
    let file = spock_syntax::parse(source).map_err(|d| vec![d])?;
    lower_with_expect(&file, path, model)
}

/// As [`load_all`], but leaves unbound abstract `type T;` and `const C: Ty;` declarations
/// abstract ([`spock_ir::TypeDefKind::Abstract`] and `Const.value == None`) for `spock prove`
/// and `spock check --symbolic` (RFD0009).
pub fn load_abstract(
    path: &str,
    source: &str,
    model: Option<&str>,
) -> Result<spock_ir::Program, Vec<Diagnostic>> {
    load_with_expect_abstract(path, source, model).map(|loaded| loaded.program)
}

/// As [`load_abstract`], and also returns what the model's `expect` setting expects of it.
pub fn load_with_expect_abstract(
    path: &str,
    source: &str,
    model: Option<&str>,
) -> Result<Loaded, Vec<Diagnostic>> {
    let file = spock_syntax::parse(source).map_err(|d| vec![d])?;
    lower_with_expect_abstract(&file, path, model)
}
