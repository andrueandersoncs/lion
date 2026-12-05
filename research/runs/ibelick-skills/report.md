# ibelick/skills: Making Things with Agents — Deep Architectural & Security Audit for Lion

**Target:** [`ibelick/skills`](https://github.com/ibelick/skills) (Julien Thibeaut / `ibelick`, MIT license, `40` blob files across `14` skills, `3` cross-harness manifests, and `20` executable scripts/assets, audited `2026-12-05`)  
**MAP-Elites Niche:** `domain = ai_agents_neurosymbolic`, `level = system`  
**Lion Audit Baseline:** Commit `17eeaa23` (`@lionlang/core 0.27.0`, `@lionlang/cli 0.27.0`)  
**Comprehensiveness Proof:** `59 / 59` universe items accounted (`40` repository blobs + `10` Lion host surfaces + `5` external publishers + `4` formal obligations; `all_8_proofs_valid = true`, `comprehensive = true`, counterfactual `assuming` omission catchers = `1` each; `research/probes/is-comprehensiveness-proof.json`)

---

## Verdict

`ibelick/skills` is not merely a prompt pack for UI styling: across its `40` repository blobs (`14` skills, `3` manifests, and `20` executable scripts/assets), its highest-leverage engineering assets for Lion are **defensive local-host security, bounded transcript sanitization, progressive-disclosure skill governance, proof-gated UI auditing, and spatial-canvas gesture discipline** — all strictly outside `@lionlang/core` (`0` `@lionlang/core` LOC).

Lion's live Datalog model (`10` weighed candidates, `16` live offline capability probes in `research/probes/capabilities/ibelick-skills.json`, `0` unexamined adoptions) derives the following verdicts:

- **Adopt in Stage 1 (`5` outer-package candidates, `0` `@lionlang/core` LOC):**
  1. **`loopback-server-defense-in-depth`** (`@lionlang/metrics`, `@lionlang/rex`, `@lionlang/cli`): Harden `ops-server.ts`, `rex/bridge.ts`, and `cli/server.ts` with exact `Host` header pinning, W3C `Sec-Fetch-Site: same-origin`, one-time CLI launch ticket → `HttpOnly; SameSite=Strict` session cookie, per-response nonce CSP (`frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, and `Cross-Origin-Resource-Policy: same-origin`. Live host audit shows **`0` of `3`** Lion loopback servers enforce any of these today, while **`2` of `3`** emit `Access-Control-Allow-Origin: *`.
  2. **`transcript-redaction-and-review-gated-export`** (`@lionlang/agent`, `@lionlang/cli`): Upgrade `packages/agent/src/diagnostics.ts` (`12` basic regex rules today) with ANSI/OSC and Unicode BiDi/invisible-tag stripping (`U+202E`, `U+200B`, `U+E0000..E007F`), a ReDoS pre-regex `MAX_TEXT = 12,000` input cap (`10x–33.33x` bound on `120k–400k` hostile inputs), `isSensitiveFile()` diff exclusion (`.env*`, `.pem`, `.ssh/`, `.aws/`, `*.tfstate`), expanded credential shapes (URL userinfo, DB URIs, webhooks, Luhn cards, IBAN, high-entropy tokens), and a content-addressed SHA-256 `reviewOf` export code preventing TOCTOU drift between human review and external export.
  3. **`progressive-disclosure-skill-router-and-validator`** (`skills/`, `packages/metrics`, `policy/`): Add a max-3-skill progressive-disclosure root router (matching `ui-skills-root`), `opencode.json` alongside Lion's existing `2` Claude plugin manifests (currently drifted at `0.25.0` vs `0.27.0`), and a mechanical `policy/invariants/` validator enforcing Agent Skills frontmatter, manifest version parity, and `<= 500`-line `SKILL.md` budgets (currently violated by `skills/lion-research/SKILL.md` at `668` lines / `76,422` bytes). Exact integer `proof/bounds` prove max-3-skill routing cuts a 14-skill catalog from `32,725` eager tokens to `3,737–8,411` tokens (**`3.89x–8.76x` reduction**).
  4. **`proof-gated-ui-audit-and-rendered-measurement`** (`@lionlang/ui`, `@lionlang/site-runtime`, `skills/`): Adopt `improve-ui`'s read-only 3-proof UI audit (`Contract + Runtime + Correction` with falsification and commit-pinned self-contained plans), an opt-in headless CDP `--remote-debugging-pipe` rendered visual-check gate (loaded fonts, text-edge clipping, scroll overflow, `:focus-visible`, `prefers-reduced-motion`) paired with `DESIGN.md`-to-`DesignTokensSpec` validation (currently only `1` `DESIGN.md` exists in `packages/repl/DESIGN.md` with `0` automated token sync), and canonical/`og:image`/`twitter:image` completeness checks in `@lionlang/site-runtime` (currently `render-index.ts` omits `<link rel="canonical">` and `og:image`, while `render-blog.ts` emits `summary_large_image` without `og:image` or `twitter:image`).
  5. **`hardened-spatial-canvas-gestures`** (`@lionlang/rex`, `@lionlang/ui`): Harden `<lion-rex-canvas>` (`packages/rex/src/canvas-element.ts` and `canvas-kernel.ts` currently have `0` `overscroll-behavior`, `0` `pointercancel`/`lostpointercapture` recovery, `0` `requestAnimationFrame` coalescing, `0` keyboard camera navigation, and `0` bounded `localStorage` persistence) and add a source-owned, zero-mutation Shadow DOM component-variant canvas harness over `@lionlang/ui` primitives.
- **Adopt in Stage 2 (`1` candidate, `worth adopting in part`, `builds_on` Stage 1 security gates):**
  6. **`local-session-reel-visual-recap`** (`@lionlang/agent`, `@lionlang/cli`): Local-only visual recap feed and storyboard renderer over Lion agent session journals, strictly gated on Stage-1 loopback defense-in-depth, ANSI/BiDi redaction, and SHA-256 export review codes.
- **Already Covered in Lion (`1` candidate — `Lion does this already`):**
  7. **`declarative-ui-craft-motion-and-a11y-verification`** (`fixing-accessibility`, `fixing-motion-performance`): `@lionlang/ui` already enforces `10` built-in formal UI/UX skills (`packages/ui/src/skills.ts`) with SMT consistency proving (`checkSkillConsistency`), example calibration (`calibrateSkills`), `20` Datalog craft/motion/a11y rules (`packages/ui/src/craft-rules.ts`), and `5` post-lowering VDOM HTML/ARIA Datalog rules (`packages/ui/src/vdom-verify.ts`), surpassing prose checklists with kernel-checked proofs.
- **Deferred (`2` candidates — `defer (high complexity)`):**
  8. **`react-tailwind-framer-stack-mandate`** (`baseline-ui`'s mandatory React / Tailwind CSS / `motion/react` / Base UI stack lock-in): Conflicts with Lion's completed migration off React/Tailwind onto pure-JSON `@lionlang/ui` + Custom Elements (`repl-on-lion-ui`).
  9. **`photorealistic-3d-marketing-media-pipeline`** (`device-frames`, `photographing-software`, `filming-software`): Three.js WebGL HDRI room photography, Apple dimensional-drawing tables, and multi-shot H.264/ProRes `ffmpeg` film pipelines sit outside Lion's language/verification scope and introduce unmitigated asset/dependency bloat.
- **Rejected (`1` candidate — `conflicts with what Lion guarantees`):**
  10. **`remote-cdp-and-skill-exec-in-core`**: Embedding headless Chromium CDP pipes, `ffmpeg` subprocesses, or third-party skill script execution inside `@lionlang/core` violates Lion's hard invariant `evaluates entirely in memory` (`0` forbidden I/O or CDP hits across all `174` non-test `@lionlang/core` files today).

---

## Deep Technical Analysis of `ibelick/skills`

A complete file-by-file inspection of all `40` blobs in `ibelick/skills` (saved verbatim in `research/sources/is-*.txt`, `37` text blobs + `LICENSE`, `.gitattributes`, `assets/cover.png`) reveals five distinct architectural layers rather than a homogeneous collection of prompts:

### 1. Security-Hardened Local Tooling (`session-reels`, 15 files)

`skills/session-reels/` is a self-contained Node 22+ TypeScript application (`parse.ts`, `storyboard.ts`, `render.ts`, `page.ts`, `page.css`, `feed.ts`, `notes.ts`, `sessions.ts`, `reel.ts`, `serve.ts`, `redact.ts`, `review.ts`, `export.ts`, and a `454`-line adversarial test suite `test/security.mjs`) with zero third-party runtime dependencies (`stripTypeScriptTypes` from `node:module` serves `.ts` modules directly to the browser and headless Chrome). Its security design addresses four real local-agent threat classes that Lion's local servers and diagnostic exporters currently leave exposed:

- **Loopback Server Defense-in-Depth (`serve.ts`, lines 57–233; `test/security.mjs`, lines 344–406):**
  - Binds exclusively to `127.0.0.1` (verifying `req.socket.remoteAddress` against `LOOPBACK`).
  - Pins `req.headers.host === "127.0.0.1:<port>"` (blocking DNS rebinding from `evil.test` or even `localhost:<port>`).
  - Enforces W3C Fetch Metadata `Sec-Fetch-Site === "same-origin"` (corroborated by W3C Fetch Metadata Working Draft §2.3 & §4.1: the browser sets `Sec-Fetch-Site` to `cross-site` if any hop in a redirect chain crosses sites, enabling a priori server-side CSRF rejection).
  - Separates a reusable run key (`24` random bytes) from a **single-use CLI launch `ticket`** (`24` random bytes) passed to `/usr/bin/open` or `xdg-open` so other local OS users inspecting `ps` cannot reuse the URL; exchanges the ticket once for an `HttpOnly; SameSite=Strict; Path=/` cookie via an inline `location.replace` bounce page (because browsers withhold `SameSite=Strict` cookies on cross-site top-level redirects), compared via `timingSafeEqual(sha256(a), sha256(b))`.
  - Sets `Content-Security-Policy` with per-response `16`-byte cryptographic nonces (`default-src 'none'; script-src 'self' 'nonce-…'; frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: same-origin`, `Cross-Origin-Opener-Policy: same-origin`, `Referrer-Policy: no-referrer`, and `Cache-Control: no-store`, plus `X-Session-Reels: 1` on mutating `POST /export`.
  - **Live Lion comparison (`lion-host-is-20261205.txt`):** `packages/metrics/src/ops-server.ts` spawns local `worker`, `research`, `scout`, and `merge-queue` subprocesses and writes to SQLite WAL and `research/inbox.json`, yet has `0` Host pinning, `0` `Sec-Fetch-Site`, `0` session cookie auth, `0` CSP, and `0` `nosniff`. `packages/rex/src/bridge.ts` and `packages/cli/src/server.ts` both emit `Access-Control-Allow-Origin: *`, and `rex/bridge.ts` accepts `?token=` in query strings.
- **Bounded ANSI/BiDi-Stripping Secret Redaction (`redact.ts`, `101` lines; `test/security.mjs`, lines 45–185):**
  - Caps input at `MAX_TEXT = 12_000` *before* running regexes (eliminating catastrophic backtracking; `test/security.mjs` tests `14` hostile `400,000`-character shapes under `< 1500 ms` each) and redacts *before* callers slice strings to display length so a secret is never cut in half before matching.
  - Strips ANSI/OSC terminal escapes (`\x1b...`) and control/BiDi/zero-width/Unicode-tag characters (`\x00-\x1f`, `U+200B..200F`, `U+2028..202E` RLO, `U+2060..2069`, `U+FEFF`, `U+E0000..E007F`) *first*, preventing Trojan Source / prompt-injection hiding and ANSI-split credential evasion.
  - Covers `12` provider prefix/PEM/JWT/URL-userinfo/DB-URI/webhook families plus named key-value pairs, CLI flags (`--token`, `curl -u`, `mysql -p`), natural-language passwords in 5 languages (`password is`, `mot de passe`, `contraseña`, `passwort`, `senha`), Luhn-validated credit cards, IBANs, IPv4/IPv6, internal hostnames, emails, phones, UUID truncation, URL query-string stripping, home/temp path normalization, and high-entropy random tokens — guarded by `isWord()` and a `COMMON` username allowlist so ordinary prose/code (`"do not waste tokens: not working"`, `"a basic understanding"`, `"v22.18.0"`) passes uncorrupted.
  - Enforces `isSensitiveFile()` to suppress all diffs from `.env*`, `.pem`, `.key`, `id_rsa*`, `.npmrc`, `.netrc`, `.ssh/*`, `.aws/*`, `*.tfstate`, and `secrets.yaml`.
  - **Live Lion comparison:** `packages/agent/src/diagnostics.ts` has `12` basic `SECRET_SHAPE_RULES` and home-path rewriting, but `0` ANSI stripping, `0` BiDi/invisible-tag stripping, `0` `isSensitiveFile()` filter, `0` `MAX_TEXT` ReDoS cap, and `0` URL-userinfo/DB-URI/Luhn/IBAN/webhook redaction.
- **Content-Addressed SHA-256 Export Review Gate (`review.ts`, `15` lines; `reel.ts`, lines 141–155):**
  - `reviewOf(reel, images)` hashes `JSON.stringify(reel)` plus every referenced base64 image buffer with SHA-256 (`12`-hex digest). Both CLI `render` and HTTP `POST /export` refuse to export (`409` or `"Nothing was exported"`) unless `--reviewed <code>` matches the current hash — closing TOCTOU drift if notes or transcripts change after human review.
  - Explicitly warns that redaction is only a floor and **screenshots are never redacted**, keeping human visual inspection as the primary protection.
  - Uses `--remote-debugging-pipe` (anonymous pipes on stdio FDs 3 and 4 rather than a localhost TCP debugging port) and atomic `.part.mp4` rename on export so failed `ffmpeg` runs never clobber an existing file.
  - **Live Lion comparison:** `packages/agent/src/diagnostics.ts` has `0` content-hashed export review codes (`agent_diagnostic_review_hash_gate: 0`).

### 2. Progressive-Disclosure Skill Architecture (`ui-skills-root` + 3 Cross-Harness Manifests)

- `skills/ui-skills-root/SKILL.md` (`59` lines) acts as a strict context-budget router: decide if UI-related → inspect categories via CLI → **prefer 1 skill, use 2 only for two clear angles, use 3 only for broad work, never more than 3**.
- `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, and `opencode.json` expose the entire `skills/` directory across Claude Code, OpenCode, and `npx skills add`.
- **Independent corroboration:** Both the official `Agent Skills Specification` (`agentskills.io/specification`) and `Anthropic` (*Equipping agents for the real world with Agent Skills*, Oct 2025) formalize 3-tier progressive disclosure: (1) Metadata (`~100` tokens of `name` + `description` at startup), (2) Instructions (`< 5,000` tokens / **keep main `SKILL.md` under `500` lines**), and (3) On-demand resources (`scripts/`, `references/`, `assets/`), plus deterministic bundled scripts and mandatory security auditing of untrusted skills.
- **Live Lion comparison:** Lion already ships `2` of `3` manifests (`.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json`, though drifted at version `0.25.0` vs `@lionlang/core 0.27.0`), lacks `opencode.json`, lacks a root skill router, has `0` policy invariants in `policy/invariants/` validating `skills/`, and `skills/lion-research/SKILL.md` is **`668` lines / `76,422` bytes** (`+168` lines over the `500`-line standard).

### 3. Proof-Gated UI Auditing, Empirical CDP Measurement, `DESIGN.md` & Metadata (`improve-ui`, `create-design-md`, `extract-taste`, `fixing-metadata`)

- **`improve-ui` (`SKILL.md` + `references/plan-template.md` + `agents/openai.yaml`):** Strictly read-only on product source (writes only under `design-plans/`). Requires a **3-proof gate** (`Contract` + `Runtime` + `Correction`) for every candidate, followed by an adversarial **falsification pass** re-opening every cited file, capped at `3` surviving findings, and emits commit-pinned (`Written against: <commit>`), self-contained executor plans with explicit `Stop conditions` and `Reuse` sections.
- **`create-design-md` (`254` lines):** Enforces one canonical pipeline (`role -> value -> source -> scope -> recurrence -> confidence`) across Repository mode and URL mode, requires a 3-proof URL gate (`Observation + Basis + Consequence`), forbids drafting prose before normalizing YAML frontmatter, and keeps the document private until external schema linting and export succeed.
- **`extract-taste` (`SKILL.md` + `measure.mjs` `625` lines + `canvas/canvas.js` + `canvas/index.html`):** Replaces subjective style descriptions with zero-dependency headless Chromium CDP (`--remote-debugging-pipe`) measurement (`site`, `image`, `grid`, `crop`, `pick`, `shot`, `check`). Its `CHECK` gate verifies actual rendered browser state: loaded font fallbacks via `OffscreenCanvas` width comparison against `monospace`/`serif`, text nodes touching frame edges (`< 2px`), content overflowing `data-h`, missing `prefers-reduced-motion`, missing `:focus-visible`, flat grey placeholder boxes, duplicate headlines (`>= 28px`), and `.gitignore` protection for `source.*` reference images.
- **`fixing-metadata` (`112` lines):** Enforces single-source deterministic metadata where `<title>`, `<meta name="description">`, `<link rel="canonical">`, `og:url`, `og:image` (absolute URL), and `twitter:card` (`summary_large_image`) all agree.
- **Live Lion comparison:** Lion has `packages/repl/DESIGN.md` (`1` file repo-wide) and strong in-memory formal verification (`verifyUiUx` + `verifyDomVNode`), yet has `0` read-only 3-proof UI audit skills, `0` opt-in CDP rendered-DOM visual check gates, `0` `DESIGN.md`-to-`DesignTokensSpec` token validators, and real live metadata gaps in `@lionlang/site-runtime` (`render-index.ts`: `canonical=0, og:image=0`; `render-blog.ts`: `summary_large_image=1` but `og:image=0, twitter:image=0`).

### 4. Spatial Canvas Gesture Ownership & Component Sandboxing (`create-canvas`, `component-canvas`, `extract-taste/canvas/canvas.js`)

- Both `create-canvas` (`162` lines) and `component-canvas` (`123` lines), concretely implemented in `extract-taste/canvas/canvas.js` (`627` lines), enforce production-grade infinite-canvas invariants:
  - **Source-owned membership:** Items, IDs, names, and sizes live in source; `localStorage` stores only versioned camera + manually moved positions for current IDs (size-capped `< 200,000` bytes, finite-bounded coordinates, safe quota/malformed-JSON fallback).
  - **Zero component mutation & Shadow DOM isolation:** Each preview mounts into an open `ShadowRoot` (`attachShadow({ mode: 'open' })`), strips inline `<script>` tags, uses synthetic fixtures, and never modifies production component source.
  - **Gesture discipline:** Coalesces pointer/wheel updates to at most one `requestAnimationFrame` transform write per frame; applies `overscroll-behavior-x: none` to block Chrome horizontal history swipes; tracks single gesture ownership and resets cleanly on `pointercancel`, `lostpointercapture`, window `blur`, and `visibilitychange`; suppresses Space-to-pan inside editable regions; lets nested scrollable regions consume wheel events before panning; provides full keyboard camera navigation and handle movement with `aria-live` announcements.
- **Live Lion comparison (`packages/rex/src/canvas-element.ts` + `canvas-kernel.ts`):** `<lion-rex-canvas>` currently has **`0` `overscroll-behavior`**, **`0` `pointercancel`/`lostpointercapture` recovery**, **`0` `requestAnimationFrame` coalescing** (rebuilding SVG edges and DOM on every raw `pointermove`), **`0` keyboard camera navigation**, and **`0` bounded `localStorage` persistence**.

### 5. Already-Covered Craft Checklists & Out-of-Scope Media/Stack Skills (`fixing-accessibility`, `fixing-motion-performance`, `baseline-ui`, `device-frames`, `photographing-software`, `filming-software`)

- `fixing-accessibility` (`136` lines) and `fixing-motion-performance` (`151` lines, corroborated by Google `web.dev`'s `50%` dropped frames for `top`/`left` vs `1%` for GPU compositor `transform`) encode high-value rules — **and `@lionlang/ui` already formalizes them** via `10` built-in `UiUxSkill` packs, `20` Datalog craft rules (`motion/layout-property-animated`, `motion/missing-reduced-motion`, `a11y/placeholder-only-input`, `a11y/color-only-status`, etc.), `5` VDOM HTML/ARIA rules, and `proof/smt` skill consistency proving.
- `baseline-ui` (`85` lines) hard-mandates Tailwind CSS, `motion/react`, `clsx`+`tailwind-merge`, and Base UI / React Aria / Radix — a dual-stack conflict with Lion's pure-JSON `@lionlang/ui` architecture.
- `device-frames` (`228` lines), `photographing-software` (`259` lines), and `filming-software` (`172` lines) specify millimeter-accurate Apple hardware geometry, three.js WebGL HDRI room photography (Poly Haven 4k `.hdr`), optical circle-of-confusion DoF shaders, and `ffmpeg` H.264/ProRes multi-shot film pipelines — well-crafted marketing-media skills that would add massive unrelated complexity if built into Lion's packages.

---

## Staged Adoption Roadmap, Package Placement & Concrete Lion Caveats

Every adopted candidate targets **outer packages exclusively (`0` `@lionlang/core` LOC)**, preserves Goal #1 deep composability (`assuming`, `db/as-of`, `why`, `proof/valid?`, `CALM`, `LsmSpine`, `Prolly`), reduces or avoids dual-path complexity (Goal #2), and carries explicit typed caveats and mechanical gates (`unexamined_adoption = 0`).

| Stage | Candidate | Package Placement | `@lionlang/core` LOC | Goal #1 & #2 Impact | Typed Caveats (`concern_meta`) | Required Gate / Mitigation |
|---|---|---|---|---|---|---|
| **1** | `loopback-server-defense-in-depth` | `@lionlang/metrics` (`ops-server.ts`), `@lionlang/rex` (`bridge.ts`), `@lionlang/cli` (`server.ts`) | `0` | Preserves all core/MCP/SSE semantics; removes wildcard CORS & query-token leaks | `is-c-loopback-dx-friction` (`gateable_tradeoff`, `always_on`); `is-c-samesite-strict-redirect-bounce` (`inherent_limit`, `always_on`) | Print clickable one-time ticket URL on startup; permit explicit `Bearer` CLI requests when `Sec-Fetch-Site` is absent; add adversarial HTTP security test suite modeled on `session-reels/test/security.mjs` |
| **1** | `transcript-redaction-and-review-gated-export` | `@lionlang/agent` (`diagnostics.ts`, `trace-memory.ts`), `@lionlang/cli` | `0` | Composes cleanly with lossless L2 journal & `excise`; pure string/hash layer | `is-c-regex-redaction-floor-only` (`inherent_limit`, `always_on`); `is-c-redaction-false-positive-garbling` (`gateable_tradeoff`, `always_on`) | Guard heuristics with `isWord`/common-username allowlists; add positive secret-canary + negative prose/code + 400k-char ReDoS property tests; always display privacy floor warning |
| **1** | `progressive-disclosure-skill-router-and-validator` | `skills/`, `opencode.json`, `policy/invariants/`, `packages/metrics` | `0` | Cuts agent context `3.89x–8.76x`; enforces single-source version parity with `.claude-plugin/` | `is-c-router-misrouting-latency` (`gateable_tradeoff`, `opt_in_mode`); `is-c-untrusted-skill-supply-chain` (`inherent_limit`, `always_on`) | Benchmark routing recall/latency in `bun run proc-eval`; split `skills/lion-research/SKILL.md` (`668` → `<= 500` lines + `references/`); enforce `bun run policy` frontmatter/line-budget gate |
| **1** | `proof-gated-ui-audit-and-rendered-measurement` | `@lionlang/ui`, `@lionlang/site-runtime`, `skills/` | `0` | Complements (never replaces) kernel-checked `verifyUiUx` & `verifyDomVNode`; fixes live `og:image`/`canonical` gaps | `is-c-headless-chrome-env-dependency` (`gateable_tradeoff`, `opt_in_mode`); `is-c-prose-audit-nondeterminism` (`inherent_limit`, `always_on`) | Keep CDP visual check opt-in outside `bun run test` via `CHROME_PATH`; keep pure-Lion `verifyUiUx` + `DESIGN.md` token-sync + site metadata assertions as hard deterministic CI gates |
| **1** | `hardened-spatial-canvas-gestures` | `@lionlang/rex` (`canvas-element.ts`, `canvas-kernel.ts`), `@lionlang/ui` | `0` | Stays inside opaque `ui/island` Custom Element boundary; eliminates raw `pointermove` DOM thrashing | `is-c-portal-transform-clipping` (`inherent_limit`, `always_on`); `is-c-canvas-gesture-vs-nested-input` (`gateable_tradeoff`, `always_on`) | Suppress Space-to-pan in editable/xterm focus; let nested scroll consume wheel events first; verify `pointercancel`/blur/keyboard nav via browser e2e tests |
| **2** | `local-session-reel-visual-recap` (`builds_on` Stage 1 loopback + redaction + review gate) | `@lionlang/agent`, `@lionlang/cli` | `0` | Read-only projection over existing Lion agent session journals; zero core impact | `is-c-unredacted-screenshot-leak-risk` (`inherent_limit`, `always_on`); `is-c-ffmpeg-chrome-export-footprint` (`gateable_tradeoff`, `opt_in_mode`) | Strictly gated on Stage-1 loopback + redaction + SHA-256 review code; opt-in CLI command with preflight Chrome/`ffmpeg` check and atomic `.part.mp4` write |

---

## Already Covered, Deferred & Rejected Options

| Candidate | Derived Verdict | Why | Existing Lion Pillar / Structural Reason |
|---|---|---|---|
| `declarative-ui-craft-motion-and-a11y-verification` | **Lion does this already** | Live probe `cap-is-ui-formal-craft-motion-a11y = true`; covers `fixing-accessibility` & `fixing-motion-performance` | `@lionlang/ui` already ships `10` built-in formal skills (`skills.ts`), `20` Datalog craft/motion/a11y rules (`craft-rules.ts`), `5` VDOM HTML/ARIA rules (`vdom-verify.ts`), and `proof/smt` skill consistency proving |
| `react-tailwind-framer-stack-mandate` | **defer (high complexity)** | Unmitigated `complexity_cost` (`is-c-react-tailwind-dual-stack`) | `baseline-ui` mandates Tailwind CSS, `motion/react`, `clsx`+`tailwind-merge`, and Base UI/Radix, duplicating Lion's pure-JSON `@lionlang/ui` + Custom Elements architecture (`repl-on-lion-ui`) |
| `photorealistic-3d-marketing-media-pipeline` | **defer (high complexity)** | Unmitigated `complexity_cost` (`is-c-3d-webgl-media-pipeline-bloat`) | `device-frames`, `photographing-software`, and `filming-software` require WebGL 3D engines (`three.js`), Poly Haven 4k HDRI assets, hardware dimensional tables, and `ffmpeg` film pipelines outside Lion's scope |
| `remote-cdp-and-skill-exec-in-core` | **conflicts with what Lion guarantees** | Blocks Lion core guarantee `evaluates entirely in memory` | Headless Chromium CDP pipes, `ffmpeg` subprocesses, and third-party skill script execution require OS/filesystem/process I/O and must remain strictly outside `@lionlang/core` |

---

## Formal Proof Obligations

All `4` formal obligations in `research/steps/20261205-150000-is-frame.json` are mechanically closed (`open_obligation = []`), backed by executable Lion proofs in `research/probes/is-formal-proofs.json` and `research/probes/is-comprehensiveness-proof.json` (verbatim output archived in `research/sources/lion-probes-is-20261205.txt`):

1. **`is-ob-loopback-and-export-safety` (`proved`):**
   - `loopback_defense_safety` (`proof/prove`, `proof/valid? = true`): Proves no mutating loopback request can be served when any of `host_ok`, `fetch_ok` (`Sec-Fetch-Site`), `cookie_ok` (`HttpOnly; SameSite=Strict`), or `csrf_ok` fails (`4 * served <= host_ok + fetch_ok + cookie_ok + csrf_ok`).
   - `ticket_no_replay_smt` (`proof/smt`, `satisfiable: false`, `proof/valid? = true`): Proves a single-use CLI launch ticket (`issued = 1, consumed_before = 1`) cannot be replayed (`unsat`).
   - `review_gate_invariant` (`proof/invariant` + `actionProperty`, `proved: true`, `proof/valid? = true`): Proves a SHA-256 content-hashed export gate maintains `unreviewed_exports = 0` and `reviewed_rev <= artifact_rev` inductively with monotonic `artifact_rev` and `exported_count`.
   - `injected_toctou_bug_bmc` (`proof/bmc`, depth `2`, `injected_toctou_bug_bmc_caught = true`): Proves non-vacuity by catching an injected TOCTOU regression where an edit advances `artifact_rev > reviewed_rev` before export.
2. **`is-ob-progressive-disclosure-bounds` (`bounded`):**
   - `prog_disclosure_tokens` (`proof/bounds` over integer `k in [1, 3]`, `proof/valid? = true`): Bounds active context for a `14`-skill catalog (`1,400` startup metadata tokens + `2,337 * k`) to **`[3737, 8411]` tokens**.
   - `prog_disclosure_reduction` (`proof/bounds`, `proof/valid? = true`): Bounds exact context reduction vs `32,725` eager tokens to **`[3.89x, 8.76x]`**.
   - `redaction_cap_bounds` (`proof/bounds`, `proof/valid? = true`): Bounds `MAX_TEXT = 12,000` input reduction over `120k–400k` hostile inputs to **`[10x, 33.33x]`**.
3. **`is-ob-canvas-refinement-and-audit-gate` (`proved`):**
   - `canvas_gesture_refines` (`proof/refines`, `proof/valid? = true`): Proves the 5-state canvas gesture ownership machine (`idle`, `panning`, `dragging_item`, `zooming`, `nested_scroll`) with `pointercancel` and `blur_or_hide` recovery refines Lion's canonical `{ready, busy}` contract.
   - Executable Datalog 3-proof UI audit gate (`surviving_ui_finding`): Proves that out of `4` candidate findings (`f1-verified-token-drift`, `f2-untraced-legacy-file`, `f3-ambiguous-fix`, `f4-deliberate-exception`), exactly **`1`** (`f1-verified-token-drift`) survives all three proofs and falsification.
4. **`is-ob-zero-core-bloat-and-caveats` (`proved`):**
   - Live host audit confirms `0` forbidden I/O/CDP hits across `174` non-test `@lionlang/core` files (`core_forbidden_io_or_cdp_hits: 0`), `59 / 59` universe items verified comprehensive (`all_8_proofs_valid = true`, `comprehensive = true`), and `0` `unexamined_adoption` candidates.

---

## Assumptions Tested

| Assumption ID | Initial Hypothesis | Expected | Observed Witness | Status |
|---|---|---|---|---|
| `is-a-no-claude-manifests` | Lion has zero cross-harness Claude plugin manifests installed at HEAD | `0` | `is-l8`: `lion_cross_harness_manifests_present: 2 of 3` (`.claude-plugin/plugin.json` & `marketplace.json` exist at v0.25.0; only `opencode.json` is missing) | **Violated (overturned)** |
| `is-a-ops-server-hardened` | Lion's local loopback HTTP servers already enforce Host header pinning and `Sec-Fetch-Site` | `3` | `is-l1`: `lion_loopback_servers_with_host_pinning: 0` across `ops-server.ts`, `rex/bridge.ts`, and `cli/server.ts` | **Violated (overturned)** |
| `is-a-skills-within-500-lines` | All Lion `SKILL.md` files fit within the Agent Skills `500`-line progressive-disclosure guideline | `0` | `is-l10`: `lion_skills_over_500_lines: 1` (`skills/lion-research/SKILL.md` is `668` lines / `76,422` bytes) | **Violated (overturned)** |
| `is-a-ui-already-verifies-craft` | Lion's `@lionlang/ui` already covers formal Datalog craft, compositor-only motion, and WCAG accessibility | `true` | `is-l19` + live probe `cap-is-ui-formal-craft-motion-a11y`: `10` built-in formal skills, `20` craft Datalog rules, `5` VDOM Datalog rules | **Confirmed** |

---

## Epistemic Integrity, Corroboration & Limits

- **Zero model-hygiene defects:** `checks.json` reports `0` `unquoted` numbers, `0` `misquoted` relays, `0` `probe_contradiction`, `0` `inverted_concern_claim`, `0` `unexamined_adoption`, `0` unread claims, `0` `open_obligation` for `is-*`, and `4,010 / 4,010` verbatim quote matches (`check-quotes.mjs`).
- **Multi-publisher corroboration (`5` independent external publishers + `Lion probes`):** Four core technical claims achieve independent first-hand `corroborated` status across distinct publishers:
  - Loopback `Sec-Fetch-Site` / Fetch Metadata cross-site rejection (`ibelick` + `W3C`).
  - Progressive-disclosure context-budget routing (`ibelick` + `Anthropic`).
  - `<= 500`-line `SKILL.md` splitting and validation (`Agent Skills Specification` + `Anthropic`).
  - GPU compositor-only (`transform`/`opacity`) animation performance (`ibelick` + `Google web.dev`, `50%` vs `1%` dropped frames).
- **Kernel-verified comprehensiveness proof (`research/probes/is-comprehensiveness-proof.json`):** Enumerates all `40` blobs from `is-repo-tree.txt` (`36` skill/manifest blobs mapped cleanly to candidates + `4` root metadata blobs `README.md`, `LICENSE`, `.gitattributes`, `assets/cover.png`), `10` Lion host surfaces, `5` external publishers, and `4` formal obligations = **`59 / 59` accounted**, `0` double-counted, `0` unmapped gaps, `0` orphan candidates, universal omission sensitivity (`covered < universe => gap >= 1`), and counterfactual `assuming` retractions catching injected omissions (`injected_blob_omission_caught = 1`, `injected_host_omission_caught = 1`).
- **Explicit limits:**
  - `ibelick/skills` ships no public benchmark corpus measuring task success rates of `improve-ui` or `ui-skills-root`; routing recall/latency must be measured empirically inside Lion's own `bun run proc-eval` harness before making a router default-on.
  - Because `ibelick/skills` is a single-author repository (`Julien Thibeaut`), claims about `session-reels`'s SHA-256 review code and `create-canvas`'s specific gesture ergonomics rely on `ibelick`'s primary source code plus our own formal Lion proofs (`proof/invariant`, `proof/bmc`, `proof/refines`) rather than independent third-party benchmarks.
  - Headless Chromium CDP visual checks (`extract-taste/measure.mjs`) were analyzed statically from verbatim source rather than executed against external websites, preserving Lion's static-only repo audit security boundary.

---

## Sources

### Primary Repository Sources (`ibelick/skills`, Publisher: `ibelick`, saved verbatim under `research/sources/`)
- `is-repo-tree` — Complete GitHub repository tree (`40` blobs, `61` entries, `https://github.com/ibelick/skills`)
- `is-repo-readme` — `README.md` (`https://github.com/ibelick/skills/blob/main/README.md`)
- `is-claude-plugin`, `is-claude-marketplace`, `is-opencode-json` — Cross-harness plugin manifests (`.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `opencode.json`)
- All `14` `SKILL.md` files: `is-skill-ui-skills-root`, `is-skill-baseline-ui`, `is-skill-component-canvas`, `is-skill-create-canvas`, `is-skill-create-design-md`, `is-skill-device-frames`, `is-skill-extract-taste`, `is-skill-filming-software`, `is-skill-fixing-accessibility`, `is-skill-fixing-metadata`, `is-skill-fixing-motion-performance`, `is-skill-improve-ui`, `is-skill-photographing-software`, `is-skill-session-reels`
- All `19` executable scripts, styles, references, and test suites: `is-extract-taste-measure`, `is-extract-taste-canvas-js`, `is-extract-taste-canvas-html`, `is-improve-ui-openai-yaml`, `is-improve-ui-plan-template`, `is-session-reels-redact`, `is-session-reels-serve`, `is-session-reels-review`, `is-session-reels-export`, `is-session-reels-security-test`, `is-session-reels-reel`, `is-session-reels-parse`, `is-session-reels-storyboard`, `is-session-reels-render`, `is-session-reels-sessions`, `is-session-reels-feed`, `is-session-reels-notes`, `is-session-reels-page`, `is-session-reels-page-css`

### Independent External Primary Sources (`4` distinct publishers)
- `is-ext-agentskills-spec` — **Agent Skills Specification**: *Specification* (`https://agentskills.io/specification`)
- `is-ext-anthropic-skills` — **Anthropic**: *Equipping agents for the real world with Agent Skills* (`https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills`, 2025-10-16)
- `is-ext-w3c-fetch-metadata` — **W3C**: *Fetch Metadata Request Headers (Working Draft)* (`https://www.w3.org/TR/fetch-metadata/`, 2026-09-21)
- `is-ext-webdev-animations` — **Google web.dev**: *How to create high-performance CSS animations* (`https://web.dev/articles/animations-guide`, 2020-10-06)

### Lion Host & Formal Proof Probes (Publisher: `Lion probes`)
- `lion-host-is-20261205` — Live HEAD (`17eeaa23`) host codebase audit (`research/probes/ibelick-skills/run.mjs`)
- `lion-probes-is-20261205` — Kernel-verified formal proofs & comprehensiveness proof (`research/probes/is-formal-proofs.json`, `research/probes/is-comprehensiveness-proof.json`)
- Live offline capability probes (`16` probes): `research/probes/capabilities/ibelick-skills.json`
