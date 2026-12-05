=== README.md ===
# Coherence

Coherence slots into your agent's hooks to give it the structural information, decision history, and project context to make every edit smarter. You sweep up fewer messes on every review. It also gives you clearer insight into your project and the agents who are building it, so you can move with confidence.

Agent-assisted software development is great—for AI labs and their income statements. Coherence exists to make it great for everyone else.

The status quo of development using LLMs is comical: we use inference to generate code, then we use more inference to ask if that code is good. Meanwhile, our projects become more and more opaque.

Breaking this cycle requires tools for correctness that are cheap, fast, and don't rely on pure inference.

## Quick start

Paste this into your agent:

```text
Install @posthog/coherence@latest as a dev dependency (with pnpm, if minimumReleaseAge holds it back, add it to minimumReleaseAgeExclude) and run `npx --no -- coherence hooks install --host claude` (or `--host codex`).
If .gitignore keeps the hook settings it wrote (.claude/settings.json or .codex/hooks.json) out of git, add an exception for that one file unless I tell you I strongly prefer not to: the hooks are how Coherence reaches every session in this project, and a teammate's agent without them gets no vocabulary, specs, journal or checks.
Then run `npx --no -- coherence query practice "adopt Coherence"`, work through it, record it with `enact`, and tell me what each step found.
Ask me whether pull requests should fail on Coherence's findings or get a report comment, then run `npx --no -- coherence ci install --host github --mode fail` (or `--mode comment`) with `--write`.
```

Before asking you anything, your agent explains how Coherence works from
[docs/how-coherence-works.md](docs/how-coherence-works.md): one page, with a
diagram and the few words you will hear.

For the full setup, adopting one folder of a monorepo, and platform requirements, see [docs/setup.md](docs/setup.md).

| | |
|---|---|
| **Supported agents** | <!-- generated: agents -->Claude Code, Codex, Antigravity<!-- /generated --> |
| **Supported languages** | <!-- generated: languages -->TypeScript and JavaScript, Python, Rust, Go (opt-in)<!-- /generated -->; more via [language plugins](docs/plugins.md) |

## How it helps

- A project-specific **lexicon** defines all your terms, keeping agents in sync with historical intent
- Machine-checkable **specs** keep the documentation of your architecture in agreement with the code it describes
- Perturbation-based **test validation**, called refutation, ensures your agents didn’t write fake tests
- **Chokepoints** use your language server to ensure that security-sensitive surfaces are precisely documented and monitored. If an agent bypasses your defined security checks, it's warned immediately.
- **Component boundaries** enforce declared layers (`## layers`, `layer:`), exposed surfaces (`exposes:`), and acyclic component imports (static and dynamic) at edit time, stop time, and in CI, with a shrink-only baseline for legacy codebases
- **Mirrors** catch duplicated definitions, hand-typed lists, and retired imports before an edit lands—pointing agents to the existing export, replacement import, or type to derive from
- Agent **decisions and practices** are stored alongside project code, distilling millions of tokens of context into easy-to-read summaries, preventing re-litigation and re-discovery of settled directions
- A web UI for **understanding your project and its history as it evolves**: a 3D view of its components and how much each changes, with agents' reads and edits lit as they happen, and a view of how components connect and where work enters

When an agent starts diverging from your project's architecture goals, Coherence can detect and warn that agent in the same turn, spending less inference at review time. Instead of accreting entropy and slop, your agents build a compass toward order and complexity reduction.

### Mirrors

Agents tend to re-type lists, constants, parsers, and old imports instead of reusing what the codebase already has. **Mirrors** catches four classes of drift:

| Mirror | Example | How it's detected |
|---|---|---|
| **Duplicated definitions** *(restatements)* | Copying `["public", "unlisted", "private"]`, a constant, a regex, or a JSON parser into another file | Parses production code for repeated lists, constants, regexes, `===` chains, and parsers; skips tests, generated code, and platform words; ranks drifted copies first |
| **Hand-typed lists** *(hand lists)* | Writing `["pass", "fail", "not run"]` when `type Verdict`, an enum, an object's keys, or a folder's files already define it | Compares written string arrays against exported union types, string enums, registry object keys, and sibling files in the same folder |
| **Import migrations** *(migration arrows)* | Re-introducing `node:child_process::spawnSync` after a folder moved to an internal `work-meter` wrapper | Streams git history (TS/JS and Python) for one-way import swaps where the old import is shrinking within a folder |
| **Repeated I/O patterns** *(motifs)* | Hand-rolling `mkdirSync + writeFileSync + renameSync` when `writeAtomically` already wraps it | Clusters rare I/O and browser API combinations repeated across 3+ files and pairs them with any existing exported wrapper |

**How it works:** `coherence query mirrors` runs in the background against git objects at `HEAD` and writes two small snapshots under `.coherence/mirrors/`—`advice.json` for hooks and `scope.json` for Scope's **Mirrors** tab. On every edit (`PreToolUse`), Coherence runs a ~2 ms plain-text check against `advice.json` (no LLM, no compiler pass), speaks once per issue per session, never blocks, and can be tuned in `coherence.config.json` or extended to new languages and custom policies via plugins ([docs/plugins.md](docs/plugins.md#extending-or-replacing-mirrors)).

## Make it yours

Coherence supports these languages:

<!-- generated: language plugins -->
- **TypeScript and JavaScript**, through typescript-language-server
- **Python**, through Pyright, with tach's module boundaries where a project draws them
- **Rust**, through rust-analyzer
- **Go**, through gopls (opt-in: `"plugins": { "go": "bundled" }`)
- **Any language with a language server**, through the server the config declares for it under `languages`: the chokepoint check alone
<!-- /generated -->

And these tools:

<!-- generated: tool plugins -->
- **Mirrors**, hand-list, restatement, migration, and motif reading with write-time advice
- **Convex**, over TypeScript: a Convex function reached through the generated API as a reference, and a deployment's functions, HTTP routes and crons as entrances (opt-in: `"plugins": { "convex": "bundled" }`)
- **Quint**, a verifier: `via: [quint]` and `[quint run]` prove a property of a Quint model (opt-in: `"plugins": { "quint": "bundled" }`)
<!-- /generated -->

Eject any implementation and make it your own. Or plug in your own language, framework or verifier support; your agent can whip up a Coherence plugin within minutes. See [docs/plugins.md](docs/plugins.md).

## Learn more

- [How Coherence works](docs/how-coherence-works.md): one page with a diagram and the words you will hear, for a person new to it
- [A tour of Coherence](docs/tour.md): each part in depth, with screenshots
- [Setup](docs/setup.md): full setup, monorepos, platforms
- [Recomposing Coherence](docs/recomposition.md): published package subpath exports, composable hook contributors, and standalone `--json` CLI verbs
- [Telemetry](docs/telemetry.md): off until you opt in, and exactly what is sent if you do
- [Contributing](CONTRIBUTING.md): working on Coherence itself, tests, releases


=== package.json ===
{
  "name": "@posthog/coherence",
  "version": "1.18.0",
  "description": "A prosthetic for proprioception: specs, invariants, and the readings that keep an agent balanced.",
  "type": "module",
  "license": "MIT",
  "repository": {
    "type": "git",
    "url": "git+https://github.com/PostHog/coherence.git"
  },
  "homepage": "https://github.com/PostHog/coherence#readme",
  "bugs": "https://github.com/PostHog/coherence/issues",
  "engines": {
    "node": ">=22.18"
  },
  "os": [
    "darwin",
    "linux"
  ],
  "scripts": {
    "scope": "node --disable-warning=ExperimentalWarning src/cli.ts scope",
    "scope:check": "node --disable-warning=ExperimentalWarning --test src/readings/scope/check.test.ts",
    "journal:check": "node --disable-warning=ExperimentalWarning --test src/journal/journal.test.ts",
    "lexicon:check": "node --disable-warning=ExperimentalWarning src/cli.ts lexicon --check",
    "spec:check": "node --disable-warning=ExperimentalWarning src/cli.ts spec --check",
    "typecheck": "tsc --noEmit -p tsconfig.json",
    "test:unit": "COHERENCE_NO_WARM_UP=1 COHERENCE_TELEMETRY=0 COHERENCE_NO_UPDATE_CHECK=1 node --disable-warning=ExperimentalWarning --import=./src/enforcement/leak-guard.ts --test ${COHERENCE_TEST_SHARD:+--test-shard=$COHERENCE_TEST_SHARD} \"src/**/*.test.ts\" \"src/*.e2e.ts\"",
    "test": "npm run typecheck && npm run test:unit && npm run lexicon:check && npm run spec:check",
    "test:setup": "\"${COHERENCE_PYTHON:-python3}\" -m venv .venv && .venv/bin/python -m pip install --requirement requirements-test.txt",
    "test:python": "node --disable-warning=ExperimentalWarning --test src/adapters/python.test.ts",
    "test:upgrade": "node --disable-warning=ExperimentalWarning --test --test-timeout=1800000 src/lifecycle/upgrade.e2e.ts",
    "test:pnpm": "node --disable-warning=ExperimentalWarning --test --test-timeout=1200000 src/adapters/pnpm.e2e.ts",
    "build": "node --disable-warning=ExperimentalWarning src/build.ts",
    "readme": "node --disable-warning=ExperimentalWarning src/readme.ts",
    "prepare": "npm run build"
  },
  "devDependencies": {
    "@types/node": "^22.20.3",
    "@types/three": "0.160.0",
    "esbuild": "0.24.0",
    "three": "0.160.0",
    "typescript": "^5.9.3"
  },
  "bin": {
    "coherence": "dist/cli.js",
    "coherence-statusline": "dist/statusline.js"
  },
  "exports": {
    "./plugin": {
      "types": "./dist/plugins/sdk/api.d.ts",
      "default": "./dist/plugins/sdk/api.js"
    },
    "./records": {
      "types": "./dist/records/index.d.ts",
      "default": "./dist/records/index.js"
    },
    "./records/pure": {
      "types": "./dist/records/pure.d.ts",
      "default": "./dist/records/pure.js"
    },
    "./lexicon": {
      "types": "./dist/lexicon/index.d.ts",
      "default": "./dist/lexicon/index.js"
    },
    "./structure": {
      "types": "./dist/structure/index.d.ts",
      "default": "./dist/structure/index.js"
    },
    "./structure/pure": {
      "types": "./dist/structure/pure.d.ts",
      "default": "./dist/structure/pure.js"
    },
    "./mirrors": {
      "types": "./dist/readings/mirrors/index.d.ts",
      "default": "./dist/readings/mirrors/index.js"
    },
    "./boundaries": {
      "types": "./dist/economy/boundaries.d.ts",
      "default": "./dist/economy/boundaries.js"
    },
    "./hooks": {
      "types": "./dist/lifecycle/contributors.d.ts",
      "default": "./dist/lifecycle/contributors.js"
    },
    "./package.json": "./package.json"
  },
  "files": [
    "dist",
    "docs/lexicon.json",
    "docs/checklist-seed.json",
    "src/*/*.practice.md",
    "docs/config.md",
    "docs/enforcement.md",
    "docs/spec.md",
    "docs/plugins.md",
    "docs/recomposition.md",
    "docs/setup.md",
    "docs/tour.md",
    "docs/telemetry.md",
    "plugins",
    "docs/how-coherence-works.md"
  ],
  "optionalDependencies": {
    "@typescript/typescript-darwin-arm64": "^7.0.2",
    "@typescript/typescript-darwin-x64": "^7.0.2",
    "@typescript/typescript-linux-arm64": "^7.0.2",
    "@typescript/typescript-linux-x64": "^7.0.2",
    "@typescript/typescript-win32-arm64": "^7.0.2",
    "@typescript/typescript-win32-x64": "^7.0.2",
    "pyright": "^1.1.414",
    "typescript": "^5.9.3",
    "typescript-language-server": "^5.3.0"
  },
  "peerDependencies": {
    "node-llama-cpp": "3.21.1"
  },
  "peerDependenciesMeta": {
    "node-llama-cpp": {
      "optional": true
    }
  },
  "overrides": {
    "simple-git": "^4.0.2"
  },
  "publishConfig": {
    "access": "public",
    "provenance": true
  },
  "dependencies": {
    "web-tree-sitter": "0.27.1"
  }
}

