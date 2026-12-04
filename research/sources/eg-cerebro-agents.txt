# Agents

Write the agents that write your wiki. A context agent is one markdown file: its top lines say what Cerebro gathers for it and when it runs, and its body says what to write. You need no code, and a change takes effect on the next run.

## A first agent

```sh
cerebro agents new projects/atlas
```

```markdown
---
evidence:
  - facts: { about: this, window: last_90_days }
heartbeat: [change]
---

# Instructions

Write where the Atlas launch stands for someone joining today: the date, what
blocks it, and who owns what. Every sentence cites a fact. Leave out anything
you cannot cite.

# Output

## Where it stands
```

- **`evidence`** is what Cerebro gathers before the model starts. Here, the facts of the last 90 days that carry one of Atlas's keys.
- **`heartbeat`** says when it runs. `change` runs it when its evidence changes.
- **`# Instructions`** is the prompt. Write it as you'd brief a colleague.
- **`# Output`** lists the headings you'd like, in order. The model may add others.

Give Atlas its key before its first run, or `about: this` reads no facts:

```sh
cerebro admit projects/atlas --title Atlas --identity project=Atlas
```

After its first run, Atlas is in the working set, and takes a key with the `edit` tool:

```sh
cerebro tools edit --json '{"article": "projects/atlas", "reason": "its code name", "frontmatter": {"identity": {"project": ["Atlas"]}}}'
```

Try it before you schedule it. `--show-prompt` prints the instructions and evidence a run would start from, and calls no model:

```sh
cerebro agents run projects/atlas --show-prompt
cerebro agents run projects/atlas
```

## Where the file goes sets its job

The folder under `agents/` is the collection. The file's name says what the agent does:

| File | Job |
|---|---|
| `projects/atlas.md` | Writes the one article `projects/atlas` |
| `projects/article.md` | Writes every article in `projects` |
| `projects/curator.md` | Decides which articles `projects` holds |
| `projects/subagents/<name>.md` | Writes one part of each article, for the `article.md` beside it |

The title comes from the file's name, so `reports/weekly-briefing.md` writes "Weekly briefing". A new name starts a new article at the new path, and the old one stays until you run `cerebro archive reports/week`.

`cerebro agents new` writes a starting file for each. `cerebro agents list` shows each agent's id, its job and when it runs, and names any file that doesn't load and why:

```text
$ cerebro agents list
projects/article  article of projects  heartbeat manual
projects/curator  curator of projects  heartbeat manual
refused  agents/projects/atlas.md: it sits beside agents/projects/article.md, which composes every article of the collection: move it to agents/projects/subagents/atlas.md and list it under subagents:, or to a folder of its own
2 agents, 1 refused.
```

A file that doesn't load is set aside, and every other agent keeps running.

## Evidence

Each line under `evidence:` gathers one thing, in order. The agent cites what it gathered, and Cerebro skips the run when none of it has changed.

| Line | What it gathers |
|---|---|
| `- facts: { about: this, window: last_90_days }` | Facts. `about` says what they are about, `source` which sources they come from, `window` how far back they reach, `matching` ranks them by what they discuss, `classes` keeps some kinds, and `latest: false` adds what a record's earlier saves gave |
| `- query: { from: facts, about: this, window: last_30_days }` | What a `query` returns, as [MCP](mcp.md#query) describes it |
| `- articles: [projects/atlas]` | Other articles, whole. A collection's name reads all of it. |
| `- files: [workspace.md]` | Files from the workspace, whole |
| `- sql: { source: warehouse, query: "select kind, count(*) as total from things group by kind" }` | Rows from a [database source](sources.md#query-a-database) |
| `- script: { run: scripts/usage.py }` | What a script in the workspace prints, in at most 60 seconds. Give it a `#!` first line and run `chmod +x` on it. |

A script reads the article it gathers for as one JSON object on its standard input, such as `{"article": "things/mast", "title": "Mast", "keys": {"project": ["Mast"]}}`. So it can print just that article's evidence. It reads `{}` when it runs for no article, as a curator's line does.

```python
#!/usr/bin/env python3
import json, sys

article = json.load(sys.stdin)
print(f"Usage for {article.get('title', 'the workspace')}: 4 seats.")
```

Cerebro reads a record into facts when its source reads it unasked, by the source's `ingest:`, or when a facts line of any agent file reaches it, a curator's too. A line reaches the records of its `source:` in its `window:` that hold what its `about:` names. Until then a record waits unread, as [Sources](sources.md) says. A curator finds other records with `fetch`, where its file says, and gives an article the keys of what it is about.

An `articles` line can take these options, each on a line under it:

| Option | What it does |
|---|---|
| `text_only: true` | Loads each article's frontmatter and text, without its facts |
| `keep: "..."` | Loads only the passages of each article that hold what you ask for, as the decision model judges them. It reads text, so put `text_only: true` beside it. |
| `top: 80` | Loads at most this many of the passages `keep` chose. It needs `keep`. |

```yaml
evidence:
  - articles: [projects, teams]
    text_only: true
    keep: "What each article is: its name and the line that says what it is."
    top: 80
```

`rendered:`, beside `evidence:`, has Cerebro write a part of the article itself, with no model call. It lists every collection that has articles, each linked, so under `Contents` the article reads `- [Projects](../projects/) (12 articles)`:

```yaml
rendered:
  Contents: { kind: collections, show: [count] }
```

`style: headings` gives each collection a heading of its own, `show: [count, description]` adds the line `settings.yaml` gives a collection, and `place: after` puts the part after the agent's own text. It goes on a file that writes its article alone, not on one built from subagents.

`about:` says what a line on facts is about:

| `about:` | The facts it reads |
|---|---|
| `this` | Those of the article being written: those that carry one of its keys, and those told to it |
| `projects/atlas` | Those of one article, by its path, even an archived one |
| `[projects/atlas, projects/vega]` | Those of each article in the list, even an archived one |
| `projects/*` | Those of each article in the collection, except an archived one |
| `this.linked` | Those of each article a field of this one links to, except an archived one |
| `{ project: Atlas }` | Those that carry the key |

With no `about:`, a line reads every fact of its sources. In any other value, `this` means the article being written, as in `linked: this`, and `this.<field>` the articles a field of it names.

A time range such as `last_30_days`, `next_14_days`, `last_12_weeks` or `this_quarter` works in `window:` on facts, and on any date field your articles have. A facts line with no `window:` reaches each source's `default_window:`. Each kind has its own, such as all time for files and the last 90 days for most services, and [Sources](sources.md#common-settings) lists them. A line that names a window reads that far for itself alone, and `window: all` reads every fact.

`matching:` ranks what a line gives by what it discusses, best match first, as `- facts: { about: this, matching: "pricing" }`. It drops nothing: what the search does not find comes after.

A range counts from today. For a demo or a test, set `CEREBRO_TODAY` to count from another day, as in `CEREBRO_TODAY=2026-11-20 cerebro serve`.

A query of a collection comes newest first by a date field Cerebro picks. Name the field yourself with `order_by:`, as in `- query: { from: projects, order_by: due }`.

## When it runs

`heartbeat:` takes one or more of these words:

| Word | Runs |
|---|---|
| `change` | When its evidence changes |
| `hourly`, `daily`, `weekly` | Once in each period, in the workspace's time zone |
| `manual` | Only when you run it, with `cerebro agents run` |

After you save an agent's file, the next pass runs the agent on it at once, unless its heartbeat is `manual`. `cerebro serve` reads agent files again before each pass, so you do not restart it. It reads `extensions.py` only when it starts, so restart it after you change that file.

An agent woken only by `hourly`, `daily` or `weekly` runs at once on each article it last wrote from the old file. If that run fails, a later pass tries the article again. An article added after its run in a period waits for the next one.

After an agent writes an article, new evidence waits four hours before it rewrites it, so a busy afternoon gives one rewrite, not twenty. Under `cerebro serve`, a curator that new evidence alone wakes waits four hours after its last run that did not fail too. Its first run, an edit to its file, `workspace.md` or a prompt, and a proposal you accept for its collection run it at once. A writer can set its own wait:

```yaml
heartbeat: { on: [change], cooldown: 30m }
```

When a fact an article cites stops standing, its agent runs there on the next pass, whatever its cooldown, unless its heartbeat is `manual`. A fact stops standing when you take it or its record back, when its source removes the only record that states it, when a later save of its record no longer gives it, or when a later fact takes its place. A fact that a later save or a later fact replaces while the agent is writing there waits out the cooldown, though one you take back then does not. If the agent's last run there failed, it still waits first, as [a failed run does](runs.md#when-a-run-fails).

An agent with nothing new to write can say so, with a reason. Its run wrote nothing, and the article keeps the text it had. The pass prints the reason, and the agent runs again once its evidence moves:

```text
ran       projects/atlas: wrote nothing: it said there is nothing to write: Nothing new since the last article.
```

A model that never hands in and gives no reason, even when asked again, fails its run. `cerebro status` lists it, and a later pass tries it again, [after the wait](runs.md#when-a-run-fails). A subagent's run that does this wrote nothing, and its part keeps the text it had.

[Runs](runs.md) explains when things run, and how to cap what they spend.

## Budget and model

Each run is capped at 100,000 tokens and 40 tool calls. Raise or lower it per agent, and pick a different model if one suits the job better:

```yaml
budget: { tokens_per_run: 200000, tool_calls: 60 }
model: { provider: fireworks, model: glm-5p3, retries: 5 }   # in place of settings.yaml's compilation model
```

`retries` is how many times a model call is tried again after a timeout, a rate limit or a server error. Leave it out and the agent takes the `retries` of the compilation model in `settings.yaml`, or 3.

## One agent for a whole collection

`projects/article.md` writes every article in `projects`. A curator, `projects/curator.md`, decides which articles exist. `cerebro agents new projects/curator` writes this:

```markdown
---
authority: { admit: false, archive: false, merge: false, split: false }   # what this curator does on its own; a kind set false, or left out, waits for you in cerebro review
evidence:
  - query: { from: facts, source: [local], window: last_30_days }   # what your notes said lately, to admit from: name each source it should read
heartbeat: [manual]   # try it with agents run, then set [change, daily] once it reads well
---

# Instructions

Decide which articles projects holds. Read what your evidence says, ask
the workspace's sources with fetch where one answers questions, admit what belongs
with a one-line reason, and archive or merge where one is called for. Admit at most 25 a run. When a name has several candidates and nothing
gives a clear winner, leave it out with that reason instead of guessing.
```

- **Every curator** can add an article with `admit`, change it with `edit`, take one out with `archive`, say two are one thing with `merge`, and say one is several with `split`. It asks a source a question with `fetch` where one answers, and turns down a proposal waiting on its collection with `reject`, giving a reason its proposer reads. Each act can name another collection: it waits there as a proposal, for that collection's curator or for you. `cerebro review` counts these in one line instead of listing them, and you can still decide one by its id.
- **An admit gives a path in slug form and a title,** as `admit { "article": "projects/atlas", "reason": "the notes name it", "frontmatter": { "title": "Atlas", "identity": { "project": ["Atlas"] } } }`. An admit with no keys makes an article with none, and its curator gives it keys with `edit` once it can tell what the name refers to.
- **`edit` changes a title, each key, the aliases and the links.** A key it leaves out stays, and the path never changes.
- **A merge or a split states its result.** Nothing of the other article carries over unless the act lists it, and the reply names each key, alias or link that is gone.
- **Any number of articles may have a key.** A link relates articles, and queries and agent files can follow it, as [Links between articles](#links-between-articles) shows.
- **`authority`** says what it may do on its own: `admit`, `archive`, `merge`, and `split`. An act within it lands at once. Anything set to `false` waits for you in `cerebro review`.
- **When a curator carries out what you asked,** such as a tell, it acts on your authority, whatever its `authority:` line says.
- A file with no `authority:` line does none of the four on its own, and a kind the line leaves out is `false`.
- A curator's first list waits for you, even with `authority: { admit: true }`. Once you decide one of its admits, `authority` applies.
- A curator never undoes your decision, yes or no, until a new fact or record about it arrives, whatever `authority` says.
- A curator on `change` is not woken by its own acts, or by a decision you make on what it alone proposed: only by what else changes in what it reads. A record from a source, a tell, another agent's write, or a decision that covers other curators' proposals too, such as approving a first run's list, still wakes it, even while it runs.
- A curator's `evidence:` is what it sifts to find the articles to admit. A change there wakes that curator, never a writer.

On a new workspace, the first run shows you everything the curators propose before anything is written, as [Runs](runs.md#the-first-run) shows. You can also add or remove an article yourself, and it lands at once:

```text
$ cerebro admit projects/atlas --title Atlas --identity project=Atlas
projects/atlas is a new article in the working set.
```

`cerebro archive projects/atlas` takes it out, and `cerebro admit projects/atlas` brings it back.

## Build an article from parts

An `article.md` can hand each part of the article to a subagent of its own. Each subagent drafts its part from its own evidence:

```markdown
---
subagents: [overview, risks]   # files under subagents/ beside this one, in article order
evidence:
  - query: { from: projects, linked: this }   # the projects this team works on
heartbeat: [change, weekly]
---

A team article is a briefing for someone about to work with the team.

# Instructions

Write the briefing from the drafts, the most serious risk first. Say each thing once.
```

The text before the first level-one heading is what every subagent is told. The `article.md` is a writer like any other: it takes a writer's keys but `rendered` and `target`, and its subagents' drafts are part of its evidence. When it has nothing to write, its last text stands, or the drafts land in order if it has none.

The article runs as one writer, on the heartbeat in its `article.md`. A subagent's file takes no `heartbeat:`.

- **On its schedule, after you edit any of its agent files, or when you run it by hand,** every part runs, then the article agent.
- **On `change`, and when it tries again after a failure,** each part whose evidence changed runs, then the article agent when a draft or its own evidence changed.

The article lands only as a whole. Each part's draft is kept with what it read, and a part runs again only when its evidence moved since then.

With no instructions of its own, no model runs. The drafts land in order, each under its subagent's name, so `risks.md` writes "Risks", and a key only a model reads, such as `evidence` or `model`, is an error.

## Article fields

An article can carry fields at its top, such as a launch date or an owner, which you can filter on with `query`. The article's agents set them. A curator and a tell never do.

**An agent sets a field when its prompt asks it to.** Every agent that writes an article has an `override` tool for this, so one line in its instructions is enough:

```markdown
# Instructions

Write where the Atlas launch stands. Set launch_date to the launch date the
facts give, as YYYY-MM-DD.
```

After its run, the article's copy reads:

```markdown
---
id: projects/atlas
title: Atlas
identity:
  project:
    - Atlas
launch_date: '2026-12-09'
compiled_at: '2026-11-20T16:56:28Z'
---
```

So an agent's `query { "source": "projects", "filters": { "launch_date": "2026-12-09" } }` finds it.

**A field follows the facts.** An agent sets a field from the facts it's given, so when a new fact moves the date, its next run sets the new one. A source's own fields reach agents the same way, as facts such as "The phase of Atlas is beta."

**Some fields are Cerebro's own:** `id`, `title`, `status`, `compiled_at`, `identity`, `keys` and `aliases`. Cerebro always writes these itself. An agent that tries to set one is told no, and the article keeps Cerebro's value:

```text
override: title is the system's, not yours to set: it is the article's name, which an act gives, so a value you set there never stands: write what you would change in the article
```

Every other field is the agent's to set and rewrite.

## Links between articles

To relate an article to others, list their ids in its `linked` field. Only an act sets it: a curator gives it as it admits, as in `"frontmatter": { "linked": ["people/sam-reyes"] }`, or gives the whole new list with `edit`, as in `edit { "article": "projects/atlas", "frontmatter": { "linked": ["people/sam-reyes", "people/ana-ortiz"] }, "reason": "Ana joined the project" }`. Only `linked` links: a field such as `owner` that holds an id is just a field.

The link is kept once, on the article that links. To find what links to an article, an agent queries a collection with `linked`:

```text
query { "source": "people", "filters": { "linked": "projects/atlas" } }
```

In an agent file, `linked: this` finds what links to the article being written, and `articles: [this.linked]` loads the articles it links to. `read` counts what links to an article, by collection. An archived article is no longer counted or found, and nothing is edited. A link to an article that was merged leads to the one it was merged into.

## How Cerebro checks what an agent writes

When an agent hands in its text, the decision model scores each sentence from 0 to 1 against the facts it cites. It reads meaning, not wording, so a fair summary, a translation or a quote in another style scores as well as a plain restatement. If any sentence scores under the floor, the agent gets those sentences back once, with each score and why, and hands in again. That text lands whole.

Grounding checks that each sentence is backed, not how long the article is. A word limit in an agent's prompt, such as `Keep it under 300 words.`, is the writer's to keep.

Grounding never cuts a sentence. One that still scores under the floor lands with a footnote, and the article defines it once:

```text
Atlas moves to spring because the audit runs late [^fact_01m7p4qga4pxpjkgvf].[^unsupported]

[^unsupported]: Not fully backed by the facts it cites.
```

When you take a fact back, at the command line or through a client over MCP or the JSON API, Cerebro takes out the lines whose every cited fact was taken back, from text its writer did not rewrite in that run. When a source removes a record, its facts that no other record states stop standing, and the agents that cite them write again.

The floor is 0.6. Set `min_grounding` in an agent's frontmatter to change it for that agent, or in `settings.yaml` for every agent:

```yaml
min_grounding: 0.8   # this agent's sentences are marked under 0.8
```

The run counts what it marked, as `grounding projects/atlas: marked 1 sentence not fully backed`. Each sentence's score and why stay on its run's row of the `agent-runs` log, up to 16,000 characters a run, and a last line counts the rest. `cerebro tools query --json '{"from": "agent-runs", "run": "run_4f2a9c1e7b3d"}'` reads them.

A sentence grounding could not score lands with a footnote that says why and what to do. Past the daily compilation budget, for example:

```text
Atlas moves to spring [^fact_01m7p4qga4pxpjkgvf].[^unscored-cap]

[^unscored-cap]: Not checked against its facts: the daily compilation budget was spent. Once it resets at midnight, or once you raise `budget.compilation_daily_usd`, run `cerebro agents run projects/article projects/atlas`.
```

The other footnotes are `[^unscored-no-model]` when the decision model has no key, `[^unscored-failed]` when its call failed, `[^unscored-too-long]` when a sentence with its facts is more than the decision model reads at once, and `[^unscored-no-answer]` when it gave no score. Each says what to do. A heading is never scored or marked. The run says how many it left unscored.

## Kinds of fact

By default every fact has the kind `fact`. To sort facts into kinds of your own, add a Python file under `facts/`. Each kind is a class with a docstring the model reads:

```python
from factoid import Fact


class Decision(Fact):
    """A choice a person or team made, and what it settles."""
```

An agent then filters by kind with `classes:`, as `- facts: { about: this, classes: [decision] }`. The class `Decision` is the kind `decision`, and `NextStep` would be `next_step`.

A `query` line on facts takes the same list, as `- query: { from: facts, classes: [decision, next_step] }`.
