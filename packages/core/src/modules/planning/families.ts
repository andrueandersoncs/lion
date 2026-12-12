/** Reduced ordered Boolean functions. A bit means that the edit at that internal
 * index has run. Terminals 0 and 1 denote the empty and universal families. */
import { requireCondition } from "./runtime.ts";

type Branch = readonly [bit: number, absent: number, present: number];
export interface Cuts {
  readonly backward: number;
  readonly forward: number;
  readonly nodes: readonly Branch[];
}

// Only these two failures permit trying the bounded enumerator instead.
// Sandbox errors and invalid inputs propagate.
export class UnsupportedFamily extends Error {}
export function supported(ok: unknown): asserts ok {
  if (!ok) {
    throw new UnsupportedFamily();
  }
}
const terminal: Branch = [Number.POSITIVE_INFINITY, 0, 0];
export class Families {
  private readonly nodes: Branch[] = [terminal, terminal];
  private readonly unique = new Map<string, number>();
  private readonly joint = new Map<number, number>();
  private readonly complement = new Map([
    [0, 1],
    [1, 0],
  ]);
  private readonly charge: (steps: number) => void;
  private work = 0;

  constructor(charge: (steps: number) => void) {
    this.charge = charge;
  }
  tick() {
    if ((this.work & 255) === 0) {
      supported(this.work + 256 <= 4_000_000);
      this.charge(256);
    }
    this.work++;
  }
  read(id: number): Branch {
    const branch = this.nodes[id];
    requireCondition(branch, "Invalid decision reference");
    return branch;
  }
  branch(bit: number, low: number, high: number): number {
    if (low === high) {
      return low;
    }
    const key = `${bit},${low},${high}`;
    const old = this.unique.get(key);
    if (old !== undefined) {
      return old;
    }
    const id = this.nodes.length;
    supported(id < 200_000);
    this.nodes.push([bit, low, high]);
    this.unique.set(key, id);
    return id;
  }
  not(id: number): number {
    const cached = this.complement.get(id);
    if (cached !== undefined) {
      return cached;
    }
    const [i, l, h] = this.read(id);
    const result = this.branch(i, this.not(l), this.not(h));
    this.complement.set(id, result);
    this.complement.set(result, id);
    return result;
  }
  or(x: number, y: number) {
    return this.not(this.and(this.not(x), this.not(y)));
  }
  and(x: number, y: number): number {
    this.tick();
    if (x === 0 || y === 0) {
      return 0;
    }
    if (x === 1 || x === y) {
      return y;
    }
    if (y === 1) {
      return x;
    }
    const key = Math.min(x, y) * 200_000 + Math.max(x, y);
    const known = this.joint.get(key);
    if (known !== undefined) {
      return known;
    }
    const [a, l, h] = this.read(x);
    const [b, u, v] = this.read(y);
    const low = this.and(a <= b ? l : x, b <= a ? u : y);
    const high = this.and(a <= b ? h : x, b <= a ? v : y);
    const result = this.branch(Math.min(a, b), low, high);
    this.joint.set(key, result);
    return result;
  }
  contains(id: number, state: ReadonlySet<number>) {
    let f = id;
    while (f > 1) {
      this.tick();
      const [bit, l, h] = this.read(f);
      f = state.has(bit) ? h : l;
    }
    return f === 1;
  }
  // The verifier fixes one input at a time. It never computes a reachable set.
  fix(id: number, bit: number, value: boolean) {
    const cache = new Map<number, number>();
    const visit = (x: number): number => {
      this.tick();
      const [i, l, h] = this.read(x);
      if (i > bit) {
        return x;
      }
      if (i === bit) {
        return value ? h : l;
      }
      const old = cache.get(x);
      if (old !== undefined) {
        return old;
      }
      const result = this.branch(i, visit(l), visit(h));
      cache.set(x, result);
      return result;
    };
    return visit(id);
  }
  // One-step image includes stuttering. When every subset is safe, a
  // predecessor may also drop any other present bit in the same descent.
  expand(id: number, forward: boolean, downward = false) {
    const cache = new Map([
      [0, 0],
      [1, 1],
    ]);
    const visit = (x: number): number => {
      this.tick();
      const old = cache.get(x);
      if (old !== undefined) {
        return old;
      }
      const [i, l, h] = this.read(x);
      const low = visit(l);
      const high = visit(h);
      const result = forward
        ? this.branch(i, low, this.or(high, l))
        : this.branch(i, this.or(low, downward ? high : h), high);
      cache.set(x, result);
      return result;
    };
    return visit(id);
  }
  encode(a: number, b: number): Cuts {
    const nodes: Branch[] = [];
    const ids = new Map([
      [0, 0],
      [1, 1],
    ]);
    const pack = (id: number): number => {
      const known = ids.get(id);
      if (known !== undefined) {
        return known;
      }
      const [i, l, h] = this.read(id);
      const code = nodes.push([i, pack(l), pack(h)]) + 1;
      ids.set(id, code);
      return code;
    };
    return { forward: pack(a), backward: pack(b), nodes };
  }
  decode(c: Cuts, count: number) {
    requireCondition(
      Array.isArray(c.nodes) && c.nodes.length <= 200_000,
      "Invalid decision table"
    );
    const ids = [0, 1];
    const get = (id: number) => {
      const x = ids[id];
      requireCondition(
        Number.isInteger(id) && typeof x === "number",
        "Invalid decision edge"
      );
      return x;
    };
    for (const row of c.nodes) {
      const [i, l, h] = row;
      const low = get(l);
      const high = get(h);
      requireCondition(
        Number.isInteger(i) &&
          i >= 0 &&
          i < count &&
          i < this.read(low)[0] &&
          i < this.read(high)[0],
        "Unordered decision"
      );
      ids.push(this.branch(i, low, high));
    }
    return [get(c.forward), get(c.backward)] as const;
  }
}
