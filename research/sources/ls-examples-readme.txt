# Spock by example

These small, standalone specs each ask one question about a system. Try the working model, then run its intentional failure to see what changes the answer. Start with `museum_capacity.spock` if you're new to actions and invariants.

```sh
spock test --workers 1 examples/
spock check examples/museum_capacity.spock --model ticketed_entry
spock check examples/museum_capacity.spock --model open_door
```

On unreleased main, `check`, `prove` and `test` all grade each model's `expect`. Both
museum commands above pass their regression expectations; `open_door` still prints its
actual violating behavior. Add `--ignore-expect` when you want raw engine exits (for
example, 12 for an invariant violation), or `--quiet` for dots/E and unexpected details.
An expected counterexample is a passing regression, not a safe model.

Use a CLI built from the **same checkout** as these examples. For the published 0.13.0
CLI, use the `v0.13.0` checkout: current main uses `exists`, `Nat` and other unreleased
syntax. The hosted playground has its own build and example list. See the
[migration guide](../docs/migration.md) for suite selection, imports and JSON contracts.

| Example | Question | Working model | Intentional failure |
| --- | --- | --- | --- |
| [Museum capacity](museum_capacity.spock) | Can the third visitor enter a gallery with two places? Learn guards, sets, invariants, and when unnamed participants can be treated symmetrically. | `ticketed_entry` | `open_door` admits a third visitor. |
| [Seat reservations](seat_reservations.spock) | Can booking an already-reserved seat displace its owner? Inspect map updates and a property comparing two states. | `first_booking_wins` | `booking_overwritten` changes an existing booking without growing the map. |
| [Tide ferry](tide_ferry.spock) | Must a ferry depart if the tide opens the channel again and again? Compare strong and weak fairness. | `recurring_windows` | `windows_missed` permits an infinite run that never sails. |
| [Recovery routes](recovery_routes.spock) | Does every reachable state still have a route to service? Compare a possible exit with inevitable recovery on the same graph. | `every_site_recoverable`, `can_wait_forever` | `recovery_not_inevitable` permits switching plans forever. |
| [Lease deadline](lease_deadline.spock) | After a request, how many **state changes** does releasing a lease take? Count the drain and release, not repeated unchanged states. | `two_changes` | `one_change` is one change short. |
| [Signed release](signed_release.spock) | Was this release reviewed on its **own history**? A review on another path to the same queued state doesn't count. | `reviewed_release` | `unsigned_release` reaches publication via the fast track. |
| [Retry delivery](retry_delivery.spock) | Does a positive chance on each retry guarantee delivery with probability one? Separate random outcomes from the scheduler's choices. | `fair_coin` | `scheduler_can_refuse` permits a scheduler that never retries. |
| [Sequence window](sequence_window.spock) | Does a byte sequence roll from `255` to `0` without changing its 64-bit stream ID? Contrast wrapping with saturation. | `wrap_safe` | `clamped_sequence` sticks at `255` on the second send. |
| [Natural stock](natural_stock.spock) | Can nonnegative stock be conserved without a separate nonnegativity invariant? Learn `Nat` and its checked Int boundary. | `two_units` | `lost_unit` drops a reserved unit without returning it. |
| [Stock ledger](stock_ledger.spock) | Does reserving or cancelling conserve stock? Strengthen a safety claim with a nonnegativity invariant for induction. | `conserved` | `lost_unit` forgets to return one unit on cancellation. |
| [Snapshot order](snapshot_order.spock) | Can the same write leave a held reader on either revision? Swap capture and publish; compare a held reader with a fresh read. | `two_views`, `both_orders_reachable` | `seek_capture_first` and `seek_publish_first` deliberately fail search invariants to select inputs, not to report bugs. |
| [Reset cause](reset_cause.spock) | Two operations close a subscription. Which one should start the last-unsubscribe notifier? | `one_reader`, `same_open_reader` | `seek_completion` and `seek_withdrawal` select the inputs; the real RxJS discrepancy is in trace replay. |
| [Write options](write_options.spock) | Does an unchanged value keep its old weight? Does muting an overwrite mute a different key’s eviction? | `two_keys` | Four `seek_*` models pin the failing write and nearest passing write for each question. |
| [Sensor trace](sensor_trace.spock) | Can a partial log of publications omit internal buffer fills? Match a trace containing only the visible actions. | `hidden_samples` | `stale_at_start` starts with an unexpectedly full buffer. |

## A bug-hunting pattern: swap the order, read both views

Which connection supplies a snapshot read? A test that writes revision 2 and then captures it can't tell: both connections return 2. Reverse the **same two operations** instead of adding more writes:

| Saved input | Latest read | Held read |
| --- | --- | --- |
| [Capture, then publish 2](snapshot-order/capture_first.json) | 2 | **1** |
| [Publish 2, then capture](snapshot-order/publish_first.json) | 2 | **2** |

In [the spec](snapshot_order.spock), `within(2) { possibly(A) && possibly(B) }` checks that **both** outcomes are reachable from Init in at most two state changes, on different paths. The two `seek_*` models select those paths by violating a named search invariant. The saved files contain only actions and arguments. Replay them against `two_views`, which has neither search invariant.

Try it with Python 3.10+ and two connections to a temporary SQLite database. In [WAL mode](https://www.sqlite.org/isolation.html), a read transaction keeps the snapshot established by its first read. This installed-package recipe targets the `v0.13.0` checkout and a project-local
`spock-cli@0.13.0` installation. Keep that pinned recipe's files and binary together;
do not substitute unreleased main specs into an older installed CLI:

```sh
python3 examples/snapshot-order/test_snapshot.py -v
```

To see the discrepancy yourself, end the reader's transaction too soon. Save the observations **only if the client succeeded** before checking them:

```sh
python3 examples/snapshot-order/observe.py examples/snapshot-order/capture_first.json \
  --release-early > observed.jsonl &&
  ./node_modules/.bin/spock trace examples/snapshot_order.spock observed.jsonl \
    --model two_views --require-all-actions --require-all-fields --max-stutters 0
```

The held read on line 3 returns 2 instead of 1 (exit 14). Remove `--release-early` and the same case matches. The opposite-order control passes either way. The mistake is in the example client, not SQLite.

**Where else to look:** The RocksDB trial read through a held snapshot **and** a fresh reader after an overwrite. The ClickHouse trial delivered the same two revisions in opposite orders and read both the receipts and the `FINAL` row. Both trials caught deliberately injected consumer mistakes, not database defects. To adapt the pattern, pick two operations whose order matters to one observer but not the other; keep the inputs, both reads, and the passing order as a control.

When turning a finding into another example, keep three things: the smallest input that still shows the discrepancy, a nearby input that still passes, and the read that tells them apart. Name the contract rather than the product. If the example came from an upstream defect, link the affected version and reproducer; if it came from a deliberate client mistake, say so.

## A bug-hunting pattern: distinguish who closed the handle

Both the producer completing and the last reader unsubscribing close the reader’s handle. Only the second should invoke the callback for losing the last subscriber. [The model](reset_cause.spock) asks whether both exits are reachable **from the same open subscription**. The two `seek_*` models pick the inputs. The [observer](reset-cause/observe.mjs) replays those inputs against RxJS and records the actual terminal notifications, handle, source connection, callback count and whether the returned notifier has a subscriber.

This one is an upstream discrepancy in **RxJS 7.8.2**, not an injected client mistake. With `share` and a `resetOnRefCountZero` factory that returns a `Subject` with no subscribers, the reader gets the right notification in each case:

| After subscribing one reader | Expected last-unsubscribe calls | Actual calls | Notifier has a subscriber? |
| --- | ---: | ---: | --- |
| [Source completes](reset-cause/source_end.json), immediate completion reset | 0 | **1** | **Yes** |
| [Reader unsubscribes](reset-cause/reader_leaves.json), same configuration | 1 | 1 | Yes |
| Same source completion, `resetOnComplete: false` | 0 | 0 | No |

The [versioned contract](https://github.com/ReactiveX/rxjs/blob/7.8.2/src/internal/operators/share.ts#L27-L46) separates completion from subscribers choosing to unsubscribe. The [glossary](https://github.com/ReactiveX/rxjs/blob/7.8.2/docs_app/content/guide/glossary-and-semantics.md#finalization) distinguishes finalization from unsubscription. The [upstream tests](https://github.com/ReactiveX/rxjs/blob/7.8.2/spec/operators/share-spec.ts#L890-L942) check that distinction with **delayed** terminal reset. Retaining completion is a passing control here, not a repair: it changes what a later subscriber would see.

Run the [reproducer and controls](reset-cause/reset-cause.test.mjs) with Node.js 22.18+:

```sh
cd examples/reset-cause
npm ci --ignore-scripts --no-audit --no-fund
npm test
```

To see the raw failure, stay in that directory:

```sh
node observe.mjs source_end.json > observed.jsonl &&
  ./node_modules/.bin/spock trace ../reset_cause.spock observed.jsonl \
    --model one_reader --max-states 8 --max-stutters 0 --require-all-actions --require-all-fields
```

The trace exits **14 on line 3**: `leave_calls` is 1 instead of 0, and `gate_observed` is true instead of false. The test passes only if it reproduces that discrepancy **and** the neighboring cases still match. It also checks the callback directly with RxJS’s built-in `EMPTY` source, without Spock or the trace adapter. Both observations are made before cleanup; neither asserts a permanent leak.

To transfer the pattern, choose two ways to close the same handle. Watch the side effect that belongs to just one of them. Here, testing only `subscription.closed` or the reader’s completion callback would miss the bug.

## A bug-hunting pattern: vary one write argument

A successful `set` and a correct `get` can mask a wrong write. Two examples from **lru-cache 11.2.2** use a cache with room for two keys and three units of weight. Each pair starts with the same resident (value 1, weight 2), then changes just one argument.

| Pair | What stays the same? | What distinguishes the histories? |
| --- | --- | --- |
| [Equal value](write-options/equal.json) / [changed value](write-options/changed.json) | Explicitly reduce the resident’s weight from 2 to 1, then insert a peer of weight 2. | With the same value, `info(key).size` and `calculatedSize` remain 2, not 1; the peer evicts the resident. With a different value, both keys fit. |
| [Quiet insertion](write-options/quiet.json) / [normal insertion](write-options/normal.json) | Insert the peer **without** reducing the resident’s weight. It must evict the resident either way. | Turning on `noDisposeOnSet` leaves the same entries and the same `dispose(value, key, "evict")` call. Only the normal insertion also delivers the corresponding `disposeAfter` before return. |

These are two upstream discrepancies, not deliberate mistakes. [`set` documents the explicit size override](https://github.com/isaacs/node-lru-cache/blob/375406d360c9fb87e101c505b8fe26a1336e3f48/src/index.ts#L2067-L2094); an explicit write with the same value is not an in-place mutation outside the cache. [`noDisposeOnSet`](https://github.com/isaacs/node-lru-cache/blob/375406d360c9fb87e101c505b8fe26a1336e3f48/src/index.ts#L847-L865) suppresses disposal for an **overwrite**, not for eviction of a different key. The late callback is not necessarily lost: the [direct API test](write-options/write-options.test.mjs) observes it still missing on the next event-loop turn and then delivered during a later ordinary `set`.

In [the model](write_options.spock), a step property selects the weight cases by comparing the resident *before* admission with the pair *after* it. For the eviction cases, the correct final state is identical, so the two search models vary the **input option** instead of inventing a different expected state. Replay all four saved cases against the same `two_keys` model.

```sh
cd examples/write-options
npm ci --ignore-scripts --no-audit --no-fund
npm test
```

Both failing traces first differ on line 3, immediately after the second write. The test also reads the resident after the third write in the weight pair, so the consequence is visible without trusting a size counter. To transfer the pattern, hold the payload constant while changing its metadata; or hold the effect on a bystander constant while changing a flag meant only for the target.

## Try an inductive proof

```sh
spock prove examples/stock_ledger.spock --model conserved
```

The explicit check starts from two units and follows every reachable state of that model. The proof instead checks that initialization establishes the inductive invariant, every allowed step preserves it, and the invariant implies the safety claims. Nonnegativity of free stock matters: knowing `free + held == STOCK` alone would allow `held > STOCK` if `free` were negative. Use an installed solver supported by `spock prove` for arithmetic obligations.
The [Nat version](natural_stock.spock) puts nonnegativity in the declared field types:

```sh
spock check examples/natural_stock.spock
spock prove examples/natural_stock.spock --model two_units
```

The first command runs both safe and expected-bug models; the second proves only the safe
model. `Nat` is unbounded in SMT but uses checked i64 values in the CPU check. A CTI that
fails induction is not automatically a reachable bug, and unknown/unchecked work does not
pass expectation grading.

## Match a partial trace

Save these three JSON lines as `sensor.jsonl`. Each publication requires a sample first, but the log doesn't mention that internal action.

```jsonl
{"state":{"published":0}}
{"action":"publish","state":{"published":1}}
{"action":"publish","state":{"published":2}}
```

```sh
spock trace examples/sensor_trace.spock sensor.jsonl --model hidden_samples
```

The trace matches with a hidden `sample` before each `publish`. Change the last reported value to `1` to see a divergence: a line naming `publish` requires that action, not an unchanged observation. The `expect` on `stale_at_start` is about model checking, not this trace.

## Check an implementation from TypeScript

For the full fresh-install loop with Vitest, Bun and Node, run `node npm/e2e/run.mjs` ([installed consumer tests](../npm/e2e/README.md)).

The [test-runner recipe](test-runners/stock-ledger.mts) sends snapshots from a fresh warehouse to `spock trace --json`, using the `conserved` model in [stock_ledger.spock](stock_ledger.spock). Both tests should pass: returning the unit matches, and losing it must exit `14` with a divergence on line 3, the cancellation. No npm dependencies are needed.

From the repository root, with `spock` on `PATH` or `SPOCK_BIN` set to a binary (for example, `./target/release/spock`):

```sh
# Node.js 22.18+ (built-in TypeScript stripping)
node --test examples/test-runners/node.test.mts
# Bun
bun test ./examples/test-runners/bun.test.mts
```
