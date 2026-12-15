/- Abstract semantics for total goals. No assumption about Lion evaluation order.
   A world is read by the goal. Changes of world are scoped to a subgoal. -/
namespace Bindings

variable {W X Y Z U : Type}

abbrev Goal (W X Y : Type) := W → X → Y → Prop

def ident : Goal W X X := fun _ x y => x = y
def seq (r : Goal W X Y) (s : Goal W Y Z) : Goal W X Z :=
  fun w x z => ∃ y, r w x y ∧ s w y z
def scope (edit : W → W) (r : Goal W X Y) : Goal W X Y :=
  fun w => r (edit w)
def guard (p : W → X → Prop) : Goal W X X :=
  fun w x y => x = y ∧ p w x
def union (r s : Goal W X Y) : Goal W X Y :=
  fun w x y => r w x y ∨ s w x y

theorem left_id (r : Goal W X Y) : seq ident r = r := by
  funext w x y
  simp [seq, ident]

theorem right_id (r : Goal W X Y) : seq r ident = r := by
  funext w x y
  simp [seq, ident]

theorem assoc (r : Goal W X Y) (s : Goal W Y Z) (t : Goal W Z U) :
    seq (seq r s) t = seq r (seq s t) := by
  funext w x u
  apply propext
  constructor
  · rintro ⟨z, ⟨y, h, k⟩, l⟩
    exact ⟨y, h, z, k, l⟩
  · rintro ⟨y, h, z, k, l⟩
    exact ⟨z, ⟨y, h, k⟩, l⟩

theorem reindex (edit : W → W) (r : Goal W X Y) (s : Goal W Y Z) :
    scope edit ident = (ident : Goal W X X) ∧
    scope edit (seq r s) = seq (scope edit r) (scope edit s) := ⟨rfl, rfl⟩

theorem choice (p : W → X → Prop) (r s : Goal W X Y) (w : W) (x : X) (y : Y) :
    union (seq (guard p) r) (seq (guard (fun u a => ¬ p u a)) s) w x y ↔
      (p w x ∧ r w x y) ∨ (¬ p w x ∧ s w x y) := by
  simp [seq, union, guard, and_assoc]

-- A consumer chooses which outgoing substitutions it would accept.
abbrev Test (W X Y : Type) := W → X → (Y → Prop) → Prop
def may (r : Goal W X Y) : Test W X Y :=
  fun w x p => ∃ y, r w x y ∧ p y
def recover (t : Test W X Y) : Goal W X Y :=
  fun w x y => t w x (fun z => z = y)

theorem backward (r : Goal W X Y) (s : Goal W Y Z) (w : W) (x : X) (p : Z → Prop) :
    may (seq r s) w x p ↔ may r w x (fun y => may s w y p) := by
  constructor
  · rintro ⟨z, ⟨y, h, k⟩, l⟩
    exact ⟨y, h, z, k, l⟩
  · rintro ⟨y, h, z, k, l⟩
    exact ⟨z, ⟨y, h, k⟩, l⟩

theorem recover_may (r : Goal W X Y) : recover (may r) = r := by
  funext w x y
  simp [recover, may]

theorem separation (r s : Goal W X Y) :
    r = s ↔ ∀ w x p, may r w x p ↔ may s w x p := by
  constructor
  · rintro rfl w x p
    exact Iff.rfl
  · intro h
    have eq : may r = may s := by
      funext w x p
      exact propext (h w x p)
    calc r = recover (may r) := (recover_may r).symm
         _ = recover (may s) := congrArg recover eq
         _ = s := recover_may s

-- Includes the empty union. No finiteness or enumerability of outputs is used.
def Additive (t : Test W X Y) : Prop :=
  ∀ w x (I : Type) (family : I → Y → Prop),
    t w x (fun y => ∃ i, family i y) ↔ ∃ i, t w x (family i)

theorem representation (t : Test W X Y) :
    Additive t ↔ may (recover t) = t := by
  constructor
  · intro h
    funext w x p
    let single (i : Subtype p) := fun y => y = i.val
    have cover : (fun y => ∃ i, single i y) = p := by
      funext y
      apply propext
      constructor
      · rintro ⟨i, rfl⟩
        exact i.property
      · exact fun hy => ⟨⟨y, hy⟩, rfl⟩
    have law := h w x (Subtype p) single
    rw [cover] at law
    apply propext
    refine Iff.trans ?_ law.symm
    constructor
    · rintro ⟨y, hty, hy⟩
      exact ⟨⟨y, hy⟩, hty⟩
    · rintro ⟨i, hi⟩
      exact ⟨i.val, hi, i.property⟩
  · intro h
    conv => arg 1; rw [← h]
    intro w x I family
    constructor
    · rintro ⟨y, hy, i, hi⟩
      exact ⟨i, y, hy, hi⟩
    · rintro ⟨i, y, hy, hi⟩
      exact ⟨y, hy, i, hi⟩

-- At fixed world and input, when can the next test use just nonemptiness?
def Blind (p : Y → Prop) :=
  ∀ a b : Y → Prop, ((∃ y, a y) ↔ ∃ y, b y) →
    ((∃ y, a y ∧ p y) ↔ ∃ y, b y ∧ p y)

theorem blind_iff (p : Y → Prop) : Blind p ↔ ∀ y z, p y ↔ p z := by
  constructor
  · intro h y z
    have pair := h (fun i => i = y) (fun i => i = z)
      ⟨fun _ => ⟨z, rfl⟩, fun _ => ⟨y, rfl⟩⟩
    simpa using pair
  · intro h a b both
    constructor
    · rintro ⟨y, ha, hp⟩
      obtain ⟨z, hb⟩ := both.mp ⟨y, ha⟩
      exact ⟨z, hb, (h y z).mp hp⟩
    · rintro ⟨z, hb, hp⟩
      obtain ⟨y, ha⟩ := both.mpr ⟨z, hb⟩
      exact ⟨y, ha, (h y z).mpr hp⟩

-- A list after projection may retain two equal values from two matches.
-- This is a model of enumeration. It does not define Lion disjunction.
abbrev Rows (W X Y : Type) := W → X → List Y
def enumerate (r : Rows W X Y) (s : Rows W Y Z) : Rows W X Z :=
  fun w x => (r w x).flatMap (s w)
def support (r : Rows W X Y) : Goal W X Y :=
  fun w x y => y ∈ r w x
def one : Rows W X X := fun _ x => [x]

theorem enumerate_laws (r : Rows W X Y) (s : Rows W Y Z) (t : Rows W Z U) :
    enumerate one r = r ∧ enumerate r one = r ∧
    enumerate (enumerate r s) t = enumerate r (enumerate s t) := by
  refine ⟨?_, ?_, ?_⟩ <;> funext w x
  · simp [enumerate, one]
  · change (r w x).flatMap (fun y => [y]) = r w x
    generalize r w x = l
    induction l with
    | nil => rfl
    | cons y ys ih => simp [ih]
  · exact List.flatMap_assoc

theorem forget (r : Rows W X Y) (s : Rows W Y Z) :
    support (one : Rows W X X) = ident ∧
    support (enumerate r s) = seq (support r) (support s) := by
  constructor
  · funext w x y
    simp [support, one, ident, eq_comm]
  · funext w x z
    simp [support, enumerate, seq, List.mem_flatMap]

-- For an arbitrary per-occurrence cost, summing after projection can depend
-- only on the support of *all* lists exactly when the cost always vanishes.
theorem sum_iff (cost : Y → Nat) :
    (∀ a b : List Y, (∀ y, y ∈ a ↔ y ∈ b) →
      (a.map cost).sum = (b.map cost).sum) ↔ ∀ y, cost y = 0 := by
  constructor
  · intro h y
    have e := h [y] [y,y] (by simp)
    simp at e
    omega
  · intro h a b _
    have zero : ∀ l : List Y, (l.map cost).sum = 0 := by
      intro l
      induction l with
      | nil => rfl
      | cons x xs ih => simp [h, ih]
    rw [zero, zero]

-- Fix the projected output and enumerate its possible witness keys once.
-- Sharing a binder merges the same key. Separate binders tag each arm.
-- The list may even repeat slots, since the law holds slot by slot.
def hits (p : Y → Bool) : List Y → Nat
  | [] => 0
  | y :: ys => (if p y then 1 else 0) + hits p ys

theorem overlap (p q : Y → Bool) (keys : List Y) :
    hits p keys + hits q keys =
      hits (fun y => p y || q y) keys + hits (fun y => p y && q y) keys := by
  induction keys with
  | nil => rfl
  | cons y ys ih =>
    cases hp : p y <;> cases hq : q y <;> simp only [hits, hp, hq] <;> simp <;> omega

theorem hits_zero (p : Y → Bool) (keys : List Y) :
    hits p keys = 0 ↔ ∀ y ∈ keys, p y = false := by
  induction keys with
  | nil => simp [hits]
  | cons y ys ih =>
    cases hp : p y <;> simp [hits, hp, ih]

theorem distribution (p q : Y → Bool) (keys : List Y) :
    hits p keys + hits q keys = hits (fun y => p y || q y) keys ↔
      ∀ y ∈ keys, ¬ (p y = true ∧ q y = true) := by
  rw [overlap, Nat.add_eq_left, hits_zero]
  simp

theorem support_distribution (p q : Y → Prop) :
    (∃ y, p y ∨ q y) ↔ (∃ y, p y) ∨ (∃ y, q y) := by
  exact exists_or

-- For an ideal cache which recomputes exactly on its selected inputs,
-- sound reuse requires reaching the group AND selecting every changed row.
def update (old new : X → Prop) (reach : Prop) (candidates : X → Prop) (x : X) :=
  (reach ∧ candidates x ∧ new x) ∨ (¬ (reach ∧ candidates x) ∧ old x)

theorem coverage (old new : X → Prop) (reach : Prop) (candidates : X → Prop) :
    update old new reach candidates = new ↔
      ∀ x, ¬ (old x ↔ new x) → reach ∧ candidates x := by
  constructor
  · intro h x changed
    apply Classical.byContradiction
    intro miss
    have e := congrFun h x
    apply changed
    rw [← e]
    simp [update, ← and_assoc, miss]
  · intro covers
    funext x
    by_cases selected : reach ∧ candidates x
    · simp [update, selected.1, selected.2]
    · have e : old x ↔ new x := Classical.byContradiction (fun h => selected (covers x h))
      simp [update, ← and_assoc, selected, e]

#print axioms left_id
#print axioms right_id
#print axioms assoc
#print axioms reindex
#print axioms choice
#print axioms backward
#print axioms separation
#print axioms representation
#print axioms blind_iff
#print axioms enumerate_laws
#print axioms forget
#print axioms sum_iff
#print axioms distribution
#print axioms support_distribution
#print axioms coverage
end Bindings
