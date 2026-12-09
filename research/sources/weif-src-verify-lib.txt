#![cfg_attr(not(test), forbid(unsafe_code))]

//! Standalone bounded verifiers for Ergodis claims.
//!
//! This package deliberately has no dependency on Ergodis's optimization
//! kernels.  A verified capability is minted only by replaying its fixed,
//! complete finite checker. The formats a checker reads, and the admission
//! every verdict rests on, are `ergodis-contract`, which this package depends
//! on and which depends on nothing else here.

pub mod binary_composition;
pub mod composition_graph;
pub mod datalog_record;
mod datalog_store;
pub mod derivation;
pub mod family;
pub mod finite_lowering;
pub mod grounded;
pub mod layered;
pub mod min_plus_transition;
pub mod ranked;
pub(crate) mod ranked_completeness;
pub mod support;
pub mod weighted;

pub use datalog_store::DIRECT_LIMIT;

use sha2::{Digest as _, Sha256};
use std::sync::OnceLock;

/// A digest used to bind bounded inputs, claims, and verifier implementation.
pub type ContentId = [u8; 32];

/// Domain separation of the checker identity. It names the hashed list's
/// composition, so a list that gains or loses a module takes a new tag.
const IDENTITY_DOMAIN: &str = "ergodis/direct-binary-composition-check/v7";

/// Every source file of this package, with the bytes each contributes to the
/// implementation identity. `implementation_identity` hashes them in this
/// order and `sources_are_complete` fails when `src/` holds a module the list
/// does not name.
const HASHED_SOURCES: [(&str, &[u8]); 15] = [
    ("lib.rs", include_bytes!("lib.rs")),
    (
        "binary_composition.rs",
        include_bytes!("binary_composition.rs"),
    ),
    (
        "min_plus_transition.rs",
        include_bytes!("min_plus_transition.rs"),
    ),
    (
        "composition_graph.rs",
        include_bytes!("composition_graph.rs"),
    ),
    ("finite_lowering.rs", include_bytes!("finite_lowering.rs")),
    ("grounded.rs", include_bytes!("grounded.rs")),
    ("support.rs", include_bytes!("support.rs")),
    ("datalog_store.rs", include_bytes!("datalog_store.rs")),
    ("derivation.rs", include_bytes!("derivation.rs")),
    ("family.rs", include_bytes!("family.rs")),
    ("ranked.rs", include_bytes!("ranked.rs")),
    (
        "ranked_completeness.rs",
        include_bytes!("ranked_completeness.rs"),
    ),
    ("datalog_record.rs", include_bytes!("datalog_record.rs")),
    ("weighted.rs", include_bytes!("weighted.rs")),
    ("layered.rs", include_bytes!("layered.rs")),
];

/// Identity of all source that implements the present verifier package.
/// It identifies source provenance only, not a compiler, dependency graph, or
/// toolchain attestation. The contract a checker admits against carries its
/// own identity, `ergodis_contract::implementation_identity`, and a
/// verification record names both.
pub fn implementation_identity() -> ContentId {
    static IDENTITY: OnceLock<ContentId> = OnceLock::new();
    *IDENTITY.get_or_init(|| {
        #[cfg(test)]
        identity_tests::HASH_COMPUTATIONS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let mut hash = Sha256::new();
        hash.update(binary_composition::RULE_ID.as_bytes());
        hash.update(binary_composition::RULE_VERSION.to_le_bytes());
        hash.update(IDENTITY_DOMAIN.as_bytes());
        for (_, bytes) in HASHED_SOURCES {
            hash.update(bytes);
        }
        hash.finalize().into()
    })
}

#[cfg(test)]
mod tests {
    use super::HASHED_SOURCES;
    use std::collections::BTreeSet;
    use std::path::Path;

    /// The identity covers the whole package and hashes what it names. A module
    /// added to `src/` and left off the hashed list fails here, as does a list
    /// entry whose name and embedded bytes belong to different files. The list
    /// describes a flat source directory, so a module written as `foo/mod.rs`
    /// fails here too rather than escaping both the list and this check.
    #[test]
    fn sources_are_complete() {
        let source = Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/src"));
        let mut present: BTreeSet<String> = BTreeSet::new();
        for entry in std::fs::read_dir(source).expect("package source directory") {
            let entry = entry.expect("directory entry");
            let name = entry.file_name().to_string_lossy().into_owned();
            assert!(
                !entry.file_type().expect("entry kind").is_dir(),
                "{name} is a directory; the hashed list describes a flat source directory"
            );
            if name.ends_with(".rs") {
                present.insert(name);
            }
        }
        let listed: BTreeSet<&str> = HASHED_SOURCES.iter().map(|(name, _)| *name).collect();
        let present: BTreeSet<&str> = present.iter().map(String::as_str).collect();
        assert_eq!(listed, present);
        for (name, bytes) in HASHED_SOURCES {
            let read = std::fs::read(source.join(name)).expect("listed source file");
            assert_eq!(read, bytes, "{name} contributes another file's bytes");
        }
    }
}

#[cfg(test)]
#[path = "../tests/unit/implementation_identity.rs"]
mod identity_tests;

#[cfg(test)]
#[path = "../tests/support/ranked_facts.rs"]
mod ranked_fixtures;
