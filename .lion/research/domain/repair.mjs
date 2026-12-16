// Change only authored GF.SIGNS input, in memory. In addition to each
// declared sort require permission from the original split. Its expression
// is nonempty, so no recursive call can have an absent original map.
import invariant from "node:assert/strict";
import { charge } from "../signs/cost.mjs";

const path = "packages/core/src/logic/certificate.ts";
const parameter = "root?: ReadonlyMap<string, Sort>";
const change = [
  [
    "const parseCertSorts = (\n  raw: unknown",
    `const parseCertSorts = (\n  raw: unknown, ${parameter}`,
  ],
  [
    "map.set(name, sort);",
    `map.set(name, root && root.get(name) !== "integer" ? "real" : sort);`,
  ],
  [
    "export const checks = (certificate: Certificate): boolean => {",
    `export const checks = (certificate: Certificate): boolean => linearProof(certificate);

const linearProof = (certificate: Certificate, ${parameter}): boolean => {`,
  ],
  [
    "parseCertSorts(certificate.sorts)",
    "parseCertSorts(certificate.sorts, root)",
  ],
  [
    "checkSplitCertificate = (rec: Record<string, unknown>)",
    `checkSplitCertificate = (rec: Record<string, unknown>, ${parameter})`,
  ],
  ["parseCertSorts(rec.sorts)", "parseCertSorts(rec.sorts, root)"],
  ["checksProof(rec.low)", "nodeProof(rec.low, root ?? sorts)"],
  ["checksProof(rec.high)", "nodeProof(rec.high, root ?? sorts)"],
  [
    "export const checksProof = (cert: unknown): boolean => {",
    `export const checksProof = (cert: unknown): boolean => nodeProof(cert);

const nodeProof = (cert: unknown, ${parameter}): boolean => {`,
  ],
  [
    "checkSplitCertificate(cert), checks(cert as unknown as Certificate)",
    "checkSplitCertificate(cert, root), linearProof(cert as unknown as Certificate, root)",
  ],
];
export function repair(data) {
  const { base, pack, cost } = data;
  const prior = pack.input[path];
  let text = prior;
  for (const [old, fresh] of change) {
    invariant.equal(text.split(old).length, 2, old);
    text = text.replace(old, () => fresh);
  }
  const money = (t) => charge({ [path]: t }, base);
  const a = money(prior),
    b = money(text);
  const combine = (f) =>
    Object.fromEntries(Object.keys(a).map((k) => [k, f(k)]));
  const delta = combine((k) => b[k] - a[k]);
  const after = combine((k) => cost.after[k] + delta[k]);
  const input = { ...pack.input, [path]: text };
  return {
    data: { ...data, pack: { ...pack, input } },
    price: {
      before: cost.after,
      delta,
      after,
      reference: cost.prior.reference,
    },
    path,
  };
}
