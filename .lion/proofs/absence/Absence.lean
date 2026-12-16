import Family

/- GF.ABSENCE. The input lists all occurrences in a common order. Visibility,
   interruption and success are conditions on the edits, at a fixed bound.
   A response describes the probe if reached. Evaluating these descriptions
   as data must not itself perform the probes. -/
namespace Lion.Absence
open Family

structure Row (D A E : Type) where
  item : A
  visible : D
  interrupted : D
  reason : E
  succeeds : D

inductive Event (A E : Type)
  | read (i : Nat) (a : A)
  | found (i : Nat) (a : A)
  | stopped (i : Nat) (e : E)
  | absent

variable {D W A E : Type} (r : Algebra D W) (w : W)

-- Invisible rows do not issue a request, but still have their own index.
def search (i : Nat) : List (Row D A E) → List (Event A E)
  | [] => [.absent]
  | x :: xs =>
    if r.see w x.visible then
      .read i x.item ::
        (if r.see w x.interrupted then [.stopped i x.reason]
         else if r.see w x.succeeds then [.found i x.item]
         else search (i+1) xs)
    else search (i+1) xs

-- A symbolic stream of guarded events. Demand and witness are distinct.
def masks (active : D) (i : Nat) : List (Row D A E) → List (D × Event A E)
  | [] => [(active,.absent)]
  | x :: xs =>
    let ask := r.ops.both active x.visible
    let stop := r.ops.both ask x.interrupted
    let hit := r.ops.both (r.ops.both ask (r.ops.flip x.interrupted)) x.succeeds
    let rest := r.ops.both active (r.ops.flip (r.ops.either hit stop))
    (ask,.read i x.item) :: (stop,.stopped i x.reason) ::
      (hit,.found i x.item) :: masks rest (i+1) xs

def project : List (D × Event A E) → List (Event A E)
  | [] => []
  | (g,e) :: xs => if r.see w g then e :: project xs else project xs

-- Equality of complete traces includes all payloads, indices and multiplicities.
theorem projected (active : D) (i : Nat) (xs : List (Row D A E)) :
    project r w (masks r active i xs) =
      if r.see w active then search r w i xs else [] := by
  induction xs generalizing active i with
  | nil => rw [masks, project, project, search]
  | cons x xs ih =>
    dsimp only [masks, project, search]
    rw [ih]
    repeat first | rw [r.both] | rw [r.flip] | rw [r.either]
    cases r.see w active <;> cases r.see w x.visible <;>
      cases r.see w x.interrupted <;> cases r.see w x.succeeds <;> rfl

theorem prefixAt (i : Nat) (xs : List (Row D A E)) :
    project r w (masks r (r.ops.bit true) i xs) = search r w i xs := by
  rw [projected, r.bit, if_pos rfl]

-- Absence is certified only by exhaustion. No verdict on interruption.
def verdict : List (Event A E) → Option Bool
  | [] => none
  | .read _ _ :: xs => verdict xs
  | .found _ _ :: _ => some false
  | .stopped _ _ :: _ => none
  | .absent :: _ => some true

-- Three independent observations of the input. The count is a bag count,
-- not a count of distinct values. Ignore matches beneath errors, but the
-- resulting zero test still requires a completeness check.
def count : List (Row D A E) → Nat
  | [] => 0
  | x :: xs =>
    if r.see w x.visible && !r.see w x.interrupted && r.see w x.succeeds then Nat.succ (count xs)
    else count xs

def total : List (Row D A E) → Prop
  | [] => True
  | x :: xs => (r.see w x.visible = true → r.see w x.interrupted = false) ∧ total xs

def union : List (Row D A E) → D
  | [] => r.ops.bit false
  | x :: xs =>
    let ready := r.ops.both x.visible (r.ops.flip x.interrupted)
    r.ops.either (r.ops.both ready x.succeeds) (union xs)

theorem exactZero (i : Nat) (xs : List (Row D A E)) :
    verdict (search r w i xs) = some true ↔ count r w xs = 0 ∧ total r w xs := by
  induction xs generalizing i with
  | nil => exact ⟨fun _ => ⟨rfl, trivial⟩,fun _ => rfl⟩
  | cons x xs ih =>
    rw [search, count, total]
    cases v : r.see w x.visible with
    | false =>
      change (verdict (search r w (i+1) xs) = some true ↔
        count r w xs = 0 ∧ (false = true → _) ∧ _)
      refine Iff.trans (ih _) ?_
      exact ⟨fun h => ⟨h.1,fun no => Bool.noConfusion no,h.2⟩,fun h => ⟨h.1,h.2.2⟩⟩
    | true =>
      rw [if_pos rfl, verdict]
      cases t : r.see w x.interrupted with
      | true => exact ⟨fun h => Option.noConfusion h,fun h => Bool.noConfusion (h.2.1 rfl)⟩
      | false =>
        cases m : r.see w x.succeeds with
        | true =>
          exact ⟨fun h => Bool.noConfusion (Option.some.inj h),fun h => Nat.noConfusion h.1⟩
        | false =>
          exact ⟨fun h => ⟨((ih _).mp h).1,fun _ => rfl,((ih _).mp h).2⟩,
                 fun h => (ih _).mpr ⟨h.1,h.2.2⟩⟩

theorem unionZero (xs : List (Row D A E)) :
    r.see w (r.ops.flip (union r xs)) = true ↔ count r w xs = 0 := by
  induction xs with
  | nil => rw [union, r.flip, r.bit, count]; exact ⟨fun _ => rfl,fun _ => rfl⟩
  | cons x xs ih =>
    rw [r.flip] at ih
    rw [union, r.flip, r.either, r.both, r.both, r.flip, count]
    cases r.see w x.visible && !r.see w x.interrupted && r.see w x.succeeds with
    | false => exact ih
    | true => exact ⟨fun h => Bool.noConfusion h,fun h => Nat.noConfusion h⟩

theorem absence (i : Nat) (xs : List (Row D A E)) :
    verdict (project r w (masks r (r.ops.bit true) i xs)) = some true ↔
    r.see w (r.ops.flip (union r xs)) = true ∧ total r w xs := by
  rw [prefixAt]
  refine Iff.trans (exactZero r w i xs) ?_
  exact ⟨fun h => ⟨(unionZero r w xs).mpr h.1,h.2⟩,
         fun h => ⟨(unionZero r w xs).mp h.1,h.2⟩⟩

theorem complete (i : Nat) (xs : List (Row D A E)) (ok : total r w xs) :
    verdict (search r w i xs) = some (r.see w (r.ops.flip (union r xs))) := by
  induction xs generalizing i with
  | nil => rw [union, r.flip, r.bit]; rfl
  | cons x xs ih =>
    rw [total] at ok
    rw [r.flip, union, r.either, r.both, r.both, r.flip, search]
    have tail := ih (i+1) ok.2
    rw [r.flip] at tail
    cases h : r.see w x.visible with
    | false => exact tail
    | true =>
      rw [if_pos rfl, verdict, ok.1 h]
      cases r.see w x.succeeds with
      | true => rfl
      | false => exact tail

-- A suffix cannot add reads, change a witness or rescue a failed prefix.
theorem committed (i : Nat) (xs ys : List (Row D A E))
    (stop : verdict (search r w i xs) ≠ some true) :
    search r w i (xs ++ ys) = search r w i xs := by
  induction xs generalizing i with
  | nil => exact False.elim (stop rfl)
  | cons x xs ih =>
    rw [List.cons_append, search, search]
    rw [search] at stop
    cases v : r.see w x.visible with
    | false =>
      rw [v] at stop
      exact ih _ stop
    | true =>
      rw [v, if_pos rfl, verdict] at stop
      rw [if_pos rfl, if_pos rfl]
      cases h : r.see w x.interrupted with
      | true => rfl
      | false =>
        cases p : r.see w x.succeeds with
        | true => rfl
        | false =>
          rw [h, p] at stop
          exact congrArg (List.cons (.read i x.item)) (ih _ stop)

-- A different physical schedule. Bill one unit for each visible read.
-- The complete fold issues later requests even after a success.
def drain : List (Row D A E) → Nat × Option Bool
  | [] => (0,some true)
  | x :: xs =>
    if r.see w x.visible then
      if r.see w x.interrupted then (1,none)
      else
        let tail := drain xs
        (tail.1 + 1, tail.2.map (fun absent => !r.see w x.succeeds && absent))
    else drain xs

theorem drainTotal (i : Nat) (xs : List (Row D A E)) (ok : total r w xs) :
    (drain r w xs).2 = verdict (search r w i xs) := by
  rw [complete r w i xs ok]
  induction xs with
  | nil => rw [union, r.flip, r.bit]; rfl
  | cons x xs ih =>
    rw [total] at ok
    have tail := ih ok.2
    rw [r.flip] at tail
    rw [drain, union, r.flip, r.either, r.both, r.both, r.flip]
    cases h : r.see w x.visible with
    | false => exact tail
    | true =>
      rw [if_pos rfl, ok.1 h, if_neg (by decide : ¬false = true)]
      dsimp only
      rw [tail]
      cases r.see w x.succeeds <;> rfl

-- A nonconstant request on the completed match bit determines its sign.
-- The bound on a question is the union or intersection of its answers on
-- both endpoints. At the undecided interval both Boolean inputs occur.
def positive (q : Bool → Bool) := q true

def child (q : Bool → Bool) (upper : Bool) :=
  if positive q then upper else !upper

def bound (q : Bool → Bool) (upper lo hi : Bool) :=
  if upper then q lo || q hi else q lo && q hi

theorem sign (q : Bool → Bool) (ok : q true ≠ q false) (b : Bool) :
    q b = if positive q then b else !b := by
  unfold positive
  cases b <;> cases h : q true <;> cases l : q false <;>
    first | rfl | exact False.elim (ok (h.trans l.symm))

theorem switch (q : Bool → Bool) (ok : q true ≠ q false) (upper lo hi : Bool)
    (ordered : lo = true → hi = true) :
    q (if child q upper then hi else lo) = bound q upper lo hi := by
  unfold child bound
  rw [sign q ok _, sign q ok lo, sign q ok hi]
  cases positive q <;> cases upper <;> cases lo <;> cases hi <;>
    first | rfl | exact Bool.noConfusion (ordered rfl)

theorem forced (q : Bool → Bool) (ok : q true ≠ q false) (upper readUpper : Bool)
    (right : q readUpper = bound q upper false true) :
    readUpper = child q upper := by
  have h := switch q ok upper false true (fun _ => rfl)
  have agree : q readUpper = q (child q upper) := by
    rw [right, ← h]
    cases child q upper <;> rfl
  cases readUpper <;> cases e : child q upper <;> rw [e] at agree <;>
    first | rfl | exact False.elim (ok agree) | exact False.elim (ok agree.symm)

namespace Controls

def scalar : Algebra Bool Unit where
  ops := Signed.scalar
  see _ x := x
  bit _ _ := rfl
  both _ _ _ := rfl
  either _ _ _ := rfl
  flip _ _ := rfl

def yes (x : Nat) : Row Bool Nat Bool := ⟨x,true,false,false,true⟩
def no : Row Bool Nat Bool := ⟨7,true,false,false,false⟩
def fault : Row Bool Nat Bool := ⟨8,true,true,true,true⟩

theorem order :
    drain scalar () [yes 3,yes 4] = drain scalar () [yes 4,yes 3] ∧
    search scalar () 0 [yes 3,yes 4] ≠ search scalar () 0 [yes 4,yes 3] := by
  refine ⟨rfl, ?_⟩
  intro h
  have e : (3 : Nat) = 4 := congrArg (fun xs => match xs with
    | .read _ a :: _ => a | _ => 0) h
  exact (by decide : (3 : Nat) ≠ 4) e

theorem duplicate :
    count scalar () [no,yes 7,yes 7] = 2 ∧
    search scalar () 0 [no,yes 7,yes 7] = [.read 0 7,.read 1 7,.found 1 7] :=
  ⟨rfl,rfl⟩

theorem interruption :
    count scalar () [fault] = 0 ∧
    search scalar () 0 [fault] = [.read 0 8,.stopped 0 true] ∧
    verdict (search scalar () 0 [fault]) = none :=
  ⟨rfl,rfl,rfl⟩

theorem chargedSuffix :
    search scalar () 0 [yes 3,no] = [.read 0 3,.found 0 3] ∧
    drain scalar () [yes 3,no] = (2,some false) :=
  ⟨rfl,rfl⟩

theorem failingSuffix :
    search scalar () 0 [yes 3,fault] = [.read 0 3,.found 0 3] ∧
    drain scalar () [yes 3,fault] = (2,none) :=
  ⟨rfl,rfl⟩

end Controls

#print axioms projected
#print axioms prefixAt
#print axioms exactZero
#print axioms unionZero
#print axioms absence
#print axioms complete
#print axioms committed
#print axioms drainTotal
#print axioms sign
#print axioms switch
#print axioms forced
#print axioms Controls.order
#print axioms Controls.duplicate
#print axioms Controls.interruption
#print axioms Controls.chargedSuffix
#print axioms Controls.failingSuffix

end Lion.Absence
