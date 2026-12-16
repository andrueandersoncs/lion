import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { typescript } from "../match/census.mjs";
import { contents } from "../parity/build.mjs";
import { examples } from "../unit/client.mjs";
import { proof } from "./audit.mjs";
import { receipt, validate } from "./checks.mjs";
import { cost } from "./implement.mjs";
import { nested } from "./nested.mjs";
import { compareHost, protocol } from "./observer.mjs";
import { compile, paired, run } from "./system.mjs";

function clients(core) {
  const file = resolve(import.meta.dirname, "../wiring/clients.mjs");
  const worker = `import {createSession} from "./dist/index.mjs";
    import {clients} from ${JSON.stringify(file)};
    console.log(JSON.stringify(clients(createSession)))`;
  return JSON.parse(
    execFileSync(process.execPath, ["-e", worker], {
      cwd: core,
      encoding: "utf8",
    })
  );
}
function dist(a, b) {
  const left = contents(join(a, "dist")),
    right = contents(join(b, "dist"));
  const keys = [...new Set([...left.keys(), ...right.keys()])].sort();
  const difference = keys.filter(
    (k) => !(left.has(k) && right.has(k) && left.get(k).equals(right.get(k)))
  );
  const names = (path) =>
    Object.values(
      JSON.parse(readFileSync(join(path, "package.json"), "utf8")).exports
    )
      .filter((x) => x.startsWith("./dist/"))
      .map((x) => x.replace("./dist/", ""));
  const entries = names(a);
  invariant.deepEqual(entries, names(b));
  invariant.ok(entries.every((k) => left.has(k) && right.has(k)));
  const api = entries.map((k) => k.replace(/\.mjs$/, ".d.mts"));
  invariant.ok(api.every((k) => left.has(k) && right.has(k)));
  return {
    left: left.size,
    right: right.size,
    entries: entries.length,
    changed: difference.length,
    public: entries.filter((k) => difference.includes(k)),
    types: api.filter((k) => difference.includes(k)),
  };
}

const result = paired(({ original, fresh, data, inputs }) => {
  const suite = validate(inputs, receipt());
  const baseline = run(original, false);
  const actual = run(fresh, false);
  invariant.deepEqual(actual, baseline);
  const { paths, pub } = actual;
  invariant.deepEqual(
    [paths.scripts, paths.resumptions, paths.delays, paths.limits],
    [2208, 3544, 4, 20]
  );
  invariant.equal(
    paths.digest,
    "391a698d83af34252a893a15a9a4cb5650e1ffe8a63fcf9f69c5816488a285b7"
  );
  invariant.equal(
    pub.digest,
    "d61d965a16b8cb95c7ea07d4047810f3a4b0a6d570a5bb305963278663dc776c"
  );
  invariant.deepEqual(
    [
      pub.library.total,
      pub.library.forms,
      pub.authority.count,
      pub.work.tested,
    ],
    [210, 31, 4, 65]
  );
  compile(original);
  compile(fresh);
  const built = dist(original, fresh);
  const host = compareHost(original, fresh);
  for (const mode of Object.values(host)) {
    invariant.deepEqual(mode.before.readings, [false, true, 0, true]);
    invariant.deepEqual(mode.after.readings, [false, false, 0, false]);
  }
  const client = clients(fresh);
  invariant.deepEqual(client, clients(original));
  const tasks = examples(fresh);
  const limits = JSON.parse(
    execFileSync(
      process.execPath,
      [
        resolve(import.meta.dirname, "../residual/public.mjs"),
        resolve(fresh, "../.."),
      ],
      { encoding: "utf8" }
    )
  );
  return {
    inputs,
    suite,
    actual,
    built,
    host,
    nested: nested(original, fresh),
    protocol: protocol(original, fresh),
    client,
    tasks,
    limits,
    cost: cost(data),
  };
});
const {
  actual: { paths, pub },
  inputs,
  cost: { next, original },
  suite,
  client,
  tasks,
  limits,
} = result;
const price = typescript({
  "implement.mjs": readFileSync(
    resolve(import.meta.dirname, "implement.mjs"),
    "utf8"
  ),
});
const installer = {
  nodes: price.raw.nodes,
  sites: price.total,
  bytes: price.raw.bytes,
};
const lean = readFileSync(".lion/proofs/resume/Resume.lean", "utf8");
const law = proof();
invariant.deepEqual([law.proof.length, law.rejected], [16, 27]);
const metrics = {
  prefix: paths.prefix,
  interrupt: paths.interrupt && paths.statuses.interrupt > 0,
  repeat: paths.repeat && paths.resumptions > 0,
  depth: paths.depth && paths.limits > 0,
  phase: paths.phase && pub.metrics.authority && client.metrics.priorGap,
  long:
    paths.long &&
    paths.large.length === 8 &&
    paths.large.every((x) => x.visited === 100_000),
  suite: suite.tests === 1144 && tasks.examples === 6 && tasks.mismatches === 0,
  public:
    limits.equal &&
    Object.values(pub.metrics).every(Boolean) &&
    Object.values(client.metrics).every(Boolean),
  untouched: inputs.common.files === 408 && inputs.diff.length === 5,
  host: Object.values(result.host).every((m) =>
    m.before.readings.every((v, i) => v === m.after.readings[i])
  ),
  smaller: next.nodes < original.nodes,
  sites: next.sites < original.sites,
  quarter: next.sites * 4 <= original.sites * 3,
};
console.log(
  JSON.stringify({
    ...result,
    installer,
    law,
    lean: {
      lines: lean.split("\n").length - 1,
      bytes: Buffer.byteLength(lean),
    },
    metrics,
  })
);
