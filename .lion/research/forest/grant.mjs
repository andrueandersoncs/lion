import { forest, replay } from "./language.mjs";

const names = ["A", "B"];

// Read, revoke the reported source, then return it after acknowledgment.
// This policy also specifies what to try in losing and unobserved branches.
const fixed = [0, names.map((_, i) => [i, [i + 1, [[0, [-i - 1, []]]]]])];

export function domain(worlds, free = false) {
  const n = worlds.length;
  const initial = worlds.map((_, i) => i),
    states = 3 * n + 2;
  // Revocation can be denied in every state. Keep the original ownership
  // facts even then. An immediate question permits answers but no commands.
  const owners = names.map((s) =>
    initial.filter((i) => worlds[i].source === s)
  );
  // Derive the two permission relations from those same support sets.
  const report = (i, k) => n + 2 * i + k;
  const game = {
    states,
    initial,
    answers: names.map((_, k) => [3 * n + k]),
    commands: [
      worlds.flatMap(({ reports }, i) =>
        reports.map((label) => {
          const k = names.indexOf(label);
          return [i, k, report(i, k)];
        })
      ),
      ...owners.map((support, k) =>
        support
          .filter((i) => worlds[i].allow)
          .flatMap((i) =>
            (free ? [0, 1] : [k]).map((label) => [
              report(i, label),
              0,
              3 * n + k,
            ])
          )
      ),
    ],
  };
  return { game, owners };
}
export function grants(worlds) {
  const { game, owners } = domain(worlds);
  const { initial, states } = game;
  function ask(start, answers) {
    if (!start.length) {
      return [];
    }
    const f = forest({ states, initial: start, answers, commands: [] });
    return Array.from({ length: Number(f.count) }, (_, i) => {
      const [move] = f.at(BigInt(i));
      return names[-move - 1];
    });
  }
  const plans = initial.length ? forest(game) : null;
  const traces = plans ? replay(game, fixed) : [];
  const leaves = traces.map(([, , , answer]) =>
    answer === null
      ? { blocked: true }
      : { blocked: false, world: null, answer: names[answer] }
  );
  return {
    traces,
    plans,
    result: {
      each:
        initial.length > 0 && initial.every((i) => ask([i], owners).length > 0),
      common: ask(initial, owners),
      after: initial.map((i) => ask([i], [[], owners[1]])[0] ?? null),
      leaves,
      may: leaves.some((leaf) => !leaf.blocked),
      must: Boolean(plans?.count),
    },
  };
}
