# Runs

See when your wiki updates, update it on demand, and cap what it spends. Cerebro works in passes: each pass reads what changed in your sources, then runs the agents that have something new to write.

## Keep it current

Leave `cerebro serve` running, and your wiki keeps itself up to date:

```text
$ cerebro serve
workspace .../team-wiki
serving   MCP on localhost, a pass every 30 seconds. Ctrl-C stops.
mcp       http://127.0.0.1:4747/mcp
api       http://127.0.0.1:4747/api/v1, the JSON API
health    http://127.0.0.1:4747/healthz, which answers with no token
tokens    every request needs a token: cerebro tokens list shows them
```

It runs a pass every 30 seconds and checks each source every 15 minutes. A changed file is read once it has sat still for 2 minutes, and an article already written waits 4 hours before new evidence rewrites it. A pass where nothing changed calls no model, so it costs nothing.

## Update it now

| To | Run |
|---|---|
| Run one pass now, then stop | `cerebro serve --once` |
| Read the sources now, and run no agent | `cerebro distill` |
| Read one source now | `cerebro distill --source meetings` |
| Run one agent now, changed or not | `cerebro agents run projects/article` |
| Run it on one article | `cerebro agents run projects/article projects/atlas` |
| Rebuild one article now, changed or not | `cerebro compile --article projects/atlas` |
| See what the next pass would run, and run nothing | `cerebro compile --dry-run` |

`serve --once` reads every source now and skips the 4-hour wait, so a note you just saved reaches its article in that pass. During a long read, the pass may leave it for the next one.

On a terminal, `serve --once` shows each article as it is written, with its time so far. Off a terminal, or with `--plain`, it prints a `stage` line as each step starts and a `ran` line as each agent's run ends. While it reads, it prints a line each minute, as `extract   1200 records read, 4100 wait, 3050 facts kept`. To check on a long pass from another shell, run `cerebro status`: it shows when each agent's last run ended, which articles are not yet written, and how many records wait to be read, as `unread    4100 records wait to be read: 4000 from crm, 100 from gong`.

## What a pass does

1. **Read.** Each source lists what changed since last time.
2. **Curate.** Each curator decides which articles its collection holds.
3. **Extract.** The records each source reads become facts: those its `ingest:` holds, and those a line of an agent file reaches, as [Sources](sources.md#common-settings) says. The newest go first. A record nothing reaches waits unread until a line reaches it.
4. **Write.** Each agent whose evidence changed writes its articles. Cerebro checks each sentence against its facts before it lands.

The pass prints a line for each thing it did:

```text
...
listed    local: 1 record
facts     1 record read, 2 facts extracted
due       projects/article: change
wrote     projects/atlas  articles/projects/atlas.md
wrote     projects/borealis  articles/projects/borealis.md
Done: 2 written.
```

When an agent doesn't run, the pass says why, and how to run it anyway:

```text
skipped   projects/atlas: nothing it reads has moved since its last run: cerebro agents run projects/atlas runs it again now, whether or not anything moved
```

`cerebro status` shows the state of the whole workspace: each source's last check, what the wiki holds, each agent's last run, and what today cost.

When two collections read each other, `cerebro status` shows `compile order: parts <-> things (compiled once per pass, in path order)`. Inside that cycle, articles compile in path order, so a `parts` article can read a `things` article before it's written, and a later pass catches up because what it read has changed.

## The first run

The first pass on a new workspace with curators writes nothing until you agree. It lists your sources and reads none of their records into facts. Each curator looks up what it needs in your sources with `fetch`, and proposes what clearly matters to its collection:

```text
stage     discover: listing the sources, then each curator in proposal mode: no record from a source is read into facts, and nothing is written or compiled until you decide
listed    local: 12 records
```

When a curator proposes an article for another curator's collection, that curator runs once more before you see the list, and can take it up as its own. What it does not take up waits with it, off your list.

`cerebro init` asks how many days of data to preview when you run it with no options at a terminal, once your keys are set and there is something to read, then runs the first pass. With options, `--preview-days 30` sets the days, as in `cerebro init team-wiki --template gtm --preview-days 30`.

You see the proposals as one tree:

```text
$ cerebro serve --once
...
Working set proposal
by agents/projects/curator.md, agents/notes/curator.md

[x] Atlas  projects
      the notes name it, on four days
    [x] Notes (2)
        [x] Atlas kickoff, 2026-11-03
              a meeting note about Atlas
        [x] Atlas review, 2026-11-10
              a meeting note about Atlas
[ ] Not grouped (1)
    [ ] Borealis  projects
          too little behind it to tell what it is

3 of 4 selected
```

Each line is one article. What an article links to sits under it, by collection. Proposals of the same thing under two names are one line.

One model call arranges the tree and says what to tick. Under a line it leaves unticked, it says why, in place of the curator's reason. When the checks refuse one of its joins, those lines stay apart, and a line says why. When it cannot arrange the tree at all, you see the order the curators filed them, with nothing ticked, and a line that says why.

If a curator fails, the run ends with a line that says so, and that curator runs again on a later pass. A curator with nothing to read yet, such as one that reads only facts, proposes nothing at first.

A curator that proposed nothing proposes again when its [heartbeat](agents.md#when-it-runs) makes it due, or when you run it with `cerebro agents run`. A `manual` curator proposes only when you run it. At a terminal, the next `cerebro serve --once` shows what it proposes. Otherwise it waits for `cerebro review`.

Tick a line, and everything under it is ticked too. Untick it, and everything under it goes. A line you tick again on its own lands on its own, even when what it sits under stays unticked.

Change what is ticked, then approve, or quit to keep nothing. What you leave unticked waits for you. `cerebro serve --once --approve-suggested` approves what Cerebro suggests.

Cerebro then reads two things for each article you approved, or admitted yourself, and nothing else:

- Its own record, whatever its date, from a source its writers read: the record whose id is one of the article's keys, such as the issue `ENG-42` for an article keyed `linear_issues: ENG-42`.
- What its writers' lines reach through its keys, in the days you chose. A line that asks for `last_90_days` still reads only the days you chose, and a line that asks for fewer keeps its own.

On a terminal you see each source's count as it reads, as `120 of 1,910 records • 240 with text • 340 facts`. A record with text takes longer to read than one read by its fields alone. Then it writes what you approved. An article whose writers have nothing to read yet is skipped until the next pass, which distills its sources, and the run says so, as `skipped   accounts/acme: compiles once its sources are distilled`. The last line counts them, as `Compiled 12 articles, skipped 3. The next pass reads the rest: run cerebro serve.` If a stop or the extraction cap cuts the build short, the next pass goes on with it. The run ends by saying what waits and what comes next:

```text
Done: 15 written.
9 more are waiting. Run cerebro review, or ask your agent what is waiting.
Compiled 15 articles. The next pass reads the rest: run cerebro serve.
```

The next pass reads everything your sources and agents declare, and each writer runs again as its facts change. Leave `cerebro serve` running and the wiki fills in.

On a large source, such as a CRM with tens of thousands of records, that read can take many hours. Cerebro reads records into facts one at a time, in order, because it checks each record's facts against the facts kept before it. On the default models, plan on 8 to 11 notes of about 170 words a minute, so 5,000 notes take 8 to 10 hours. Your provider's speed and how long your notes are set where you land.

`compile.concurrency` in `settings.yaml`, 8 by default, also sets how many records Cerebro prepares ahead of their turn. At 1 the read takes twice as long, and above 8 it is no faster.

After about 15 minutes, the `sources:` time in [Change the schedule](#change-the-schedule), a pass stops reading so articles are written, and the next pass reads on. So your articles fill in while the read goes on. Such a pass says `notice    extraction paused for article compilation: 4100 records wait`.

Your agent can list and decide what waits, as you can. Off a terminal, the whole list waits:

```text
$ cerebro review --accept-from agents/projects/curator.md
Accepted p_a9364f215ae8. projects/atlas is a new article in the working set.
Accepted p_49e21e748ccb. projects/vega is a new article in the working set.
```

A yes makes the articles at once, and the next pass reads the sources for them and writes them. An article you reject in `cerebro review` stays out until something new names it.

At a terminal, `cerebro review` opens the same tree for what waits. What links to an article you have sits under it.

Archives, merges and splits are lines of their own, each saying what it would change, and never come ticked. Press `r` on a line to reject it with a reason. What you leave unticked waits.

If a row is decided somewhere else while either screen is open, that decision stands and the rest of what you chose lands. When it went the other way from your choice, the end says so, as `p_4823559b1ff9 is already rejected`.

## Change the schedule

These go in `settings.yaml`. The values shown are the defaults:

```yaml
schedule:
  sources: 15m    # how often each source is checked, and how long a read runs before articles are written
  articles: 4h    # how long new evidence waits after an article is written, or a curator runs
  settle: 2m      # how long a changed file must sit still before it is read
serve:
  interval: 30    # seconds between passes
```

The four-hour wait means a busy afternoon of notes gives one rewrite, not twenty. Set `articles: 0` to rewrite on every pass. A new article, or a change to the agent's file, skips the wait. An agent woken only by a schedule writes a new article in its next period, as [When it runs](agents.md#when-it-runs) says.

To give one source or one agent its own timing, set `refresh: 1h` in the source's file, or `heartbeat: { on: [change], cooldown: 30m }` in the agent's. A source that lists what changed also lists in full once a day.

## Cap what it spends

Three jobs spend money: turning records into facts, writing articles, and running evals. Turning records into facts counts each model it calls at that model's price: the extraction model, the decision model and the embedding model. A model with no known price, such as OpenAI's embedding model, counts at the extraction model's price. Each job has its own cap, in dollars per day, in `settings.yaml`. `init` writes the first two, $25 each unless you give it others:

```yaml
budget:
  extraction_daily_usd: 25   # turning records into facts
  compilation_daily_usd: 25  # writing articles
  evaluation_daily_usd: 2    # cerebro eval
  first_run_usd: 10          # what a first run may spend proposing articles
```

Every model call is checked against its job's cap before it starts, each turn of an agent's run included. Past a cap, that job stops until midnight and the others go on. Each cap resets at midnight in the workspace's time zone, the `timezone` in `settings.yaml`, or UTC when it names none. A day can end past a cap by the model calls already under way when it is reached. On a large model that can be dollars. `cerebro status` shows the overrun:

```text
Daily compilation budget: $52.40 of $50.00 spent at 16:05 PST. Compilation calls resume at 00:00 PST.
```

To write one article now once the compilation cap is spent, approve its run past the cap:

```sh
cerebro compile --article projects/atlas --approve-overage
```

`cerebro agents run <id> <article>` takes the flag too. It approves one article's run each time. An article built from parts is one run, and each agent in it still stops at its own `budget:`. The decision model's checks stay held to the cap, so past it the run's sentences land marked `[^unscored-cap]`, and an `articles` line with `keep:` loads every passage. What it spends counts toward the day, and a pass never takes the flag.

`find`, `read` and `query` keep working past every cap, except a search of the facts. That search costs a few tokens, counted as extraction. Past the extraction cap, `query` with `matching` and no `from` searches articles alone. A `query` with `from: facts` and `matching`, or a `read` with `matching`, is refused until midnight.

`cerebro status` shows the day so far. Decision model calls count toward the job that asks them. Those to Typesafe, or to Rune on Fireworks, also show as `decisions`:

```text
spent     today $0.007: extraction $0.003 of $25.00 (decisions $0.001), compilation $0.004 of $25.00. Daily budgets reset at 00:00 UTC.
```

As each run in a pass ends, the pass prints a `ran` line that says what the run cost. Once the [checks](agents.md#how-cerebro-checks-what-an-agent-writes) of its sentences cost anything, that line splits the cost into writing and checks:

```text
ran       projects/launch: wrote articles/projects/launch.md, $0.0155 (writing $0.0150, checks $0.0005)
```

The run's row in the `agent-runs` log keeps what the run read and wrote, in tokens, as `input_tokens` and `output_tokens`.

## When a run fails

A run that fails waits before it tries again: 30 seconds, then twice as long each time, up to an hour. New evidence, a change to the agent's file, or a run by hand ends the wait. A scheduled run tries once more on the next pass instead, then waits for its next period. The pass names the failure and what to fix:

```text
failed    projects/atlas: MissingModelKey: agents/projects/atlas.md runs on fireworks glm-5p3, and no key for it is kept or set: run cerebro secrets set fireworks, or export FIREWORKS_API_KEY
```

A failed run never touches the article. It keeps what it had.
