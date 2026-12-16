// A question is answered or asks for one public observation and continues.
// A read has finitely many replies. No replies contributes no successful path.
// The contract is a pure, deterministic continuation and finite reply trees.
export const give = (answer) => ({ answer });
export const ask = (question, next = give) => ({ question, next });
export const bind = (term, f) =>
  term.next ? ask(term.question, (r) => bind(term.next(r), f)) : f(term.answer);

// An unchanged observation can reuse its exact continuation, even when
// that observation's order amongst its siblings has changed. Its child
// questions still have to be checked against the new world.
export function evaluate(term, read, previous) {
  if (previous && previous.term !== term) {
    throw new Error("Different program");
  }
  const lost = [],
    gained = [],
    proofs = [];
  let requested = 0,
    resumed = 0;
  function visit(program, old, path, owner) {
    const here = program ?? old.term;
    if (!here.next) {
      const proof = old?.proof ?? { path, answer: here.answer };
      if (program) {
        proofs.push(proof);
        if (!old) {
          gained.push({ owner, proof });
        }
      } else {
        lost.push({ owner, proof });
      }
      return { term: here, proof };
    }
    const children = new Map();
    if (program) {
      requested++;
      for (const reply of read(here.question)) {
        const key = identify(reply);
        if (children.has(key)) {
          throw new Error("Ambiguous reply");
        }
        const was = old?.children.get(key);
        if (!was) {
          resumed++;
        }
        const step = { question: here.question, reply };
        children.set(
          key,
          visit(
            was?.term ?? here.next(reply),
            was,
            [...path, step],
            was ? owner : (owner ?? path.length)
          )
        );
      }
    }
    if (old) {
      for (const [key, child] of old.children) {
        if (!children.has(key)) {
          visit(undefined, child, [], owner ?? path.length);
        }
      }
    }
    return { term: here, children };
  }
  const root = visit(term, previous?.root, [], undefined);
  return { term, root, proofs, lost, gained, requested, resumed };
}

// Each reply and answer is a finite vector of natural numbers.
const identify = (value) => {
  if (!Array.isArray(value)) {
    throw new Error("Expected a tuple");
  }
  let result = "";
  for (let i = 0; i < value.length; i++) {
    const x = value[i];
    if (
      !(Object.hasOwn(value, i) && Number.isSafeInteger(x)) ||
      x < 0 ||
      Object.is(x, -0)
    ) {
      throw new Error("Expected a dense tuple of natural numbers");
    }
    result += `/${x}`;
  }
  return result;
};

// Check a path on a fresh basis. A terminal result alone cannot certify a read.
export function replay(term, read, { path, answer }) {
  let here = term;
  for (const step of path) {
    if (
      !here.next ||
      JSON.stringify(step.question) !== JSON.stringify(here.question)
    ) {
      return false;
    }
    const actual = read(here.question).find(
      (row) => identify(row) === identify(step.reply)
    );
    if (!actual) {
      return false;
    }
    here = here.next(actual);
  }
  return !here.next && identify(here.answer) === identify(answer);
}
