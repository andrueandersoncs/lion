# Designing the Reader's Page (`page.json` and `explorer.html`)

The reader asked for research because they had a goal: a decision to make, an event to understand, a claim to check, options to compare. They do not know what Lion is, and they will not write a query. `explorer.html` is made for them, and it has no fixed form. You design it for their goal, the way you would lay out a report for one particular reader, so that the things they came for are on top and the questions they will ask next take one click.

## Design from the goal

Before writing the plan, answer three questions in a sentence each:

1. **What will they do with this research?** That decides the first view and what leads it.
2. **What kinds of question will they keep asking?** "What about this one?", "when did that happen?", "who says so?", "how do these compare?". Each kind becomes a view or a block that answers every question of that kind, not just the one you thought of.
3. **What would change their mind?** Put what is disputed, thin, or unknown where they cannot miss it, in the views about the subject and not only at the back.

Then name the views in the reader's words. Some shapes, to adapt and not to copy:

| The reader wants to | Lead with | Views that follow |
|---|---|---|
| understand an event or incident | the short account, key figures, the main answers | a timeline they can filter; causes, with what was said about each; who and what was affected |
| choose between options | the recommendation and what it rests on | a comparison grid of options against criteria; one view per criterion that needs explaining; risks |
| check a claim | the verdict and how sure it is | the evidence for and against; where each version of the claim came from; what is still unverified |
| size up an organization or market | the headline figures, each with who stands behind it | one view per theme (money, people, products, risks); a lookup by entity |
| survey a field or literature | what is established, what is contested | a view per question; who cites whom; the open problems |

Whatever the shape, keep two views for trust unless the goal makes them pointless: how solid the findings are, and the sources. A reader who cannot check you has no reason to believe you.

## The plan

`page.json` is one record. The model is the source of everything the reader is told, so the plan does not state facts: it holds Lion expressions, and the page works them out from the model each time it opens. Nobody reads this file, so write each expression in full and do not shorten it.

```json
{
  "title": "Acme in 2024",
  "summary": ["string/concat",
    "Acme's 2024 revenue was ",
    ["words/listed", ["words/first", ["find", "?values", ["answers", {"revenue": "acme", "year": 2024}, "?values"]]]],
    " million dollars",
    ["cond",
      [["restated", {"revenue": "acme", "year": 2024}, "?_", "?_", "?_"],
       ["string/concat", ", after Acme corrected the ",
         ["words/listed", ["find", "?before", ["restated", {"revenue": "acme", "year": 2024}, "?_", "?before", "?_"]]],
         " million it first reported"]],
      ["else", ""]],
    ". It has ",
    ["words/number", ["words/first", ["find", "?people", ["corroborated", {"headcount": "acme", "year": 2024}, "?people"]]]],
    " staff, which an independent source confirms."],
  "names": {"acme": "Acme Corp"},
  "views": [
    {"name": "The numbers", "blocks": [
      {"type": "figures", "items": [
        {"label": "Staff, 2024",
         "value": ["words/number", ["words/first", ["find", "?people", ["corroborated", {"headcount": "acme", "year": 2024}, "?people"]]]],
         "note": ["string/concat", "confirmed by ",
           ["words/listed", ["words/first", ["find", "?publishers", ["backing", {"headcount": "acme", "year": 2024}, "?_", "?publishers"]]]]]},
        {"label": "Revenue, 2024, in millions",
         "value": ["words/listed", ["words/first", ["find", "?values", ["answers", {"revenue": "acme", "year": 2024}, "?values"]]]],
         "note": ["cond",
           [["disputed", {"revenue": "acme", "year": 2024}, "?_"], "sources disagree"],
           [["restated", {"revenue": "acme", "year": 2024}, "?_", "?_", "?_"],
            ["string/concat", "corrected from ",
              ["words/listed", ["find", "?before", ["restated", {"revenue": "acme", "year": 2024}, "?_", "?before", "?_"]]]]],
           ["else", "sources agree"]]}]},
      {"type": "answer",
       "question": "How much revenue did Acme report for 2024?",
       "answer": ["cond",
         [["disputed", {"revenue": "acme", "year": 2024}, "?_"],
          ["string/concat", "Its sources give different figures: ",
            ["words/listed", ["words/first", ["find", "?values", ["answers", {"revenue": "acme", "year": 2024}, "?values"]]]],
            " million dollars. ",
            ["cond",
              [["corroborated", {"revenue": "acme", "year": 2024}, "?_"], "One of them is confirmed independently."],
              ["else", "No independent publisher gives a figure."]]]],
         [["restated", {"revenue": "acme", "year": 2024}, "?_", "?_", "?_"],
          ["string/concat",
            ["words/listed", ["words/first", ["find", "?values", ["answers", {"revenue": "acme", "year": 2024}, "?values"]]]],
            " million dollars. Acme first reported ",
            ["words/listed", ["find", "?before", ["restated", {"revenue": "acme", "year": 2024}, "?_", "?before", "?_"]]],
            " million and later corrected it, so sources that repeat the first figure are out of date."]],
         ["else",
          ["string/concat",
            ["words/listed", ["words/first", ["find", "?values", ["answers", {"revenue": "acme", "year": 2024}, "?values"]]]],
            " million dollars."]]],
       "evidence": ["query", ["and",
         ["answer", {"revenue": "acme", "year": 2024}, "?usd_m", "?statement"],
         ["claim", "?statement", "?source", "?_", "?_"]], {"order": "usd_m"}]},
      {"type": "lookup", "title": "What does each source say?",
       "choose": {"source": {"label": "Source", "options": ["aggregate/unique", ["find", "?s", ["claim", "?_", "?s", "?_", "?_"]]]}},
       "example": {"source": "10k"},
       "query": ["lambda", ["source"], ["query", ["claim", "?_", "source", "?quote", "?says"]]]}]},
    {"name": "How solid is it", "blocks": [{"type": "trust"}]},
    {"name": "Sources", "blocks": [{"type": "sources"}]}
  ]
}
```

- **Text on the page is a string or a Lion expression.** `summary`, an answer's `answer`, a block's `note` or `text`, and a figure's `value` and `note` each take either. A string is shown as written. Anything else is evaluated against the model, and what it gives is the text. Use a string only for words that state no fact of the research: a label, a caveat about method. Whatever states a finding is an expression, so it cannot disagree with the model and changes when the model does.
- **The wording changes with the model.** A goal is true or false as a condition, so `cond` picks the sentence: one when `disputed` holds, another when it does not. Write the sentence for each case the evidence could end in, not only the case it is in today.
- **A figure's `value` is always an expression.** The build lists any figure that was typed in, and any text typed into the plan that holds a digit, for you to turn into expressions. A digit in a name, such as a product's, is fine.
- `title` and view and block titles are plain strings. `names` gives the model's ids the names a reader should see; an id in it is shown by its name everywhere on the page.
- `define` binds names for the plan's expressions to use: a record of name to Lion value, usually a `lambda`. Put a phrase or a query you use more than once there.
- `views` are the page's tabs, in order; the first is what the reader sees on opening. Each has a `name` and a list of `blocks`. "Query the model", the Lion editor for readers who know Lion, is reached from a link at the end of the last view, so the tabs hold only what the reader came for.

The page binds these before any expression runs, for turning values into words:

| Function | Gives |
|---|---|
| `["words/listed", list]` | the items as a sentence lists them: `a`, `a and b`, `a, b and c`. These functions never fail: given what is not a list or a number, they write it as `words/text` does |
| `["words/number", n]` | a number with separators: `130,000`, `1,234.5`. Anything else, as `words/text` writes it, so a figure the model lacks reads `nothing` and does not fail |
| `["words/count", n, "source", "sources"]` | `1 source`, `2,400 sources` |
| `["words/first", list]` | the first item of a list, or `null` when it is empty, so a figure the model lacks reads `nothing`; a `find` gives a list even when one thing matches. The library's `array/head` fails on an empty list |
| `["words/text", value]` | any value as text: a number as its digits, `true` as `yes` |

`string/concat` joins any number of strings, and `number/toString` writes a number that needs no separators, such as a year.

## The blocks

Every block can have a `title` and a `note` of plain words under it.

| Block | Shows | Needs |
|---|---|---|
| `answer` | a question, your answer in words, and "Show the evidence" under it | `question`, `answer`, `evidence`: a query |
| `figures` | a row of the few numbers or facts that matter most, each with a label | `items`: each a `label`, a `value`, and an optional `note` |
| `table` | a query's rows as a table the reader can sort and filter | `query` |
| `timeline` | rows in time order, a day at a time | `query` giving `?when` as text from `utc-text`, and `?what`; other columns show under each moment |
| `comparison` | a grid: one row for each value of one column, one column for each value of another | `query`, and `rows`, `columns`, `cell`: the names of three of its variables |
| `lookup` | a question the reader completes by choosing, from a list or, past twelve options, from a box that finds them as they type; the answer changes as they choose | `choose`: for each name a `label` and `options`, a query giving the list; `query`: a `lambda` with one parameter for each name in `choose`, in order, whose body is the query; `example`, one choice for each name. Optionally `answer`, a `lambda` like `query` that gives the answer in words |
| `trust` | how solid the findings are, built from the core: what needs the reader's decision (`undecided`), confirmed, disputed, figures their publisher changed (`restated`), one publisher's word (`alone`), second-hand, misquoted, figures not written in their quote (`unquoted`), what the reader chose (`choices`), assumptions, what was looked for (`searched`), unread | nothing. `show` picks and orders the parts; `about` keeps the findings whose question has a given key, such as `"region hit"` |
| `sources` | every source by kind, with its publisher, date, and statements | nothing |
| `text` | a few paragraphs of your own, for what no query says: context, method, a caveat | `text` |
| `custom` | anything the others cannot | `script`: the body of a function of `root` and `kit` |

- **`lookup` is the block for "the kinds of question they will keep asking".** One lookup answers a whole family of questions: any service, any person, any year. Its `as` shows the answer as a `"timeline"` or a `"comparison"` instead of a table. Its `example` is what is chosen when the page opens, and what `page-check.json` runs. A choice's `labels` gives its options other names.
- **A lookup's query is a Lion function.** The page calls it with what the reader chose, each choice passed as data, so text they pick is never read as Lion.
- **Give a lookup an `answer` when its rows need reading.** With one, the page leads with the sentence it gives for the reader's choice, and folds the query's rows under "Show the evidence", as an `answer` block does. `page-check.json` asks it with the `example`:

  ```json
  {"type": "lookup", "title": "What does Lion do in this case?",
   "choose": {"item": {"label": "Behavior", "options": ["aggregate/unique", ["find", "?b", ["claim", "?_", "?_", "?_", ["schema/open", {"behavior": "?b"}]]]]}},
   "example": {"item": "lambda-extra-arguments"},
   "answer": ["lambda", ["item"], ["string/concat", "Lion today: ", ["words/listed", ["find", "?v", ["firsthand", {"behavior": "item"}, "?v", "Lion at HEAD"]]], "."]],
   "query": ["lambda", ["item"], ["query", ["claim", "?statement", "?source", "?_", ["schema/open", {"behavior": "item"}]]]]}
  ```

  Asked of the model of Lion's own development, in the Lion repository's `history/research/`, it gives "Lion today: ignored."
- **The page shows how far it has got.** While Lion opens the model, a line under the title says so, then "Working out the answers: 3 of 15" with a bar, and each view shows its questions at once with "Working this out from the model…" until each part is worked out. The view the reader has open is worked out first, and the page asks Lion one question at a time, so a question's time limit counts only its own run.
- **`custom` is the last resort.** Its script gets `root`, an element to fill, and `kit`: `query` to ask the model, and `el`, `shown`, `table`, `timeline`, `comparison`, and `statement` to build what it shows. Build with those, so text from sources is never placed as markup.

## Writing what goes in them

- **Ask what the reader would ask, in their words.** A question about the model's machinery ("which answers have one origin?") belongs in `checks.json`; the `trust` block already shows it.
- **Answer in plain words, in a few sentences.** Say the answer first, then how sure it is and what it rests on. No ids, no relation names, no JSON. Where sources disagree or the evidence is thin, the answer says so, by a `cond` on the relation that shows it.
- **Read what each expression gives.** `page-check.json` runs every text and every query of the plan, so its output is the page's wording as the reader will see it. Read it as prose: an empty list reads as nothing, and a `null` as "nothing".
- **Reach a question that has senses through `meant`.** `["meant", {"revenue": "acme"}, "?q"]` gives the questions the reader means by revenue: every sense the sources answer until the reader chooses, and then only the one they chose. A plan that names `{"revenue": "acme", "basis": "reported"}` itself has made the choice for the reader, and the page check lists it. When the reader has not chosen, the wording says the answer depends on it, with a `cond` on `ambiguous`.
- **Show a computed figure's arithmetic.** Give an answer about a ratio, a margin, or a total the evidence `["why", [relation, …, figure]]`, with the figure itself an expression such as `["words/first", ["find", "?p", [relation, …, "?p"]]]`, and the page shows "Worked out as …" with the values the rule used, above the statements they came from.
- **Shape each query for a reader.** Its variable names become the column headings, so name them in plain words: `?publishers`, `?minutes_apart`, `?when`. Leave out with `"?_"` whatever is only for the engine, such as a count of minutes beside a time as text. A variable named `?statement` or `?claim` that holds a claim's id is shown as that claim's quote, and `?source` as the source's title. A record of queries is shown as parts, each under its key.
- **Give times as text.** A time the reader sees is a column a rule computed with `utc-text`. Text of that form sorts in time order, so `{"order": "when"}` works.
- **The same answer can stand in two views** when the reader would look for it in both.

After the model changes, rebuild and run `page-check.json` again. The texts follow the model on their own; read them once more to see that each still reads as a sentence.
