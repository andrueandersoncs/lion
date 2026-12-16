import Behavior

/- Compare fresh trees at the same logical package root. The host supplies
   immutable directories. No digest is used to decide equality. -/
open Lion.Parity

private instance : DecidableEq ByteArray :=
  fun ⟨a⟩ ⟨b⟩ =>
    if h : a = b then isTrue (congrArg ByteArray.mk h)
    else isFalse (fun eq => h (congrArg ByteArray.data eq))

private def loadModules (root : System.FilePath) : IO Modules := do
  let mut modules : Array (String × ByteArray) := #[]
  for f in ← root.walkDir do
    if !(← f.isDir) then
      let name := f.toString.drop (root.toString.length + 1)
      modules := modules.push (name, ← IO.FS.readBinFile f)
  return (modules.qsort (fun a b => a.1 < b.1)).toList

def samePackage (original generated : Modules) : Bool :=
  decide (generated = original)

theorem checkedPackage (original generated : Modules)
    (ok : samePackage original generated = true)
    {Context Observation : Type} (observe : Modules → Context → Observation) :
    ∀ c, observe generated c = observe original c :=
  exactGeneration id generated original (show generated = original from of_decide_eq_true ok) observe

#print axioms checkedPackage

def main (args : List String) : IO Unit := do
  let [a,b] := args | throw <| IO.userError "expected two directories"
  let original ← loadModules a
  let generated ← loadModules b
  unless original.any (fun f => f.1 == "dist/index.mjs") do
    throw <| IO.userError "missing compiled entry point"
  unless samePackage original generated do
    throw <| IO.userError "unequal package trees"
  IO.println s!"checked {original.length} files"
