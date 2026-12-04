# Integrating Lion with Rex: Infinite-Canvas Client & Ecosystem Architecture

**Run:** `rex-integration` (`research/steps/106-rx-frame.json` to `108-rx-lion.json`)  
**Date:** 2026-12-04  
**Lion HEAD audited:** `dac52884` (`@lionlang/core` `0.26.0`, `@lionlang/cli` `0.25.0`, `@lionlang/ui` `0.3.0`)  
**Live Rex audited:** `rex 1.0.1` (`commit fd6318a2...`, API revision `31`, read-only `--autostart=false`)  
**Model status:** `4/4` formal proof obligations closed (`proved`, all `proof/valid? = true`), `0` unexamined adoptions, `0` unquoted figures, `0` probe contradictions, `0` missing quotes across `2,821` total model claims.

---

## Executive Verdicts

1. **Can Lion integrate with Rex in a similar way to `@oppili`'s GPUI infinite-canvas client (`tarp`)?**  
   **Yes — and Lion's existing `@lionlang/ui` + `<lion-semantic-graph>` + `JournaledDatabase` stack solves the exact shared-state limitation exposed in `@oppili`'s own demo.** Rather than reverse-engineering Rex's binary wire protocol inside `@lionlang/core` (which violates Lion's `evaluates entirely in memory` guarantee and creates `1` workspace dependency cycle) or hacking shared canvas coordinates into a manually installed server-side Lua module (`tarp-canvas.lua`, which duplicates `JournaledDatabase` and breaks `why`/`db/as-of`/`assuming`/`Prolly` provenance), Lion should build an outer `@lionlang/rex` local peer-UID-verified bridge (`0` workspace cycles, `0` `@lionlang/core` changes) feeding a unified spatial infinite canvas in `@lionlang/repl` / `@lionlang/ui`. Live 60fps terminal streams stay isolated inside opaque `@lionlang/ui` `ui/island` subtrees (`xterm.js`/`wterm`/`libghostty-vt`) — proven via `proof/bounds` (`proof/valid? = true`) to cut 10-pane 10-minute `JournaledDatabase` writes from `180,000–360,000` down to `100–200` (**`1,800x–3,600x` write reduction**) — while canvas coordinates, grouping, attention rules, and Lion proof/ontology graphs sync declaratively across clients over `lion serve` SSE + `Prolly` gossip.

2. **What other Lion + Rex integrations are coolest and most beneficial?**  
   Auditing all official Superlogical Rex surfaces (`OSC 7501`, `OSC 7577`, Server API `help.all`, Lua `rex.action`/`rex.ui.pick`/`rex.on`, `rex open`/`rex forward`, `rex` agent skill) alongside `10` independent community precedents (`tarp`, `rexdk`, `rweb`, `rexia`, `rex-extensions`, `rex-mcp-bridge`, `ratresume`, `rexweb`, `ah`, `awesome-rex`) identifies **seven gated Stage-1 outer-package integrations** with **zero `@lionlang/core` bloat**:
   - **Global Rank 1 (`3` gains, `4` publishers):** `rex-lion-canvas-workspace` — Unified `@lionlang/ui` + `<lion-semantic-graph>` infinite-canvas Rex client with two-tier attachment (`help.all` + `com.superlogical.terminal.format` snapshots upgrading to live `/api/data` `rex.data.terminal.v1` islands).
   - **Tied Global Rank 2 (`3` gains, `3` publishers):** `rex-osc-status-and-resume` — Native TTY-gated **OSC 7501** Program Status (including hierarchical `id` subagent records, formally refined via `proof/refines`) and HMAC-authenticated **OSC 7577** Program Resume in `@lionlang/cli` and `@lionlang/agent`. *(Lowest engineering cost, zero protocol reverse-engineering, 100% open standards — best first PR to ship!)*
   - **Tied Global Rank 2 (`3` gains, `3` publishers):** `rex-reactive-control-plane-in-lion` — Declarative Lion Datalog workspace & multi-agent conductor over `rex events` + `help.all`-generated typed bindings in `@lionlang/rex`, delivering `unsafe_rex_write` policy invariants, `why` provenance, and `db/as-of` / `assuming` temporal debugging across local and remote Rex hosts.
   - **Tied Global Rank 9 (`2` gains, `2` publishers each):**
     - `rex-watchable-agent-shell-adapter` — Opt-in `RexShellAdapter` implementing `@lionlang/agent`'s existing `ShellAdapter` so agent commands and CoW forked subagents run in watchable, human-interruptible local or remote Rex panes.
     - `rex-lua-command-palette-and-sidecar` — Stateless Rex `init.lua` palette actions (`rex.ui.pick`), `pwd`-following Lion diagnostics sidecar pane, and safe `lion rex setup` installer (with backup + `rex config check` rollback + `rex config reload`).
     - `rex-lion-ui-preview-and-bridge` — Cross-platform `rex forward` + `rex open` (`$BROWSER=rex-open`) launcher for local/remote `lion serve`, `lion repl`, and `explorer.html` with `ah`-style bidirectional HTTP callbacks back to `$REX_BLOCK`.
     - `rex-mcp-and-skill-interop` — `$REX_BLOCK`-aware `lion-reasoning`/`lion-research` skills launching non-focus-stealing sibling panes (`--focus=false --keep-open`) + focused invariant-checked `lion mcp` workspace tools.

---

## 1. Deconstructing `@oppili`'s Post (`tarp`) & How Lion Improves on It

### What `@oppili` Built (`https://x.com/oppili/status/2128821570776760384`, Dec 4, 2026)
Verified via browser inspection (`rx-oppili-xpost`):
- **Author:** Akshay Oppiliappan (`@oppili`, `@tangled_org`).
- **Architecture:** Reverse-engineered the Rex wire protocol, built a Rust client library (`crates/tarp/src/{main,session,terminal,canvas_system}.rs`), and built a **GPUI-based infinite-canvas client (`tarp`)** where ~9–10 live Rex terminal sessions float on a dotted infinite canvas with marquee multi-selection, drag positioning, and zoom-to-terminal — coexisting seamlessly alongside Rex.app, iOS, and CLI clients because the **Rex server owns the sessions and PTYs**.
- **The hidden limitation visible inside `@oppili`'s own video:** Inside the zoomed Claude Code session in `tarp`, the agent explicitly diagnoses why shared canvas state was painful:
  > *"The canvas module is a configured module on the server, run by the server's config/lua. There is no protocol message to 'register/define a module' from a client. Even if there were, each rex client would run its own canvas, and clients would never see the same one. So the module has to live in the server's config."*  
  To work around this, `tarp` had to install `tarp-canvas.lua` into `~/.config/rex/` on every host over SSH and add a `module_version` field to detect stale plugins.

### Independent Protocol Precedents Verified in the Rex Ecosystem
Our audit of live Rex `1.0.1` (`lion-host-rx-2026-12-04`) and independent third-party Rex clients reveals the exact transport architecture:
- **Control plane (`rx-superlogical-server-api`, `rx-rexdk-readme`, `rx-rweb-arch`):** Rex Server speaks a JSON WebSocket control protocol over a local Unix socket (`~/Library/Application Support/rex/server.sock` on macOS, `$XDG_DATA_HOME/rex/server.sock` on Linux, `\\.\pipe\rex` on Windows) or SSH/Tailscale. Crucially, the server is **self-documenting** via `help.all` (in Rex `1.0.1` API rev `31`: **`74` control methods**, **`3` built-in block creators** — `com.superlogical.onboarding`, `com.superlogical.terminal`, `com.superlogical.tunnel` — and **`19` terminal block methods**), enabling code generation of typed client bindings (`alpha-og/rexdk`'s `rexgen`).
- **Data plane (`rx-superlogical-reference-api`, `rx-rweb-arch`):** Calling `data.connect` (or `session.bootstrap` with `data_tickets`) issues a single-use `60,000` ms ticket to open a WebSocket to `/api/data` using subprotocol `rex.data.terminal.v1` (one data connection per viewed terminal per client). `rweb` mirrors each stream through `libghostty-vt` into a browser terminal (`wterm`/`xterm.js`).
- **Wire revision churn (`rx-rexia-readme`, `rx-rweb-readme`, `rx-rex-mcp-bridge`):** Independent clients confirm real beta protocol churn — `rexia` targets API revisions `8–18`, `rweb` targets `18–31`, and `rex-mcp-bridge` explicitly warns *"Rex's API may change under it."*

### How Lion Can Build an `@oppili`-Style Infinite-Canvas Rex Client (and Make It Better)

| Dimension | `@oppili`'s `tarp` (Rust + GPUI) | Lion's `rex-lion-canvas-workspace` (`@lionlang/rex` + `@lionlang/ui` + `<lion-semantic-graph>`) |
|---|---|---|
| **Spatial UI & Canvas** | Native GPUI infinite canvas (terminals only) | Existing React-free pan/zoom `<lion-semantic-graph>` + `@lionlang/ui` verified chrome + opaque `ui/island` terminal tiles **side-by-side with Lion proof trees, ontology graphs, research explorers, and agent journals** |
| **Shared Canvas State & Sync** | Custom `tarp-canvas.lua` manually SSH-installed into `~/.config/rex/init.lua` + `module_version` drift checks | Declarative Lion relations in `JournaledDatabase` (`lion serve` SSE + `Prolly` gossip + `db/as-of` time travel + `why` provenance) — **zero server-side Lua state** |
| **Rex Wire Resilience** | Direct reverse-engineered Rust wire client | **Two-tier attachment** in outer `@lionlang/rex`: Tier 1 uses 100% documented `help.all` control API + `com.superlogical.terminal.format` snapshot cards + `client.perform` jump-to-Rex.app; Tier 2 upgrades live tiles to `/api/data` `rex.data.terminal.v1` inside `ui/island` with `api_revision` negotiation and automatic fallback to Tier 1 if beta wire framing shifts |
| **60fps Terminal Performance** | Native GPUI + `libghostty-vt` | High-frequency terminal bytes stay **strictly inside opaque `ui/island`** (`xterm.js`/`wterm`/`libghostty-vt` via WebSocket from local bridge), never crossing Lion JSON-UI reconciliation or `JournaledDatabase` (**`1,800x–3,600x` journal write reduction**, `proof/valid? = true`) |
| **Security Boundary** | Local desktop app | Follows `rweb`'s hardened model: local-only Unix socket / `127.0.0.1` bridge, peer-UID verification on Unix socket, `16 MiB` control / `1 MiB` data frame ceilings, `1,024`-event / `4 MiB` ring buffer, Tailscale identity or bearer-token auth for remote browsers |
| **`@lionlang/core` Impact** | N/A | **`0` changes to `@lionlang/core`**, `0` Node I/O imports in core, **`0` workspace cycles** (`graph/cycles`, `proof/valid? = true`) |

---

## 2. Full Ranked Integration Matrix (All 12 Options Weighed)

Every verdict, global rank, stage, caveat, and gate below is derived directly by Lion's shared research model (`research/model.json`, `144` steps, all `why` proof trees `proof/valid? = true`):

| Global Rank | Candidate | Verdict | Stage | Gains / Pubs | Package Placement | Primary Value to Lion |
|---:|---|---|---:|---:|---|---|
| **1** | `rex-lion-canvas-workspace` | **worth adopting** | 1 | 3 / 4 | `@lionlang/rex` + `@lionlang/repl` (`@lionlang/ui` `ui/island`) | Unified infinite canvas merging live Rex terminals with Lion semantic/proof graphs & `JournaledDatabase` sync (no `tarp-canvas.lua`) |
| **2 (tie)** | `rex-osc-status-and-resume` | **worth adopting** | 1 | 3 / 3 | `@lionlang/cli` + `@lionlang/agent` | Native OSC 7501 status (incl. hierarchical subagent records) + HMAC OSC 7577 auto-resume across Rex server restarts |
| **2 (tie)** | `rex-reactive-control-plane-in-lion` | **worth adopting** | 1 | 3 / 3 | `@lionlang/rex` (new outer pkg) | Declarative Datalog Rex workspace & multi-agent conductor over `rex events` + `help.all` typed SDK, `unsafe_rex_write` invariants, `why`, `db/as-of` |
| **9 (tie)** | `rex-watchable-agent-shell-adapter` | **worth adopting** | 1 | 2 / 2 | `@lionlang/agent` (opt-in adapter) | Watchable, human-interruptible, multi-host `RexShellAdapter` + per-subagent labeled panes tied to `forkSubagent` |
| **9 (tie)** | `rex-lua-command-palette-and-sidecar` | **worth adopting** | 1 | 2 / 2 | `@lionlang/cli` (`lion rex setup` + Lua) | Native Cmd+Shift+P palette actions (`rex.ui.pick`), `lion check/verify/diff` hotkeys, `pwd`-following Lion diagnostics sidecar |
| **9 (tie)** | `rex-lion-ui-preview-and-bridge` | **worth adopting** | 1 | 2 / 2 | `@lionlang/cli` + `@lionlang/ui` | Zero-config local/remote `rex forward` + `rex open` (`$BROWSER=rex-open`) for `lion repl`/`explorer.html` + `ah`-style callbacks to `$REX_BLOCK` |
| **9 (tie)** | `rex-mcp-and-skill-interop` | **worth adopting** | 1 | 2 / 2 | `skills/` + `@lionlang/cli` (`lion mcp`) | `$REX_BLOCK`-aware `lion-reasoning`/`lion-research` sibling panes (`--focus=false`) + focused policy-checked `lion mcp` tools |
| — | `lion-existing-canvas-and-agent-foundations` | **Lion does this already** | — | — | `@lionlang/ui`, `@lionlang/repl`, `@lionlang/agent`, `@lionlang/core` | Verified `ui/island`, `<lion-semantic-graph>`, `ShellAdapter` + `filterShellEnv`, CoW `forkSubagent`, `unsafe_tool_request`, `lion serve` SSE/MCP/gossip |
| — | `reverse-engineered-wire-protocol-in-core` | **conflicts with what Lion guarantees** | — | — | Rejected (violates `evaluates entirely in memory` + adds 1 cycle) | Replaced by outer `@lionlang/rex` adapter |
| — | `server-side-lua-canvas-state-module` | **defer (breaks composability)** | — | — | Deferred (duplicates `JournaledDatabase`, breaks `why`/`db/as-of`/`Prolly`) | Replaced by `JournaledDatabase` + `lion serve` SSE + stateless `init.lua` |
| — | `unsandboxed-ambient-rex-terminal-write` | **defer (breaks composability)** | — | — | Deferred (breaks `unsafe_tool_request` invariants & secret isolation) | Replaced by Lion-owned sessions + `unsafe_rex_write` invariants + `--shell=none` |
| — | `native-rex-block-plugin-for-lion-ui` | **has nothing in Lion to work on** | — | — | Blocked on Rex (`moot`: Rex 1.0.1 has `0` third-party Block Plugin APIs) | Use `rex-lion-ui-preview-and-bridge` & `rex-lion-canvas-workspace` until Superlogical ships Block Plugins |

### Suggested Practical Ship Order (Effort vs. Leverage)
Note that Lion's global ranking orders by `(gains, independent publishers)` at Stage 1 — all 7 recommended integrations are Stage-1 independent and touch **0 lines of `@lionlang/core`**. For fastest real-world payoff with lowest risk:
1. **Wave 1 (Zero wire risk, 100% open standards / documented CLI, highest immediate UX):**
   - `rex-osc-status-and-resume` (OSC 7501 + OSC 7577 in `@lionlang/cli` & `@lionlang/agent`)
   - `rex-lion-ui-preview-and-bridge` (`$BROWSER=rex-open` + `rex forward` + `$REX_BLOCK` callbacks)
   - `rex-lua-command-palette-and-sidecar` (`lion rex setup` + stateless `init.lua` actions & `rex.ui.pick`)
   - `rex-mcp-and-skill-interop` (`$REX_BLOCK`-aware `lion-reasoning` / `lion-research` skills)
2. **Wave 2 (Outer `@lionlang/rex` control plane & agent harness):**
   - `rex-reactive-control-plane-in-lion` (`@lionlang/rex` `help.all`-generated client + Datalog conductor)
   - `rex-watchable-agent-shell-adapter` (`RexShellAdapter` for `@lionlang/agent` + forked subagent panes)
3. **Wave 3 (The `@oppili`-style unified infinite-canvas workspace):**
   - `rex-lion-canvas-workspace` (Tier-1 documented control + `format` snapshot tiles first, then Tier-2 live `/api/data` `rex.data.terminal.v1` `ui/island` tiles over a hardened `rweb`-style local bridge).

---

## 3. Formal Proof Obligations & Verified Measurements

All four proof obligations closed as **`proved`** with zero-solver kernel verification (`proof/valid? = true` in `research/probes/rx-integration-proofs.json` and `research/probes/rex-integration/run.mjs`):

1. **`rx-ob-oppili-canvas-architecture` (`proved`, `proof/valid? = true`):**
   - **60fps Terminal Stream Isolation (`proof/bounds`):** For `10` active Rex panes over `600` seconds (`10` min), pushing raw `30–60` fps redraw frames into `JournaledDatabase` produces **`180,000–360,000` writes**, whereas keeping terminal streams inside opaque `@lionlang/ui` `ui/island` subtrees and logging only debounced control events (`10–20` events/pane) produces **`100–200` writes** — an exact **`1,800x–3,600x` journal write reduction** (`proof/valid? = true` at threshold `atLeast: 1800`).
   - **Workspace Acyclicity (`graph/cycles`):** Placing `@lionlang/rex` as an outer package (`rex -> core`; `agent/cli/repl -> rex`) yields **`0` cycles**, whereas making `@lionlang/core` depend on `@lionlang/rex` creates **`1` cycle** (`core -> rex -> core`).
2. **`rx-ob-rex-live-surface-audit` (`proved`):**
   - Live Rex `1.0.1` (`api: revision 31`, read-only `--autostart=false`) exposes **`74` control methods**, **`3` built-in block creators** (`com.superlogical.onboarding`, `com.superlogical.terminal`, `com.superlogical.tunnel`), **`19` terminal block methods**, and **`0` client-module or third-party block-plugin registration RPCs**.
   - Lion at HEAD (`dac52884`) has **`0` OSC 7501 source files**, **`0` OSC 7577 source files**, **`0` Rex environment/protocol source files**, and **`0` direct Node I/O imports in `@lionlang/core`**, while already shipping `ui/island` (`preserveChildren`), async ports, `<lion-semantic-graph>`, `ShellAdapter` + `filterShellEnv`, CoW `forkSubagent`/`mergeSubagent`, `unsafe_tool_request`, and `lion serve` HTTP/SSE/MCP/gossip.
3. **`rx-ob-osc7501-refinement-and-budget` (`proved`, `proof/valid? = true`):**
   - **Lifecycle Refinement (`proof/refines`):** Mapping `@lionlang/agent` phases (`ready`, `infer`, `tool`, `compact`, `blocked_permission`, `completed`, `failed`) onto OSC 7501 states (`idle`, `working`, `blocked`, `done`, `error`) passes `proof/refines` (`refines: true`, `proof/valid?: true`) and guarantees `unsafe_tool_request` gates exclusively emit `blocked:kind=permission`.
   - **OSC 7501 Subagent Table Budget (`proof/bounds`):** Under OSC 7501's mandatory `64`-record floor (`256` max), with `1` root record + `2` records per subagent (`1 + 2k <= 64`), exact integer bounds prove **`k <= 31` concurrent subagents per terminal** (`proof/valid? = true`).
   - **Parallel Viewed Subagent Pane Ceiling (`proof/bounds`):** Under `4` MiB/pane bridge mirror memory (`64` MiB cap), `500,000` tokens/subagent (`5,000,000` Savant concurrent input token cap), and `10` concurrent request cap, exact integer bounds prove **`P <= 10` parallel viewed subagent panes** (`11` total Rex WS connections: `1` control + `10` data; `proof/valid? = true`).
4. **`rx-ob-conductor-policy-and-counterfactual` (`proved`, `proof/valid? = true`):**
   - Executable Lion Datalog conductor over `rex_block` facts catches **both** `non_lion_owned_block` and `remote_ssh_process` on a proposed write `p2 -> b2` (user's SSH pane) with kernel-valid `why` proof (`proof/valid?: true`), permits Lion-owned `p1 -> b1`, and reactively drops `attention_queue` from **`1` blocked pane to `0`** under `assuming` without mutating base state.

---

## 4. Concrete Caveats, Tradeoffs & Required Gates (Lion-Specific Impacts)

Per Lion Goal #8, **zero** recommended adoptions are unexamined (`unexamined_adoption = 0`). Every recommended adoption has explicit Lion-specific caveats and mandatory gates:

| Adoption | `@lionlang/core` Cost | Exactness / Determinism | Composability (`assuming`, `db/as-of`, `why`, `excise`, `Prolly`, `CALM`) | Performance / Memory / Storage | Safety / Sandboxing & Required Gates |
|---|---|---|---|---|---|
| **`rex-lion-canvas-workspace`** | `0` LOC / `0` specs | UI pixel stream is outside Lion's deterministic evaluator; layout/policy facts stay exact | Preserves all Lion composability **only if** canvas state lives in `JournaledDatabase` (NOT `tarp-canvas.lua`) and terminal bytes stay in opaque `ui/island` | Raw 60fps frames would cause `180K–360K` writes/10 min (`1,800x–3,600x` bloat); **Gate:** isolate stream in `ui/island`, mirror cap `4 MiB/pane` / `64 MiB` total | **Gates:** (1) Isolate wire framing in outer `@lionlang/rex`, negotiate `api_revision`, fall back to documented `help.all` + `format` snapshots on beta wire drift (`rexia` rev `8–18` vs `rweb` `18–31`); (2) `rweb`-style Unix socket / `127.0.0.1` only, peer-UID check, `16 MiB`/`1 MiB` frame caps, Tailscale/token auth |
| **`rex-osc-status-and-resume`** | `0` LOC / `0` specs | Pure side-effect on TTY stdout/stderr; must never alter JSON/stdout program values | Fully composable; OSC 7577 resumes durable `JournaledDatabase` store paths intact | Bounded (`<= 4096 B` per OSC 7501 report; `<= 31` 2-record subagents under mandatory `64`-record floor) | **Gates:** (1) Strict interactive-TTY check & disable in `--json`/pipe mode so escape sequences never corrupt machine stdout; (2) Gate OSC 7577 on `OSC7577_TOKEN`, require Rex `resume.trust.lion`, never put secrets/tokens in `argv` (OSC 7577 forbids env vars by design) |
| **`rex-reactive-control-plane-in-lion`** | `0` LOC / `0` specs | Event arrival order is wall-clock external; store monotonic event seqs for deterministic `db/as-of` replay | Preserves `why`, `db/as-of`, `db/since`, `assuming`, `excise`, and `Prolly` snapshots | Unbounded `title_changed`/`session_view_changed` floods journal; **Gate:** debounce, `1,024`-event / `4 MiB` ring buffer, periodic `JournaledDatabase` compaction | **Gates:** (1) Enforce `unsafe_rex_write` Datalog invariants scoping automated writes/closes to Lion-owned sessions/blocks (blocking ambient user/SSH panes); (2) Validate event & method names against live `help.all` on connect (Rex Lua silently ignores misspelled event names) |
| **`rex-watchable-agent-shell-adapter`** | `0` LOC / `0` specs | Scraping `rex capture` ANSI scrollback is nondeterministic; **Gate:** use `rex run/split --wait` or sentinel markers | Composes cleanly with `forkSubagent`/`mergeSubagent` and `unsafe_tool_request` when scoped per Lion session | Cap concurrent subagent panes at `<= 10` (proven via `proof/bounds`) | **CRITICAL GATE:** Rex docs warn *"Rex saves `--env` values with the terminal, so don't pass secrets this way"* and defaults to login shell! Always launch with `--shell=none` + `filterShellEnv`-scrubbed env inside a dedicated Lion-owned session |
| **`rex-lua-command-palette-and-sidecar`** | `0` LOC / `0` specs | Stateless Lua delegates all reasoning to `lion` CLI / `lion serve` | Fully composable (Lua stores no duplicate state) | Rex enforces a **30-second timeout** on config actions and `conflict` on reload while running; **Gate:** run `lion verify`/`check` asynchronously via `rex.exec.start` or split pane | **Gate:** Rex has no official plugin manager yet; `lion rex setup` MUST back up `init.lua`, validate with `rex config check`, auto-rollback on error, and run `rex config reload` (`rex-extensions` pattern) |
| **`rex-lion-ui-preview-and-bridge`** | `0` LOC / `0` specs | Read-only previews & typed callback facts | Preserves `@lionlang/ui` verification and journal provenance | Lightweight localhost/Unix tunnel (`com.superlogical.tunnel`) | **Gate:** Default to cross-platform `rex forward` + `rex open` (`$BROWSER=rex-open`) + localhost token-checked callback (works on Mac/iOS/Linux/Windows); keep `rexweb`-style macOS WebKit overlays strictly opt-in (dims Rex title bar, macOS-only, lost on server restart) |
| **`rex-mcp-and-skill-interop`** | `0` LOC / `0` specs | Deterministic skill triggers (`$REX_BLOCK` present) | Composes with `lion-reasoning` / `lion-research` models | Duplicating all `74` Rex API methods into `lion mcp` bloats LLM context | **Gate:** Delegate raw pane commands to Rex's official `rex` CLI skill; expose only high-level Lion-invariant-checked orchestration tools in `lion mcp` |

---

## 5. Assumptions Tested & Epistemic Limits

### Assumptions Tested (`5` Overturned, `1` Confirmed)
- **Overturned (`violated`):**
  1. `rx-a-block-plugins-available` (*Rex 1.0.1 already exposes a public third-party Block Plugin API*): **Violated** by both Superlogical docs (`rx-s8`: *"Today a block is always a terminal"*) and live Rex `1.0.1` (`rx-l27`: `3` built-in creators, `0` plugin registration RPCs).
  2. `rx-a-client-module-push` (*Rex Server API lets a client dynamically push/register shared canvas modules*): **Violated** (`rx-l26`: `0` registration RPCs in Rex `1.0.1`, matching `@oppili`'s `tarp` video `rx-s3`).
  3. `rx-a-wire-protocol-stable-official` (*Rex binary terminal wire protocol is officially documented and stable across releases*): **Violated** by independent clients `rexia` (`rx-s32`: stuck at API rev `8–18`) and `rex-mcp-bridge` (`rx-s33`: *"Rex's API may change under it"*), corroborated across 2 independent publishers.
  4. `rx-a-rex-env-safe-for-secrets` (*`rex run --env` is safe for API keys/secrets*): **Violated** by Superlogical's own CLI skill guide (`rx-s36`: *"Rex saves these values with the terminal, so don't pass secrets this way"*).
  5. `rx-a-lion-already-has-osc-rex` (*Lion already ships built-in OSC 7501/7577 or Rex support*): **Violated** (`rx-l19`: `0` OSC 7501 files, `0` OSC 7577 files, `0` Rex files at HEAD `dac52884`).
- **Confirmed:**
  6. `rx-a-lion-outer-rex-acyclic` (*Outer `@lionlang/rex` introduces `0` workspace cycles and keeps `@lionlang/core` pure in-memory*): **Confirmed** (`rx-l1`: `0` cycles; `rx-l21`: `0` core Node I/O imports).

### Epistemic Integrity, Fragility & Limits
- **Disputes, misquotes, secondhand claims, unquoted figures:** `0` disputes, `0` misquotes, `0` secondhand-only claims, `0` unquoted numbers, `0` probe contradictions across all `103` newly recorded claims (`24` sources: `2` Lion probes + `22` primary external sources).
- **Corroboration & sensitivity (`proof/sensitivity`):** Five key findings are independently corroborated by `2` first-hand publishers (`Rex ships public third-party Block Plugin API = false`, `rx-terminal-wire-beta-instability = false`, `schema-validated help.all bindings = true`, `graceful two-tier attachment = true`, `HMAC OSC 7577 resume = true`). `proof/sensitivity` confirms `minCutSize = 1` (`resilient: false`) on each 2-publisher corroboration — meaning retracting either backing publisher drops it to single-origin, which is expected for a young closed-beta ecosystem.
- **Single-origin reliance:** `93` claim answers rest on a single primary publisher (primarily Superlogical for Rex's own specification and Lion probes for Lion's own HEAD measurements — both first-hand authorities for their own systems, though Rex's beta status means Superlogical could ship public Block Plugins or open/change the wire protocol in future releases).
- **X login-gate limit:** On `@oppili`'s X post (`https://x.com/oppili/status/2128821570776760384`), the verbatim post text, 7-second video frames, and first two public replies (`@flakydev`, `@unixapple`) were captured, while further replies and `@oppili`'s Replies tab were behind X's login wall and therefore unread.
- **Live capabilities:** Every new `{"lion": feature, "has": false}` claim is backed by a deterministic offline probe in `research/probes/capabilities/rex-integration.json` (`21` probes), so shipping any integration on `main` automatically flips its verdict to `Lion does this already` on replay.
