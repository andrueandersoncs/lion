import { valid } from "./check.mjs";
import { plan } from "./solve.mjs";

if (![3, 4].includes(process.argv.length)) {
  throw new Error("Pass a game and optionally a certificate as JSON");
}
const [game, result] = process.argv.slice(2).map((x) => JSON.parse(x));
console.log(
  JSON.stringify(process.argv.length === 3 ? plan(game) : valid(game, result))
);
