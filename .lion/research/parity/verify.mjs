// Replay from the repository root with Lean 4.21.0 on PATH. --write refreshes
// only the receipt of an OPEN assessment. Historical trials are immutable.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { evalLion, evalLionSync } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";
import { cleanGitEnv } from "../../../packages/metrics/src/git-env.ts";
import { checkKeys } from "../evolution/keys.mjs";
import { checkClaims } from "../preference/claims.mjs";
import { coverage as seedCoverage } from "../seed/coverage.mjs";
import { coverage } from "./coverage.mjs";
import { ops } from "./demand/generate.mjs";
import { index as reading } from "./reading.mjs";

const dir = ".lion/research/parity";
const proofs = ".lion/proofs/parity";
const revision = "377bac0c42ec2cbccbf5e6eecebe6adaeceb6390";
const project = "factory/project.json";
const read = (file) => readFileSync(file, "utf8");
const sha = (data) => createHash("sha256").update(data).digest("hex");
const digest = (file) => sha(readFileSync(file));
const ordered = (obj) =>
  Object.fromEntries(
    Object.keys(obj)
      .sort()
      .map((k) => [k, obj[k]])
  );
const json = (obj) =>
  JSON.stringify(obj, (_, x) =>
    x && typeof x === "object" && !Array.isArray(x) ? ordered(x) : x
  );
const env = { ...cleanGitEnv(), GIT_NO_REPLACE_OBJECTS: "1" };
const exec = (cmd, ...args) =>
  execFileSync(cmd, args, { encoding: "utf8", env }).trim();
const log = `${proofs}/evidence.log`;
const transcript = `${proofs}/transcript.jsonl`;
const certificate = `${proofs}/evidence.lion.json`;
const receipts = new Set([log, transcript, certificate]);
checkClaims(JSON.parse(read(project)));

function inputs() {
  const roots = [
    "packages",
    "specs",
    "clients",
    "api_spec",
    "package.json",
    "bun.lock",
    "vitest.shared.ts",
    ".lion/kernel-audit",
  ];
  invariant.equal(
    exec(
      "git",
      "diff",
      "--no-ext-diff",
      "--name-only",
      revision,
      "--",
      ...roots
    ),
    ""
  );
  invariant.equal(
    exec("git", "ls-files", "--others", "--exclude-standard", "--", ...roots),
    ""
  );
  const files = [
    ".lion/proofs/unified/Core.lean",
    project,
    "bun.lock",
    ".lion/research/greenfield/coverage.json",
  ];
  for (const root of [
    dir,
    proofs,
    ".lion/research/atlas-parity",
    ".lion/research/mode",
    ".lion/proofs/mode",
    ".lion/research/unit",
    ".lion/research/consumer",
    ".lion/research/exit",
    ".lion/research/lift",
    ".lion/research/requests",
    ".lion/proofs/requests",
    ".lion/research/changes",
    ".lion/proofs/changes",
    ".lion/research/implicit",
    ".lion/proofs/implicit",
    ".lion/research/bind",
    ".lion/proofs/bind",
    ".lion/research/cycle",
    ".lion/proofs/cycle",
    ".lion/research/walk",
    ".lion/proofs/walk",
    ".lion/research/authority",
    ".lion/proofs/authority",
    ".lion/research/match",
    ".lion/proofs/match",
    ".lion/research/sharing",
    ".lion/proofs/sharing",
    ".lion/research/edit",
    ".lion/research/dual",
    ".lion/research/first",
    ".lion/proofs/first",
    ".lion/research/flow",
    ".lion/research/arguments",
    ".lion/research/signed",
    ".lion/proofs/signed",
    ".lion/research/strategy",
    ".lion/proofs/strategy",
    ".lion/research/family",
    ".lion/proofs/family",
    ".lion/research/residual",
    ".lion/proofs/residual",
    ".lion/research/direction",
    ".lion/proofs/direction",
    ".lion/research/seed",
    ".lion/proofs/seed",
    ".lion/research/drain",
    ".lion/proofs/drain",
    ".lion/research/term",
    ".lion/proofs/term",
    ".lion/research/cell",
    ".lion/proofs/cell",
    ".lion/research/forest",
    ".lion/proofs/forest",
    ".lion/research/trace",
    ".lion/proofs/trace",
    ".lion/research/forced",
    ".lion/proofs/forced",
    ".lion/research/rival",
    ".lion/proofs/rival",
    ".lion/research/judgment",
    ".lion/proofs/judgment",
    ".lion/research/nesting",
    ".lion/proofs/nesting",
    ".lion/research/rank",
    ".lion/proofs/rank",
    ".lion/research/balance",
    ".lion/proofs/balance",
    ".lion/research/replies",
    ".lion/proofs/replies",
    ".lion/research/bounds",
    ".lion/proofs/bounds",
    ".lion/research/disclosure",
    ".lion/proofs/disclosure",
    ".lion/research/witness",
    ".lion/proofs/witness",
    ".lion/research/conflict",
    ".lion/proofs/conflict",
    ".lion/research/optima",
    ".lion/proofs/optima",
    ".lion/research/supports",
    ".lion/proofs/supports",
    ".lion/research/choices",
    ".lion/proofs/choices",
    ".lion/research/languages",
    ".lion/proofs/languages",
    ".lion/research/ports",
    ".lion/proofs/ports",
    ".lion/research/focus",
    ".lion/proofs/focus",
    ".lion/research/grouping",
    ".lion/proofs/grouping",
    ".lion/research/preference",
    ".lion/proofs/preference",
    ".lion/research/breadth",
    ".lion/proofs/breadth",
    ".lion/research/intervals",
    ".lion/proofs/intervals",
    ".lion/research/evolution",
    ".lion/proofs/evolution",
    ".lion/research/executed",
    ".lion/proofs/executed",
    ".lion/research/orbits",
    ".lion/proofs/orbits",
    ".lion/research/transfer",
    ".lion/proofs/transfer",
    ".lion/research/commit",
    ".lion/proofs/commit",
    ".lion/research/absence",
    ".lion/proofs/absence",
    ".lion/research/wiring",
    ".lion/proofs/wiring",
    ".lion/research/resume",
    ".lion/proofs/resume",
    ".lion/research/reopen",
    ".lion/proofs/reopen",
    ".lion/research/footprint",
    ".lion/proofs/footprint",
    ".lion/research/retry",
    ".lion/proofs/retry",
    ".lion/research/cuts",
    ".lion/proofs/cuts",
    ".lion/research/signs",
    ".lion/proofs/signs",
    ".lion/research/domain",
    ".lion/proofs/domain",
    ".lion/research/maxima",
    ".lion/proofs/maxima",
    ".lion/research/dialogue",
    ".lion/proofs/dialogue",
    ".lion/proofs/arguments",
    ".lion/proofs/flow",
    ".lion/proofs/dual",
    ".lion/research/branch",
    ".lion/proofs/branch",
    ".lion/research/presence",
    ".lion/proofs/presence",
    ".lion/research/delta",
    ".lion/proofs/delta",
  ]) {
    for (const entry of readdirSync(root, {
      recursive: true,
      withFileTypes: true,
    })) {
      const path = `${entry.parentPath}/${entry.name}`;
      if (entry.isFile() && !receipts.has(path)) {
        files.push(path);
      }
    }
  }
  return Object.fromEntries(files.sort().map((path) => [path, digest(path)]));
}

const initial = inputs();
const logs = [];
// Preserve the entire reviewed result, including theorem names, axiom lists,
// nested controls, file identities, tool versions, and both observer traces.
// --write never replaces these checks. Cross-check the measurements below.
const reviewed = {
  "../maxima/verify":
    "cdbd1592b68dd7961f4f375a12fd3fb9fcc3c6e3a58b93f3bb8dce088f5cacaf",
  "../dialogue/verify":
    "4a1d31cfbb60121ffaf2ceb0298c8264021b488e3cbc6518a81f90f47505b8bc",
  "../signs/verify":
    "2a42d3e3123c6029d5931296241b1e9ecde8eb6ab7b31e713c58ab2bcad0c8cf",
  "../domain/verify":
    "4ef78f821750360caa8d2cd9fb4ff7d36fb8bc03c157ebe375ff71ba08c84c0b",
  "../retry/verify":
    "bd3303f99cdcac84aca1b77b07d611daa4040c9a36d994fbc29c3320e839b04c",
  "../cuts/verify":
    "ec14ad39df0c4a1357042f1b523c9df20a3bdd8f77440011c5ca58f9562a6be1",
  "../reopen/verify":
    "188c09560fcac7b7a7e62d7bd7ce90d417abcf644dbbface5cd4405aaf4011ae",
  "../footprint/verify":
    "eda62c8c14bbeea39cff8c72c0bfaa7bc4f9093c63bbb48f93fe7c41b6f3cf3d",
  "../resume/verify":
    "26c58f17931c15e1354c3f83860b6aaaeeeb5a250c105c69892bc2372e9fd899",
  "../wiring/verify":
    "82b24178df1183d1e9b0c07b5be01cf57ad4770bc57adc0b155260ea86945f9b",
  "../absence/verify":
    "6ff2a6e6f66db18c8d1f15848c2c948364678f87f2b4e27a8b44410ab4f295bd",
  "../commit/verify":
    "8a9ef65c340f0c40fd4a4f4488dce31f352bdc82be43e1d16a6c7618fe3c046c",
  "../transfer/verify":
    "1b444124575744ee97ad0f5ad8c4f1393d3ab7d0f464c376d2c7d12d04643149",
  "../orbits/verify":
    "87142fb3b74bd263b04cd5cd89ba3a99eb6e3bf95046ec0aa23054257c8f8274",
  "../executed/verify":
    "fa21881c31af3a45f528f67a3d376c90adb4ae79b606b5ede00e974824f17ff1",
  "../evolution/verify":
    "8c42c5f4abff61d08b41bfca870056d0b9399417a49d320ffa0a9cb85bfb2247",
  "../intervals/verify":
    "ea38a45e5e5a4c95e830102f2449e36727dc1694311e31182452efde4bb4b6d6",
  "../breadth/verify":
    "0ccc58e80f030da2b2185f258825a43959dcfcb1185bf0fd57b2d1e10f93dcb4",
  "../preference/verify":
    "6714df5f87643e55cc557d4f4e99c75b44b51b31d786a04e7cb6d72a76cd8a16",
  "../grouping/verify":
    "07c7069a7803d7a25c9a7d601273f0c4f49b18f713051c1ee734e5eee9190980",
  "../focus/verify":
    "914c0a3bea52009327c0f9202e954b9ab8ddaccfab36fa210760c2061493f8f1",
  "../ports/verify":
    "0a2326ceefc84f9f2ceffb8137fd7516ac5b2e79364edfbc0b1b1694c7ac2377",
  "../languages/verify":
    "0f50e8ddf911cf17461ccb345b804828145a3c7d7af015bfbf0d6402c07a0321",
  "../choices/verify":
    "0f38ea2cad7f8c30ac875a1bb5dec8e502a5aa502a3cd2ef970c04f901ead39d",
  "../supports/verify":
    "df585bcd7debe7042267fd483d943af0ad23ed1de93789267b04ff9df17102ee",
  "../optima/verify":
    "81eee89261e5ed2c309b35b97432ca445c93eb3b7a1c841c6d8ddd0537de5c4e",
  "../conflict/verify":
    "d42a1f8b2cd6da1307809c820270a6a5eaee68874b2228768b59b26accff47d6",
  "../witness/verify":
    "848d9ad81a673624de578dea71cbbbc5d680de50b6de4f6e41003d34d70eae5e",
  "../disclosure/verify":
    "7e7f8d88fc9d4bee10f2e8785571ca55a678c488cadc02df3c63048899c90098",
  "../bounds/verify":
    "dbbb060f0750635127e49bac988ea1752a0e5c51dcb50ac6c74b1d131e40e39b",
  "../replies/verify":
    "e42ec4896ac592b47bcf5b0d5b51e8c3df54c41e02f6b8e9fb8f41aceceec975",
  "../balance/verify":
    "8bf6f6927c214af3ae37bedc41ce1fd6262563eee250b249d68c88a094d8677a",
  "../rank/verify":
    "9f76a9c85cb9d325f6703d12fe77d44e59bdd6ae0f2f8a410e5f97c32f02324f",
  "../nesting/verify":
    "2a6ddd0a4e021f07672000668db2fef4605be761687705b095095cb3aaa9c41f",
  "../judgment/verify":
    "3c1388f7d59f60eb3f8a34e11bf6c257562d71ebeda62250366afba6a0b8181d",
  "../rival/verify":
    "076ffc7e5d023eef1184505edcce899a3acf4ab31ebf1dd24369b812a7f2dd06",
  "../trace/verify":
    "13afec2bf5cb27dec061296a3e504c385f295627bcba629dda2af65358db2663",
  "../forest/verify":
    "9b184588235d10a003a133b503f2fc9019a0053c0c9b96ef6423fecac9cfc46a",
  "../cell/verify":
    "a47c5f7186c11c09cbf42a3633adc077ffd5808eee0440093aae27c84046789d",
  "../term/verify":
    "189a90f821fe5b83d61e48b2e439c4f6f7434ee3a8a272388b61ce9dc3e7dfcd",
  "../drain/verify":
    "9859836ca05d577d9e7b9a54b1bce3e8216b0ac14a79b318046ad2ce5f7a53d3",
  "../seed/verify":
    "fbd33360f30feb13b8a38196a437fc8397e163caec9551261d7c12507b58bc48",
  "../direction/verify":
    "2147d5ae854db58bb938fe6e89529ab7acce095b244077d4e1c712fbd940c77d",
  "../residual/verify":
    "069024f14acc40277f5e8556ab62d0330ebd06e63dacec1d52588e9ba23a7edf",
  "../family/verify":
    "2d24b259c53a5dae4617274bb746341a307c517ed424506f4ebf3a1dbbc8858b",
  "../signed/verify":
    "f79373fbd43965fe567552937773a5d41b63aa208aa636dfd0e1419d10f596cb",
  "../signed/exhibit":
    "f733d14c756e7a8b5229f7778854a31af51dd91669864a80369a9fe9c6508dd7",
  "../strategy/verify":
    "f112ec5ff6d6d820bda888e362efa1a751f3c62843b914f2d1c53681c35de034",
  "../arguments/verify":
    "459217a5b4dc5146cf639fab0cd803c27092306b3be53fce3904d54ae1bb1d74",
  "../first/verify":
    "5cc7ff4e4c5246f50153af717ef0739b5550bd8d0fb84f0498b42cdc60073d75",
  "../flow/verify":
    "b306fa26e5e29a7a0b7b8e2260d6c907d9e087b1518d35442f7953a7c57d8e22",
  "../edit/verify":
    "c6106f311900b7c2b13ea96559510d30c1d184ad3d80d58db69c195b949b584a",
  "../dual/verify":
    "087785eb923a207843fb4a6f28c850811194e0758da97f467334557f3e9d248a",
  "../sharing/verify":
    "f9372760fff0522d667ec69b3e05bbb4619b98dc16be89394aa8ec8ef4cd896b",
  "../branch/verify":
    "07e7a380fa79c1c6fbb79a08f68b4aa459a9000d9f0b111c53a911562847172d",
  "../match/verify":
    "81a6d9c6e8b4808289e176f735d119277de5a0715a0e222205779e4516fa0ec7",
  "../authority/verify":
    "33bc60476a6944cfaf55cf8da27aa9602a1397347a4cc9b831db744c9ff5017e",
  "../cycle/verify":
    "847b6f4d85f5bcb2f6d6165ad432b1cad02b37dbf8e521e91a646ff2f52f86e6",
  "../walk/verify":
    "ede53904fb6c93261112fa89e70aec1d87f727aa3d224169cd22408c7681f529",
  "../bind/verify":
    "63c99f4e7ca5e9947105bd703dce5cb2bfba361df7b0a9756431f43d4a4007a9",
  "../implicit/verify":
    "da8eb5b4238973eba1ebbda1a88c35242703caef84db1cf013a603467688ad11",
  "../changes/verify":
    "f653b0602ea95a1cd2e1954f55041c6ccef6ecbce10584a99679b3b29ceab0ca",
  "../requests/verify":
    "d43513fa8f3288e26040aab9b9c6040bd07544dc0a05448b870332b6604dce67",
  "../lift/coverage":
    "74aa86dfa02f00f70fe4ccefba4b0ab6ef8394c854fb02e926b135df185224b8",
  "../lift/schedule":
    "d1e275576b527baf2565f2ccc63470e2c3759108c55bfaf7ff406536a563bd62",
  "../exit/coverage":
    "b7f96ef468b293c5b70e23ca0c926a19a27e80336c04401b2e84851f8d447e9a",
  "../exit/effects":
    "a52d0bad24a4ef87b0c2b7050121c56284f0979b13367abafc78e21b348207bd",
  "../presence/verify":
    "81e27536645fef1900b0df0a8c8e51d8e98905e470d984e8b3153722fd0cc508",
  "../consumer/screen":
    "bf0431261aa9cd79580673732b5eecfae89f62220c2911fc619da60998a295ea",
  "../consumer/infer/verify":
    "533041b7b35f50deaa6f00aa36254cb169912272705c6a7cb6826058c5b2c50f",
  "../delta/verify":
    "a5fdc21d781d2fe5c0932bedda764004bd6b9fb2cc12e181c64c04b1644f1474",
  "../unit/verify":
    "87eabcd460f95bbcd9913ee3c3f191098600f4f6fe0b8664ecc11f894b28548e",
  "../mode/verify":
    "3b231c33f850d234db47c49f26c028b097ddeb184686d5e0694be995d02f3603",
  "../atlas-parity/check":
    "ab49f71c13f0c182c3df1e764f73bd6fe4731a3ed4d650ddd1f74b2fca335b4a",
  contract: "ac5e43790bba1a193553e2fb5bac05ab1a0220c092d426295c4ca4fa2daa9ba3",
  exact: "3de70b8663bd7fe6e633a647804e1c5d47950cfb85f29cc47aef13471be80001",
  stage: "9b9dc41a3a5d428d1fbbf07a7f0bc00ad8a24f998ee1acf88544d50c49ebf42a",
  closure: "54a80f172dca76bb0f4e595cbb44f1688c22eb02e118473e8b469fda97378b1b",
  reach: "06209adb48d9beeb22160e362974ad2db45c5e70c297c53d6a125075ec099afc",
  cost: "67076d953f50cbe9b3032a02ff6d6ad96867085a6ae0a9309d08f7bcd158d3eb",
  "cost --demand":
    "0e519e0e76bee0902ba9f170c6f245263ea36208532fc8f252e8973c03780ef4",
  "demand/reflect":
    "6efb7c1eb830ac7e2d7634400fe082340e5c309fa8fd4d21b715d5f60878e687",
  partial: "b8590abc337f00fd249eb4907dc2f73c98cb16ba5fa6cf7e47417bf1623e9d66",
  clause: "32b5d91a97ae738d9a5473868c8241704a2d9b4791df219c5bc716ba9a370c98",
};
// Start every independent replay once, in its own process. Verification
// consumes each checked result once in the original transcript order.
const pending = Object.keys(reviewed);
const replayResults = new Map();
async function replayNext() {
  while (pending.length) {
    const key = pending.shift();
    const [file, ...args] = key.split(" ");
    const child = Bun.spawn([process.execPath, `${dir}/${file}.mjs`, ...args], {
      env,
      stdout: "pipe",
      stderr: "inherit",
    });
    const output = await new Response(child.stdout).text();
    invariant.equal(await child.exited, 0, key);
    const result = JSON.parse(output);
    invariant.equal(sha(json(result)), reviewed[key], key);
    invariant.ok(!replayResults.has(key), key);
    replayResults.set(key, result);
  }
}
const replays = await Promise.allSettled(Array.from({ length: 5 }, replayNext));
for (const outcome of replays) {
  if (outcome.status === "rejected") {
    throw outcome.reason;
  }
}
invariant.equal(replayResults.size, Object.keys(reviewed).length);
function run(file, ...args) {
  const key = [file, ...args].join(" ");
  const path = `${dir}/${file}.mjs`;
  const result = replayResults.get(key);
  invariant.ok(replayResults.delete(key), key);
  invariant.equal(sha(json(result)), reviewed[key], key);
  logs.push({ command: ["bun", path, ...args].join(" "), exit: 0, result });
  return result;
}

function archive(file, expected) {
  const path = `${proofs}/${file}`;
  invariant.equal(digest(path), expected, path);
  return read(path);
}
const pinned = JSON.parse(
  archive(
    "builds.json",
    "380a58a108ae5213c0eae589cbe84cf52c218cd8adbbc12ed20e6e1fcefde158"
  )
);
invariant.equal(pinned.revision, revision);
invariant.equal(pinned.present.bytes - pinned.absent.bytes, 10);
function trials(file, expected) {
  const rows = archive(file, expected)
    .trim()
    .split("\n")
    .map((s) => JSON.parse(s));
  invariant.equal(rows.length, 8);
  for (const [i, row] of rows.entries()) {
    invariant.equal(row.input, pinned.input.sha256);
    invariant.equal(row.control, i < 4);
    invariant.equal(row.round, i % 4);
    invariant.ok(row.changes.length <= 1);
    for (const change of row.changes) {
      invariant.equal(change.name, "dist/errors/index.d.mts");
      invariant.deepEqual([change.old, change.new].sort(), [234, 244]);
    }
  }
  const matches = (control) =>
    rows.filter((r) => r.control === control && !r.changes.length).length;
  invariant.equal(matches(true), matches(false));
  logs.push({ archive: file, rows });
  return {
    matches: matches(false),
    differences: 4 - matches(false),
    sameInputs: rows.every((r) => r.input === pinned.input.sha256),
  };
}
const defaults = trials(
  "default.jsonl",
  "41cdbfd19ed7d144e6f2e6be8f054ece261da7b8ddf82ab98648dcbd92eaba35"
);
const serial = trials(
  "serial.jsonl",
  "cf25f61f02f577ed95d6acccff107220db959be058c2e239f3978d60d4b60682"
);
const exact = run("exact");
const stage = run("stage");
const closure = run("closure");
const reach = run("reach");
const cost = run("cost");
const demand = run("cost", "--demand");
const reflected = run("demand/reflect");
const partial = run("partial");
const clause = run("clause");
const atlas = run("../atlas-parity/check");
const mode = run("../mode/verify");
const unit = run("../unit/verify");
const consumer = run("../consumer/screen");
const infer = run("../consumer/infer/verify");
const presence = run("../presence/verify");
const recursive = run("../cycle/verify");
const sharing = run("../sharing/verify"),
  branch = run("../branch/verify");
const sc = sharing.score.counts,
  bc = branch.score.counts;
invariant.equal(sc.before, bc.before);
invariant.equal(branch.metrics.extra, sc.after - bc.after >= 3000);
invariant.equal(sc.after, 25_880);
invariant.equal(sharing.ceiling.maximum, 7208);
invariant.equal(branch.checked.after + bc.charge, bc.after);
invariant.equal(branch.checked.guards.converted, bc.when);
invariant.equal(branch.checked.hiddenSites, bc.residual);
invariant.equal(branch.metrics.quarter, 4 * bc.after <= 3 * bc.before);
const edits = run("../edit/verify");
const dual = run("../dual/verify");
const first = run("../first/verify");
const flow = run("../flow/verify");
const wiring = run("../arguments/verify");
const signs = run("../signed/verify");
const exhibit = run("../signed/exhibit");
const plans = run("../strategy/verify");
const lifted = run("../family/verify");
const orderedMachine = run("../residual/verify");
const bindingMode = run("../direction/verify");
const seeded = run("../seed/verify");
const drained = run("../drain/verify");
const terms = run("../term/verify");
const memory = run("../cell/verify");
const forest = run("../forest/verify");
const trace = run("../trace/verify");
const rival = run("../rival/verify");
const judgment = run("../judgment/verify");
const nesting = run("../nesting/verify");
const ranks = run("../rank/verify");
const balance = run("../balance/verify");
const replies = run("../replies/verify");
const bounds = run("../bounds/verify");
const disclosure = run("../disclosure/verify");
const witness = run("../witness/verify");
const conflict = run("../conflict/verify");
const optima = run("../optima/verify");
const supports = run("../supports/verify");
const choices = run("../choices/verify");
const languages = run("../languages/verify");
const ports = run("../ports/verify");
const focus = run("../focus/verify");
const grouping = run("../grouping/verify");
const preference = run("../preference/verify");
const breadth = run("../breadth/verify");
const intervals = run("../intervals/verify");
const evolution = run("../evolution/verify");
const executed = run("../executed/verify");
const orbits = run("../orbits/verify");
const transfer = run("../transfer/verify");
const committed = run("../commit/verify");
const absence = run("../absence/verify");
const columns = run("../wiring/verify");
const resumed = run("../resume/verify");
const reopened = run("../reopen/verify");
const footprint = run("../footprint/verify");
const retry = run("../retry/verify");
const cuts = run("../cuts/verify");
const arithmetic = run("../signs/verify");
const licenses = run("../domain/verify");
const maxima = run("../maxima/verify");
const dialogue = run("../dialogue/verify");
invariant.deepEqual(dialogue.built.report, seeded.boot.report);
invariant.deepEqual(dialogue.built.compiler, arithmetic.build.compiler);
invariant.deepEqual(dialogue.built.built, arithmetic.build.built);
invariant.deepEqual(dialogue.cost.original.after, arithmetic.cost.prior.after);
invariant.deepEqual(
  dialogue.cost.original.reference,
  arithmetic.cost.prior.reference
);
invariant.equal(
  maxima.count.necessary + maxima.count.forced,
  8 * maxima.count.stable
);
for (const k of ["nodes", "bytes", "sites", "conservative"]) {
  invariant.equal(
    dialogue.cost.full[k],
    dialogue.cost.original.after[k] +
      dialogue.cost.engine[k] +
      dialogue.cost.overhead[k]
  );
  if (k !== "conservative") {
    invariant.equal(maxima.cost.base[k], dialogue.cost.original.reference[k]);
    invariant.equal(
      maxima.cost.allIn[k],
      maxima.cost.base[k] + maxima.cost.engine[k] + maxima.cost.bridge[k]
    );
  }
}
invariant.deepEqual(arithmetic.build.report, seeded.boot.report);
invariant.deepEqual(arithmetic.build.checked, licenses.build.checked);
invariant.deepEqual(arithmetic.build.compiler, licenses.build.compiler);
invariant.deepEqual(arithmetic.cost.after, licenses.build.price.before);
invariant.deepEqual(
  arithmetic.cost.prior.reference,
  licenses.build.price.reference
);
invariant.deepEqual(licenses.build.changed, [
  "signs",
  "innerSplit",
  "grandchild",
  "omittedRoot",
]);
invariant.equal(arithmetic.build.built.split.observed.mismatch, true);
invariant.equal(arithmetic.metrics.controls, false);
invariant.equal(licenses.metrics.parity, false);
for (const k of ["bytes", "sites", "nodes", "conservative"]) {
  invariant.equal(
    arithmetic.cost.after[k],
    arithmetic.cost.prior.after[k] + arithmetic.cost.delta[k]
  );
  invariant.equal(
    licenses.build.price.after[k],
    arithmetic.cost.after[k] + licenses.build.price.delta[k]
  );
}
invariant.deepEqual(retry.receipt.inputs.pin, resumed.inputs.pin);
invariant.deepEqual(retry.receipt.suite, resumed.suite);
invariant.deepEqual(retry.limits.candidate, resumed.limits.native);
invariant.equal(retry.pkg.baseline.sites, footprint.test.price.baseline.sites);
invariant.equal(retry.pkg.baseline.nodes, cuts.cost.base.nodes);
invariant.equal(retry.pkg.baseline.bytes, cuts.cost.base.bytes);
invariant.equal(retry.pkg.baseline.sites, cuts.cost.base.sites);
invariant.equal(retry.law.traces.checks, retry.law.traces.trials * 4);
invariant.deepEqual(
  [
    retry.user.host.before.published.result,
    retry.user.host.after.published.result,
  ],
  [false, true]
);
invariant.equal(retry.metrics.host, false);
invariant.equal(
  cuts.boundary.positions,
  cuts.boundary.found + cuts.boundary.missed
);
invariant.equal(cuts.calls, cuts.boundary.positions * 5);
invariant.equal(cuts.peak, 5);
invariant.equal(
  cuts.plans.answers,
  cuts.native.cases.reduce((n, c) => n + c.all.length, 0)
);
invariant.equal(
  cuts.ground.scores.applications,
  cuts.ground.rejections.history
);
invariant.equal(cuts.metrics.parity, false);
for (const k of ["nodes", "sites", "bytes"]) {
  invariant.equal(
    cuts.cost.all[k],
    cuts.cost.base[k] +
      cuts.cost.core[k] +
      cuts.cost.library[k] +
      cuts.cost.bridge[k]
  );
}
invariant.deepEqual(reopened.cost.retained, absence.cost.scoped);
invariant.deepEqual(reopened.checked.report.all, absence.checked.report.all);
invariant.deepEqual(reopened.checked.report.input, resumed.inputs.pin);
invariant.equal(
  reopened.cost.scoped.sites - reopened.cost.retained.sites,
  reopened.cost.extra
);
invariant.equal(reopened.metrics.smaller, reopened.cost.extra < 0);
invariant.equal(
  reopened.metrics.quarter,
  4 * reopened.cost.scoped.sites <= 3 * reopened.cost.reference.sites
);
invariant.equal(reopened.row.oldTrials, 216);
invariant.equal(reopened.row.old.together + reopened.row.old.control, 36);
invariant.equal(reopened.row.misses, 0);
for (const engine of ["bun", "node"]) {
  invariant.deepEqual(reopened.nested[engine].depth, [42, 42]);
  invariant.deepEqual(
    reopened.nested[engine].probes,
    resumed.protocol[engine][0]
  );
}
invariant.deepEqual(footprint.test.roles.normal.source, resumed.inputs.pin);
invariant.deepEqual(footprint.suite.suite, resumed.suite);
invariant.deepEqual(footprint.test.witnesses.normal, reopened.checks.witnesses);
invariant.equal(footprint.test.revision, revision);
invariant.equal(footprint.data.tables * 8, footprint.data.tried);
invariant.equal(
  footprint.test.price.baseline.sites,
  reopened.cost.reference.sites
);
invariant.notDeepEqual(
  footprint.test.witnesses.marker.ground.after,
  footprint.test.witnesses.normal.ground.after
);
invariant.equal(footprint.metrics.preserved, false);
invariant.deepEqual(footprint.summary.marker, [8, 8, 8, 8, 8, 2]);
invariant.equal(resumed.inputs.revision, revision);
invariant.equal(resumed.inputs.pin.sha256, pinned.input.sha256);
invariant.equal(resumed.cost.original.nodes, 580_803);
invariant.equal(resumed.cost.original.sites, 29_310);
invariant.equal(
  resumed.cost.next.sites,
  resumed.cost.original.sites + resumed.cost.diff.sites
);
invariant.equal(
  resumed.metrics.quarter,
  resumed.cost.next.sites * 4 <= resumed.cost.original.sites * 3
);
invariant.deepEqual(resumed.client, columns.client);
invariant.deepEqual(resumed.limits.native, resumed.limits.candidate);
invariant.equal(resumed.suite.tests, 1144);
for (const engine of ["bun", "node"]) {
  invariant.deepEqual(resumed.nested[engine].failure, ["42", "stack"]);
  invariant.deepEqual(resumed.protocol[engine], [
    [1, 12],
    [1, 10],
  ]);
}
invariant.equal(resumed.metrics.host, false);
invariant.ok(resumed.built.changed > 0);
invariant.deepEqual(columns.bound.scoped, absence.cost.scoped);
invariant.equal(
  columns.bound.target,
  Math.floor((3 * absence.cost.reference.sites) / 4)
);
for (const [metric, region] of [
  ["scope", columns.bound.direct],
  ["broader", columns.bound.broader],
]) {
  invariant.equal(
    region.room,
    columns.bound.target +
      region.upper.conservative -
      absence.cost.scoped.conservative
  );
  invariant.equal(columns.metrics[metric], region.room >= 0);
}
invariant.equal(columns.metrics.fewer, columns.edit < columns.native);
invariant.equal(
  columns.suite.removed,
  columns.suite.positive + columns.suite.negative
);
invariant.deepEqual(
  columns.client.cases.map((x) => [x.ordered.price, x.family.price]),
  columns.expected.map((x) => [x.price, x.price])
);
invariant.equal(columns.client.metrics.priorGap, true);
invariant.deepEqual(absence.checked.report, committed.checked.report);
invariant.deepEqual(absence.checked.execution, committed.checked.execution);
invariant.deepEqual(absence.api, committed.api);
invariant.deepEqual(absence.cost.retained, committed.cost.after);
invariant.deepEqual(absence.cost.reference, committed.cost.reference);
invariant.equal(
  absence.metrics.quarter,
  4 * absence.cost.absent.conservative <= 3 * absence.cost.reference.sites
);
invariant.equal(
  absence.cost.absent.nodes + absence.cost.client.nodes,
  absence.cost.scoped.nodes
);
invariant.equal(
  absence.premise.fewer,
  absence.changes.local < absence.changes.native
);
invariant.deepEqual(committed.checked.report, orderedMachine.checked.report);
invariant.deepEqual(
  committed.checked.execution,
  orderedMachine.checked.execution
);
invariant.deepEqual(committed.api, orderedMachine.api);
invariant.deepEqual(committed.cost.retained, orderedMachine.cost.after);
invariant.deepEqual(committed.cost.reference, orderedMachine.cost.before);
invariant.equal(
  committed.metrics.quarter,
  4 * committed.cost.after.conservative <= 3 * committed.cost.reference.sites
);
invariant.equal(transfer.metrics.inventory, true);
invariant.equal(orbits.result.summary.total, executed.current.summary.exported);
invariant.equal(orbits.metrics.all, true);
invariant.equal(executed.current.summary.theorems, 328);
invariant.equal(executed.metrics.inventory, true);
invariant.equal(evolution.metrics.blind, true);
invariant.deepEqual(evolution.accounting.original, seeded.boot.cost.original);
invariant.deepEqual(evolution.accounting.added, seeded.boot.cost.added);
invariant.deepEqual(intervals.evidence.report, seeded.boot.report);
invariant.equal(intervals.metrics.package, true);
invariant.deepEqual(breadth.evidence.report, seeded.boot.report);
invariant.equal(breadth.metrics.package, true);
invariant.deepEqual(preference.evidence.report, seeded.boot.report);
invariant.equal(preference.metrics.package, true);
invariant.equal(preference.metrics.merge, false);
invariant.equal(preference.metrics.proofGap, true);
invariant.equal(preference.evidence.induction.falseAccepts, 6);
invariant.deepEqual(grouping.evidence.report, seeded.boot.report);
invariant.equal(grouping.metrics.package, true);
invariant.equal(grouping.metrics.quarter, false);
invariant.equal(focus.evidence.simple.provisional, 3);
invariant.equal(
  grouping.evidence.cases.plans,
  focus.evidence.cases.total.plans
);
invariant.equal(
  grouping.evidence.cases.histories,
  focus.evidence.cases.total.histories
);
invariant.deepEqual(focus.evidence.report, seeded.boot.report);
invariant.equal(focus.metrics.package, true);
invariant.equal(focus.metrics.quarter, false);
invariant.equal(ports.counts.games, languages.games.count.games);
invariant.equal(ports.metrics.parity, false);
invariant.equal(ports.metrics.quarter, false);
invariant.equal(languages.games.digest, conflict.games.digest);
invariant.equal(languages.metrics.parity, false);
invariant.equal(languages.metrics.quarter, false);
invariant.deepEqual(choices.run.split.full, { data: 8, policy: 3 });
invariant.equal(choices.metrics.parity, false);
invariant.equal(choices.metrics.simpler, false);
invariant.deepEqual(supports.run.cost.baseline, optima.run.cost.after);
invariant.equal(supports.metrics.parity, true);
invariant.deepEqual(optima.run.cost.baseline, witness.run.cost.after);
invariant.equal(optima.metrics.parity, true);
invariant.deepEqual(conflict.cost.previous, replies.price.validated);
invariant.equal(conflict.games.digest, replies.binary.digest);
invariant.equal(conflict.metrics.parity, false);
invariant.equal(conflict.out.held[0].depth, 3);
invariant.deepEqual(witness.run.parent.cost, bounds.run.cost);
invariant.deepEqual(witness.run.report, bounds.run.report);
invariant.equal(witness.run.observations.order.observed, true);
invariant.equal(witness.run.observations.native.finite.matched, 2176);
invariant.equal(witness.cover.tested, 2688);
invariant.equal(witness.metrics.cheaper, false);
invariant.equal(disclosure.coverage.identities, 1668);
invariant.equal(disclosure.coverage.inputs, disclosure.result.inputDigest);
invariant.equal(disclosure.result.profiles.joint.plan.depth, 5);
invariant.equal(disclosure.result.profiles.linked.plan.depth, 3);
invariant.equal(disclosure.result.total, 195_072);
invariant.equal(disclosure.metrics.whole, false);
invariant.equal(bounds.signed.digest, balance.nativeResults.digest);
invariant.equal(bounds.run.cost.delta.sites, 71);
invariant.equal(bounds.run.cost.delta.nodes, 929);
invariant.deepEqual(bounds.run.report, judgment.run.report);
invariant.deepEqual(bounds.run.api.native, [1346, 814, 1053]);
invariant.deepEqual(bounds.totals.why, [0, 0, 3, 6]);
invariant.deepEqual(replies.baseline, balance.cost.matched);
invariant.equal(replies.binary.digest, balance.cases.digest);
invariant.equal(replies.questions.edits, balance.cases.edits);
invariant.equal(replies.binary.rows, 292_420);
invariant.equal(replies.binary.traces, 70_240);
invariant.equal(replies.price.validated.nodes, 3266);
invariant.equal(replies.price.shared.nodes, 2997);
invariant.deepEqual(balance.cases, ranks.matched);
invariant.equal(balance.nativeResults.digest, ranks.signed.digest);
invariant.equal(balance.raw.accepted, ranks.signed.programs);
invariant.equal(balance.laws.compare.tested, balance.raw.tested);
invariant.deepEqual(balance.cost.matched.previous, ranks.cost.matched.previous);
invariant.deepEqual(balance.cost.clauses.previous, ranks.cost.clauses.previous);
invariant.equal(balance.cost.matched.next.nodes, 3517);
invariant.equal(balance.cost.matched.next.sites, 226);
invariant.equal(ranks.binary.tested, forest.binary.tested);
invariant.equal(ranks.binary.programs, forest.binary.programs);
invariant.equal(ranks.signed.edits, signs.info.tests);
invariant.equal(ranks.signed.seen, signs.info.queries);
invariant.equal(ranks.signed.exact.summaries.artificial, 295);
invariant.equal(ranks.evidence.common.compared, ranks.signed.programs);
invariant.equal(ranks.evidence.check.compare.tested, 789_504);
invariant.equal(ranks.rejected, 101);
invariant.equal(ranks.cost.matched.next.nodes, 3637);
invariant.equal(nesting.study.start, seeded.boot.cost.alone.sites);
invariant.equal(
  nesting.study.target,
  Math.floor((3 * seeded.boot.cost.reference.sites) / 4)
);
invariant.equal(
  nesting.study.spans.all,
  orderedMachine.cost.alternatives[1].plan.free
);
invariant.equal(nesting.tiny.longer.tested, 2 ** 11 - 1);
invariant.ok(
  nesting.study.profiles[1].scopes.expression.unrestricted <
    nesting.study.needed
);
invariant.ok(
  nesting.study.profiles[1].scopes.body.gain >= 1000 * nesting.study.needed
);
invariant.deepEqual(judgment.run.report, seeded.boot.report);
invariant.deepEqual(judgment.run.cost.baseline, seeded.boot.cost.after);
invariant.deepEqual(judgment.run.api, seeded.boot.api);
invariant.deepEqual(
  judgment.run.evidence.first,
  judgment.run.evidence.restored
);
invariant.equal(judgment.run.evidence.lost.kind, "reject");
invariant.equal(judgment.cases.words, (4 ** 7 - 1) / 3);
invariant.equal(judgment.policies.kinds * judgment.policies.tests, 405);
const forced = rival.forced;
invariant.equal(
  sha(json(forced)),
  "0c443cca1b4ba61295a6556553f76f38cd8a388b1105a82046059c538993dc1b"
);
invariant.equal(rival.forced.model.strategy.tested, 8 ** 3);
invariant.equal(rival.forced.model.joint.tested, 2 ** 15);
invariant.equal(rival.finite.tested, 3 ** 7);
invariant.equal(
  rival.simple,
  forced.bound.broadUpper -
    rival.added.status.accepted -
    rival.extraction.accepted
);
invariant.equal(rival.full, rival.simple - rival.additional.accepted);
invariant.equal(rival.extraction.seed.digest, rival.extraction.digest);
invariant.equal(rival.aligned.status.unknown + rival.extraction.unknown, 0);
invariant.deepEqual(rival.actual.observations[3].native, [-1, 0]);
invariant.deepEqual(rival.actual.observations[3].rival, [0, -1]);
invariant.equal(trace.cases.tested, 3 ** 5 * 4 * 6);
invariant.equal(trace.cases.completions + trace.cases.cut, trace.cases.tested);
invariant.deepEqual(trace.disagreementCase.queries, [[], []]);
invariant.deepEqual(
  trace.disagreementCase.answers.map((x) => x.state),
  ["open", "goal"]
);
invariant.equal(trace.metrics.parity, false);
invariant.equal(forest.binary.tested, plans.binary.tested);
invariant.equal(forest.binary.tiedFirst, plans.binary.tied);
invariant.equal(forest.grants.leaves, plans.grant.leaves);
invariant.equal(forest.grants.extra, plans.grant.extra);
invariant.ok(forest.binary.tied > plans.binary.tied);
invariant.equal(forest.metrics.parity, false);
invariant.equal(
  memory.run.results.boolean.size,
  terms.domains.rows.at(-1).ordered
);
invariant.equal(
  memory.run.results.boolean.excluded,
  terms.publicChecks.missing.atom + terms.publicChecks.missing.polarity
);
invariant.equal(memory.metrics.parity, false);
invariant.equal(terms.domains.rows.length, 64);
invariant.equal(terms.claims.totals.proofComparisons, 10);
invariant.equal(terms.metrics.parity, false);
invariant.deepEqual(drained.live.model.baseline, seeded.boot.cost.after);
invariant.equal(drained.coverage.baseline, seeded.boot.cost.after.sites);
invariant.equal(drained.live.model.after.sites, 24_781);
invariant.deepEqual(seeded.boot.report, bindingMode.checked.report);
invariant.deepEqual(seeded.boot.api, bindingMode.api);
invariant.deepEqual(seeded.boot.execution, bindingMode.checked.execution);
invariant.deepEqual(seeded.boot.cost.baseline, bindingMode.result.after);
invariant.equal(seeded.boot.cost.reference.sites, bc.before);
invariant.equal(seeded.boot.cost.after.sites, 24_782);
invariant.deepEqual(bindingMode.checked.report, orderedMachine.checked.report);
invariant.deepEqual(bindingMode.api, orderedMachine.api);
invariant.deepEqual(bindingMode.result.baseline, orderedMachine.cost.after);
invariant.deepEqual(
  orderedMachine.api.native,
  Object.values(lifted.api.calls).map((x) => x.steps[0])
);
invariant.deepEqual(
  orderedMachine.api.counterexample,
  Object.values(lifted.api.calls).map((x) => x.steps[1])
);
invariant.deepEqual(orderedMachine.checked.report, branch.report.report);
invariant.equal(orderedMachine.cost.before.sites, bc.before);
invariant.equal(
  orderedMachine.cost.before.sites - orderedMachine.cost.after.sites,
  3835
);
invariant.ok(4 * orderedMachine.cost.alternatives[1].plan.free < bc.before);
for (const k of ["info", "checks", "observed"]) {
  invariant.deepEqual(lifted.prior[k], signs[k]);
}
for (const k of ["binary", "faults", "grant"]) {
  invariant.deepEqual(lifted.prior[k], plans[k]);
}
invariant.deepEqual(lifted.sizes.old, plans.sizes.shared);
invariant.equal(lifted.sizes.before.nodes - lifted.sizes.after.nodes, 33);
invariant.equal(lifted.sizes.after.sites - lifted.sizes.before.sites, 9);
invariant.ok(lifted.api.separated);
invariant.equal(lifted.api.calls.make.boundary[1].cap, 1346);
invariant.deepEqual(
  lifted.api.calls.make.boundary[1].results.map((x) => x.ok),
  [true, false]
);
invariant.equal(exhibit.requests, exhibit.presets * 15 * 2);
invariant.equal(
  signs.info.counts.positive +
    signs.info.counts.negative +
    signs.info.counts.undecided,
  signs.info.worlds * 2
);
invariant.equal(signs.info.tests, 256 * 15 * 2 * 2);
invariant.deepEqual(signs.cost.interpreter, plans.sizes.shared);
invariant.equal(plans.hash, digest(".lion/research/signed/language.mjs"));
invariant.equal(plans.binary.tested, 2 ** 17);
invariant.equal(plans.binary.rows < plans.binary.trace, plans.metrics.bytes);
invariant.equal(plans.grant.families, 421);
invariant.deepEqual(wiring.built.report, dual.built.report);
invariant.equal(wiring.before.controls, flow.cost.original);
invariant.equal(
  wiring.before.total,
  wiring.before.controls + wiring.before.ts.args + wiring.before.specs.args
);
invariant.equal(
  wiring.cost.total,
  wiring.before.total -
    wiring.cost.counts.removed +
    wiring.cost.compiler.sites +
    wiring.cost.compiler.args
);
invariant.equal(
  wiring.cost.raw.nodes,
  wiring.cost.before.nodes -
    wiring.cost.counts.removed +
    wiring.cost.compiler.nodes
);
invariant.ok(wiring.before.maximum * 4 < wiring.before.total);
invariant.deepEqual(first.built.report, dual.built.report);
invariant.deepEqual(flow.built.report, dual.built.report);
invariant.equal(first.shared.diffs.length, 4);
invariant.equal(first.checks.count, 65_536);
invariant.equal(flow.cost.original, first.score.baseline);
invariant.equal(
  flow.cost.adjusted,
  flow.cost.raw.nodes + flow.cost.audit.nodes
);
invariant.equal(
  flow.cost.controls,
  flow.cost.original -
    flow.cost.audit.count +
    flow.cost.audit.sites +
    flow.cost.applications +
    flow.cost.compiler
);
invariant.equal(
  flow.cost.adjusted < flow.cost.before.nodes,
  flow.metrics.nodes
);
invariant.equal(edits.now.uses, bc.uses);
invariant.equal(edits.past.steps.length, 24);
invariant.equal(edits.past.totals.statements, 0);
invariant.equal(edits.past.totals.coordinated, 0);
invariant.equal(edits.faults.filter((x) => x.old).length, 6);
invariant.equal(Object.values(dual.changed).flat().length, 23);
invariant.equal(dual.tests.matches, dual.tests.total);
invariant.equal(
  dual.tests.switched,
  dual.tests.lateErrors + dual.tests.traceOnly
);
invariant.deepEqual(dual.built.report, branch.report.report);
invariant.equal(dual.cost.baseline, bc.before);
invariant.equal(dual.cost.sites, bc.before + dual.cost.compiler);
const match = run("../match/verify");
const { initial: baseM, revised: laterM, probes: shapes } = match;
invariant.deepEqual(baseM.builds.report, laterM.builds.report);
invariant.equal(shapes.sites, shapes.edges + shapes.relations);
invariant.equal(shapes.groups, laterM.summary.results.groups);
invariant.ok(laterM.observations.quarter && !match.metrics.quarter);
invariant.notEqual(match.move.before.result, match.move.after.result);
const authority = run("../authority/verify");
const kinds = Object.values(authority.answers);
invariant.equal(Object.keys(authority.rows).length, authority.metrics.kinds);
invariant.equal(kinds.filter((x) => x.direct).length, 26);
invariant.equal(kinds.filter((x) => x.claim).length, 4);
invariant.ok(kinds.every((x) => !(x.damage || x.wrong)));
invariant.equal(authority.proof.proof.length, 22);
invariant.equal(authority.proof.rejected, 13);
const traversal = run("../walk/verify");
const { results: rc, publicStudy } = recursive;
const { checkGraphs, reports: walks, cost: wc, visits } = traversal;
invariant.equal(rc.yes + rc.no, rc.cases);
invariant.equal(rc.mismatch, 2070);
invariant.equal(walks.positive, rc.yes);
invariant.equal(walks.negative, rc.no);
invariant.equal(walks.programs, Object.keys(publicStudy.rows).length);
invariant.equal(checkGraphs.calls, checkGraphs.graphs * 4);
invariant.equal(visits.reports, rc.cases);
invariant.ok(wc.initial.js.nodes > wc.candidate.js.nodes);
const bindings = run("../bind/verify");
const activeBranches = bindings.data.all;
const fresh = bindings.renaming;
invariant.equal(activeBranches.direct, 395);
invariant.equal(activeBranches.propagated, 124);
invariant.equal(bindings.count.types, 9);
invariant.equal(fresh.core.changes + fresh.tool.changes, 130);
const implicit = run("../implicit/verify");
const { scores: scoreI, evidence: proofI, controls: implicitTests } = implicit;
invariant.equal(scoreI.counts.implicit, 3178);
invariant.equal(scoreI.counts.override, implicitTests.omissions.different);
invariant.equal(scoreI.counts.net, 11_811);
invariant.equal(scoreI.counts.groupCharge - scoreI.counts.normalized, 70);
invariant.equal(proofI.complete.files, 497);
invariant.equal(proofI.execution.mismatches, 0);
invariant.deepEqual(
  implicitTests.witness.active.map((x) => x.called),
  [["fail"], []]
);
const changes = run("../changes/verify");
const { all: families, r: certified, direct } = changes;
const { tables, examples: controls, extra } = certified.reads;
invariant.equal(families.frontiers, families.visits);
invariant.equal(families.controls.length, 17);
invariant.equal(direct.cases, tables.cases);
invariant.equal(direct.holds, 1024);
invariant.deepEqual(
  certified.observed.cases.map((c) => c.native.minCutSize),
  [2, 2, 2, null, null]
);
invariant.ok(certified.checks.every((c) => c.verified && c.price === 2));
invariant.ok(controls.unary.missed.length > 0);
invariant.deepEqual(
  extra.map((e) => e.visits),
  [1, 2, 2]
);
const requests = run("../requests/verify");
const calls = run("../lift/coverage");
const scan = run("../lift/schedule");
const { cross, installed } = requests;
invariant.equal(cross.total, 8192);
invariant.equal(cross.distinct, 0);
invariant.ok(cross.early > 0 && cross.late > 0);
invariant.deepEqual(
  Object.keys(calls.dispatch).sort(),
  installed.sets.namedCallOverlap
);
invariant.deepEqual(calls.forced.bypassed, []);
invariant.deepEqual(calls.forced.failures, ["array/range", "time/fromParts"]);
for (const caseOf of scan.examples) {
  invariant.ok(caseOf.eager.result.error);
  invariant.deepEqual(caseOf.short.result.ok, []);
  invariant.deepEqual(caseOf.witness.result.ok, [{ x: 0 }]);
}
const exits = run("../exit/coverage");
const observedExit = run("../exit/effects");
invariant.equal(exits.controls, presence.phase.cost.original.branches);
invariant.equal(exits.conflicts, 43);
invariant.equal(exits.full.union, 4707);
invariant.equal(exits.fixed.union, 1815);
invariant.notEqual(observedExit.sites[0].answer, observedExit.sites[1].answer);
invariant.notEqual(
  observedExit.original.uninhabited,
  observedExit.replaceInhabited.uninhabited
);
invariant.notEqual(
  observedExit.original.inductive,
  observedExit.replaceInductive.inductive
);
const { single, phase } = presence;
invariant.deepEqual(single.packageProof, stage.packageProof);
const { revision: checkedRevision, ...pinnedReport } = stage.packageProof;
invariant.equal(checkedRevision, revision);
invariant.deepEqual(phase.report, pinnedReport);
invariant.deepEqual(phase.execution, unit.execution);
invariant.deepEqual(phase.cost.reference, demand.written.reference);
invariant.equal(phase.cost.net, 233);
invariant.equal(phase.cost.candidate.nodes, 577_275);
invariant.equal(single.cost.net, -1403);
invariant.equal(phase.omissions[1], infer.cost.corrections);
invariant.equal(presence.probe.mutations, 119);
invariant.equal(presence.law.theorems.length, 16);
invariant.equal(presence.law.mutations, 9);
invariant.deepEqual(infer.packageProof, stage.packageProof);
invariant.deepEqual(infer.cost.reference, demand.written.reference);
invariant.equal(
  infer.cost.net,
  infer.stats.erased - infer.cost.corrections - infer.cost.compiler.branches
);
invariant.equal(
  infer.cost.corrections,
  infer.stats.falseAlarm + infer.stats.misses
);
invariant.equal(infer.stats.erased, infer.stats.hits + infer.stats.misses);
invariant.equal(
  infer.stats.erased,
  ["member", "call", "element"]
    .flatMap((k) => Object.values(consumer.counts[k]))
    .reduce((n, k) => n + k, 0)
);
invariant.equal(consumer.sites, 7608);
invariant.equal(consumer.upper, 3394);
invariant.ok(
  infer.controls.missingBasisRejected && infer.controls.typeSensitive
);
const deltaLaw = run("../delta/verify");
invariant.equal(deltaLaw.lean.proof.length, 17);
invariant.equal(deltaLaw.lean.mutations, 6);
invariant.equal(deltaLaw.paths.total.witness, 136_000);
invariant.equal(deltaLaw.instrument.paths, 2112);
invariant.equal(deltaLaw.instrument.cases, 512);
invariant.equal(deltaLaw.api.deltas, 256);
invariant.equal(deltaLaw.ordered.cases, 240);
invariant.deepEqual(unit.packageProof, stage.packageProof);
invariant.deepEqual(unit.cost.reference, demand.written.reference);
invariant.equal(unit.authored.files, 421);
invariant.equal(unit.execution.presets, 14);
invariant.equal(unit.execution.cases.consensus.projections, 24);
invariant.equal(unit.execution.examples, 6);
invariant.equal(unit.execution.mismatches, 0);
const delta = unit.cost.reference.branches - unit.cost.candidate.branches;
invariant.equal(unit.cost.sensitivity.rawNet, delta);
invariant.equal(
  delta - unit.cost.questions - unit.cost.policies - unit.cost.hidden,
  unit.cost.net
);
invariant.equal(
  unit.cost.sensitivity.groupedReference -
    unit.cost.sensitivity.groupedCandidate,
  -60
);
invariant.equal(unit.cost.sensitivity.netPerEdge, -60);
invariant.equal(
  unit.cost.quarterNet,
  4 * unit.cost.net >= unit.cost.reference.branches
);
invariant.deepEqual(mode.packageProof, stage.packageProof);
invariant.deepEqual(mode.cost.reference, demand.written.reference);
invariant.equal(mode.cost.written.nodes - mode.cost.reference.nodes, 346);
invariant.equal(mode.cost.written.branches - mode.cost.reference.branches, -15);
invariant.deepEqual(mode.checks.counts, {
  small: 2724,
  three: 4,
  nonempty: 2176,
  domain: 545,
  proofs: 292,
  checks: 15_272,
  changedVerdicts: 84,
  damaged: 25,
});
invariant.ok(mode.reversedRejected && mode.checks.projectionMutationDetected);
invariant.equal(
  atlas.sections,
  Object.values(atlas.primary).reduce((n, k) => n + k, 0)
);
const contract = run("contract");
invariant.equal(replayResults.size, 0, "unconsumed checks");
invariant.equal(contract.groups, clause.questions);
invariant.equal(contract.unique + contract.ambiguous, contract.groups);
invariant.equal(contract.lost, 0);
invariant.equal(contract.checks, contract.groups * 3 + 9);
invariant.equal(contract.retried, 147);
invariant.equal(
  contract.counts["present/ambiguous"],
  Object.values(clause.histogram.present).reduce((a, b) => a + b, 0)
);
invariant.deepEqual(contract.matrix, [
  [true, false, true],
  [false, true, false],
  [true, false, true],
]);
const { packageProof, observers, mutants, counts } = stage;
invariant.deepEqual(exact, {
  ...packageProof,
  forms: 31,
  wrongTargetRejected: true,
});
invariant.equal(packageProof.revision, revision);
invariant.deepEqual(packageProof.input, pinned.input);
invariant.deepEqual(packageProof.all, pinned.present);
invariant.equal(packageProof.checked.files, pinned.present.files);
invariant.equal(packageProof.checked.corruptRejected, true);
invariant.deepEqual(packageProof.scope, closure.scope);
invariant.equal(closure.rejected, 8);
const inventory = coverage(packageProof);
invariant.equal(inventory.identities, closure.inventory.rows);
invariant.equal(inventory.sha256, digest(`${dir}/coverage.json`));
invariant.deepEqual(inventory.rejected, { matrix: 6, package: 7 });
invariant.deepEqual(inventory.scope, {
  core: 625,
  context: 956,
  claim: 40,
  output: 47,
});
invariant.equal(
  inventory.newWholeDerivations + inventory.intrinsicProofsCredited,
  0
);
logs.push({
  command: "coverage(stage.packageProof)",
  exit: 0,
  result: inventory,
});

invariant.equal(observers.revision, revision);
invariant.equal(observers.sequence, "AABBA");
for (const host of ["bun", "node"]) {
  const original = observers["GF.EXACT"][host];
  invariant.deepEqual(original.release, original.candidate);
  invariant.deepEqual(observers["GF.STAGE"][host], original);
  const changed = observers["GF.DEMAND"][host];
  invariant.deepEqual(changed.release, original.release);
  invariant.deepEqual(
    [changed.release.sensitive, changed.candidate.sensitive],
    [true, false]
  );
}
invariant.deepEqual(counts, { reject: 20, keep: 42, drop: 8, stop: 10 });
invariant.deepEqual(mutants, { refused: 480, changed: 1, permutations: true });
invariant.equal(inventory.part.guards, ops.length);
invariant.equal(inventory.part.registration + ops.length, exact.forms);
invariant.deepEqual(
  stage.axioms.slice(0, reflected.proof.length),
  reflected.proof
);
invariant.equal(reflected.checked, 8);
invariant.equal(reflected.unsafeReadsRejected, 28);
const proved = (name) =>
  reflected.proof.some((l) => l.startsWith(`'Lion.Demand.${name}' `));

// Reconcile the original narrower cost basis with the complete local extractor.
// Node counts cannot by themselves demonstrate fewer independent decisions.
const costFields = ["files", "bytes", "nodes", "branches"];
const expand = (row) =>
  Object.fromEntries(
    costFields.map((k) => [k, row[k] - cost.compiler[k] + demand.extractor[k]])
  );
const reference = expand(cost.baseline);
const authored = expand(cost.candidate);
for (const k of costFields) {
  invariant.equal(reference[k], demand.written.reference[k]);
  invariant.equal(cost.residual[k], demand.runtime.reference[k]);
}
invariant.deepEqual(stage.costs.reference, demand.written.reference);
invariant.deepEqual(stage.costs.runtime, demand.runtime.reference);
invariant.equal(
  stage.costs.bytesIncludingLean,
  stage.costs.candidate.bytes +
    stage.costs.lean.reduce((n, f) => n + f.bytes, 0)
);
invariant.equal(reach.sites, cost.residual.branches);
invariant.equal(partial.counts.sites, reach.sites);
const quarter = (n) => 4 * n >= reach.sites;
invariant.equal(quarter(partial.counts.broad), partial.quarter);
invariant.equal(quarter(partial.counts.narrow), false);
invariant.ok(reach.tests > reach.actions);
invariant.equal(partial.mutantsRejected, 2);

// Each chain of n operands replaces n-1 edge choices with one policy.
const chains = Object.values(clause.histogram).flatMap((group) =>
  Object.entries(group)
);
invariant.equal(
  clause.questions,
  chains.reduce((n, [, count]) => n + count, 0)
);
invariant.equal(
  clause.edges,
  chains.reduce((n, [arity, count]) => n + (Number(arity) - 1) * count, 0)
);
invariant.deepEqual(clause.packageProof, packageProof);
invariant.deepEqual(clause.cost.reference, demand.written.reference);
invariant.equal(
  clause.cost.charged,
  clause.cost.candidate.branches + clause.questions + clause.cost.policies
);
invariant.equal(clause.cost.net, reference.branches - clause.cost.charged);
invariant.equal(
  clause.cost.net,
  clause.edges -
    clause.questions -
    clause.cost.policies -
    clause.cost.generator.branches
);
invariant.equal(clause.cost.net, 793);
const quarterNet = clause.cost.net * 4 >= reference.branches;
invariant.equal(quarterNet, false);

// The original candidates fail even the provisional screen for authored cost.
// IMPLICIT clears it per edge and fails when grouping homogeneous chains.
// "substantial" records a demonstrated reduction in independent choices.
// Leave it false absent that evidence, even if a future syntax count falls.
for (const row of [
  authored,
  demand.written.retainedOnly,
  demand.written.withScaffold,
  stage.costs.candidate,
]) {
  invariant.ok(
    4 * row.nodes > 3 * reference.nodes && row.branches >= reference.branches
  );
}
const matches = (proof) =>
  proof.all.sha256 === pinned.present.sha256 &&
  proof.checked.files === pinned.present.files;
invariant.deepEqual(scoreI.reference, demand.written.reference);
invariant.ok(scoreI.counts.net * 4 > 3 * scoreI.counts.normalized);
const assessMatch = ({ builds, summary, observations }) => ({
  parity: matches(builds.report),
  substantial:
    observations.quarter &&
    observations.charged &&
    summary.cost.nodes <= summary.original.raw.nodes,
});
invariant.equal(
  branch.score.adjusted.nodes < reference.nodes,
  branch.metrics.nodes
);
invariant.deepEqual(branch.report.report, sharing.report.report);
const candidates = {
  // Selected leaves miss ordered work, hidden predicates and negative answers.
  "GF.MAXIMA": {
    parity: false,
    substantial:
      maxima.metrics.quarter &&
      maxima.cost.allIn.nodes < maxima.cost.base.nodes,
  },
  // The restored public package retains all its operations. The additional
  // service has a separate input contract and displaces none of those operations.
  "GF.DIALOGUE": {
    parity:
      matches(dialogue.built.report) &&
      dialogue.metrics.parity &&
      dialogue.metrics.boot &&
      dialogue.metrics.clients,
    substantial:
      dialogue.metrics.quarter &&
      dialogue.cost.full.nodes < dialogue.cost.original.reference.nodes,
  },
  "GF.SIGNS": {
    parity:
      matches(arithmetic.build.report) &&
      arithmetic.metrics.parity &&
      arithmetic.metrics.clients &&
      arithmetic.metrics.boot,
    substantial: arithmetic.metrics.quarter && arithmetic.metrics.improve,
  },
  // Inheriting the original permission changes four public answers.
  "GF.DOMAIN": {
    parity: false,
    substantial:
      licenses.metrics.quarter &&
      licenses.build.price.after.nodes < licenses.build.price.reference.nodes,
  },
  // A host getter distinguishes the new retry handler inside the same query.
  "GF.RETRY": {
    parity: false,
    substantial:
      retry.metrics.quarter &&
      retry.pkg.charged.sites * 4 <= retry.pkg.baseline.sites * 3 &&
      retry.pkg.charged.nodes < retry.pkg.baseline.nodes,
  },
  // Treat the alternative answer to the sensitivity question as a replacement.
  // The original evaluator and the adapter are both charged.
  "GF.CUTS": {
    parity: false,
    substantial:
      cuts.metrics.quarter && cuts.cost.all.nodes < cuts.cost.base.nodes,
  },
  // The compiled package reopens exactly the original scopes, including
  // the original cache decisions. Never transfer credit to the finite evaluator.
  "GF.REOPEN": {
    parity:
      matches(reopened.checked.report) &&
      reopened.metrics.identical &&
      reopened.metrics.nested,
    substantial:
      reopened.metrics.quarter &&
      reopened.metrics.smaller &&
      4 * reopened.cost.scoped.conservative <=
        3 * reopened.cost.reference.sites,
  },
  // Compare the one changed registration. The other variants are causal controls.
  "GF.FOOTPRINT": {
    parity: false,
    substantial:
      4 * footprint.test.price.changes.marker.sites <=
        3 * footprint.test.price.baseline.sites &&
      footprint.test.price.changes.marker.nodes <
        footprint.test.price.baseline.nodes,
  },
  // The two runtimes are distinguishable even in a pure Lion program.
  "GF.RESUME": {
    parity: false,
    substantial: resumed.metrics.quarter && resumed.metrics.smaller,
  },
  // One complete package includes both trials. A change to the meaning of
  // every denial is a fault, never credited as the candidate.
  "GF.ABSENCE": {
    parity:
      matches(absence.checked.report) &&
      absence.metrics.parity &&
      absence.metrics.client &&
      absence.metrics.cycle,
    substantial:
      absence.metrics.nodes &&
      4 * absence.cost.scoped.conservative <=
        3 * absence.cost.reference.sites &&
      absence.premise.fewer,
  },
  "GF.COMMIT": {
    parity:
      matches(committed.checked.report) &&
      committed.metrics.parity &&
      committed.metrics.client,
    substantial: committed.metrics.quarter && committed.metrics.nodes,
  },
  "GF.INTERVALS": {
    parity: matches(intervals.evidence.report),
    substantial: intervals.metrics.quarter,
  },
  "GF.BREADTH": {
    parity: matches(breadth.evidence.report),
    substantial: breadth.metrics.quarter,
  },
  "GF.PREFERENCE": {
    parity: matches(preference.evidence.report),
    substantial: preference.metrics.quarter,
  },
  "GF.GROUPING": {
    parity: matches(grouping.evidence.report),
    substantial: grouping.metrics.quarter,
  },
  "GF.FOCUS": {
    parity: matches(focus.evidence.report),
    substantial: focus.metrics.quarter,
  },
  "GF.PORTS": {
    parity: ports.metrics.parity,
    substantial: ports.metrics.quarter,
  },
  "GF.LANGUAGES": {
    parity: languages.metrics.parity,
    substantial: languages.metrics.quarter,
  },
  "GF.CHOICES": {
    parity: choices.metrics.parity,
    substantial: choices.metrics.simpler,
  },
  "GF.SUPPORTS": {
    parity: matches(supports.run.report) && supports.metrics.parity,
    substantial: supports.metrics.cheaper && supports.metrics.quarter,
  },
  "GF.OPTIMA": {
    parity: matches(optima.run.report) && optima.metrics.parity,
    substantial: optima.metrics.cheaper && optima.metrics.quarter,
  },
  "GF.CONFLICT": { parity: conflict.metrics.parity, substantial: false },
  "GF.WITNESS": {
    parity: matches(witness.run.report) && witness.metrics.parity,
    substantial: false,
  },
  "GF.BOUNDS": {
    parity: matches(bounds.run.report) && bounds.metrics.parity,
    substantial: bounds.metrics.quarter && bounds.metrics.cheaper,
  },
  "GF.REPLIES": { parity: replies.metrics.parity, substantial: false },
  "GF.BALANCE": { parity: balance.metrics.parity, substantial: false },
  "GF.RANK": { parity: ranks.metrics.parity, substantial: false },
  "GF.NESTING": { parity: nesting.metrics.parity, substantial: false },
  "GF.JUDGMENT": {
    parity: matches(judgment.run.report),
    substantial: judgment.metrics.quarter,
  },
  "GF.RIVAL": { parity: rival.metrics.parity, substantial: false },
  "GF.FORCED": { parity: forced.metrics.parity, substantial: false },
  "GF.TRACE": { parity: trace.metrics.parity, substantial: false },
  "GF.FOREST": { parity: forest.metrics.parity, substantial: false },
  "GF.CELL": { parity: memory.metrics.parity, substantial: false },
  "GF.TERM": { parity: terms.metrics.parity, substantial: false },
  "GF.DRAIN": { parity: false, substantial: drained.metrics.quarter },
  "GF.SEED": {
    parity: matches(seeded.boot.report),
    substantial: seeded.metrics.quarter,
  },
  "GF.DIRECTION": {
    parity: matches(bindingMode.checked.report),
    substantial: bindingMode.metrics.quarter,
  },
  "GF.RESIDUAL": {
    parity: matches(orderedMachine.checked.report),
    substantial:
      orderedMachine.metrics.chargedQuarter &&
      orderedMachine.metrics.nodesQuarter,
  },
  "GF.FAMILY": { parity: false, substantial: false },
  "GF.ARGS": {
    parity: matches(wiring.built.report),
    substantial:
      wiring.metrics.nodes && 4 * wiring.cost.total <= 3 * wiring.before.total,
  },
  "GF.FIRST": {
    parity: matches(first.built.report),
    substantial:
      first.metrics.nodes &&
      4 * first.score.after[0] <= 3 * first.score.baseline,
  },
  "GF.FLOW": {
    parity: matches(flow.built.report),
    substantial: flow.metrics.nodes && flow.metrics.quarter,
  },
  "GF.DUAL": {
    parity: matches(dual.built.report),
    substantial:
      dual.metrics.smaller && 4 * dual.cost.sites <= 3 * dual.cost.baseline,
  },
  "GF.SHARE": {
    parity: matches(sharing.report.report),
    substantial: sharing.metrics.quarter,
  },
  "GF.BRANCH": {
    parity: matches(branch.report.report),
    substantial: branch.metrics.quarter && bc.extraPerWhen * 4 <= bc.before * 3,
  },
  "GF.MATCH": assessMatch(baseM),
  "GF.MATCH.revision": assessMatch(laterM),
  "GF.IMPLICIT": { parity: matches(proofI.report), substantial: false },
  "GF.PRESENCE": { parity: matches(single.packageProof), substantial: false },
  "GF.PHASE": { parity: matches(phase.report), substantial: false },
  "GF.INFER": { parity: matches(infer.packageProof), substantial: false },
  "GF.UNIT": { parity: matches(unit.packageProof), substantial: false },
  "GF.MODE": { parity: matches(mode.packageProof), substantial: false },
  "GF.EXACT": { parity: matches(exact), substantial: false },
  "GF.DEMAND": { parity: false, substantial: false },
  "GF.STAGE": { parity: matches(packageProof), substantial: false },
  "GF.CLAUSE": { parity: matches(clause.packageProof), substantial: false },
};
invariant.ok(!Object.values(candidates).some((c) => c.parity && c.substantial));

// Exact's original forecast was about unpinned pairs. Its later fixed-context
// result belongs to PIN. Never credit the later repair to the original trial.
const studies = {
  MAXIMA: ["parity_maxima", maxima.metrics],
  DIALOGUE: ["parity_dialogue", dialogue.metrics],
  SIGNS: ["parity_signs", arithmetic.metrics],
  DOMAIN: ["parity_domain", licenses.metrics],
  CUTS: ["parity_cuts", cuts.metrics],
  RETRY: ["parity_retry", retry.metrics],
  FOOTPRINT: ["parity_footprint", footprint.metrics],
  REOPEN: ["parity_reopen", reopened.metrics],
  RESUME: ["parity_resume", resumed.metrics],
  WIRING: ["parity_columns", columns.metrics],
  ABSENCE: ["parity_absence", absence.metrics],
  PREMISE: ["parity_premise", absence.premise],
  COMMIT: ["parity_committed_choice", committed.metrics],
  TRANSFER: ["parity_order_claims", transfer.metrics],
  ORBITS: ["parity_orbits", orbits.metrics],
  EXECUTED: ["parity_executed", executed.metrics],
  EVOLUTION: ["parity_evolution", evolution.metrics],
  INTERVALS: ["parity_intervals", intervals.metrics],
  BREADTH: ["parity_breadth", breadth.metrics],
  PREFERENCE: ["parity_preference", preference.metrics],
  GROUPING: ["parity_display_counts", grouping.metrics],
  FOCUS: ["parity_focus", focus.metrics],
  PORTS: ["parity_ports", ports.metrics],
  LANGUAGES: ["parity_languages", languages.metrics],
  CHOICES: ["parity_choices", choices.metrics],
  SUPPORTS: ["parity_supports", supports.metrics],
  OPTIMA: ["parity_optima", optima.metrics],
  CONFLICT: ["parity_conflict", conflict.metrics],
  WITNESS: ["parity_witness", witness.metrics],
  DISCLOSURE: ["parity_disclosure", disclosure.metrics],
  BOUNDS: ["parity_bounds", bounds.metrics],
  REPLIES: ["parity_replies", replies.metrics],
  BALANCE: ["parity_balance", balance.metrics],
  RANK: ["parity_rank", ranks.metrics],
  NESTING: ["parity_nesting", nesting.metrics],
  JUDGMENT: ["parity_judgment", judgment.metrics],
  RIVAL: ["parity_rival", rival.metrics],
  FORCED: ["parity_forced", forced.metrics],
  TRACE: ["parity_trace", trace.metrics],
  FOREST: ["parity_forest", forest.metrics],
  CELL: ["parity_cell", memory.metrics],
  TERM: ["parity_term", terms.metrics],
  DRAIN: ["parity_drain", drained.metrics],
  SEED: ["parity_seed", seeded.metrics],
  DIRECTION: ["parity_direction", bindingMode.metrics],
  RESIDUAL: ["parity_residual", orderedMachine.metrics],
  FAMILY: ["parity_families", lifted.metrics],
  SIGNED: ["parity_signed_rules", signs.metrics],
  STRATEGY: ["parity_public_plan", plans.metrics],
  ARGS: ["parity_arguments", wiring.metrics],
  FIRST: ["parity_first", first.metrics],
  FLOW: ["parity_dispatch", flow.metrics],
  EDIT: ["parity_edit", edits.metrics],
  DUAL: ["parity_dual", dual.metrics],
  SHARE: ["parity_sharing", sharing.metrics],
  BRANCH: ["parity_branch", branch.metrics],
  MATCH: ["parity_match", match.metrics],
  AUTH: ["parity_authority", authority.metrics],
  CYCLE: [
    "parity_cycle",
    {
      total: recursive.law.proof.length === 21,
      all: rc.cases === 4374,
      paths: rc.restored === rc.no * 2,
      valid: rc.yes === 1521,
      blocked: rc.blocked > 0 && publicStudy.rows.dead.own.progress.holds,
      rebound: publicStudy.sample.challenge.actual.shorter,
      public:
        publicStudy.rows.strong.own.progress.holds &&
        !publicStudy.rows.weak.own.progress.holds,
    },
  ],
  WALK: [
    "parity_walk",
    {
      graphs: checkGraphs.graphs,
      all: checkGraphs.all,
      reports: walks.positive + walks.negative === 4374,
      member: walks.counters.member > 0,
      component: walks.counters.component > 0,
      tie: walks.tie[0][1] !== walks.tie[1][1],
      smaller: wc.initial.js.nodes < wc.production.js.nodes,
    },
  ],
  EMIT: [
    "parity_emit",
    {
      twice:
        visits.work.length === 16 &&
        visits.work.every((w) => w.current === 2 * (w.size - 1)),
      reports: visits.reports === 4374,
      smaller:
        wc.candidate.js.nodes < wc.production.js.nodes &&
        wc.candidate.controls < wc.production.controls,
      order: visits.pair[0][0] !== visits.pair[1][0],
    },
  ],
  BIND: [
    "parity_bindings",
    {
      direct: activeBranches.direct >= 150,
      bound: activeBranches.fixed < 622,
      disagree: activeBranches.conflicts > 0 && bindings.run.length === 2,
      loss:
        (fresh.core.changes + fresh.tool.changes) * 10 <
        fresh.core.groups + fresh.tool.groups,
      stable: fresh.core.uses + fresh.tool.uses === 174_005,
    },
  ],
  IMPLICIT: [
    "parity_implicit",
    {
      core: 10 * scoreI.core.implicit >= 7 * scoreI.core.before.groups,
      tool: 10 * scoreI.tool.implicit >= 7 * scoreI.tool.before.groups,
      exact: matches(proofI.report),
      ambiguous:
        new Set(implicitTests.witness.seen.map((x) => x.value)).size === 3,
      quarter: scoreI.counts.net * 4 <= 3 * reference.branches,
    },
  ],
  CHANGES: [
    "parity_changes",
    {
      families: families.families,
      agree: certified.positives === families.families + 5,
      limit: certified.observed.limit,
      negative: changes.counterexamples.negative,
      check: certified.rejected === 5153 && families.frontiers === 2032,
    },
  ],
  READS: [
    "parity_reads",
    {
      tables: tables.cases,
      all: tables.checked === 32_768 && direct.cases === 2048,
      controls: Object.keys(controls).length,
      extra: extra[1].visits > extra[0].visits,
      lean:
        certified.accepted === 2318 &&
        changes.proofsChecked.reads.proof.length === 13,
    },
  ],
  REQUEST: [
    "parity_request",
    {
      overlap: installed.overlap >= 32,
      scope: cross.scope > 0,
      stage: cross.stage > 0,
      stable: cross.changedRows === 0 && cross.leaks === 0,
      oneScope: cross.one === 0,
    },
  ],
  LIFT: [
    "parity_lift",
    {
      attempted: calls.attempted,
      passing: calls.passing >= 75,
      refusal: scan.refusal,
      control: scan.control,
    },
  ],
  EXIT: [
    "parity_exit",
    {
      files: exits.files,
      fullQuarter: exits.full.union * 4 >= reference.branches,
      fixedQuarter: exits.fixed.union * 4 >= reference.branches,
      conflict: observedExit.conflict,
    },
  ],
  PRESENCE: [
    "parity_presence",
    {
      thousand: single.cost.inferred.comparisons >= 1000,
      exact: matches(single.packageProof),
      fewerNodes: single.cost.candidate.nodes < reference.nodes,
      quarterNet: single.cost.quarterNet,
    },
  ],
  PHASE: [
    "parity_phase",
    {
      intermediate: phase.intermediate,
      corrections: phase.omissions[1],
      thousand: phase.cost.inferred.comparisons >= 1000,
      exact: matches(phase.report),
      fewerNodes: phase.cost.candidate.nodes < reference.nodes,
      fewerControls: phase.cost.charged < reference.branches,
      quarterNet: phase.cost.quarterNet,
    },
  ],
  CONSUMER: [
    "parity_consumer",
    {
      files: consumer.files,
      forced: consumer.upper > 0,
      ambiguous: consumer.sites > consumer.upper,
      quarterPossible:
        4 * (contract.unique + consumer.upper) >= reference.branches,
    },
  ],
  INFER: [
    "parity_infer",
    {
      erased: infer.stats.erased,
      majority: infer.stats.hits * 2 > infer.stats.erased,
      misses: infer.stats.misses > 0,
      positiveNet: infer.stats.hits > infer.stats.falseAlarm,
      exact: matches(infer.packageProof),
    },
  ],
  DELTA: [
    "parity_delta",
    {
      pathAgreement:
        deltaLaw.instrument.paths > 0 && deltaLaw.paths.total.witness > 0,
      ownerChanges: deltaLaw.instrument.changedOwners > 0,
      doubleCount: deltaLaw.instrument.extra > 0,
      grounded: deltaLaw.api.grounded,
      absenceChanges: deltaLaw.api.absenceChanges,
      whyChanges: deltaLaw.api.whyChanges,
      publicAgreement: deltaLaw.api.publicAgreement,
    },
  ],
  ORDER: [
    "parity_order",
    {
      preview: deltaLaw.ordered.misses.preview === 0,
      sequential: deltaLaw.ordered.misses.sequential === 0,
      bulk: deltaLaw.ordered.misses.bulk === 0,
      differences: deltaLaw.ordered.differences,
      history: deltaLaw.ordered.history > 0,
    },
  ],
  UNIT: [
    "parity_unit",
    {
      exact: matches(unit.packageProof),
      dependent: false,
      examples: unit.execution.examples,
      transformations: unit.touched.length,
      quarterNet: unit.cost.quarterNet,
    },
  ],
  MODE: [
    "parity_mode",
    {
      phases: mode.checks.phases,
      exact: matches(mode.packageProof),
      observedOrder: mode.checks.observedOrder,
      damagedEvidenceRejected: mode.checks.damagedEvidenceRejected,
      sharedMutationDetected: mode.checks.sharedMutationDetected,
      agreementOnDomain: mode.checks.agreementOnDomain,
      unconditionalAgreement: mode.checks.unconditionalAgreement,
    },
  ],
  CONTRACT: [
    "parity_contract",
    {
      unique: contract.unique > 0,
      ambiguous: contract.ambiguous > 0,
      half: 2 * contract.unique >= contract.groups,
      coupled:
        contract.matrix[0][0] &&
        contract.matrix[1][1] &&
        !contract.matrix[0][1] &&
        !contract.matrix[1][0],
    },
  ],
  EXACT: [
    "parity_exact",
    {
      forms: exact.forms,
      sourceDifferences: Number(exact.input.sha256 !== pinned.input.sha256),
      publishedDifferences: defaults.differences,
      wrongTargetRejected: exact.wrongTargetRejected,
      substantial: candidates["GF.EXACT"].substantial,
    },
  ],
  BUILD: [
    "parity_build_result",
    {
      serialMatches: serial.matches,
      sameInputs: defaults.sameInputs && serial.sameInputs,
    },
  ],
  PIN: [
    "parity_pin_result",
    {
      matchesOriginal: matches(exact),
      sourceFiles: exact.input.files,
      checkedFiles: exact.checked.files,
      rejectedCorruption: exact.checked.corruptRejected,
    },
  ],
  REACH: [
    "parity_reach",
    {
      namedQuarter: quarter(reach.named),
      testQuarter: quarter(reach.tests),
      actionQuarter: quarter(reach.actions),
      opposed:
        reach.tests > reach.actions &&
        partial.different.valueAt !== partial.different.fixAll,
    },
  ],
  DEMAND: [
    "parity_demand",
    {
      forms: ops.length,
      openRequiresTail: proved("Controls.openRequiresTail"),
      closedSkipsTail: proved("Controls.closedSkipsTail"),
      traceTheorem: proved("trace"),
      reversedDetected: proved("Controls.reversedDetected"),
    },
  ],
  LINK: [
    "parity_link",
    {
      wrongGuardRejected: reflected.wrongGuardRejected,
      wrongDepthRejected: reflected.wrongDepthRejected,
      equivalentAccepted: reflected.equivalentAccepted,
      missingRejected: reflected.missingRejected,
    },
  ],
  STAGE: [
    "parity_stage_result",
    {
      exact: matches(packageProof),
      observedHosts: Object.values(observers["GF.STAGE"]).filter(
        (h) => h.status === "equal"
      ).length,
      mutationsDetected: mutants.refused === 480 && mutants.changed === 1,
      fewerTotalNodes: stage.costs.candidate.nodes < reference.nodes,
    },
  ],
  PARTIAL: [
    "parity_partial",
    {
      quarter: partial.quarter,
      sameTypeDifferentExit: partial.sameTypeDifferentExit,
      distinguishFalse: partial.distinguishFalse,
    },
  ],
  CLAUSE: [
    "parity_clause",
    {
      exact: matches(clause.packageProof),
      policies: clause.cost.policies,
      observedOrder:
        clause.probes.trials === 3000 && clause.probes.refused === 4,
      fewerAuthoredChoices: clause.cost.net > 0,
      quarterNet,
    },
  ],
};
const misses = {
  SIGNS: { controls: true },
  REOPEN: { fresh: true, invariant: true },
  WIRING: { broader: true },
  ABSENCE: { edit: true },
  EXECUTED: { half: true, noFalse: true },
  PREFERENCE: { merge: true },
  REPLIES: { validated: true },
  BALANCE: { local: true, joint: true },
  RANK: { smaller: true },
  NESTING: { expression: false },
  RIVAL: { room: true },
  FORCED: { tools: false },
  FAMILY: { larger: true },
  FLOW: { nodes: true },
  BRANCH: { quarter: false },
  MATCH: { policies: true, quarter: true, nodes: true },
  IMPLICIT: { quarter: false },
  CONSUMER: { quarterPossible: false },
  EXACT: { publishedDifferences: 0 },
  BUILD: { serialMatches: 4 },
  PARTIAL: { quarter: false },
};
const report = read(`${dir}/report.md`);
const database = await openProjectDatabase(project);
invariant.equal(
  read(`${dir}/prior-art.md`) === (await reading(database)),
  true
);
const query = (...goal) => evalLion(["query", goal], { database });
const items = await query(
  "project_item",
  "?kind",
  "?id",
  "?title",
  "?category",
  "?summary",
  "?detail"
);
checkKeys(items);
const one = async (...goal) => {
  const rows = await query(...goal);
  invariant.equal(rows.length, 1, JSON.stringify(goal));
  return rows[0];
};
const linked = async (id) => {
  await one("register_link", "S32", "traces_to", `research:${id}`);
  await one(
    "project_link",
    ["quote", "goal"],
    "GREENFIELD.1",
    ["quote", "research"],
    id
  );
};
async function claim(id) {
  await linked(id);
  const record = await one("claim", id, "?source", "?quote", "?facts");
  invariant.equal(record.source, "parity_report");
  invariant.ok(record.quote && report.includes(record.quote), id);
  return record.facts;
}
await one("register_link", "S32", "references", "S31");
await one("register_link", "S32", "traces_to", "goal:GREENFIELD.1");
await one(
  "project_link",
  ["quote", "goal"],
  "GREENFIELD.1",
  ["quote", "specification"],
  "S32"
);
await one("specification_check", "S32", "?positive", "?negative");
await one("specification_check", "S33", "?positive", "?negative");
await one("register_link", "S33", "references", "S32");
await one("register_link", "S33", "traces_to", "goal:GREENFIELD.1");
await one("register_link", "S33", "traces_to", "research:parity_report");
await linked("parity_report");
await one(
  "source",
  "parity_report",
  `${dir}/report.md`,
  "?_",
  "?_",
  "?_",
  "?_"
);
const correction = await claim("parity_order_failure");
const firstMaxima = JSON.parse(read(".lion/proofs/maxima/before.json"));
invariant.equal(sha(json(firstMaxima)), correction.original);
invariant.deepEqual(firstMaxima.metrics, maxima.metrics);
invariant.deepEqual(
  firstMaxima.examples.slice(-2).map((r) => r.distinct),
  [0, 0]
);
invariant.deepEqual(
  maxima.examples.slice(-2).map((r) => r.distinct),
  [2, 2]
);
invariant.equal(maxima.cost.allIn.sites, firstMaxima.cost.allIn.sites + 2);
invariant.deepEqual(dialogue.repair, {
  ordered: true,
  wrongCost: 1,
  actualCost: 0,
  safety: true,
});
const decision = await claim("parity_choice");
invariant.deepEqual(await claim("parity_atlas"), {
  sections: atlas.sections,
  core: atlas.primary.core,
  clients: atlas.primary.client,
  governance: atlas.primary.governance,
  unsubstantiated: atlas.primary.unsubstantiated,
  citations: Object.values(atlas.citations).reduce((n, k) => n + k, 0),
  missing: atlas.citations.missing,
  counterpart: atlas.citations.counterpart,
  unmatched: atlas.routes.unmatched,
  controls: atlas.rejected,
});
invariant.deepEqual(await claim("parity_grouping"), {
  invalidOutputs: 4,
  corrected: 4,
  after: clause.cost.net,
  prior: 795,
  originalPrograms: clause.cost.source.files,
  tests: 5,
});
invariant.equal(decision.chosen_option, "generated");
invariant.deepEqual(
  decision.options.find((o) => o.id === decision.chosen_option).tradeoffs,
  decision.mitigations.map((m) => m.tradeoff)
);
const failures = [];
let predictions = 0;
for (const [name, [id, facts]] of Object.entries(studies)) {
  const study = `GF.${name}`;
  const agenda = await query(
    "research_agenda",
    study,
    "?id",
    "?_",
    "?selected",
    "?_",
    "?worst"
  );
  const alternatives = {
    SIGNS: { algebra: 1, proof: 2, constant: 5 },
    MAXIMA: { choice: 1, order: 3, cache: 3 },
    DIALOGUE: { interaction: 1, failure: 5, lower: 6 },
    DOMAIN: { needed: 1, witness: 5, size: 6 },
  }[name];
  if (alternatives) {
    invariant.equal(agenda.length, Object.keys(alternatives).length, study);
    invariant.deepEqual(
      Object.fromEntries(agenda.map((r) => [r.id, r.worst])),
      alternatives
    );
  } else {
    invariant.equal(agenda.length, 2, study);
  }
  const picked = agenda.find((a) => a.id === a.selected);
  invariant.equal(picked?.worst, 1, study);
  if (name === "FORCED") {
    // Preserve the original tie as a defect. The ranking claim needs a
    // separate, discriminating replication on the same sites in GF.RIVAL.
    invariant.deepEqual(agenda.map((a) => [a.id, a.selected, a.worst]).sort(), [
      ["guards", "guards", 1],
      ["proofs", "guards", 1],
    ]);
    const follow = await query(
      "research_agenda",
      "GF.RIVAL",
      "?id",
      "?_",
      "?selected",
      "?_",
      "?worst"
    );
    invariant.deepEqual(follow.map((a) => [a.id, a.selected, a.worst]).sort(), [
      ["expand", "separate", 2],
      ["separate", "separate", 1],
    ]);
    invariant.equal(
      rival.aligned.status.accepted,
      forced.bound.joint.status.accepted + rival.added.status.accepted
    );
    invariant.ok(rival.additional.accepted > 0);
  } else {
    invariant.ok(
      agenda.some(
        (a) => a.id !== picked.id && a.selected === picked.id && a.worst > 1
      )
    );
  }
  const review = await one(
    "research_review",
    study,
    "?id",
    "?learned",
    "?next"
  );
  invariant.equal(review.id, id);
  invariant.ok(review.learned.trim() && review.next.trim());
  invariant.deepEqual(await claim(id), facts, study);
  const rows = (values) =>
    Object.entries(values).map(([metric, v]) => ({
      q: { experiment: study, metric },
      v,
    }));
  const answers = rows(facts);
  const expected = rows({ ...facts, ...misses[name] });
  const forecasts = await query("predicts", study, "?q", "?v");
  invariant.deepEqual(new Set(forecasts), new Set(expected), study);
  invariant.deepEqual(
    new Set(await query("answer", "?q", "?v", id)),
    new Set(answers),
    id
  );
  for (const { q, v } of answers) {
    const answer = await one("answer", ["quote", q], "?v", "?id");
    invariant.deepEqual(answer, { v, id });
    const forecast = forecasts.find((row) => row.q.metric === q.metric).v;
    if (forecast !== v) {
      failures.push({ ...q, forecast, observed: v });
    }
  }
  predictions += answers.length;
  logs.push({ study, agenda, review, forecasts: expected, answers });
}
invariant.equal(predictions, 788);
invariant.equal(failures.length, 26);

const metrics = {
  status: "open",
  studies: Object.keys(studies).length,
  predictions,
  failures,
  candidates,
  files: pinned.present.files,
  identities: inventory.identities,
  checkedSites: reflected.checked,
  unsafeReadsRejected: reflected.unsafeReadsRejected,
  referenceNodes: reference.nodes,
  exactNodes: authored.nodes,
  demandNodes: demand.written.withScaffold.nodes,
  stageNodes: stage.costs.candidate.nodes,
  stageBytesIncludingLean: stage.costs.bytesIncludingLean,
  clauseNodes: clause.cost.candidate.nodes,
  clauseCharged: clause.cost.charged,
  clauseNet: clause.cost.net,
  modeNodes: mode.cost.written.nodes,
  fullExits: exits.full.union,
  sharing: sc,
  branches: bc,
  localChanges: edits.now.total,
  changedUses: edits.past.totals.intervened,
  recoveredTerms: Object.values(dual.changed).flat().length,
  dual: dual.cost,
  first: first.score,
  flow: flow.cost,
  wiring: wiring.cost,
  maxima: {
    laws: maxima.law.proof.length,
    mutations: maxima.law.rejected,
    readers: maxima.count,
    priorSites: firstMaxima.cost.allIn.sites,
    cost: maxima.cost.allIn,
  },
  dialogue: {
    laws: dialogue.law.proof.length,
    mutations: dialogue.law.rejected,
    wide: dialogue.evidence.expected.large,
    comparisons: dialogue.evidence.expected.runs,
    stops: dialogue.evidence.expected.stops,
    partial: dialogue.matrix.partial,
    changes: dialogue.matrix.changes,
    staleRejected: dialogue.cross.staleRejected,
    cost: dialogue.cost.full,
  },
  arithmetic: {
    laws: arithmetic.law.proof.length,
    mutations: arithmetic.law.rejected,
    table: arithmetic.table,
    control: arithmetic.metrics.controls,
    changed: arithmetic.cost.delta,
    cost: arithmetic.cost.after,
  },
  licenses: {
    laws: licenses.law.proof.length,
    mutations: licenses.law.rejected,
    fixed: licenses.tested.fixed,
    emitted: licenses.tested.emitted,
    changes: licenses.build.changed,
    cost: licenses.build.price.after,
  },
  retry: {
    laws: retry.law.names.length,
    mutations: retry.law.rejected,
    checks: retry.law.traces.checks,
    ordinary: retry.user.ordinary.total,
    scripted: retry.law.traces.trials,
    real: retry.user.retry.resets,
    host: [
      retry.user.host.before.published.result,
      retry.user.host.after.published.result,
    ],
    cost: retry.pkg.changed,
  },
  cuts: {
    laws: cuts.law.proof.length,
    mutations: cuts.law.rejected,
    sets: cuts.ground.scores,
    price: cuts.plans,
    coverage: [cuts.boundary.found, cuts.boundary.positions],
    asks: cuts.calls,
    order: cuts.sequence.cases.map((c) => [c.local.calls, c.shared.calls]),
    cost: cuts.cost.all,
  },
  reopened: {
    laws: reopened.law.proof.length,
    mutations: reopened.law.rejected,
    trials: reopened.row.trials,
    errors: reopened.row.errors,
    legacy: reopened.prior.total,
    old: reopened.row.old,
    sites: reopened.cost.scoped.sites,
    extra: reopened.cost.extra,
    hidden: reopened.checks.counts,
  },
  footprint: {
    laws: footprint.law.proof.length,
    mutations: footprint.law.rejected,
    cube: footprint.data,
    tests: footprint.suite.suite.tests,
    summary: footprint.summary,
    dependencies: Object.fromEntries(
      Object.entries(footprint.support).map(([key, value]) => [
        key,
        value.global,
      ])
    ),
    cost: footprint.test.price.changes.marker,
  },
  resumed: {
    laws: resumed.law.proof.length,
    mutations: resumed.law.rejected,
    scripts: resumed.actual.paths.scripts,
    tests: resumed.suite.tests,
    examples: resumed.tasks.examples,
    cost: resumed.cost,
    installer: resumed.installer,
    host: resumed.metrics.host,
    nested: resumed.nested,
    protocol: resumed.protocol,
  },
  columns: {
    laws: columns.law.proof.length + columns.identification.proof.length,
    mutations: columns.law.rejected + columns.identification.rejected,
    targets: columns.suite.targets,
    examples: columns.suite.removed,
    probes: columns.actual.cases,
    prices: columns.expected.map((x) => x.price),
    basis: columns.client.metrics.priorGap,
    upper: columns.bound.broader.upper.conservative,
    gap: -columns.bound.broader.room,
  },
  absence: {
    projections: absence.cost.uses.length,
    cases: absence.control.cases,
    laws: absence.law.proof.length + absence.scope.proof.length,
    cost: absence.cost.scoped,
    points: absence.changes,
    plans: absence.local.after.checks.flatMap((x) =>
      x.plans.map((p) => p.price)
    ),
  },
  committed: {
    converted: committed.cost.audit.sites,
    files: committed.cost.audit.files,
    cost: committed.cost.after,
    laws: committed.law.proof.length,
  },
  transfer: {
    counts: transfer.result.summary,
    cost: transfer.added,
    laws: transfer.law.proof.length,
  },
  orbits: {
    counts: orbits.result.summary,
    cost: orbits.added,
    laws: orbits.law.proof.length,
    equations: orbits.equations.proof.length,
  },
  executed: {
    counts: executed.summaries,
    cost: executed.cost,
    complete: executed.complete,
    laws: executed.law.proof.length,
  },
  evolution: {
    history: evolution.history.counts,
    cost: evolution.accounting,
    ledger: evolution.log.all,
    laws: evolution.law.proof.length,
  },
  intervals: {
    cost: intervals.evidence.candidate,
    seen: intervals.evidence.observed,
    laws: intervals.laws.proof.length,
  },
  breadth: {
    cost: breadth.evidence.candidate,
    cases: breadth.evidence.cases,
    laws: breadth.laws.proof.length,
  },
  preference: {
    cost: preference.evidence.cost.after,
    nominal: preference.evidence.observations.least.direct,
    changed: preference.evidence.alternate.observations.least.direct,
    errors: preference.evidence.induction.falseAccepts,
    laws: preference.laws.proof.length,
  },
  grouping: {
    cost: grouping.evidence.candidate,
    total: grouping.evidence.cases,
    laws: grouping.laws.proof.length,
  },
  focus: {
    cost: focus.evidence.candidate,
    total: focus.evidence.cases.total,
    laws: focus.laws.proof.length,
  },
  ports: {
    classes: ports.counts.profiles,
    prior: ports.counts.effects,
    comparisons: ports.counts.trials,
    laws: ports.laws.proof.length,
  },
  languages: {
    classes: languages.cost.joint.count,
    prior: languages.fair,
    comparisons: languages.games.count.pairs,
    laws: languages.laws.proof.length,
  },
  choices: {
    programs: choices.run.total,
    answers: choices.run.result.full.today,
    states: choices.run.result.full.future,
    bits: choices.run.split,
    laws: choices.laws.proof.length,
  },
  supports: {
    cost: supports.run.cost.after,
    cases: supports.tables.counts,
    laws: supports.laws.proof.length,
  },
  optima: {
    cost: optima.run.cost.after,
    cases: optima.tables.counts,
    laws: optima.laws.proof.length,
  },
  conflict: {
    cost: conflict.cost.next,
    features: conflict.out.features,
    laws: conflict.laws.proof.length,
  },
  witness: {
    authored: witness.run.cost.after,
    coverage: witness.cover,
    laws: witness.laws.proof.length,
  },
  disclosure: {
    answers: disclosure.result.total,
    depth: disclosure.result.profiles.joint.plan.depth,
    laws: disclosure.laws.proof.length,
  },
  bounds: {
    authored: bounds.run.cost.after,
    controls: bounds.totals,
    laws: bounds.laws.proof.length,
  },
  replies: {
    shared: replies.price.shared,
    validated: replies.price.validated,
    rows: replies.binary.rows,
    laws: replies.laws.proof.length,
  },
  balance: {
    cost: balance.cost.matched,
    tables: balance.raw.tested,
    wrong: balance.raw.shortWrong,
    proof: balance.laws.proof.length,
  },
  rank: {
    cost: ranks.cost.matched,
    extra: ranks.signed.exact.summaries.artificial,
    programs: ranks.binary.programs,
    proof: ranks.rejected,
  },
  nesting: {
    needed: nesting.study.needed,
    adjusted: nesting.study.profiles[1].scopes.body.gain / 1000,
    missed: nesting.tiny.longer.missed,
    proof: nesting.law.proof.length,
  },
  evidenceJudgment: {
    charged: judgment.run.cost.after,
    proof: judgment.law.proof.length,
    split: judgment.cases.splits,
    checked: judgment.policies.tests * judgment.policies.kinds,
    contexts: judgment.policies.contexts,
  },
  rivalRecovery: {
    bounds: [rival.simple, rival.full],
    sites: rival.additional.tested,
    public: rival.actual.site,
    law: rival.lean.proof.length,
    joint: rival.finite.raised,
  },
  localRecovery: {
    bounds: [forced.bound.runtimeUpper, forced.bound.broadUpper],
    sites: forced.bound.coreScope.count,
    public: forced.actual.site,
    law: forced.law.proof.length,
    joint: forced.model.joint.strict,
  },
  searchEvidence: {
    checked: trace.cases.tested,
    interrupted: trace.cases.cut,
    work: Object.values(trace.api.calls).map((x) => x.steps),
    law: trace.law.proof.length,
    costs: trace.sizes,
  },
  continuations: {
    binary: forest.binary,
    grants: forest.grants,
    costs: forest.sizes,
    law: forest.law.proof.length,
  },
  savedAnswer: {
    checks: memory.run.results,
    limits: memory.observations.limits,
    law: memory.law.proof.length,
  },
  termBasis: {
    truth: terms.domains.truth,
    ordered: terms.domains.trees,
    checks: terms.claims.totals,
    requests: terms.publicChecks.runs,
    law: terms.law.proof.length,
  },
  orderedSearch: {
    comparisons: drained.exercise.comparisons,
    model: drained.live.model,
    law: drained.law.proof.length,
    wide: drained.coverage.wide,
    limited: drained.coverage.limited,
  },
  bootstrap: {
    inventory: seedCoverage(seeded.boot),
    cost: seeded.boot.cost,
    stages: seeded.boot.compiler,
    guards: seeded.compare.counts,
    law: seeded.law.proof.length,
  },
  directions: {
    uses: bindingMode.result.uses,
    after: bindingMode.result.after,
    law: bindingMode.law.proof.length,
  },
  orderedMachine: {
    counts: orderedMachine.cost.screen.counts,
    after: orderedMachine.cost.after,
    law: orderedMachine.law.proof.length,
  },
  symbolic: {
    seed: lifted.seed,
    controls: lifted.controls,
    scale: lifted.scale,
    steps: Object.values(lifted.api.calls).map((x) => x.steps),
    law: lifted.law.proof.length,
    before: lifted.sizes.before,
    after: lifted.sizes.after,
  },
  ground: {
    questions: signs.info.queries,
    edits: signs.info.tests,
    uniform: signs.info.failUniform,
    law: signs.law.proof.length,
  },
  planning: {
    games: plans.binary.tested,
    rows: plans.binary.rows,
    trace: plans.binary.trace,
    grants: plans.grant.families,
    law: plans.law.proof.length,
  },
  match: laterM.summary.counts,
  matchSites: shapes.sites,
  matchTerms: shapes.terms,
  proofKinds: kinds.length,
  acceptedKinds: kinds.filter((x) => x.direct).length,
  recursiveGraphs: rc.cases,
  orderedGraphs: checkGraphs.graphs,
  indexedSearch: wc.candidate.js.nodes,
  indexedPrior: wc.production.js.nodes,
  fixedBranches: activeBranches.fixed,
  handlers: bindings.count.types,
  neutralPolicies: fresh.core.hits + fresh.tool.hits,
  implicit: scoreI.counts,
  implicitNodes: scoreI.cost.nodes,
  minimumChecks: certified.accepted,
  rejections: certified.rejected,
  programWorlds: direct.cases,
  readNodes: changes.combined.nodes,
  scopedNodes: requests.written.nodes,
  scopedPrograms: cross.total,
  stable: cross.distinct === 0,
  symbolicNames: calls.attempted,
  passingCalls: calls.passing,
  fixedExits: exits.fixed.union,
  presenceNet: single.cost.net,
  phaseNet: phase.cost.net,
  phaseNodes: phase.cost.candidate.nodes,
  phaseInferred: phase.cost.inferred,
  consumerUpper: consumer.upper + contract.unique,
  inferred: infer.stats.hits,
  inferNet: infer.cost.net,
  inferNodes: infer.cost.candidate.nodes,
  deltaNodes: deltaLaw.cost.written.nodes,
  signed: deltaLaw.instrument.paths,
  order: deltaLaw.ordered.misses,
  unitNodes: unit.cost.candidate.nodes,
  unitNet: unit.cost.net,
  unitCommonNet: unit.cost.sensitivity.netGroupedBoth,
  atlas: atlas.primary,
  locallyUnique: contract.unique,
  ambiguous: contract.ambiguous,
};
const output = `${logs.map(json).join("\n")}\n`;
const record = `${json({
  revision,
  inputs: initial,
  bun: Bun.version,
  node: exec("node", "--version"),
  lean: exec("lean", "--version"),
  command: `bun ${dir}/verify.mjs`,
  log,
  sha256: sha(output),
  metrics,
})}\n`;

// The Lion proof certifies this finite assessment of the listed candidates.
// File reads and replay above supply the evidence. Requiring a row for every
// observation prevents an empty evidence set from proving that work is open.
function assess() {
  const observation = (subject, key, value) => [
    "observed",
    subject,
    key,
    value,
  ];
  const basis = observation("basis", transcript, sha(record));
  const facts = [
    basis,
    observation("basis", log, sha(output)),
    observation("basis", "revision", revision),
    ...logs.map((row) =>
      observation(
        "replay",
        row.command ?? row.study ?? row.archive,
        sha(json(row))
      )
    ),
    ...Object.entries(candidates).flatMap(([name, values]) =>
      Object.entries(values).map(([key, value]) =>
        observation(name, key, value)
      )
    ),
  ];
  const valid = ["consistent", "S32"];
  const both = ["meets_both", "?candidate"];
  const any = ["meets_both", "?_"];
  const target = ["assessment_open", "S32", "GREENFIELD.1"];
  const required = observation("GF.EXACT", "parity", true);
  const remove = ["retract", required];
  const wrong = ["fact", required.with(3, false)];
  const synthetic = [
    "fact",
    observation("synthetic", "parity", true),
    observation("synthetic", "substantial", true),
  ];
  const split = [
    "fact",
    observation("left", "parity", true),
    observation("right", "substantial", true),
  ];
  return [
    "begin",
    ["relation", "observed", ["subject", "metric", "value"]],
    ["relation", "conflict", ["subject", "metric"]],
    ["relation", "consistent", ["specification"]],
    ["relation", "meets_both", ["candidate"]],
    ["relation", "assessment_open", ["specification", "goal"]],
    ["fact", ...facts],
    [
      "rule",
      ["conflict", "?n", "?k"],
      observation("?n", "?k", "?x"),
      observation("?n", "?k", "?y"),
      ["!=", "?x", "?y"],
    ],
    ["rule", valid, ...facts, ["not", ["conflict", "?_", "?_"]]],
    [
      "rule",
      both,
      valid,
      observation("?candidate", "parity", true),
      observation("?candidate", "substantial", true),
    ],
    ["rule", target, valid, ["not", any]],
    ["define", "cert", ["proof/prove", target]],
    {
      valid: ["proof/valid?", "cert", ["quote", target]],
      proved: ["object/get", "cert", "proved"],
      vacuous: ["object/get", "cert", "vacuous", false],
      wrong: ["proof/valid?", "cert", ["quote", ["meets_both", "GF.EXACT"]]],
      omission: ["assuming", remove, target],
      substitution: ["assuming", remove, wrong, target],
      contradiction: ["assuming", wrong, target],
      stale: [
        "assuming",
        ["retract", basis],
        ["fact", basis.with(3, sha("stale"))],
        target,
      ],
      split: ["assuming", split, any],
      positive: ["assuming", synthetic, ["meets_both", "synthetic"]],
      openWithWinner: ["assuming", synthetic, target],
      winners: ["query", both],
    },
  ];
}
const program =
  "[\n" +
  assess()
    .map((s) => JSON.stringify(s))
    .join(",\n") +
  "\n]\n";
const result = evalLionSync(JSON.parse(program));
invariant.deepEqual(result, {
  valid: true,
  proved: true,
  vacuous: false,
  wrong: false,
  omission: false,
  substitution: false,
  contradiction: false,
  stale: false,
  split: false,
  positive: true,
  openWithWinner: false,
  winners: [],
});
invariant.deepEqual(inputs(), initial, "inputs changed during replay");
for (const [file, data] of [
  [log, output],
  [transcript, record],
  [certificate, program],
]) {
  if (process.argv.includes("--write")) {
    writeFileSync(file, data);
  }
  invariant.equal(digest(file), sha(data), file);
}
console.log(json({ metrics, result }));
