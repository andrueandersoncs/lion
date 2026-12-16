// The producer and the consumer are static here. Every read, suspension,
// failure, and callback below a step runs at the original host boundary.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const pad = (s, n) => s.replaceAll("\n", `\n${" ".repeat(n)}`);
export function batch(result, call) {
  const fetch = result
    ? `const ${result} = ${call};
  if (${result}.error !== undefined) {
    return yield* Effect.fail(${result}.error);
  }
  `
    : "";
  return `let out: Vars[] = [];
for (const ${result ? "vars of answers" : "group of batches"}) {
  ${fetch}for (const matched of ${result ? `${result}.rows` : "group"}) {
    out.push(matched);
    if (out.length >= BATCH) {
      yield* afterBlock(out);
      out = [];
    }
  }
}
return yield* afterBlock(out);`;
}

export function schedule(watching) {
  const next = watching ? "nextOn" : "on";
  const emit = (
    send,
    end = "at + 1",
    literals = "[literal]",
    inline = false
  ) =>
    watching
      ? `runObservedStep(
  model,
  body,
  at,
  ${end},
  ${literals},
  answers,
  reader,
  sink,
  optimistic,
  observer,
  (nextOn) =>${inline ? " " : "\n    "}${pad(send, 4)}
)`
      : send;
  const prefix = `if (isForm(literal, "was")) {
  const prev = model.before ?? model.base?.before ?? model;
  return ${pad(
    emit(`flow(
  prev,
  [literal.parts[0] as Literal],
  0,
  answers,
  undefined,
  ${next},
  optimistic
)`),
    2
  )};
}
if (!(literal instanceof Atom)) {
  return ${pad(emit(`Effect.flatMap(testEach(model, literal, answers, optimistic), ${next})`), 2)};
}`;
  const inequality = watching
    ? `const outcome = collectIeJoinBatches(ie, answers, model.budget);
if (outcome.error !== undefined) {
  return Effect.fail(outcome.error);
}
if (outcome.batches !== undefined) {
  const ieBatches = outcome.batches;
  return ${pad(emit("emitIeJoinBatches(ieBatches, nextOn)", "ie.block.end", "body.slice(at, ie.block.end)", true), 2)};
}`
    : `const ieRun = runIeJoinBlock(
  model,
  body,
  ie,
  answers,
  reader,
  sink,
  optimistic,
  projectedOutputs
);
if (ieRun !== undefined) {
  return ieRun;
}`;
  const equality = watching
    ? `return ${emit("emitJoinBlockBatches(block.atoms, answers, nextOn, model.budget)", "block.end", "block.atoms.map((a) => a.atom)")};`
    : `const afterBlock = (out: readonly Vars[]) => nextFlow(block.end, out);
return Effect.gen(function* () {
  ${pad(
    batch(
      "res",
      `executeJoinBlockSync(
    block.atoms,
    body,
    block.end,
    vars,
    model.planCache,
    projectedOutputs,
    model.budget
  )`
    ),
    2
  )}
});`;
  const atom = `const rows = reader?.rows?.(at) ?? negatedRows(model, literal.relation.name);
const meeting = reader?.meet;
const meet: Meet | undefined =
  meeting === undefined
    ? undefined
    : (tuple, vars, fresh) => meeting(at, tuple, vars, fresh);
const pending =
  rows === undefined ? toRead(model, literal.relation) : undefined;
const match = Effect.suspend(() => {
  const ie = ieJoinBlock(model, body, at, reader, optimistic);
  if (ie !== undefined) {
    ${pad(inequality, 4)}
  }
  const block = joinBlock(model, body, at, reader, optimistic, answers[0]);
  if (block !== undefined) {
    ${pad(equality, 4)}
  }
  return ${pad(
    emit(`matchRows(
  model,
  literal,
  answers,
  rows ?? seen(model, literal.relation.name, optimistic),
  ${next},
  meet,
  latersOf(model, body, at, reader, optimistic),
  body,
  at
)`),
    2
  )};
});
return pending === undefined ? match : Effect.andThen(pending, match);`;
  return { prefix, atom };
}
export function generate(text) {
  const direct = schedule(false),
    observed = schedule(true);
  const slots = {
    direct: `${direct.prefix}\n${direct.atom}`,
    groups: batch(),
    ordered: batch("matchedRes", "orderedJoinMatches(atoms, vars, budget)"),
    atom: observed.atom,
    prefix: observed.prefix,
  };
  return text.replace(
    /^( +)\$push\("(\w+)"\);$/gm,
    (_, spaces, id) => spaces + pad(slots[id], spaces.length)
  );
}
if (import.meta.main) {
  const target = process.argv[2];
  mkdirSync(target);
  cpSync(join(import.meta.dirname, "input"), target, { recursive: true });
  const file = join(target, "packages/core/src/logic/model.ts");
  writeFileSync(file, generate(readFileSync(file, "utf8")));
}
