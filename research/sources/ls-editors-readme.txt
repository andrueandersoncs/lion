# Spock editor support

Editor support for `.spock` files:

- [Neovim](spock.nvim/README.md): file detection, Tree-sitter highlighting, regex fallback
  and buffer-local comments.
  [Install with LazyVim / lazy.nvim](spock.nvim/README.md#install-with-lazyvim--lazynvim)
  without manually cloning the repository.
- [Tree-sitter](tree-sitter-spock/README.md): a complete grammar with generated C parser
  and highlighting, folding, indentation, locals and comment-injection queries for editors
  including Neovim, Helix and Zed.
- [VS Code](vscode-spock/README.md): a declarative language extension, highlighting,
  comment toggling and bracket pairing.

These integrations live in this repository, not separately published editor packages.
They do not provide a language server, semantic diagnostics, completion or formatting.
Colors come from your editor theme; no theme is required. On main, an editor's external
formatter setting can run `spock fmt -`, which formats stdin to stdout and writes nothing
when the source doesn't parse ([RFD0017](../docs/rfds/RFD0017-source-formatting.md)); these
integrations don't configure it.

## Maintain the syntax

The generator reads keywords and punctuation from `spock_syntax/src/lexer.rs` and model
settings from `spock_types/src/lower.rs`. Both editors use the same classifications.
Edit [scripts/generate.ts](scripts/generate.ts), then regenerate the committed regex syntax
files and Neovim query copies (the canonical queries live in `tree-sitter-spock/queries`):

```sh
cd editors
bun install --frozen-lockfile --ignore-scripts
bun run generate
bun run typecheck
bun test
```

Tests use the actual TextMate/Oniguruma tokenizer and a clean, headless Neovim
(`nvim` 0.9+ on PATH). They check keywords, operators, fixed-width literals, nested
comments, false-positive boundaries, file detection and restoring local options.
Missing Neovim is an error, not a skipped test.

The Tree-sitter grammar follows the Rust parser. Its tests compare keywords and punctuation
with the lexer and exercise real parse trees and highlighting captures. After a grammar
change, regenerate `tree-sitter-spock/src` with Tree-sitter CLI 0.27.1, then run:

```sh
cd editors
bun run test:grammar
node tree-sitter-spock/scripts/acceptance.mjs --spock /path/to/matching/spock
bun run test:neovim -- --lazy /path/to/lazy.nvim --treesitter /path/to/nvim-treesitter
```

The Neovim acceptance test needs the real lazy.nvim and nvim-treesitter `main` plugins,
Neovim 0.12+, the Tree-sitter CLI and a C compiler. It snapshots the candidate into a private
Git repository, lets lazy.nvim fetch it using the README's spec, and runs with isolated
XDG directories. It checks first-use installation, matching parser/query revisions,
rebuilding stale parsers, captures, folds, indentation, filetype cleanup, explicit opt-out,
and regex fallback without a manager, CLI or working compiler. It doesn't modify your
Neovim configuration.

Highlighting follows the current repository language; it is not a parser or proof that
an installed checker supports a feature. Read the installed `spock skill` for that.
