import Std

/- GF.CHANGES. The facts are the allowed deletion coordinates. A finite
   inventory below assigns unit cost to each coordinate. A goal can include
   admissibility conditions and need not be monotone. A sound oracle returns
   none only for success or supplies a remaining conflict that *every*
   successful extension must hit. A computation that ran out of work must
   supply unfinished, never a claim that no repair exists. -/
namespace Lion.Conflict

variable {F : Type}

abbrev Cut (F : Type) := F → Bool
abbrev Oracle (F : Type) := Cut F → Option (List F)

def empty : Cut F := fun _ => false

def Extends (d x : Cut F) := ∀ f, d f = true → x f = true
def Hit (x : Cut F) (facts : List F) := ∃ f ∈ facts, x f = true
def Live (x : Cut F) (facts : List F) := ∀ f ∈ facts, x f = false

structure Sound (goal : Cut F → Prop) (oracle : Oracle F) : Prop where
  success : ∀ d, oracle d = none → goal d
  conflict : ∀ d fs, oracle d = some fs →
    Live d fs ∧ ∀ x, Extends d x → goal x → Hit x fs

-- The live support persists if every supporting fact is untouched.
theorem persists {goal : Cut F → Prop} {oracle : Oracle F} (sound : Sound goal oracle)
    (d x : Cut F) (fs : List F) (reported : oracle d = some fs)
    (grows : Extends d x) (untouched : Live x fs) : ¬goal x := by
  intro success
  obtain ⟨f, member, removed⟩ := (sound.conflict d fs reported).2 x grows success
  exact Bool.noConfusion ((untouched f member).symm.trans removed)

theorem failing {goal : Cut F → Prop} {oracle : Oracle F} (sound : Sound goal oracle)
    (d : Cut F) (fs : List F) (reported : oracle d = some fs) : ¬goal d :=
  persists sound d d fs reported (fun _ h => h) (sound.conflict d fs reported).1

-- These raw trees carry no validity proof. The ordered branch list can
-- contain the wrong labels, missing children or unverified subsearches.
mutual
inductive Tree (F : Type) where
  | success
  | unfinished
  | split (facts : List F) (children : Branches F)

inductive Branches (F : Type) where
  | nil
  | cons (fact : F) (child : Tree F) (rest : Branches F)
end

abbrev Result (F : Type) := Option (List (Cut F))

def combine : Result F → Result F → Result F
  | some xs, some ys => some (xs ++ ys)
  | _, _ => none

-- No leaf has to store its claimed removals. Replay reconstructs them
-- from the path, in the order dictated by the independent oracle.
section Check
variable [DecidableEq F]

def remove (d : Cut F) (f : F) : Cut F :=
  fun g => if g = f then true else d g

mutual
def replay (oracle : Oracle F) (d : Cut F) : Tree F → Result F
  | .success => if oracle d = none then some [d] else none
  | .unfinished => none
  | .split fs children =>
    if oracle d = some fs then checkBranches oracle d fs children else none

def checkBranches (oracle : Oracle F) (d : Cut F) (facts : List F) :
    Branches F → Result F
  | .nil => match facts with
    | [] => some []
    | _ :: _ => none
  | .cons f child rest => match facts with
    | [] => none
    | g :: gs =>
      if f = g then
        combine (replay oracle (remove d f) child) (checkBranches oracle d gs rest)
      else none
end

-- A successful leaf covers its successful supersets for the purpose of
-- finding minima. It makes no claim that *all* its supersets succeed.
def Covers (goal region : Cut F → Prop) (leaves : List (Cut F)) :=
  (∀ d ∈ leaves, goal d) ∧
  ∀ x, goal x → region x → ∃ d ∈ leaves, Extends d x

omit [DecidableEq F] in
private theorem appendMember (x : Cut F) (xs ys : List (Cut F)) :
    x ∈ xs ++ ys ↔ x ∈ xs ∨ x ∈ ys := by
  induction xs with
  | nil =>
    constructor
    · intro h; exact .inr h
    · rintro (h | h)
      · cases h
      · exact h
  | cons a xs ih =>
    constructor
    · intro h
      cases h with
      | head => exact .inl (.head _)
      | tail _ h =>
        cases ih.mp h with
        | inl hx => exact .inl (.tail _ hx)
        | inr hy => exact .inr hy
    · rintro (h | h)
      · cases h with
        | head => exact .head _
        | tail _ h => exact .tail _ (ih.mpr (.inl h))
      · exact .tail _ (ih.mpr (.inr h))

private theorem extendAt (d x : Cut F) (f : F)
    (grows : Extends d x) (removed : x f = true) : Extends (remove d f) x := by
  intro g h
  unfold remove at h
  by_cases eq : g = f
  · exact eq.symm ▸ removed
  · rw [if_neg eq] at h
    exact grows g h

private theorem join {goal : Cut F → Prop} {d : Cut F} {f : F}
    {fs : List F} {xs ys : List (Cut F)}
    (left : Covers goal (Extends (remove d f)) xs)
    (right : Covers goal (fun x => Extends d x ∧ Hit x fs) ys) :
    Covers goal (fun x => Extends d x ∧ Hit x (f :: fs)) (xs ++ ys) := by
  constructor
  · intro candidate found
    cases (appendMember _ _ _).mp found with
    | inl h => exact left.1 candidate h
    | inr h => exact right.1 candidate h
  · rintro x success ⟨grows, a, hit, removed⟩
    cases hit with
    | head =>
      obtain ⟨p, leaf, sub⟩ := left.2 x success (extendAt d x f grows removed)
      exact ⟨p, (appendMember _ _ _).mpr (.inl leaf), sub⟩
    | tail _ hit =>
      obtain ⟨p, leaf, sub⟩ := right.2 x success ⟨grows, a, hit, removed⟩
      exact ⟨p, (appendMember _ _ _).mpr (.inr leaf), sub⟩

variable {goal : Cut F → Prop} {oracle : Oracle F}

mutual
theorem coverage (sound : Sound goal oracle) (d : Cut F) (tree : Tree F)
    (leaves : List (Cut F)) (accepted : replay oracle d tree = some leaves) :
    Covers goal (Extends d) leaves := by
  cases tree with
  | unfinished => cases accepted
  | success =>
    rw [replay] at accepted
    split at accepted
    · rename_i pass
      cases accepted
      constructor
      · intro x hx
        cases hx with
        | head => exact sound.success d pass
        | tail _ h => cases h
      · intro x _ grows
        exact ⟨d, .head _, grows⟩
    · cases accepted
  | split fs children =>
    rw [replay] at accepted
    split at accepted
    · rename_i reported
      have checked := branches sound d fs children leaves accepted
      refine ⟨checked.1, ?_⟩
      intro x success grows
      exact checked.2 x success ⟨grows, (sound.conflict d fs reported).2 x grows success⟩
    · cases accepted

theorem branches (sound : Sound goal oracle) (d : Cut F) (fs : List F)
    (children : Branches F) (leaves : List (Cut F))
    (accepted : checkBranches oracle d fs children = some leaves) :
    Covers goal (fun x => Extends d x ∧ Hit x fs) leaves := by
  cases children with
  | nil =>
    cases fs with
    | nil =>
      cases accepted
      constructor
      · intro _ h; cases h
      · rintro _ _ ⟨_, _, hit, _⟩; cases hit
    | cons => cases accepted
  | cons f child rest =>
    cases fs with
    | nil => cases accepted
    | cons g gs =>
      change (if f = g then
        combine (replay oracle (remove d f) child) (checkBranches oracle d gs rest)
        else none) = some leaves at accepted
      split at accepted
      · rename_i eq
        subst g
        cases left : replay oracle (remove d f) child with
        | none => rw [left] at accepted; cases accepted
        | some xs =>
          cases right : checkBranches oracle d gs rest with
          | none => rw [left, right] at accepted; cases accepted
          | some ys =>
            rw [left, right] at accepted
            cases accepted
            exact join (coverage sound (remove d f) child xs left)
              (branches sound d gs rest ys right)
      · cases accepted
end

theorem complete (sound : Sound goal oracle) (tree : Tree F)
    (leaves : List (Cut F)) (accepted : replay oracle empty tree = some leaves) :
    (∀ d ∈ leaves, goal d) ∧ ∀ x, goal x → ∃ d ∈ leaves, Extends d x := by
  have cover := coverage sound empty tree leaves accepted
  exact ⟨cover.1, fun x success => cover.2 x success (fun _ h => Bool.noConfusion h)⟩

theorem impossible (sound : Sound goal oracle) (tree : Tree F)
    (accepted : replay oracle empty tree = some []) : ∀ x, ¬goal x := by
  intro x success
  obtain ⟨_, h, _⟩ := (complete sound tree [] accepted).2 x success
  cases h

end Check

-- A complete positive family describes truth by a surviving proof.
-- An empty family has no proof. A family containing an empty proof cannot
-- be invalidated by deleting any of the allowed facts.
def Answer (family : List (List F)) (d : Cut F) := ∃ fs ∈ family, Live d fs
def Repair (family : List (List F)) (d : Cut F) := ¬Answer family d

def survives (d : Cut F) (fs : List F) := fs.all fun f => !d f
def first (family : List (List F)) : Oracle F := fun d => family.find? (survives d)

theorem support (d : Cut F) (fs : List F) :
    (survives d fs = true ∧ Live d fs) ∨ (survives d fs = false ∧ Hit d fs) := by
  induction fs with
  | nil => exact .inl ⟨rfl, fun _ h => by cases h⟩
  | cons f fs ih =>
    have step : survives d (f :: fs) = (!d f && survives d fs) := rfl
    rw [step]
    cases bit : d f with
    | true => exact .inr ⟨rfl, f, .head _, bit⟩
    | false =>
      rcases ih with ⟨yes, live⟩ | ⟨no, g, member, removed⟩
      · refine .inl ⟨yes, ?_⟩
        intro g member
        cases member with
        | head => exact bit
        | tail _ h => exact live g h
      · exact .inr ⟨no, g, .tail _ member, removed⟩

theorem hitting (family : List (List F)) (d : Cut F) :
    Repair family d ↔ ∀ fs ∈ family, Hit d fs := by
  constructor
  · intro absent fs h
    cases support d fs with
    | inl yes => exact (absent ⟨fs, h, yes.2⟩).elim
    | inr no => exact no.2
  · rintro all ⟨fs, h, live⟩
    obtain ⟨f, mem, removed⟩ := all fs h
    exact Bool.noConfusion ((live f mem).symm.trans removed)

private theorem search (family : List (List F)) (d : Cut F) :
    (first family d = none ∧ Repair family d) ∨
      ∃ fs ∈ family, first family d = some fs ∧ Live d fs := by
  induction family with
  | nil => exact .inl ⟨rfl, fun ⟨_, h, _⟩ => by cases h⟩
  | cons fs rest ih =>
    unfold first
    rw [List.find?_cons]
    rcases support d fs with ⟨yes, live⟩ | ⟨no, removed⟩
    · rw [yes]
      exact .inr ⟨fs, .head _, rfl, live⟩
    · rw [no]
      rcases ih with ⟨exhausted, repaired⟩ | ⟨gs, h, found, live⟩
      · refine .inl ⟨exhausted, (hitting _ _).mpr ?_⟩
        intro gs h
        cases h with
        | head => exact removed
        | tail _ h => exact (hitting _ _).mp repaired gs h
      · exact .inr ⟨gs, .tail _ h, found, live⟩

theorem positive (family : List (List F)) : Sound (Repair family) (first family) := by
  constructor
  · intro d noneFound
    rcases search family d with ⟨_, repaired⟩ | ⟨_, _, found, _⟩
    · exact repaired
    · cases noneFound.symm.trans found
  · intro d fs reported
    rcases search family d with ⟨exhausted, _⟩ | ⟨gs, h, found, live⟩
    · cases exhausted.symm.trans reported
    · cases Option.some.inj (found.symm.trans reported)
      exact ⟨live, fun x _ goal => (hitting family x).mp goal fs h⟩

-- Count one unit per removed fact when the inventory contains each fact
-- once. Duplicated inventory entries give positive integer weights. Order
-- and repeated discoveries of a minimum are left intact by the filter.
def cost : List F → Cut F → Nat
  | [], _ => 0
  | f :: fs, d => if d f then (cost fs d).succ else cost fs d

def Minimum (goal : Cut F → Prop) (inventory : List F) (d : Cut F) :=
  goal d ∧ ∀ x, goal x → cost inventory d ≤ cost inventory x

def cheapest (inventory : List F) (leaves : List (Cut F)) :=
  leaves.filter fun d => leaves.all fun x => decide (cost inventory d ≤ cost inventory x)

theorem increasing (inventory : List F) {d x : Cut F} (sub : Extends d x) :
    cost inventory d ≤ cost inventory x ∧
    (cost inventory x ≤ cost inventory d → ∀ f ∈ inventory, d f = x f) := by
  induction inventory with
  | nil => exact ⟨Nat.le_refl 0, fun _ _ h => by cases h⟩
  | cons f fs ih =>
    have tie (same : d f = x f) (le : cost fs x ≤ cost fs d) :
        ∀ g ∈ f :: fs, d g = x g := by
      intro g h
      cases h with
      | head => exact same
      | tail _ h => exact ih.2 le g h
    rw [cost, cost]
    cases a : d f <;> cases b : x f
    · exact ⟨ih.1, tie (a.trans b.symm)⟩
    · refine ⟨Nat.le_succ_of_le ih.1, ?_⟩
      intro le
      exact (Nat.not_succ_le_self _ (Nat.le_trans le ih.1)).elim
    · exact Bool.noConfusion (b.symm.trans (sub f a))
    · exact ⟨Nat.succ_le_succ ih.1, fun le => tie (a.trans b.symm) (Nat.le_of_succ_le_succ le)⟩

private theorem filterMember {A : Type} (p : A → Bool) (xs : List A) (x : A) :
    x ∈ xs.filter p ↔ x ∈ xs ∧ p x = true := by
  induction xs with
  | nil =>
    constructor
    · intro h; cases h
    · rintro ⟨h, _⟩; cases h
  | cons y ys ih =>
    cases h : p y with
    | false =>
      rw [List.filter_cons_of_neg (fun eq => Bool.noConfusion (h.symm.trans eq))]
      constructor
      · intro found
        obtain ⟨hit, pass⟩ := ih.mp found
        exact ⟨.tail _ hit, pass⟩
      · rintro ⟨hit, pass⟩
        cases hit with
        | head => exact Bool.noConfusion (h.symm.trans pass)
        | tail _ hit => exact ih.mpr ⟨hit, pass⟩
    | true =>
      rw [List.filter_cons_of_pos h]
      constructor
      · intro found
        cases found with
        | head => exact ⟨.head _, h⟩
        | tail _ found =>
          obtain ⟨hit, pass⟩ := ih.mp found
          exact ⟨.tail _ hit, pass⟩
      · rintro ⟨hit, pass⟩
        cases hit with
        | head => exact .head _
        | tail _ hit => exact .tail _ (ih.mpr ⟨hit, pass⟩)

private theorem allBound (inventory : List F) (d : Cut F) (xs : List (Cut F)) :
    (xs.all fun x => decide (cost inventory d ≤ cost inventory x)) = true ↔
    ∀ x ∈ xs, cost inventory d ≤ cost inventory x := by
  induction xs with
  | nil =>
    constructor
    · intro _ _ h; cases h
    · intro _; rfl
  | cons y ys ih =>
    rw [List.all_cons]
    by_cases le : cost inventory d ≤ cost inventory y
    · rw [decide_eq_true le]
      constructor
      · intro every x hit
        cases hit with
        | head => exact le
        | tail _ h => exact ih.mp every x h
      · intro every
        exact ih.mpr (fun x h => every x (.tail _ h))
    · rw [decide_eq_false le]
      constructor
      · intro h; cases h
      · intro every; exact (le (every y (.head _))).elim

theorem picked (inventory : List F) (leaves : List (Cut F)) (d : Cut F) :
    d ∈ cheapest inventory leaves ↔
    d ∈ leaves ∧ ∀ x ∈ leaves, cost inventory d ≤ cost inventory x := by
  unfold cheapest
  constructor
  · intro found
    obtain ⟨hit, bound⟩ := (filterMember _ _ _).mp found
    exact ⟨hit, (allBound _ _ _).mp bound⟩
  · rintro ⟨hit, bound⟩
    exact (filterMember _ _ _).mpr ⟨hit, (allBound _ _ _).mpr bound⟩

-- Every returned minimum is globally cheapest. Each cheapest set occurs
-- among those leaves, up to pointwise agreement on all deletion decisions.
theorem minima [DecidableEq F] {goal : Cut F → Prop} {oracle : Oracle F}
    (sound : Sound goal oracle) (inventory : List F) (total : ∀ f, f ∈ inventory)
    (tree : Tree F) (leaves : List (Cut F)) (accepted : replay oracle empty tree = some leaves) :
    (∀ d ∈ cheapest inventory leaves, Minimum goal inventory d) ∧
    ∀ x, Minimum goal inventory x → ∃ d ∈ cheapest inventory leaves, ∀ f, d f = x f := by
  obtain ⟨valid, cover⟩ := complete sound tree leaves accepted
  constructor
  · intro d selected
    obtain ⟨hit, bound⟩ := (picked _ _ _).mp selected
    refine ⟨valid d hit, ?_⟩
    intro x success
    obtain ⟨p, leaf, sub⟩ := cover x success
    exact Nat.le_trans (bound p leaf) (increasing inventory sub).1
  · rintro x ⟨success, bound⟩
    obtain ⟨d, leaf, sub⟩ := cover x success
    obtain ⟨le, same⟩ := increasing inventory sub
    refine ⟨d, (picked _ _ _).mpr ⟨leaf, ?_⟩, ?_⟩
    · exact fun y h => Nat.le_trans le (bound y (valid y h))
    · exact fun f => same (bound d (valid d leaf)) f (total f)

namespace Controls

-- Following the first child gives a valid cut of size two. Its sibling
-- yields a cheaper singleton. The same repaired set can occur on other
-- paths, so completeness is about sets, not the number of leaves.
def family : List (List Bool) := [[false,true], [true]]
def pair : Cut Bool := remove (remove empty false) true
def single : Cut Bool := remove empty true
def left : Tree Bool := .split [true] (.cons true .success .nil)
def sample : Tree Bool :=
  .split [false,true] (.cons false left (.cons true .success .nil))

theorem cheaper :
    replay (first family) empty sample = some [pair, single] ∧
    cheapest [false,true] [pair] = [pair] ∧
    cost [false,true] pair = 2 ∧
    cheapest [false,true] [pair, single] = [single] ∧
    cost [false,true] single = 1 :=
  ⟨rfl, rfl, rfl, rfl, rfl⟩

theorem rejected :
    let check := replay (first family) empty
    check .success = none ∧
    check (.split [false,true] (.cons false left .nil)) = none ∧
    check (.split [false,true] (.cons false left (.cons true .unfinished .nil))) = none ∧
    check (.split [false,true] (.cons false left (.cons false left .nil))) = none ∧
    check (.split [true] (.cons true .success .nil)) = none ∧
    check (.split [false,true] (.cons false left (.cons true .success
      (.cons true .success .nil)))) = none ∧
    replay (first (family ++ [[false]])) empty sample = none :=
  ⟨rfl, rfl, rfl, rfl, rfl, rfl, rfl⟩

theorem emptyCases :
    replay (first ([] : List (List Bool))) empty .success = some [empty] ∧
    replay (first ([[]] : List (List Bool))) empty (.split [] .nil) = some [] ∧
    replay (first ([[]] : List (List Bool))) empty .unfinished = none :=
  ⟨rfl, rfl, rfl⟩

-- Two initially present facts a and b. The answer is not (not a and b).
-- With b fixed it is double negation. Removing a breaks the answer, then
-- removing b restores it. A displayed proof of absence with no visible
-- positive leaves is insufficient justification for an empty conflict.
def present (d : Cut Bool) (f : Bool) := !d f
def negative (d : Cut Bool) := !(!(present d true) && present d false)
def broken (d : Cut Bool) := negative d = false
def visibleOnly : Oracle Bool := fun d => if negative d then some [] else none

theorem unsound :
    negative empty = true ∧ broken single ∧ negative pair = true ∧
    Extends single pair ∧
    replay visibleOnly empty (.split [] .nil) = some [] ∧
    ¬Sound broken visibleOnly := by
  refine ⟨rfl, rfl, rfl, ?_, rfl, ?_⟩
  · intro f _
    cases f <;> rfl
  · intro fake
    exact impossible fake (.split [] .nil) rfl single rfl

end Controls

#print axioms persists
#print axioms failing
#print axioms replay
#print axioms coverage
#print axioms branches
#print axioms complete
#print axioms impossible
#print axioms support
#print axioms hitting
#print axioms positive
#print axioms increasing
#print axioms picked
#print axioms minima
#print axioms Controls.cheaper
#print axioms Controls.rejected
#print axioms Controls.emptyCases
#print axioms Controls.unsound

end Lion.Conflict
