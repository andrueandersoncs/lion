import Balance
import Gap

namespace Lion.Balance
open Rank.Local Rank.Produce

variable {A : Type} {n d i j : Nat} {r : Rules A} {t u : Table A} {as : List A}

theorem rawBound (ok : Fixed r n t) (a : A) : t.N a ≤ cap n :=
  Nat.le_trans (Nat.le_of_eq (ok a).2)
    (Nat.le_trans (Nat.pred_le _) (ceilingRaw r n t a))

theorem frontier (r : Rules A) (n : Nat) (t : Table A) (a : A)
    (gt : 0 < challenge r n t a) :
    ∃ b ∈ r a, ∀ l ∈ b, challenge r n t a ≤ dual n t l := by
  obtain ⟨b,mem,ge⟩ := attained (r a) gt
  exact ⟨b,mem, fun l hl => Nat.le_trans ge (atLeast b l hl)⟩

theorem pick (r : Rules A) (n : Nat) (t : Table A) (a : A)
    (gt : 0 < challenge r n t a) (lt : challenge r n t a < cap n) :
    ∃ l, dual n t l = challenge r n t a := by
  obtain ⟨b,hb,ge⟩ := frontier r n t a gt
  have h : low (dual n t) (cap n) b ≤ challenge r n t a :=
    (upper (r a)).mp (Nat.le_refl (challenge r n t a)) b hb
  obtain ⟨l,hl,le⟩ := (lower b lt).mp h
  exact ⟨l,Nat.le_antisymm le (ge l hl)⟩

-- Inside a block only another denial can supply the next higher unit.
theorem inside (a : A) (hd : d ≤ n)
    (lo : d * (n+1) < challenge r n t a)
    (hi : challenge r n t a < (d+1) * (n+1)) :
    ∃ b, t.N b = challenge r n t a := by
  obtain ⟨l,h⟩ := pick r n t a (Nat.lt_of_le_of_lt (Nat.zero_le _) lo)
    (Nat.lt_of_lt_of_le hi (Nat.mul_le_mul_right _ (Nat.succ_le_succ hd)))
  cases l with
  | pos b => exact ⟨b,h⟩
  | neg b =>
    change t.P b * (n+1) = _ at h
    rw [← h] at hi lo
    cases Nat.lt_or_ge d (t.P b) with
    | inl g => exact False.elim (Nat.not_le.mpr hi (Nat.mul_le_mul_right _ g))
    | inr e => exact False.elim (Nat.not_le.mpr lo (Nat.mul_le_mul_right _ e))

-- The predecessor cannot cross a threshold. A crossing would supply
-- one atom per position of a block, one more than the entire inventory.
theorem noCross (all : ∀ a, a ∈ as) (ok : Fixed r as.length t)
    (a : A) (hd : d ≤ as.length) :
    t.N a ≤ d * (as.length + 1) ↔ challenge r as.length t a ≤ d * (as.length + 1) := by
  constructor
  · intro le
    apply Nat.le_of_not_lt
    intro gt
    have orig (x : A) : t.N x = (challenge r as.length t x).pred := (ok x).2
    have up (x : A) (pos : 0 < challenge r as.length t x) :
        challenge r as.length t x = t.N x + 1 :=
      (Nat.succ_pred_eq_of_pos pos).symm.trans (congrArg Nat.succ (orig x).symm)
    have pos := Nat.lt_of_le_of_lt (Nat.zero_le _) gt
    have atBase : t.N a = d * (as.length + 1) :=
      Nat.le_antisymm le (Nat.le_trans (Nat.le_pred_of_lt gt) (Nat.le_of_eq (orig a).symm))
    apply gap as all t.N d _ a atBase
    intro x base before
    have existsPos : ∃ y, t.N y = t.N x ∧ 0 < challenge r as.length t y := by
      cases Nat.eq_or_lt_of_le base with
      | inl eq => exact ⟨a,atBase.trans eq,pos⟩
      | inr more =>
        exact ⟨x,rfl,Nat.lt_of_le_of_lt (Nat.zero_le _)
          (Nat.lt_of_lt_of_le more (Nat.le_trans (Nat.le_of_eq (orig x)) (Nat.pred_le _)))⟩
    obtain ⟨y,eq,ypos⟩ := existsPos
    have hy := (up y ypos).trans (congrArg Nat.succ eq)
    have lowY : d * (as.length + 1) < challenge r as.length t y := by
      rw [hy]; exact Nat.lt_succ_of_le base
    have highY : challenge r as.length t y < (d+1) * (as.length + 1) := by
      rw [hy]
      exact Nat.lt_of_le_of_lt before
        (Nat.pred_lt (Nat.ne_of_gt (Nat.mul_pos (Nat.succ_pos _) (Nat.succ_pos _))))
    obtain ⟨b,h⟩ := inside y hd lowY highY
    exact ⟨b,h.trans hy⟩
  · exact fun h => Nat.le_trans (Nat.le_of_eq (ok a).2) (Nat.le_trans (Nat.pred_le _) h)

theorem dualCut (t : Table A) (l : Lit A) (hd : d ≤ n) :
    dual n t l ≤ d*(n+1) ↔ opposite (decode n t) l ≤ d := by
  cases l with
  | pos _ => exact (roundCut n _ _ (Nat.lt_succ_of_le hd)).symm
  | neg _ => exact ⟨fun le => Nat.le_of_mul_le_mul_right le (Nat.succ_pos _),
      Nat.mul_le_mul_right _⟩

theorem denial (all : ∀ a, a ∈ as) (ok : Fixed r as.length t) (a : A) :
    (decode as.length t).N a = no r as.length (decode as.length t) a := by
  let n := as.length
  have cut (d : Nat) (hd : d ≤ n) :
      (decode n t).N a ≤ d ↔ no r n (decode n t) a ≤ d := by
    have lt : d*(n+1) < cap n :=
      Nat.mul_lt_mul_of_pos_right (Nat.lt_succ_of_le hd) (Nat.succ_pos _)
    apply Iff.trans (roundCut n _ _ (Nat.lt_succ_of_le hd))
    apply Iff.trans (noCross all ok a hd)
    apply Iff.trans (upper _)
    apply Iff.trans _ (upper _).symm
    constructor
    · intro h b hb
      obtain ⟨l,hl,v⟩ := (lower b lt).mp (h b hb)
      exact (lower b (Nat.lt_succ_of_le hd)).mpr ⟨l,hl,(dualCut t l hd).mp v⟩
    · intro h b hb
      obtain ⟨l,hl,v⟩ := (lower b (Nat.lt_succ_of_le hd)).mp (h b hb)
      exact (lower b lt).mpr ⟨l,hl,(dualCut t l hd).mpr v⟩
  have capD : (decode n t).N a ≤ n+1 := roundCap _ _ _
  have capQ : no r n (decode n t) a ≤ n+1 := (upper _).mpr fun _ _ => ceiling _ _
  apply Nat.le_antisymm
  · cases Nat.lt_or_ge n (no r n (decode n t) a) with
    | inl gt => exact Nat.le_trans capD gt
    | inr hd => exact (cut _ hd).mpr (Nat.le_refl _)
  · cases Nat.lt_or_ge n ((decode n t).N a) with
    | inl gt => exact Nat.le_trans capQ gt
    | inr hd => exact (cut _ hd).mp (Nat.le_refl _)

theorem reverseBound {k : Nat} (h : i < j) (limit : j ≤ k) : k - j < k - i := by
  induction i generalizing j k with
  | zero =>
    cases j with
    | zero => cases h
    | succ j =>
      cases k with
      | zero => cases limit
      | succ k =>
        rw [Nat.succ_sub_succ_eq_sub]
        exact Nat.lt_succ_of_le (Nat.sub_le k j)
  | succ i ih =>
    cases j with
    | zero => cases h
    | succ j =>
      cases k with
      | zero => cases limit
      | succ k =>
        rw [Nat.succ_sub_succ_eq_sub, Nat.succ_sub_succ_eq_sub]
        exact ih (Nat.lt_of_succ_lt_succ h) (Nat.le_of_succ_le_succ limit)

theorem support (ok : Fixed r n t) : Supported r (decode n t) := by
  intro a pos
  have gt : 0 < t.N a := by
    apply Nat.lt_of_not_ge
    intro bad
    apply Nat.not_le.mpr pos
    apply (roundCut n _ _ (Nat.succ_pos _)).mpr
    exact Nat.le_trans bad (Nat.zero_le _)
  have h : t.N a = (challenge r n t a).pred := (ok a).2
  have cg := Nat.lt_of_lt_of_le gt (Nat.le_trans (Nat.le_of_eq h) (Nat.pred_le _))
  have rise : t.N a < challenge r n t a :=
    Nat.lt_of_le_of_lt (Nat.le_of_eq h) (Nat.pred_lt (Nat.ne_of_gt cg))
  obtain ⟨b,mem,ge⟩ := frontier r n t a cg
  refine ⟨b,mem,?_⟩
  intro l hl
  have le := Nat.lt_of_lt_of_le rise (ge l hl)
  constructor
  · apply Nat.le_of_not_lt
    intro lt
    have v := Nat.le_of_lt_succ (Nat.lt_of_lt_of_le lt (roundCap n (t.N a) (n+1)))
    exact Nat.not_le.mpr lt ((roundCut n _ _ (Nat.lt_succ_of_le v)).mpr
      (Nat.le_trans (Nat.le_of_lt le) ((dualCut t l v).mpr (Nat.le_refl _))))
  · cases l with
    | neg _ => exact True.intro
    | pos c => exact fun _ => reverseBound le (rawBound ok c)

theorem project (all : ∀ a, a ∈ as) (ok : Fixed r as.length t) :
    Accept r as.length (decode as.length t) :=
  verified (k:=0) (support ok) fun a => ⟨(ok a).1,denial all ok a⟩

#print axioms dualCut
#print axioms denial
#print axioms reverseBound
#print axioms support
#print axioms project
#print axioms rawBound
#print axioms frontier
#print axioms pick
#print axioms inside
#print axioms noCross
end Lion.Balance
