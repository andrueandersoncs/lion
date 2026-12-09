//! Checks a model, answered from the cache when nothing the answer depends on changed
//! (RFD0002, stage 1: results).
//!
//! A report's key is the spock build, the lowered program with its spans, and the options that
//! change the answer. The program is what the engine reads, so the key covers every file the
//! model was lowered from and nothing else. The worker count isn't in it: the engine reports the
//! same with any number of workers, violations included (RFD0004).
//!
//! The cache never changes an answer: anything missing, corrupt or unreadable is a miss, and
//! anything unwritable is skipped.

use std::{
    path::{Path, PathBuf},
    sync::Mutex,
    time::SystemTime,
};

use serde::{Deserialize, Serialize};
use spock_cache::{BuildId, CacheDir, Digest, Generation, Retention, Store};
use spock_engine::{Options, Report};
use spock_ir::Program;

/// The on-disk layout. Another version's directory is never read.
const FORMAT: &str = "v1";
/// Where the digests of the binaries that used the cache are remembered.
const BUILDS: &str = "builds";
/// Where reports are kept, by key.
const STORE: &str = "store";
/// How long reports are kept. A generation is one check that found something new, so a sweep of
/// the paired models is 150 of them, and this keeps a few builds' sweeps. Reports are small (the
/// 150 models' take 36 KB), and the store is read whole on every check: the size cap bounds that.
const RETENTION: Retention = Retention { generations: 4096, max_bytes: 16 << 20 };

/// A cache of reports, for the running build.
pub struct Cache {
    dir: CacheDir,
    build: BuildId,
    /// Serializes read-modify-write of `STORE` when several threads check models in parallel.
    write: Mutex<()>,
}

impl Cache {
    /// The cache in `path`, created if needed. `None` if it can't be created, or the running
    /// binary can't be read to tell its build: then a check runs without a cache.
    pub fn open(path: &Path) -> Option<Cache> {
        let dir = CacheDir::open(&path.join(FORMAT))?;
        let build = BuildId::current(&dir, BUILDS)?;
        Some(Cache { dir, build, write: Mutex::new(()) })
    }

    /// Where the cache is unless a run says otherwise: `$SPOCK_CACHE_DIR`, or spock's folder in
    /// the user's cache directory, which every worktree shares.
    pub fn default_path() -> Option<PathBuf> {
        if let Some(dir) = std::env::var_os("SPOCK_CACHE_DIR") {
            return Some(dir.into());
        }
        let home = || std::env::var_os("HOME").map(PathBuf::from);
        if cfg!(target_os = "macos") {
            return Some(home()?.join("Library/Caches/spock"));
        }
        match std::env::var_os("XDG_CACHE_HOME") {
            Some(dir) => Some(PathBuf::from(dir).join("spock")),
            None => Some(home()?.join(".cache/spock")),
        }
    }

    /// Merges what a run used and found into the store as it is on disk now, so that runs side
    /// by side lose as little as possible.
    fn commit(&self, generation: &Generation) {
        let _guard = self.write.lock().unwrap_or_else(|e| e.into_inner());
        let mut store: Store = self.dir.read(STORE).unwrap_or_default();
        if store.commit(generation, RETENTION) {
            self.dir.write(STORE, &store);
        }
    }
}

/// A report, and where it came from.
pub struct Checked {
    pub report: Report,
    pub source: Source,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    /// The engine checked the model.
    Checked,
    /// The report of an earlier run of the same build on the same program and options, which
    /// finished at `when`.
    Cache { when: SystemTime },
}

impl Source {
    /// What to tell a person about where the report came from, if it wasn't this run's check:
    /// "answered from the cache (checked 2026-11-29T10:31:07Z)".
    pub fn note(&self) -> Option<String> {
        match self {
            Source::Checked => None,
            Source::Cache { when } => Some(format!(
                "answered from the cache (checked {})",
                humantime::format_rfc3339_seconds(*when)
            )),
        }
    }
}

/// What the cache keeps for a key.
#[derive(Serialize, Deserialize)]
struct Kept {
    report: Report,
    when: SystemTime,
}

/// What a report depends on.
#[derive(Serialize)]
struct Key<'a> {
    format: &'static str,
    build: BuildId,
    program: &'a Program,
    max_distinct: Option<u64>,
}

/// Checks `program` as `spock_engine::check` does, answered from `cache` when it has the report
/// of the same build on the same program and options.
pub fn check(program: &Program, options: &Options, cache: Option<&Cache>) -> Checked {
    let Some(cache) = cache else {
        return Checked { report: spock_engine::check(program, options), source: Source::Checked };
    };
    let key = Digest::try_of(&Key {
        format: FORMAT,
        build: cache.build,
        program,
        max_distinct: options.max_distinct,
    });
    // A program that doesn't serialize can't be keyed: it is checked without the cache.
    let Some(key) = key else {
        return Checked { report: spock_engine::check(program, options), source: Source::Checked };
    };
    let store: Store = cache.dir.read(STORE).unwrap_or_default();
    if let Some(kept) = store.get(&key).and_then(|bytes| postcard::from_bytes::<Kept>(bytes).ok()) {
        cache.commit(&Generation { used: vec![key], added: Vec::new() });
        return Checked { report: kept.report, source: Source::Cache { when: kept.when } };
    }
    drop(store);
    let report = spock_engine::check(program, options);
    // A failure of the engine is a bug in spock, not an answer about the model.
    if report.outcome.is_engine_failure() {
        return Checked { report, source: Source::Checked };
    }
    let kept = Kept { report, when: SystemTime::now() };
    if let Ok(bytes) = postcard::to_stdvec(&kept) {
        cache.commit(&Generation { used: Vec::new(), added: vec![(key, bytes.into())] });
    }
    Checked { report: kept.report, source: Source::Checked }
}
