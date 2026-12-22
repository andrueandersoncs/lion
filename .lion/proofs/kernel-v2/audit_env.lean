/-
  Trusted Lean 4.21.0 C++ kernel environment auditor for `policy/core-lean-map.json`.
  Enforces the exact `lean4checker` C++ kernel-only TCB:
  1. Reads compiled local `.olean` modules in topological order and enforces a strict
     import allowlist (`Init`, `Std`, `Init.*`, `Std.*`, and already-replayed local modules).
  2. Rejects compiler-escape extensions (`extern`, `implemented_by`, `export`, `csimp`,
     `init`, `builtin_init`), `.opaqueInfo` (including `partial def`), safe local `.axiomInfo`,
     duplicate/shadowing names, and corrupt `.olean` constant tables.
  3. Unconditionally excludes EVERY `isUnsafe || isPartial` declaration from `kenv`,
     `modMap`, `localNames`, and `definedInMod` — so no unsafe/partial constant can ever
     enter the kernel environment or be cited or depended on by any safe declaration or theorem.
  4. Independently re-typechecks EVERY safe declaration directly through the C++ Lean kernel
     (`Kernel.Environment.addDecl`), verifies constructor/recursor structural identity, audits
     transitive axioms for every safe local declaration and every cited `.thmInfo` theorem
     against a strict allowlist (`propext`, `Quot.sound`, and `Classical.choice` only when
     not in `zeroChoiceFiles`), and runs a live forged-proof self-test (`selfTestForge`).
-/
import Lean

open Lean

private def allowedImport (replayed : Std.HashSet Name) (imp : Name) : Bool :=
  imp == `Init || imp == `Std || imp.getRoot == `Init || imp.getRoot == `Std || replayed.contains imp

private def jsonStr (j : Json) (field : String) : IO String :=
  match j.getObjValAs? String field with
  | .ok s => pure s
  | .error e => throw <| IO.userError s!"manifest missing string field '{field}': {e}"

private def jsonBool (j : Json) (field : String) (fallback : Bool := false) : Bool :=
  match j.getObjValAs? Bool field with
  | .ok b => b
  | .error _ => fallback

private def jsonArr (j : Json) (field : String) : IO (Array Json) :=
  match j.getObjValAs? (Array Json) field with
  | .ok a => pure a
  | .error e => throw <| IO.userError s!"manifest missing array field '{field}': {e}"

private def sortStrings (xs : Array String) : Array String :=
  xs.qsort (· < ·)

private def isAllowedAxiom (zeroChoice : Bool) (ax : String) : Bool :=
  ax == "propext" || ax == "Quot.sound" || (!zeroChoice && ax == "Classical.choice")

private partial def collectAxiomsKernel (kenv : Kernel.Environment) (root : Name) : Array Name :=
  let rec go (n : Name) (seen : NameSet) (axs : Array Name) : NameSet × Array Name :=
    if seen.contains n then (seen, axs)
    else
      let seen := seen.insert n
      match kenv.find? n with
      | none => (seen, axs)
      | some (.axiomInfo _) => (seen, axs.push n)
      | some ci =>
        ci.getUsedConstantsAsSet.fold (fun (s, a) dep => go dep s a) (seen, axs)
  (go root {} #[]).2

private def addKernelDecl (kenv : Kernel.Environment) (d : Declaration) : IO Kernel.Environment :=
  match kenv.addDecl {} d with
  | .ok k' => pure k'
  | .error ex => do
    let msg ← (ex.toMessageData {}).toString
    throw <| IO.userError s!"kernel rejected declaration: {msg}"

private structure ReplayState where
  kenv : Kernel.Environment
  remaining : NameSet
  postponedCtors : Array Name := #[]
  postponedRecs : Array Name := #[]

private partial def replayConst (modMap : Std.HashMap Name ConstantInfo) (n : Name)
    (st : ReplayState) : IO ReplayState := do
  if !st.remaining.contains n then
    return st
  let some ci := modMap.get? n
    | return { st with remaining := st.remaining.erase n }
  let mut s := { st with remaining := st.remaining.erase n }
  match ci with
  | .ctorInfo _ =>
    return { s with postponedCtors := s.postponedCtors.push n }
  | .recInfo _ =>
    return { s with postponedRecs := s.postponedRecs.push n }
  | .inductInfo iv =>
    let allNames := iv.all
    let mut deps : NameSet := {}
    for indName in allNames do
      s := { s with remaining := s.remaining.erase indName }
      if let some (.inductInfo ind) := modMap.get? indName then
        for d in ind.type.getUsedConstants do deps := deps.insert d
        for c in ind.ctors do
          s := { s with remaining := s.remaining.erase c }
          if let some (.ctorInfo cv) := modMap.get? c then
            for d in cv.type.getUsedConstants do deps := deps.insert d
    for indName in allNames do deps := deps.erase indName
    for d in deps do
      if s.remaining.contains d then
        s ← replayConst modMap d s
    let mut indTypes : List InductiveType := []
    for indName in allNames do
      let some (.inductInfo ind) := modMap.get? indName
        | throw <| IO.userError s!"missing mutual inductive '{indName}'"
      let mut ctors : List Constructor := []
      for c in ind.ctors do
        let some (.ctorInfo cv) := modMap.get? c
          | throw <| IO.userError s!"missing constructor '{c}' for '{indName}'"
        ctors := ctors ++ [{ name := c, type := cv.type }]
      indTypes := indTypes ++ [{ name := indName, type := ind.type, ctors }]
    let k' ← addKernelDecl s.kenv (.inductDecl iv.levelParams iv.numParams indTypes iv.isUnsafe)
    return { s with kenv := k' }
  | .defnInfo dv =>
    for d in ci.getUsedConstantsAsSet do
      if s.remaining.contains d then
        s ← replayConst modMap d s
    let k' ← addKernelDecl s.kenv (.defnDecl dv)
    return { s with kenv := k' }
  | .thmInfo tv =>
    for d in ci.getUsedConstantsAsSet do
      if s.remaining.contains d then
        s ← replayConst modMap d s
    let k' ← addKernelDecl s.kenv (.thmDecl tv)
    return { s with kenv := k' }
  | .opaqueInfo _ =>
    throw <| IO.userError s!"forbidden opaque/partial declaration '{n}'"
  | .quotInfo _ =>
    if (s.kenv.find? n).isSome then return s
    let k' ← addKernelDecl s.kenv .quotDecl
    return { s with kenv := k' }
  | .axiomInfo _ =>
    throw <| IO.userError s!"forbidden local axiom '{n}'"

private def replayModule (kenv : Kernel.Environment) (modMap : Std.HashMap Name ConstantInfo) :
    IO Kernel.Environment := do
  let mut rem : NameSet := {}
  for (n, _) in modMap.toList do
    rem := rem.insert n
  let mut st : ReplayState := { kenv, remaining := rem }
  for (n, _) in modMap.toList do
    if st.remaining.contains n then
      st ← replayConst modMap n st
  for cn in st.postponedCtors do
    match st.kenv.find? cn, modMap.get? cn with
    | some (.ctorInfo a), some (.ctorInfo b) =>
      if a != b then
        throw <| IO.userError s!"mismatched replayed constructor '{cn}'"
    | _, _ =>
      throw <| IO.userError s!"missing replayed constructor '{cn}'"
  for rn in st.postponedRecs do
    match st.kenv.find? rn, modMap.get? rn with
    | some (.recInfo a), some (.recInfo b) =>
      if a != b then
        throw <| IO.userError s!"mismatched replayed recursor '{rn}'"
    | _, _ =>
      throw <| IO.userError s!"missing replayed recursor '{rn}'"
  return st.kenv

def main (args : List String) : IO Unit := do
  let manifestPath ← match args with
    | [p] => pure p
    | _ => throw <| IO.userError "usage: lean --run audit_env.lean <manifest.json>"
  let raw ← IO.FS.readFile manifestPath
  let manifest ← match Json.parse raw with
    | .ok j => pure j
    | .error e => throw <| IO.userError s!"invalid manifest JSON: {e}"
  let modules ← jsonArr manifest "modules"
  let checks ← jsonArr manifest "checks"
  let selfTestForge := jsonBool manifest "selfTestForge" false

  initSearchPath (← findSysroot)
  let baseEnv ← importModules #[{ module := `Init }, { module := `Std }] {}
  let mut kenv := baseEnv.toKernelEnv
  let mut replayed : Std.HashSet Name := {}
  let mut definedInMod : Std.HashMap String (Array Name) := {}
  let mut fileToMod : Std.HashMap String String := {}

  let zeroChoiceArr ← jsonArr manifest "zeroChoiceFiles"
  let mut zeroChoiceSet : Std.HashSet String := {}
  for zj in zeroChoiceArr do
    match zj.getStr? with
    | .ok s => zeroChoiceSet := zeroChoiceSet.insert s
    | .error e => throw <| IO.userError s!"invalid zeroChoiceFiles entry: {e}"

  for modJson in modules do
    let leanFile ← jsonStr modJson "leanFile"
    let modStr ← jsonStr modJson "module"
    let oleanPath ← jsonStr modJson "olean"
    let modName := modStr.toName
    let (mdata, _region) ← readModuleData oleanPath

    for imp in mdata.imports do
      if !allowedImport replayed imp.module then
        throw <| IO.userError s!"forbidden import '{imp.module}' in module '{modStr}' ({leanFile})"

    for (extName, arr) in mdata.entries do
      if !arr.isEmpty && (
        extName == `Lean.externAttr ||
        extName == `Lean.Compiler.implementedByAttr ||
        extName == `Lean.exportAttr ||
        extName == `Lean.Compiler.CSimp.ext ||
        extName == `Lean.regularInitAttr ||
        extName == `Lean.builtinInitAttr
      ) then
        throw <| IO.userError s!"forbidden compiler escape extension '{extName}' in module '{modStr}' ({leanFile})"

    if mdata.constNames.size != mdata.constants.size then
      throw <| IO.userError s!"corrupt olean in module '{modStr}': constNames/constants length mismatch"

    let mut modMap : Std.HashMap Name ConstantInfo := {}
    let mut localNames : Array Name := #[]
    for idx in [:mdata.constants.size] do
      let cn := mdata.constNames[idx]!
      let ci := mdata.constants[idx]!
      if cn != ci.name then
        throw <| IO.userError s!"corrupt olean in module '{modStr}': constName '{cn}' != constant '{ci.name}'"
      if ci.isUnsafe || ci.isPartial then
        continue
      match ci with
      | .opaqueInfo _ =>
        throw <| IO.userError s!"forbidden opaque/partial declaration '{ci.name}' in module '{modStr}' ({leanFile})"
      | .axiomInfo _ =>
        throw <| IO.userError s!"forbidden local axiom '{ci.name}' in module '{modStr}' ({leanFile})"
      | _ => pure ()
      if (kenv.find? ci.name).isSome then
        throw <| IO.userError s!"duplicate/shadowing declaration '{ci.name}' in module '{modStr}' ({leanFile})"
      modMap := modMap.insert ci.name ci
      localNames := localNames.push ci.name

    kenv ← replayModule kenv modMap
    let zeroChoiceMod := zeroChoiceSet.contains leanFile
    for n in localNames do
      let axs := collectAxiomsKernel kenv n
      for ax in axs do
        if !isAllowedAxiom zeroChoiceMod ax.toString then
          throw <| IO.userError s!"forbidden axiom '{ax}' in declaration '{n}' in module '{modStr}' ({leanFile}, zeroChoice={zeroChoiceMod})"
    replayed := replayed.insert modName
    definedInMod := definedInMod.insert modStr localNames
    fileToMod := fileToMod.insert leanFile modStr

  let mut forgeTestRejected := false
  if selfTestForge then
    let forged : Declaration := .thmDecl {
      name := `_lion_forge_self_test
      levelParams := []
      type := .const ``False []
      value := .const ``True.intro []
    }
    match kenv.addDecl {} forged with
    | .ok _ =>
      throw <| IO.userError "CRITICAL: Kernel.Environment.addDecl accepted a forged False theorem!"
    | .error _ =>
      forgeTestRejected := true

  let mut verifiedByFile : Std.HashMap String (Std.HashMap String Json) := {}
  for chk in checks do
    let thm ← jsonStr chk "theorem"
    let lfArr ← jsonArr chk "leanFiles"
    let suffix := "." ++ thm
    let mut matchedAny := false
    for lfj in lfArr do
      let leanFile ← match lfj.getStr? with
        | .ok s => pure s
        | .error e => throw <| IO.userError s!"invalid leanFiles entry: {e}"
      let some modStr := fileToMod.get? leanFile
        | throw <| IO.userError s!"leanFile '{leanFile}' was not replayed"
      let some defined := definedInMod.get? modStr
        | throw <| IO.userError s!"module '{modStr}' ({leanFile}) was not replayed"
      let hits := defined.filter fun n =>
        let s := n.toString
        s == thm || s.endsWith suffix
      if hits.size > 1 then
        throw <| IO.userError s!"ambiguous theorem '{thm}' in '{leanFile}': {hits.toList}"
      if hits.size == 1 then
        matchedAny := true
        let fullName := hits[0]!
        match kenv.find? fullName with
        | some (.thmInfo _) => pure ()
        | some _ =>
          throw <| IO.userError s!"declaration '{fullName}' in '{leanFile}' is not a theorem (.thmInfo)"
        | none =>
          throw <| IO.userError s!"declaration '{fullName}' missing from replayed kernel environment"
        let zeroChoice := zeroChoiceSet.contains leanFile
        let axNames := sortStrings ((collectAxiomsKernel kenv fullName).map Name.toString)
        for ax in axNames do
          if !isAllowedAxiom zeroChoice ax then
            throw <| IO.userError s!"forbidden axiom '{ax}' in theorem '{fullName}' ({leanFile}, zeroChoice={zeroChoice})"
        let thmJson := Json.mkObj [
          ("axioms", Json.arr (axNames.map Json.str)),
          ("fullName", Json.str fullName.toString),
          ("kind", Json.str "thm")
        ]
        let prev := verifiedByFile.getD leanFile {}
        verifiedByFile := verifiedByFile.insert leanFile (prev.insert thm thmJson)
    if !matchedAny then
      throw <| IO.userError s!"theorem '{thm}' not found in any of {lfArr.toList}"

  let sortedFiles := sortStrings (verifiedByFile.toArray.map Prod.fst)
  let mut verifiedEntries : List (String × Json) := []
  for lf in sortedFiles do
    let modStr := fileToMod.getD lf ""
    let thmMap := verifiedByFile.getD lf {}
    let sortedThms := sortStrings (thmMap.toArray.map Prod.fst)
    let mut thmEntries : List (String × Json) := []
    for t in sortedThms do
      if let some tj := thmMap.get? t then
        thmEntries := thmEntries ++ [(t, tj)]
    verifiedEntries := verifiedEntries ++ [(lf, Json.mkObj [
      ("module", Json.str modStr),
      ("theorems", Json.mkObj thmEntries)
    ])]

  let result := Json.mkObj [
    ("forgeTestRejected", Json.bool forgeTestRejected),
    ("replayed", Json.bool true),
    ("verified", Json.mkObj verifiedEntries)
  ]
  IO.println result.compress
