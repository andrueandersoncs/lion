import { isDeepStrictEqual as same } from "node:util";
import { check, emit, observe, session, states } from "./model.mjs";

const result = {
  cases: 0,
  exactExtraRules: 0,
  renamedExtraRules: 0,
  exactDifferences: 0,
  renamedMatchDifferences: 0,
  renamedSuccessDifferences: 0,
  renamedFailureDifferences: 0,
  renamedInvalid: 0,
};
const snapshot = (run) =>
  run(["snapshot"]).filter((f) => f[0] === "rule" && f[1][0] === "via");
let example;
for (const w of states) {
  const single = session("single", w),
    dup = session("duplicate", w),
    renamed = session("single", w);
  renamed(["rule", ["via", "?x", "?z"], ["link", "?x", "?z"]]);
  const base = observe(single),
    exact = observe(dup),
    other = observe(renamed);
  const written = snapshot(single);
  result.cases++;
  result.exactExtraRules += snapshot(dup).length - written.length;
  result.renamedExtraRules += snapshot(renamed).length - written.length;
  if (!same(base, exact)) {
    result.exactDifferences++;
  }
  if (
    !(
      same(base.matches, other.matches) &&
      same(base.rows, other.rows) &&
      same(base.values, other.values)
    )
  ) {
    result.renamedMatchDifferences++;
  }
  if (!same(base.positive, other.positive)) {
    result.renamedSuccessDifferences++;
  }
  if (!(base.truth || same(base.full, other.full))) {
    result.renamedFailureDifferences++;
  }
  if (!renamed(check(base.certificate, base.truth))) {
    result.renamedInvalid++;
  }
  if (w === 0) {
    example = {
      written,
      duplicate: snapshot(dup),
      renamed: snapshot(renamed),
      before: base.full,
      after: other.full,
    };
  }
}
emit(result);
emit(example);
