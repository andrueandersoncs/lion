# Sources

Point Cerebro at the places your knowledge lives: a folder of notes, GitHub, Slack, Gmail, a calendar, a database or any MCP server. Cerebro only reads from a source, and never writes to it.

## Add a folder of files

Your workspace already reads `local/`. Here's how to add a second folder, `meetings/`, to the `team-wiki` from the [quickstart](quickstart.md).

**1. Make the source:**

```text
$ cerebro sources new meetings
wrote    sources/meetings.yaml
next     put files in meetings, then cerebro sources check meetings
```

It writes `sources/meetings.yaml`:

```yaml
# Local files, one record per file, its body the text. A relative glob is relative to the workspace.
kind: files
select:
  - glob: "meetings/**/*.md"
    extract: facts
```

**2. Add a file,** such as `meetings/2026-11-18-atlas-review.md`:

```text
Project: Atlas
Date: 2026-11-18

The Atlas launch review is on Friday.
```

The lines at the top give the file a date and say what it's about. Cerebro reads them and leaves them out of the text.

**3. Check what it will read.** A check reads the source and keeps nothing:

```text
$ cerebro sources check meetings
listed    meetings: 1 record from all of its history (ingest: all, default_window: all)
record    meetings/2026-11-18-atlas-review.md  facts  for the next pass
waiting   1 record waits for the next pass: cerebro serve --once or cerebro distill --source meetings takes it in
```

**4. Run a pass** with `cerebro serve --once`. The new facts reach the Atlas article.

## Connect a service

Here's how to read GitHub. Every service with a login works the same way.

**1. Write the source file,** `sources/code.yaml`:

```yaml
kind: github
repos: [example-org/atlas]
```

**2. Connect it.** `cerebro connect` tells you where to make a token, checks it with one read, and keeps it outside the folder:

```sh
cerebro connect code
```

For GitHub, Linear and Slack, it then lists what you can read, such as your repositories, so you can tick the ones you want. Off a terminal it asks nothing, so pass the token in with `cerebro connect code --stdin < github-token.txt`.

**3. Check it** with `cerebro sources check code`. Until the login is kept, the check, and every pass, says what to run:

```text
failed    sources/code: SecretNotFound: sources/code.yaml needs a login, and none is kept as github: run cerebro connect code
```

A source that fails never stops the pass. The other sources and agents go on.

## The kinds

| Kind | What it reads | Login |
|---|---|---|
| `files` | Text and markdown files, or each row of a CSV, JSON Lines or JSON file | None |
| `calendar` | Meetings from an iCal feed that include someone from outside | The feed's secret address |
| `github` | Issues, pull requests and releases of the `repos:` you list | A token |
| `gmail` | Your mail, read only, over IMAP | Your address and an app password |
| `gong` | Recorded calls, with transcripts | An access key and secret |
| `granola` | Meeting notes and transcripts | A token, or a browser sign-in |
| `linear` | Issues, projects and updates of the `teams:` you list | A token, or a browser sign-in |
| `salesforce` | Accounts, contacts, deals and activity, as the [gtm template](templates/gtm.md#connect-salesforce) shows | The Salesforce CLI's login, from `sf org login web` |
| `slack` | Messages in the `channels:` you list and belong to, never direct messages | A user token |
| `database` | A SQLite file or a Postgres database, for agents to query | None for SQLite, a connection string for Postgres |
| `mcp` | Any MCP server, through tools you name | Optional: a token or a browser sign-in |

On a network that inspects TLS, such as a company proxy, set `SSL_CERT_FILE` to its certificate authority, or Gmail sync stops.

A source is one file, `sources/<name>.yaml`. The file's name is the source's name. To stop reading a source, delete its file.

## Common settings

| Key | What it does | Taken by |
|---|---|---|
| `ingest:` | Which records the source reads with no agent asking: `all`, a range such as `last_90_days`, a list of ranges, or `none`. `last_90_days` by default, `all` for `files`, and `[last_90_days, next_14_days]` for `calendar`. | Every kind but `database` |
| `default_window:` | How far back a line of an agent file reaches on this source when the line names no `window:`: a range, a list of ranges, or `all`. `last_90_days` by default, `all` for `files`, `[last_90_days, next_14_days]` for `calendar` and `salesforce`, and `all` for an `mcp` source whose `list` args never use `{since}`: it cannot ask for less. | Every kind but `database` |
| `refresh:` | How often `cerebro serve` checks the source, as `refresh: 1h`. 15 minutes by default. | Every kind but `database` |
| `extract:` | `facts` or `records`. `facts` turns each record into facts. `records` reads none of its text, only the fields a source maps. Either way each field becomes one fact, such as "The status of Atlas is In review.", dated by its record's time, or by when it is read if the record has none or its time is still ahead. The same value again adds no fact and keeps the date it had, for one small model call at most. A changed value replaces the old fact. No pass writes a field onto an article: its agents do, from those facts. | Every kind but `database` |
| `owner:` | Whose source it is: `me`, the default, or a colleague's email | `calendar`, `github`, `gmail`, `granola`, `linear` and `slack` |

A source reads two things: every record its `ingest:` holds, and the records the facts lines of your agent files reach. A record with no date of its own is inside every range. A file's header lines, such as `Account: Acme`, are keys it carries, so an article with the key `account: Acme` reads its facts through a line about it.

```yaml
# sources/gong.yaml
ingest: last_90_days
# sources/calendar.yaml
ingest: [last_90_days, next_14_days]
# sources/gmail.yaml
ingest: none                  # only what agents' lines reach
default_window: last_180_days # how far back a windowless agent line reaches
```

A source lists as far back as the longest of its `ingest:`, its `default_window:` and the window of each line that reaches it. `cerebro status` shows what each source reads.

These kinds give each record a key of its own, so a line can read one thing, as `about: { gmail_thread: "1800000000000000000" }` reads one email thread:

| Kind | Its own key |
|---|---|
| `files` | `file`: the file's path, which each row of it carries too |
| `gmail` | `gmail_thread`: the thread's id |
| `slack` | `slack_channel`: the channel's id and name, and `slack_thread`: the channel and the thread's first message |
| `salesforce` | `salesforce_id`: a record's own id, which a task, an event or an email carries beside what it is logged on |
| `granola` | `granola_meeting_id`: the meeting's id |
| `gong` | `gong_call_id`: the call's id |
| `calendar` | `calendar_event_id`: the meeting's event id with its day |
| `linear` | `linear_issues`: the issue's identifier, such as `ENG-107` |

A key a kind doesn't take stops the file from loading, with a line that names it and says where it goes:

```text
refused   sources/code.yaml line 3: into: a record lands in no collection, and an article reads the records that carry its keys: delete into
```

## Read rows from a spreadsheet

A `files` source can make one record from each row of a CSV, JSON Lines or JSON file. Each key is a template, and `{row.<column>}` reads a column:

```yaml
kind: files
ingest: last_90_days
select:
  - glob: "exports/usage/*.csv"
    rows: csv             # one record per row, and jsonl or json work the same way
    id: "{row.thing_id}"
    at: "{row.day}"
    identity: { thing_id: "{row.thing_id}" }
    fields: { seats_active: "{row.seats_active}" }
  - glob: "notes/**/*.md"  # one record per file
```

A row gives facts from its `fields:` alone, since rows take `extract: records` by default. Whole files take `extract: facts`. Set `extract: facts` on the entry to read each row's text too, as one `column: value` line per column, with a column that has no value left out.

A field's name becomes the words of its fact, so `seats_active` 42 reads as "The seats active of A1 is 42." The fact names the row by its `name:`, `title:` or `subject:` field, else by the title of the one article that has one of its keys, else by its id, as A1 here. So name each field in words, and put a unit in the value, as `disk: "{row.disk_gb} GB"`.

Cerebro keeps [some article fields](agents.md#article-fields) itself, so an agent can't set `id`, `title`, `status`, `compiled_at`, `identity`, `keys` or `aliases` from your facts. For a value you want an agent to set on the article, pick another name, as `state: "{row.status}"` instead of `status: "{row.status}"`.

Give each row an `id:` of its own. Without one, a row is known by its line, and a new row above it makes every row below look new.

## Research from the web

Cerebro has no web source of its own. To build a wiki from what the web says, have your agent research and keep what it finds as notes. Each note is a record, so every fact cites it.

**1. Make a source for the research,** so it stays apart from your own notes:

```sh
cerebro sources new research
```

**2. Keep one note a page,** such as `research/2026-11-28-acme-series-b.md`. The `Source:` line keeps the page's address on the record, and the first line of the text puts it where a fact can quote it:

```text
Topic: Acme
Date: 2026-11-28
Source: https://example.com/news/acme-series-b

From https://example.com/news/acme-series-b, read on 1 December 2026:

Acme raised a $40 million Series B led by Northwind Ventures, the company said on 28 November 2026.
```

Write what the page says, in its own words where you can, and leave out what you think of it. `Date:` is when the page says it happened.

**3. Keep it fresh** by asking your agent to research again, on a schedule of yours. A changed note is read again, and the facts only its old text gave are marked replaced. A new page is a new note.

**Or read a search server over MCP.** If you have an MCP server that lists pages and returns one by its address, an `mcp` source can read it, as [the next part](#read-from-any-mcp-server) shows. Name its tools under `binding:`, with `url: "{id}"` so each record links to its page.

## Read from any MCP server

An `mcp` source reaches a server by `url:` or `command:`, and names two of its tools. `list` gives the ids of what changed, and `get` gives one record:

```yaml
kind: mcp
url: https://warehouse.example/mcp
extract: records
read_only: [execute_sql]   # the server does not mark its SQL tool, and this one only reads
binding:
  list:
    tool: execute_sql
    args: { query: "select id from rows" }
    id: "$.rows[*].id"
  get:
    tool: execute_sql
    args: { query: "select * from rows where id = '{id}'" }
    revision: "$.rows[0].revision"
    at: "$.rows[0].at"
    text: "$.rows[0].notes"
    url: "https://warehouse.example/rows/{id}"
    identity: { email: "$.rows[0].email" }
    fields: { title: "$.rows[0].title" }
```

Cerebro refuses a tool the server marks as one that writes. It also refuses one the server doesn't mark as read only, unless you list it under `read_only:`.

## Query a database

A `database` source lets an agent run read-only SQL with a `sql` evidence line, as [Agents](agents.md#evidence) shows. It adds no records of its own.

For SQLite, name the file:

```yaml
kind: database
url: sqlite:data/team.sqlite
```

For Postgres, keep the connection string in the secrets store, never in the file:

```yaml
kind: database
url: postgres
auth: { keychain: warehouse-dsn }
```

```sh
cerebro secrets set warehouse-dsn
```

The value is a connection string, such as `postgresql://cerebro_reader:<password>@db.example:5432/team?sslmode=require`. Postgres needs one extra package, so install with `uv tool install '.[postgres]'`.

Once Cerebro reads the login, it masks the password wherever it appears, so a password such as `postgres` masks that word in facts and articles too. A password under 6 characters is never masked, so use a long one that is not a common word.

Cerebro runs only a single `SELECT`, read only, and stops at 500 rows or 10 seconds. Connect as a login that can only read the tables you want, and never as a superuser, which Cerebro refuses:

```sql
create role cerebro_reader login nosuperuser;
alter role cerebro_reader set default_transaction_read_only = on;
grant connect on database team to cerebro_reader;
grant usage on schema reporting to cerebro_reader;
grant select on reporting.things to cerebro_reader;
```

## Good to know

- **Under `cerebro serve`, a source is checked every 15 minutes,** or as its `refresh:` says. `cerebro serve --once` and `cerebro distill` check every source now.
- **Cerebro keeps no copy of a record's text** from a connected service. It asks the source again when it needs it.
- **A call keeps who said each line.** Each quote from a `gong` call names its speaker, as `Jane Doe`, so a query's `speaker:` finds what one person said.
- **Other kinds name no speaker.** A line such as `Account: Acme` in a file or a note is never read as someone speaking.
