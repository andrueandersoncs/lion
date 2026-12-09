# Tracking Research Leads

Research is a set of lines of inquiry run side by side: find an outside count of warehouses, find who first reported the outage, find the filing behind a figure. Record each as a **lead** when you start it, with the questions it pursues, and name it in `"for"` on every source you read to follow it:

```json
{"leads": [
   {"id": "outside-warehouses", "statement": "Find a count of warehouses from someone other than Tarnwell",
    "pursues": [{"warehouses": "tarnwell"}], "patience": 2},
   {"id": "outside-staff", "statement": "Find a headcount from someone other than Tarnwell",
    "pursues": [{"staff": "tarnwell"}], "patience": 2},
   {"id": "revenue", "statement": "Confirm Tarnwell's revenue", "pursues": [{"revenue": "tarnwell"}]}],
 "sources": [
   {"id": "cargo-ledger", "url": "https://cargoledger.example/tarnwell-pharma",
    "title": "Tarnwell Cold Chain grows on pharma demand", "publisher": "Cargo Ledger",
    "kind": "secondary", "published": 20250807, "for": ["outside-warehouses"]}]}
```

A source **pays off** for a lead when it says something first-hand that the lead covers; a relay of what someone else said does not, by the same rule that keeps relays from confirming anything. A lead is **done** once every question it pursues has an answer two publishers give first-hand. It is **set aside** when as many sources in a row as its **patience**, 3 unless you say, gave it nothing, and it **waits** while the sources answer its question in more than one sense and the reader has not chosen. The model numbers the sources read for leads in the order you record them, so "in a row" means since the lead's last payoff.

Here three leads were followed through the Tarnwell sources. After the press coverage, the standing questions gave:

```json
{"Where should the next search go?": [
   {"lead": "outside-warehouses", "read": 2, "paid_off": 1, "misses": 1}],
 "Which leads are done, set aside, or waiting for the reader?": [
   {"lead": "outside-staff", "why": {"read for nothing first-hand, in a row": 2}},
   {"lead": "revenue", "why": {"waits for the reader to choose": "basis", "of": {"revenue": "tarnwell"}}},
   {"lead": "revenue", "why": {"waits for the reader to choose": "period", "of": {"revenue": "tarnwell"}}}]}
```

Cargo Ledger counted the warehouses itself, so it paid off, and Reefer Quarterly, which credits Tarnwell's spokesperson, did not. The headcount lead read two sources that only relay Tarnwell and is set aside: what it found is that nobody independent gives a headcount, which the report should say. After the state licensing registry, the warehouse lead is `done`: Tarnwell and the registry both say 37 first-hand. The dispute with Cargo Ledger's 39 is still listed by `disputed`, where it belongs.

A lead set aside stays in the model with its sources, and the page's "What was looked for" shows the reader each lead, how it ended, and how many sources were read for it.
