import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  [".more s => next s depth rs", ".more _ => next prior depth rs"],
  ["next s depth rs", "next s 0 rs"],
  ["owner (.force effect) 0 rs", "owner (.force effect) depth rs"],
  ["(.extra i task entry) entry rs", "(.extra i task entry) depth rs"],
  ["ask next i prior (some task)", "ask next i prior owner"],
  ["direct ns (i+1)", "direct ns i"],
  ["caller (rules.finish i s d) d", "caller (rules.finish i s d) 0"],
  ["⟨i,s,ns,none,d⟩", "⟨i+1,s,ns,none,d⟩"],
  ["⟨i,s,ns,none,d⟩", "⟨i,s,n :: ns,none,d⟩"],
  ["⟨i,s,ns,none,d⟩", "⟨i,s,ns,none,0⟩"],
  ["load rules f.suffix (f.atIndex+1) s", "load rules f.suffix f.atIndex s"],
  [
    ".more s => load rules f.suffix (f.atIndex+1) s",
    ".more _ => load rules f.suffix (f.atIndex+1) f.prior",
  ],
  ["| .finish x => .returned x f.depth", "| .finish x => .returned x 0"],
  [
    "{f with owner := some t, depth := d}",
    "{f with owner := none, depth := d}",
  ],
  ["{f with owner := some t, depth := d}", "{f with owner := some t}"],
  [
    "rules.use f.atIndex f.prior f.owner v f.depth",
    "rules.use f.atIndex f.prior none v f.depth",
  ],
  [
    "| .pending t => .waiting (.force t) {f with depth := 0}",
    "| .pending t => .waiting (.force t) f",
  ],
  [
    "| .pending t => .waiting (.force t) {f with depth := 0}",
    "| .pending t => .waiting (.force t) {f with depth := 0, atIndex := f.atIndex+1}",
  ],
  [
    "(.force t) {f with depth := 0}\n  | .fault e => .failed e",
    "(.force t) {f with depth := 0}\n  | .fault _ => .blocked",
  ],
  [
    "| .blocked => [.blocked]\n  | .waiting q f",
    "| .blocked => []\n  | .waiting q f",
  ],
  [
    "Event.use f.atIndex f.prior f.owner v f.depth",
    "Event.use f.atIndex f.prior f.owner v 0",
  ],
  ["caller x d input", "caller x d []"],
  ["| [] => [.ask q]\n    | r :: rs", "| [] => []\n    | r :: rs"],
  [
    "| r :: rs => .ask q :: .receive r ::",
    "| r :: rs => .receive r :: .ask q ::",
  ],
  ["if v = 0 then .request true 0", "if v = 0 then .request true 7"],
  ["if v = 1 then .finish none", "if v = 1 then .request true 0"],
  [
    "direct casesOf stop [10,20] 0 [] 0 rs",
    "direct casesOf stop [20] 1 [] 0 rs",
  ],
];

export function proof() {
  const dir = mkdtempSync(join(tmpdir(), "lion-resume-"));
  const env = { ...process.env, LEAN_PATH: dir };
  const compile = (input) =>
    spawnSync("lean", ["-j1", "--stdin"], { env, input, encoding: "utf8" });
  const pass = (input) => {
    const result = compile(input);
    invariant.equal(result.status, 0, result.stdout.slice(-600));
    return result.stdout;
  };
  try {
    const file = ".lion/proofs/resume/Resume.lean";
    const code = readFileSync(file, "utf8");
    const results = execFileSync("lean", ["-j1", file], {
      env,
      encoding: "utf8",
    });
    const proof = Array.from(
      code.matchAll(/^#print axioms (.+)$/gm),
      ([, id]) => `'Lion.Resume.${id}' does not depend on any axioms`
    );
    invariant.equal(new Set(proof).size, 16);
    invariant.deepEqual(results.trim().split("\n"), proof);
    let rejected = 0;
    const signatures = new Map();
    for (const [from, to] of faults) {
      invariant.equal(code.split(from).length, 2, from);
      const end = code.indexOf("\n\n", code.indexOf(from) + from.length);
      invariant.ok(end > 0, from);
      const prefix = code.slice(0, end);
      const def = Array.from(
        code.slice(0, code.indexOf(from) + from.length).matchAll(/^def (\w+)/gm)
      ).at(-1)[1];
      const typed = `${prefix}\n#check @${def}\n`;
      if (!signatures.has(typed)) {
        signatures.set(typed, pass(typed));
      }
      invariant.equal(
        pass(typed.replace(from, to)),
        signatures.get(typed),
        from
      );
      const fail = compile(code.replace(from, to));
      invariant.equal(fail.status, 1, from);
      invariant.match(
        fail.stdout,
        /error: .*type mismatch|error: .*failed|error: .*unsolved goals|error: .*could not unify/i,
        `${from} ${fail.stdout.slice(0, 180)}`
      );
      invariant.doesNotMatch(
        fail.stdout,
        /unknown identifier|unexpected token|unknown constant|termination proof|maximum recursion depth|timeout/i,
        from
      );
      rejected++;
    }
    invariant.equal(pass(code), results);
    invariant.equal(rejected, 27);
    return { proof, rejected };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  console.log(JSON.stringify(proof()));
}
