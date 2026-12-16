import Retry

open Lion.Retry

-- Emit one JSON line with the two folds on both controllers. Codes
-- distinguish typed failures by identity, including a nominal lookalike.
def event : Nat → Reply Nat
  | 0 => .ok
  | 1 => .batch []
  | 2 => .batch [12]
  | 3 => .batch [22,22]
  | 4 => .fault .escape
  | _ => .fault (.typed 0)

def trial {S A : Type} (engine : Program Nat S A) (encode : A → List Nat)
    (chosen : Bodies) (s : S) (script : List Nat) : Nat → List (List Nat)
  | 0 => [[99]]
  | n+1 =>
    let advance := fun i rest => trial engine encode chosen (engine.feed s i) rest n
    let take := fun _ : Unit => advance (event (script.headD 0)) script.tail
    match engine.observe s with
    | .choose bs => (10::bs) :: advance (.selected chosen) script
    | .allocate f => [11, f.toNat] :: advance .ok script
    | .enter f b => [12, f.toNat, b] :: take ()
    | .more f b => [13, f.toNat, b] :: take ()
    | .reset => [14] :: advance .ok script
    | .done a => [15 :: encode a]
    | .failed .escape => [[16]]
    | .failed (.typed 0) => [[17]]
    | .failed _ => [[98]]

def words : Nat → List (List Nat)
  | 0 => [[]]
  | n+1 => (words n).flatMap fun xs => (List.range 6).map (· :: xs)

def main : IO Unit := do
  let shapes : List (Bodies × Bodies) :=
    [([], [2]), ([3], [2]), ([3,4], [1,2]), ([3], [])]
  for (base, chosen) in shapes do
    let scripts : List (List Nat) := words 4 ++ [[2,4,3,0,4], [1,2,3,4,2,1,0,0], [2,0,4,3,0,0]]
    for xs in scripts do
      let a := trial (source count) (fun b => [b.toNat]) chosen (.select base) xs 32
      let b := trial (target bit) (fun b => [b.toNat]) chosen (.init base) xs 32
      let c := trial (source listing) id chosen (.select base) xs 32
      let d := trial (target listing) id chosen (.init base) xs 32
      if a != b || c != d then throw (IO.userError "controller disagreement")
      IO.println s!"[{base},{chosen},{xs},{a},{c}]"
