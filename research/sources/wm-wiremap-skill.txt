---
name: wiremap
description: Write or update a repository's Wiremap model (`wiremap/model.txt` and `wiremap/evidence.txt`), or report what a pull request changes in its architecture. Use when asked to extract a Wiremap model, to update it for a change, or to report a PR's architecture change.
---

# Wiremap

A Wiremap model describes one repository's architecture. The syntax and every constraint are in the format spec, [format.md](format.md): read it before you write a model. Run `wiremap` from the repository root, or give it `--root`; `wiremap --help` gives its usage and [cli.md](cli.md) describes each command.

Before anything else, run `wiremap --version`: this skill needs at least the version in [wiremap-version.txt](wiremap-version.txt). In Claude Code, the Wiremap plugin provides `wiremap`: it runs a `wiremap` installed on `PATH` that is at least that version, else exactly that release, which its first run downloads, so it prints a download line on stderr once. When `wiremap` is not on `PATH`, or prints an older version, ask the user whether to install the latest release with `curl -fsSL https://raw.githubusercontent.com/ghostdogpr/wiremap/main/install.sh | sh`, which puts it in `WIREMAP_INSTALL_DIR`, by default `~/.local/bin`, and run it only on their yes; when that directory is not on `PATH`, run `wiremap` by its full path there. On Windows, point them to `wiremap-windows-x86_64.zip` on https://github.com/ghostdogpr/wiremap/releases/latest instead.

Pick the mode:

- **Extract**: the user asks for a model and the repository has none (no `wiremap/model.txt`), or asks for the model to be rebuilt.
- **Update**: the model exists and the code has changed since the model last matched it. A proposal of a change not built yet follows Planned in [extraction.md](extraction.md).
- **PR report**: the user wants to know what a pull request changes in the architecture and the repository has no model. When it has one and the PR changes `wiremap/model.txt` or `wiremap/evidence.txt`, take the commits as in step 1 of PR report and unpack them as in its step 2, run `wiremap check --root <tmp>/head/<root>`, then `wiremap report --base <tmp>/base/<root> --root <tmp>/head/<root>`. When it has one and the PR doesn't change it, leave the checkout as it is: take the commits as in step 1 of PR report, check the head out in a new temporary directory from the git root (`git clone -q --shared <git root> <tmp>/head && git -C <tmp>/head checkout -q --detach <head>`), and run Update there, from `<tmp>/head/<root>`, with the PR's base commit as its base: its last step prints the report. Only Update and a proposal edit the repository's own `wiremap/`.

The model is **reproducible**: two agents extracting the same commit write the same model. When a rule in [extraction.md](extraction.md) settles a choice, follow it even where you would choose otherwise. When no rule settles it, make the choice and record it as a **judgment call**: one line naming the fact it affects and why. When a rule settles a choice but asks for a **note** (of what it leaves out), write one line naming what and which rule; a note is not a judgment call. The topology you used, the judgment calls and the notes always go in your final message, and also in the PR description when you write one, never in a file under `wiremap/` except as the conventions the user accepts (below).

`rule` lines belong to the team: add, change or remove one only when the user asks, then run `wiremap check`, and otherwise keep every one exactly as it is. When `check` reports an edge that breaks a rule, the edge stays as the code makes it, and a rule that names a node or group the model no longer has stays too. These are the **rule problems**: report each in your final message. To **finish** a model, run `wiremap fmt`, then `wiremap check`, fix every problem it reports and run `check` again, until it prints nothing or only rule problems.

## Conventions

A repository can keep its own conventions in `wiremap/conventions.md`, next to `model.txt` and `evidence.txt` and committed with them: free-form Markdown, one convention per bullet, such as which deployment is the topology, nodes or calls to leave out, what to name an actor, or which folders make groups. Where a convention differs from a rule in [extraction.md](extraction.md), the convention wins, and a choice a convention settles is not a judgment call.

**Proposing conventions.** At the end of Extract, and of Update when it made new judgment calls, propose each judgment call, not the notes, as a convention: one bullet that states the choice for later runs, such as `- The topology is deploy/compose.yaml with deploy/compose.prod.yaml.` Write only the ones the user accepts, adding them to `wiremap/conventions.md` and creating it when it doesn't exist. Change the file otherwise only when the user asks.

## Extract

1. Read [extraction.md](extraction.md) in full, and `wiremap/conventions.md` when it exists.
2. Choose the topology, then list the nodes, then each node's edges, then the groups, applying its rules. Read the code of every node: each edge comes from code or configuration you have read.
3. Write `wiremap/model.txt` and `wiremap/evidence.txt`. When rebuilding, copy every `rule` line of the old model, and keep `wiremap/conventions.md` as it is.
4. Finish the model.
5. End with a proposed line for the repository's `AGENTS.md` (or its `CLAUDE.md` when it has only that), such as: "A change to the architecture (a service, job, store, channel or external system, a call or connection between them) also updates `wiremap/`: use the wiremap skill's Update mode, then run `wiremap check`." Ask before adding it.

## Update

The **base** is the commit the model last matched: the one the user names, else the last commit that changed the model (`git log -1 --format=%H -- wiremap/model.txt wiremap/evidence.txt`). When no commit has the model yet, the base is `HEAD` and the base model is the working `wiremap/` as it is before any edit.

The model is edited, never re-extracted. Every fact the change doesn't touch stays exactly as it is, even where you would have extracted it differently: keep its ids, names and anchors. When you think an untouched fact is wrong, say so in your final message and leave it.

1. Read [extraction.md](extraction.md) in full, and `wiremap/conventions.md` when it exists. Put the base model in a new temporary directory as `<tmp>/wiremap/`: `mkdir -p <tmp> && git archive <base> wiremap | tar -x -C <tmp>`, or, when no commit has the model yet, `mkdir -p <tmp> && cp -R wiremap <tmp>/`.
2. List the changed files: `git diff --name-status -M <base>`, plus the untracked ones (`git ls-files --others --exclude-standard`). Leave out `wiremap/`. In a model of a monorepo's subdirectory, list them for the whole git repository (`git -C <git root> ls-files --others --exclude-standard`; `git diff` already does): a change outside the root can move an anchor whose path starts with `/`, or add a neighbour's edge (Monorepos in extraction.md).
3. **Re-check every anchor in a changed file** (modified, renamed or deleted), and every anchor whose snippet holds a value the change sets elsewhere. When the anchor still holds, at its path or the path its file was renamed to, and its line still makes the fact, keep it, even when the rest of the line changed, changing only a renamed file's path. Otherwise replace it with the line that makes the fact now, chosen by the anchor rules; when no line makes it any more, the fact is gone: remove the node, edge, tech or member with its anchors.
4. **Find what's new.** In every changed file that belongs to a node (its code, its build files or image, its configuration in the topology), that declares a workload, or that states groups (a namespace, labels, CODEOWNERS, a doc), apply the extraction rules.
   - A new workload is a new node, extracted in full: name, tech, edges, groups.
   - A workload or an edge the model has as `planned` that the code now makes is not new: make it built, as Planned in extraction.md says.
   - An edge is new only when the model has no edge with the same source, kind and target. Otherwise bring the existing edge's `via` to what the code now makes it.
   - A node that only read a store and now changes it gets `write` in place of `read`, and the reverse when it stops changing it.
   - A change to a setting that turns a resource on or off (Off by default in extraction.md) re-checks that resource: add it, or remove it with its edges.
   - A change to a `via`'s routes re-checks every edge through it.
   - For a node the change adds or renames, search the code for its address, database or topic name: every node whose edges could reach it is re-checked.
5. **Cascade.**
   - Remove each outside node with no edge to or from it any more.
   - Remove a removed node from its groups, and a group left with no nodes, with the `group` lines that name it.
   - Repeat until nothing more is removed.
6. Finish the model.
7. Run `wiremap report --base <tmp>` and end with its output and the nodes and edges still `planned`.

## PR report

With no model, you write two **scoped models**, of the nodes the PR touches at its base and at its head, and `wiremap report` compares them. Nothing is written in the repository.

1. Take the PR's base and head commits as commit ids (`git rev-parse`): the ones the user names, else the merge base with the default branch and `HEAD`. Read [extraction.md](extraction.md) in full, and the head's `wiremap/conventions.md` when it has one (`git show <head>:./wiremap/conventions.md` from the repository root): both scoped models follow it.
2. From the git root, unpack each commit into a new temporary directory: `mkdir -p <tmp>/base && git archive <commit> | tar -x -C <tmp>/base`, and the same for `<tmp>/head`. Run `git -C <tmp>/base init -q` and `git -C <tmp>/head init -q`, so that an anchor path that starts with `/` has a git root. The model's root in each is `<tmp>/base/<root>` and `<tmp>/head/<root>`, where `<root>` is the repository root's path from the git root (nothing when they are the same).
3. From the original git root, list the changed files: `git diff --name-status -M <base> <head>`.
4. Find the **touched nodes**, at base and at head:
   - every workload the PR declares, removes, or whose declaration it changes;
   - every node whose code, build files or configuration in the topology the PR changes;
   - every node whose edges could reach a node the PR adds, removes or renames: search both trees for that node's address, database or topic name;
   - every node that exists at only one of the two commits, such as a new channel or a removed store, even when it isn't a workload;
   - every actor or node with an edge through a `via` whose routes the PR changes.
5. Find the **touched groups**: every group that holds a touched node, and every group whose statement the PR changes (a namespace, labels, CODEOWNERS, a doc).
6. Write `<tmp>/base/<root>/wiremap/` from the base tree and `<tmp>/head/<root>/wiremap/` from the head tree, applying the extraction rules in full to what each holds:
   - the touched nodes that exist at that commit, each with only the outgoing edges the PR could change, with their `via` and anchors: those the PR adds or removes, and those Update's steps 3 and 4 would re-check (anchored in a changed file or on a snippet that holds a value the PR sets, able to reach a node the PR adds, removes or renames, or through a `via` whose routes the PR changes). A touched node's other edges would be the same in both models: leave them out of both. Add a **context node** for every other node a written edge reaches or a group holds: its id, `as` name and tech, with the own and tech anchors the format gives it, written the same way in both models;
   - the touched groups that exist at that commit, in full, with every member and inner group and their anchors, an inner group written in full the same way;

   Write the base model first. In the head model, a fact both commits have keeps each base anchor that still holds at head and whose line still makes the fact, exactly as written at base; choose a new anchor only for one that doesn't.
7. Finish each of the two models, giving `--root <dir>` to `fmt` and `check`.
8. Run `wiremap report --base <tmp>/base/<root> --root <tmp>/head/<root>` and end with its output and the touched nodes and groups.
