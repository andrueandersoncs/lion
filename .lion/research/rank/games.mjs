// Project a checked table onto the original labelled clauses. The caller
// supplies check(program, cert). Enumeration is for families that fit in memory.
import { rulesOf } from "../forest/language.mjs";

export function question(game) {
  const atoms = rulesOf(game);
  const program = atoms.map(({ rules }) =>
    rules.map(([, replies]) => replies.map(([, child]) => child))
  );
  function plans(cert) {
    // All siblings have the same deadline. Their own minimum may be lower.
    function expand(i, left) {
      return atoms[i].rules.flatMap(([move, replies]) => {
        if (replies.some(([, child]) => cert[child][0] >= left)) {
          return [];
        }
        let paths = [[]];
        for (const [reply, child] of replies) {
          const choices = expand(child, left - 1);
          paths = paths.flatMap((path) =>
            choices.map((tree) => [...path, [reply, tree]])
          );
        }
        return paths.map((path) => [move, path]);
      });
    }
    const cost = cert[0][0];
    return cost > atoms.length
      ? { depth: null, trees: [] }
      : { depth: cost - 1, trees: expand(0, cost) };
  }
  return { program, plans };
}
