// A deterministic construction stage followed by an ordered, possibly empty offer.
// A phase never reads its own future. The consumer decides which world to install.
export const give = (now) => () => ({ now });
export const request = (later) => () => ({ later });
export const force = (phase, world) =>
  phase.later ? phase.later(world) : [phase.now];
export const run = (p, origin, world = origin) => force(p(origin), world);
export const under = (edit, p) => (origin) => {
  const phase = p(origin);
  return { later: (w) => force(phase, edit(w)) };
};
export const bind = (p, k) => (origin) => {
  const phase = p(origin);
  if (!phase.later) {
    return k(phase.now)(origin);
  }
  return { later: (w) => force(phase, w).flatMap((a) => run(k(a), w)) };
};
export const recheck = (p) => (origin) => {
  const phase = p(origin);
  return phase.later ? { later: (w) => run(p, w) } : phase;
};
export const map = (p, f) => bind(p, (x) => give(f(x)));
export const offer = (ps) => (origin) => {
  const phases = ps.map((p) => p(origin));
  return { later: (w) => phases.flatMap((a) => force(a, w)) };
};
export function one(xs) {
  if (xs.length !== 1) {
    throw new Error("Expected one answer");
  }
  return xs[0];
}
// Each operand receives the same available information before any one waits.
// Collection is a deliberate observation of all the answers, including none.
export const collect = (p, f) => (origin) => {
  const phase = p(origin);
  return { later: (w) => [f(force(phase, w))] };
};
export const gather = (ps, f) => (origin) => {
  const phases = ps.map((p) => p(origin));
  return phases.some((a) => a.later)
    ? { later: (w) => [f(phases.map((a) => one(force(a, w))))] }
    : { now: f(phases.map((a) => a.now)) };
};
