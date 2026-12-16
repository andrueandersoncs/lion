import { evalLion } from "./packages/core/dist/index.mjs";

console.log(JSON.stringify(await evalLion(JSON.parse(process.argv[2]))));
