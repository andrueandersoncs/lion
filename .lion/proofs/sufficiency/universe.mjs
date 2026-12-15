// Expected IDs independently of the rows delivered by the example adapters.
const range = (n) => Array.from({ length: n }, (_, i) => i);
const product = (...columns) =>
  columns.reduce(
    (rows, column) => rows.flatMap((row) => column.map((x) => [...row, x])),
    [[]]
  );
const graphs = range(32).map((i) => i.toString(2).padStart(5, "0"));
const grants = ["alice", "bob", "carol", "dan"].reduce(
  (xs, s) => xs.concat(xs.map((a) => [...a, s])),
  [[]]
);
export const expectedIds = {
  permissions: [
    "sequence/15/1",
    "sequence/14/8",
    ...range(16).map((mask) => `untouched/${mask}/0`),
    ...product(["toggle", "restored"], range(16), [1, 2, 4, 8]).map((x) =>
      x.join("/")
    ),
  ],
  grants: grants.slice(1).map((xs) => xs.join("+")),
  holes: product(["empty", "a", "b", "ab"], ["a", "b", "ab"]).map((x) =>
    x.join("/")
  ),
  dependencies: graphs,
  expanded: [...graphs, ...graphs.map((id) => `${id}+edge`)],
  shipments: product(
    ["all", "na", "eu"],
    ["25", "26", "10+15", "12+13", "10+16"],
    [50, 51]
  ).map((x) => x.join("/")),
  wal: [
    ...product([0, 1], range(4), range(4))
      .filter(([, c, p]) => c + p <= 3)
      .map((xs) => `wal:${xs.join(":")}`),
    "wal:1:4:0",
  ],
};
