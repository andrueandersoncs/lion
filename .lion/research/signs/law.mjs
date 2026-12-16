// The low three bits describe the possible signs of a difference, in
// increasing order. A union represents alternatives. The two unnamed
// values denote an impossible test and a test with no restriction.
export const labels = ["", "<", "=", "<=", ">", "!=", ">=", ""];
export const members = [1, 2, 3, 4, 5, 6];
export const sign = (n) => (n < 0 ? 1 : n > 0 ? 4 : 2);
export const admits = (mask, n) => (mask & sign(n)) !== 0;
export const deny = (m) => 7 ^ m;
export const flip = (m) => ((m & 1) << 2) | (m & 2) | (m >> 2);
export const needsNegation = (m) => (m & 1) !== 0 && (m & 4) === 0;
export const orient = (m) => (needsNegation(m) ? flip(m) : m);

// Five representatives suffice even for cancellation. The operands must
// range independently. The third argument selects the concrete operation.
function image(left, right, op) {
  let mask = 0;
  for (let i = -2; i <= 2; i++) {
    for (let j = -2; j <= 2; j++) {
      if (admits(left, i) && admits(right, j)) {
        mask |= sign(op(i, j));
      }
    }
  }
  return mask;
}
export const add = (a, b) => image(a, b, (x, y) => x + y);
export const mul = (a, b) => image(a, b, (x, y) => x * y);
export const eq = sign(0),
  pos = sign(1),
  weak = eq | pos;
export const lines = members.filter((m) => !(m & ~weak));
export const permitted = (m) =>
  [1, 2, 4].reduce((mask, k) => (mul(m, k) & ~weak ? mask : mask | k), 0);
export const strict = lines.find((m) => !admits(m, 0));
export function weighted(terms) {
  let result = eq;
  for (const [m, k] of terms) {
    if (!(lines.includes(m) && admits(permitted(m), k))) {
      throw new RangeError("Invalid multiplier or relation");
    }
    result = add(result, mul(m, sign(k)));
  }
  return result;
}
