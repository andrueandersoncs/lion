// The universe is an exhaustive finite input from the client. Each row
// represents a possible combination of world, question and evidence.
// For open worlds the caller must establish the universal condition separately.
export function authority(universe, local, indistinguishable, required) {
  const available = universe.filter(local);
  return (request) =>
    available.includes(request) &&
    available.every(
      (other) => !indistinguishable(other, request) || required(other)
    );
}

// Test one finite domain of alternatives. The oracle decides the desired
// guarantee on each alternative. It need not be available to the observer.
export function choices(universe, observe) {
  const fields = Object.keys(observe);
  const counts = {};
  for (let mask = 0; mask < 2 ** fields.length; mask++) {
    const keys = fields.filter((_, i) => (mask >> i) & 1);
    const approve = authority(
      universe,
      (x) => x.local,
      (x, y) => keys.every((key) => observe[key](x) === observe[key](y)),
      (x) => x.required
    );
    counts[keys.join("+") || "none"] = universe
      .filter(approve)
      .map((x) => x.id);
  }
  return counts;
}
