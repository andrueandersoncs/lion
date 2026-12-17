# Lion Fold Map

Local-first semantic graph editor for Lion programs. The JSON document remains canonical; the graph, diagnostics, and output derive from the same revision.

## Develop

From the repository root:

```bash
bun install
turbo dev --filter=@lionlang/repl
```

Open `http://localhost:3000`.

Verification commands:

```bash
turbo typecheck --filter=@lionlang/repl
turbo test --filter=@lionlang/repl
turbo build --filter=@lionlang/repl
bun run --filter=@lionlang/repl test:e2e
```

## Workflow

1. Open a `.json` Lion program with **Open**. Browsers without the File System Access API use the file picker import path.
2. Edit number, string, and boolean literals directly in their graph nodes. Under each string the graph says what it means where it is written, by the scopes a run reads it by: a name and what binds it, a logic variable, or data; selecting a name outlines its binding and every string that means it, and a string only a name could be that nothing binds is marked as an error. Use the direct actions on the selected node, or replace the selected expression with JSON (`Enter`), for structural changes. Every accepted edit is one undoable document transaction.
3. Use **Run** to evaluate the current valid revision. Local standard-library programs can use **Live** after a short debounce.
4. Use **Jev** to load a TypeSafe System One starter program. The first run requests a TypeSafe API key, keeps it only in tab memory, and renders model, usage, confidence, score, and probability details. Jev programs are always explicit-run to prevent accidental network requests.
5. Save through the original file handle where supported. Otherwise **Save** downloads the exact JSON document.

Unsaved edits are guarded before New/Open and page exit. An externally changed file prompts for Reload, Save As, Overwrite, or Cancel rather than silently replacing either version.

## Keyboard

- `⌘/Ctrl+S`: save
- `⌘/Ctrl+O`: open
- `⌘/Ctrl+Enter`: run
- `⌘/Ctrl+K`: command palette
- `⌘/Ctrl+Z`, `⌘/Ctrl+Shift+Z`: shared undo/redo
- `⌘/Ctrl+F`: search the graph
- `↑`, `↓`: previous or next expression; `←`, `→`: first child or parent
- `Enter`: replace the selected expression; `A`, `Q`: add a child or quote it; `F`: show its exact JSON
- `⇧↑`, `⇧↓`: reorder among siblings; `/`: search; `⌫`: delete

## Architecture

- `src/editor/document.ts`: canonical text revisions and shared undo/redo
- `src/editor/parse.ts`: strict JSON parsing, source ranges, diagnostics, and searchable projections
- `src/editor/environment.ts`: what a run binds, which the analysis reads the program's strings by
- `src/editor/editor.worker.ts`: revisioned semantic analysis and ELK layout off the main thread
- `src/editor/semantic-graph-element.ts`: bounded `<lion-semantic-graph>` Custom Element inside an opaque `ui/island` boundary with exact-JSON unfolding and semantic edges
- `src/editor/use-editor.ts`: file, evaluation, selection, and worker orchestration

The browser worker rejects stale revisions; invalid source keeps the last valid graph visibly stale. Graph edits compile to minimal `jsonc-parser` text edits, with exact subtree bytes preserved for reorder and move operations.

## Browser limits

- Chromium browsers provide the complete open/save-handle workflow.
- Other current browsers use import and download fallback without persistent file permissions.
- Files above 10 MiB are rejected before parsing.
- The first release is single-user and local-first. Jev support sends requests through the app's same-origin proxy with a user-provided, preferably scoped development key that remains in browser memory; it has no cloud persistence, collaboration, plugins, or general custom-environment editor.
