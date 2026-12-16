// The single input for a Boolean fold is the value on no operands.
// For unequal operands one is the unit. For equal operands use idempotence.
export const combine = (unit, x, y) => (x === unit ? y : x);

export function ask(unit, all, items, read) {
  let truth = unit,
    index = -1;
  for (let i = 0; i < items.length; i++) {
    const reply = read(items[i], i);
    if (typeof reply !== "boolean") {
      throw new TypeError("Expected Boolean");
    }
    truth = combine(unit, truth, reply);
    if (index < 0 && truth !== unit) {
      index = i;
      if (!all) {
        break;
      }
    }
  }
  return { truth, index };
}
