//! The `.spock` language's lexer, parser and syntax tree (RFD0001).
//!
//! [`parse`] turns a file into an [`ast::File`] with spans. It resolves no names and checks
//! no types: `spock_types` does, and lowers the tree to `spock_ir`.

pub mod ast;
mod diagnostic;
mod files;
mod formatter;
pub mod lexer;
mod parser;

pub use diagnostic::{Diagnostic, Span, line_col};
pub use files::{Disk, FileIdentity, FileIdentityError, Files, SourceRoot, SourceRootError};
pub use formatter::format;
pub use parser::{parse, parse_changes, parse_expr, parse_path};
