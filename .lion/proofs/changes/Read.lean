import Lean
import Reads

/- The interchange is a natural number n, an ordered family of supports on
   Fin n, and an untrusted search tree. The checker knows neither the user's
   asserted optimum nor the generating algorithm. It recomputes all leaves. -/
open Lean Lion.Conflict
namespace Lion.CheckConflict

def all (n : Nat) := List.ofFn (fun i : Fin n => i)

theorem total (n : Nat) : ∀ i : Fin n, i ∈ all n :=
  fun i => List.mem_ofFn.mpr ⟨i,rfl⟩

theorem frontier {n : Nat} (family : List (List (Fin n)))
    (t : Tree (Fin n)) (xs : List (Cut (Fin n)))
    (checked : replay (first family) empty t = some xs) :
    (∀ d ∈ cheapest (all n) xs, Minimum (Repair family) (all n) d) ∧
    ∀ x, Minimum (Repair family) (all n) x →
      ∃ d ∈ cheapest (all n) xs, ∀ i, d i = x i :=
  minima (positive family) (all n) (total n) t xs checked

theorem observedFrontier {n : Nat} (w : Fin n → Bool) (p : Lion.Reads.Program (Fin n))
    (t : Tree (Fin n)) (xs : List (Cut (Fin n)))
    (checked : replay (Lion.Reads.observe w p) empty t = some xs) :
    (∀ d ∈ cheapest (all n) xs, Minimum (Lion.Reads.Goal w p) (all n) d) ∧
    ∀ x, Minimum (Lion.Reads.Goal w p) (all n) x →
      ∃ d ∈ cheapest (all n) xs, ∀ i, d i = x i :=
  minima (Lion.Reads.sound w p) (all n) (total n) t xs checked

def decision (n : Nat) : Nat → Json → Except String (Lion.Reads.Program (Fin n))
  | 0, _ => throw "invalid program depth"
  | fuel+1, j => do
    if let Json.bool v := j then return .give v
    let [idx,yes,no] := (← j.getArr?).toList | throw "invalid decision"
    let f ← idx.getNat?
    if h : f < n then
      return .ask ⟨f,h⟩ (← decision n fuel yes) (← decision n fuel no)
    throw "index outside supplied basis"

def decodeIds (n : Nat) (j : Json) : Except String (List (Fin n)) := do
  (← j.getArr?).toList.mapM fun x => do
    let i ← x.getNat?
    if h : i < n then return ⟨i, h⟩ else throw "out of range"

def readOracle (n : Nat) (j : Json) : Except String (Oracle (Fin n)) := do
  if let .ok prog := j.getObjVal? "program" then
    let inputs ← (← (← j.getObjVal? "initial").getArr?).mapM Json.getBool?
    if j != Json.mkObj [("size",toJson n), ("initial",toJson inputs),
        ("program",prog),("tree",← j.getObjVal? "tree")] then throw "incorrect fields"
    if h : inputs.size = n then
      let t ← decision n (prog.compress.length+1) prog
      return Lion.Reads.observe (fun i => inputs[i.val]'(h.symm ▸ i.isLt)) t
    throw "wrong number of inputs"
  let f ← j.getObjVal? "family"
  if j != Json.mkObj [("size",toJson n),("family",f),("tree",← j.getObjVal? "tree")] then
    throw "incorrect fields"
  return first (← (← f.getArr?).toList.mapM (decodeIds n))

def decode (n : Nat) : Nat → Json → Except String (Tree (Fin n))
  | 0, _ => throw "too deep"
  | k+1, j => do
    if j == Json.mkObj [("success",.bool true)] then return .success
    if j == Json.mkObj [("pending",.bool true)] then return .unfinished
    let s ← j.getObjVal? "support"
    let c ← j.getObjVal? "children"
    if j != Json.mkObj [("support",s), ("children",c)] then throw "unexpected fields"
    let facts ← decodeIds n s
    let kids ← (← c.getArr?).toList.mapM (decode n k)
    if facts.length != kids.length then throw "incomplete frontier"
    let branches := (facts.zip kids).foldr (fun (i,t) r => Branches.cons i t r) Branches.nil
    return .split facts branches

def check (j : Json) : Except String Json := do
  let n ← (← j.getObjVal? "size").getNat?
  let oracle ← readOracle n j
  let t ← decode n (n+1) (← j.getObjVal? "tree")
  match replay oracle empty t with
  | none => throw "rejected"
  | some leaves =>
    let render := fun (ds : List (Cut (Fin n))) =>
      toJson (ds.map fun d => ((all n).filter d).map Fin.val)
    return Json.mkObj [("all",render leaves),("minima",render (cheapest (all n) leaves))]

end Lion.CheckConflict
#print axioms Lion.CheckConflict.total
#print axioms Lion.CheckConflict.frontier
#print axioms Lion.CheckConflict.observedFrontier

def main : IO Unit := do
  let data ← IO.ofExcept <| Json.parse (← (← IO.getStdin).getLine)
  let xs ← IO.ofExcept data.getArr?
  let replies := xs.map (fun j => (Lion.CheckConflict.check j).toOption)
  IO.println (toJson replies).compress
