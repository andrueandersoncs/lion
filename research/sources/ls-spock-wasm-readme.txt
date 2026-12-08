# spock_wasm

[spock](https://github.com/leostera/spock) in wasm, for Cloudflare Workers, Durable
Objects and browsers (RFD0011). It checks a spec, or a trace of a system's run against a
spec, from JavaScript, and returns the report `spock check --json` or `spock trace --json`
prints, by the same code, and if asked, what `spock check` or `spock trace` prints. A check's
report is the actual one: it grades no `expect`, so it has none of the `expected`,
`expectation_matched` and `passed` fields `spock check --json` adds on main (RFD0021).

```js
import { initSync, check } from "./pkg/spock.js";
import wasm from "./pkg/spock_wasm_bg.wasm";

initSync({ module: wasm });
const report = check(source, { model: "small", maxDistinct: 200_000 });
```

- **`check(source, options)`:** checks a model of `source`, a `.spock` file's text.
  `options`: `path`, the spec's path in the report (`spec.spock` unless given), `model`,
  which a spec with one model needn't name, `maxDistinct`, and `text`.
- **`trace(source, trace, options)`:** checks `trace`, JSON lines as `spock trace` reads
  them, against a model of `source` (RFD0008). `options`: `path`, `tracePath`
  (`trace.jsonl` unless given), `model`, `maxStates` and `text`.

With `text: true`, the report also has a `text`: what `spock check` or `spock trace` prints
for it, without color, as errors with their source and behaviors with each step's changes.
JSON gives tuples, sets and sequences all as arrays, and maps as arrays of pairs, so only
the text tells `{r1 -> Working}` from `[(r1, Working)]`. A report's `seconds` is what the
host's `performance.now()` measured around the check. Browsers and node advance that clock
while code runs; Workers don't, so there `seconds` is 0.

Both throw a `SpockError` for arguments they can't read: options that aren't JSON of
those fields, or, to the bindings, an argument that isn't a string. Use them from
`spock.js`, which replaces the module's instance after a call that stops any other way: at
a trap, or when V8 runs out of its own stack, a `RangeError`, as a call made with little
of it left does.
Such a call leaves the instance's memory as it was in the middle of the call, so an
instance kept after it could fail, or answer wrong (RFD0011). The bindings in
`spock_wasm.js` take and give JSON text, and replace nothing themselves: after a call that
stopped, they refuse each call until wasm-bindgen has made a new instance, which it does as
a refused call ends, unless V8's stack runs out first. The front end limits nesting to 512
levels, a level costing in wasm what it takes of the stack of a WebKit Worker, which has the
least, so the same specs check in every browser and Worker: calls nest 35 deep, sets in
sets and quantifiers in quantifiers 54 or 55, parentheses 99, and flat `||` chains take
about 490 terms.
Deeper is an error its report gives. Where an engine's stack runs out anyway, `spock.js`
throws a `RangeError` that says so, with the engine's error as its `cause`.

A Worker can't make code at run time, so the engine runs the compiled code with the VM's
loop, on one thread. On five of RFD0004's models, one run each in node, a check takes 1.4 to
1.7 times as long as natively on the loop, and 2.7 to 4.0 times as long as on machine code:
3.3 s for MCLamportMutex's 724,274 states. A Worker has 128 MB of memory. A check of a few
states takes about 10 MiB, 8 of it the stack, and past 100,000 states a state takes 100 to
1,000 bytes, so checks of more than a few hundred thousand states need a smaller model or
`maxDistinct`. `maxDistinct` doesn't bound a liveness check's product, though (RFD0011).
The module's memory stops at 2 GiB, less than a browser's tab can hold: a check that needs
more throws an error that says so, a `RangeError` from `spock.js`, and the next call gets a
new instance.

A spec that uses another can't be checked yet: there is no file system to read it from.
`redteam/wasm/parity.py` compares the module's reports with the native build's on every
model in `specs/`.

## Building

`./build.sh` builds the module, its bindings and `spock.js` into `pkg/`. It needs the
`wasm32-unknown-unknown` target and the wasm-bindgen CLI at the version in `Cargo.lock`.
`node --test js` then runs the tests of `spock.js` and the bindings, each file in a process
of its own.

`workerd/` runs the module in workerd, the runtime of Workers, through wrangler's test
harness. After `npm install` there, `npm test` checks every model in `specs/` in a Worker,
and traces of their counterexamples, against the native build (`target/release/spock`, or
`SPOCK`). It also tests a Durable Object that checks each of its steps against its spec
before it keeps it, and the most deeply nested specs the module takes.
