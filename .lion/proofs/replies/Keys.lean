import Groups
import Proposal
import Recover

namespace Lion.Replies.Keys
open Strategy Forest

variable {I : Interface} {A B K R : Type} (g : Game I A B)

-- Only the names of reachable information sets have to be finite.
-- A complete listing of arbitrary nonempty lists would be impossible.
structure Dictionary (K : Type) where
  read : K → B
  name : B → K
  closed : ∀ k c z, z ∈ g.groups (read k) c → read (name z.2) = z.2

def rename (f : B → K) (z : R × B) := (z.1,f z.2)

theorem maps (f : B → K) (xs : List (R × B)) (y : R × K) :
    y ∈ xs.map (rename f) ↔ ∃ x ∈ xs, rename f x = y := by
  induction xs with
  | nil =>
    constructor
    · intro h; cases h
    · rintro ⟨_,h,_⟩; cases h
  | cons z zs ih =>
    constructor
    · intro h
      cases h with
      | head => exact ⟨z,.head _,rfl⟩
      | tail _ h =>
        obtain ⟨x,hx,h⟩ := ih.mp h
        exact ⟨x,.tail _ hx,h⟩
    · rintro ⟨x,hx,e⟩
      cases e
      cases hx with
      | head => exact .head _
      | tail _ h => exact .tail _ (ih.mpr ⟨x,h,rfl⟩)

variable (u : Dictionary g K)

def indexed : Game I A K where
  holds k := g.holds (u.read k)
  inhabited k := g.inhabited (u.read k)
  goal := g.goal
  groups k c := (g.groups (u.read k) c).map (rename u.name)
  replyEq := g.replyEq
  covers k c legal w r v live reached := by
    obtain ⟨z,h⟩ := g.covers (u.read k) c legal w r v live reached
    exact ⟨u.name z,(maps _ _ _).mpr ⟨(r,z),h,rfl⟩⟩
  exactGroup k c r y mem v := by
    obtain ⟨⟨q,z⟩,hit,eq⟩ := (maps _ _ _).mp mem
    change (q,u.name z) = (r,y) at eq
    cases eq
    have back : u.read (u.name z) = z := u.closed k c (r,z) hit
    change g.holds (u.read (u.name z)) v ↔ _
    rw [back]
    exact g.exactGroup _ _ _ _ hit v

theorem separate (f : B → K) (xs : List (R × B)) (h : Distinct xs) :
    Distinct (xs.map (rename f)) := by
  induction xs with
  | nil => exact .nil
  | cons z zs ih =>
    cases h with
    | cons head tail =>
      refine .cons ?_ (ih tail)
      intro y hy
      obtain ⟨x,hx,eq⟩ := (maps _ _ _).mp hy
      cases eq
      exact head x hx

theorem grouped (good : Grouped g) : Grouped (indexed g u) :=
  fun k c legal => separate u.name _ (good (u.read k) c legal)

theorem worstSame (p q : Rank B) (eq : ∀ a, p a = q a) (xs : List (R × B)) :
    worst p xs = worst q xs := by
  induction xs with
  | nil => rfl
  | cons x xs ih => rw [worst,worst,eq,ih]

theorem transport (p q : Rank B) (eq : ∀ a, p a = q a) (ok : Local g q) : Local g p := by
  have same (a : B) (m : Move I A) : price g p a m = price g q a m := by
    cases m with
    | answer => rfl
    | command => exact worstSame p q eq _
  intro a
  constructor
  · intro d h
    obtain ⟨m,x,y⟩ := (ok a).1 d ((eq a).symm.trans h)
    exact ⟨m,x,(same _ _).trans y⟩
  · intro m d h e
    obtain ⟨v,hv,le⟩ := (ok a).2 m d h ((same _ _).symm.trans e)
    exact ⟨v,(eq a).trans hv,le⟩

variable [DecidableEq K] [DecidableEq I.Cmd] [DecidableEq A]
  (tab : Strategy.Table (indexed g u)) (claim : Rank K)

-- This Boolean computation never searches for a plan or a lower price.
-- Parsing, the complete legal-move table and the range check are external.
def verify (k : K) (p : Plan I A) :=
  Balance.check tab.atoms (gameRules (indexed g u) tab) (recover tab.atoms.length claim) &&
    submitted (indexed g u) tab claim k p

theorem exact (groups : Grouped g) (dom : ∀ b d, claim b = some d → d < tab.atoms.length)
    (k : K) (p : Plan I A) :
    verify g u tab claim k p = true ↔
      (∀ a, claim a = Balance.depth (indexed g u) tab a) ∧ Cheapest (indexed g u) k p := by
  let game := indexed g u
  have one : Balance.check tab.atoms (gameRules game tab) (recover tab.atoms.length claim) = true ↔
      (∀ a, claim a = Balance.depth game tab a) := by
    constructor
    · exact fun h => acceptsOnly _ _ claim dom h
    · intro h
      apply (Balance.precisely _ tab.all _ _).mpr
      intro a
      have e := restored game tab a
      unfold recover at e ⊢
      dsimp only at e ⊢
      rw [h a]
      exact e
  unfold verify
  constructor
  · intro h
    cases result : Balance.check tab.atoms (gameRules (indexed g u) tab) (recover tab.atoms.length claim) with
    | false => rw [result] at h; cases h
    | true =>
      rw [result] at h
      have eq := one.mp result
      have ok := transport game _ _ eq (Balance.optimal game tab)
      exact ⟨eq,(certified game tab claim ok (grouped g u groups) k p).mp h⟩
  · rintro ⟨h,best⟩
    have ok := transport game _ _ h (Balance.optimal game tab)
    have ready := one.mpr h
    unfold game at ready
    rw [ready]
    exact (certified game tab claim ok (grouped g u groups) k p).mpr best

#print axioms maps
#print axioms indexed
#print axioms separate
#print axioms grouped
#print axioms worstSame
#print axioms transport
#print axioms exact
end Lion.Replies.Keys
