import Unique

namespace Lion.Replies
open Rank.Local Rank.Produce Balance

variable {A : Type} {as : List A} {r : Rules A} {t : Table A} {n d k : Nat}

def Positive (r : Rules A) := ∀ a, ∀ b ∈ r a, ∀ l ∈ b, ∃ y, l = Lit.pos y

theorem translated [DecidableEq A] (cs : List (Signed.Clause A)) (h : Bridge.Positive cs) :
    Positive (Rank.Connect.rules cs) := by
  have mapped (xs : List (Signed.Lit A)) (only : ∀ l ∈ xs, ∃ y, l = Signed.Lit.pos y) :
      ∀ q ∈ xs.map Rank.Connect.translate, ∃ y, q = Lit.pos y := by
    induction xs with
    | nil => intro _ mem; cases mem
    | cons x xs ih =>
      intro q hit
      cases hit with
      | head =>
        obtain ⟨y,eq⟩ := only x (.head _)
        rw [eq]; exact ⟨y,rfl⟩
      | tail _ m => exact ih (fun l hl => only l (.tail _ hl)) _ m
  induction cs with
  | nil => intro _ _ mem; cases mem
  | cons c cs ih =>
    have earlier := ih (fun z hz => h z (.tail _ hz))
    intro a b hit
    rw [Rank.Connect.rules] at hit
    split at hit
    · cases hit with
      | head => exact mapped c.body (h c (.head _))
      | tail _ m => exact earlier a b m
    · exact earlier a b hit

theorem space (n : Nat) : n < cap n := by
  unfold cap
  rw [Nat.succ_mul]
  exact Nat.le_add_left _ _

theorem positiveCut (ok : Fixed r as.length t) (all : ∀ a, a ∈ as)
    (only : Positive r) (hd : d ≤ as.length) (a : A) :
    t.P a ≤ d ↔ cap as.length - d ≤ t.N a := by
  let n := as.length
  have acc := project all ok
  have update (x : A) : t.N x = (challenge r n t x).pred := (ok x).2
  induction d generalizing a with
  | zero =>
    have lt : t.N a < cap n := by
      rw [update a]
      exact Nat.lt_of_le_of_lt (Nat.pred_le_pred (ceilingRaw _ _ _ _))
        (Nat.pred_lt (Nat.ne_of_gt (Nat.lt_of_le_of_lt (Nat.zero_le _) (space n))))
    exact ⟨fun h => False.elim (Nat.not_le.mpr (acc.start a) h),
      fun h => False.elim (Nat.not_le.mpr lt h)⟩
  | succ d ih =>
    have less : d+1 < cap n := Nat.lt_of_le_of_lt hd (space n)
    have nonzero : 0 < cap n - (d+1) :=
      Nat.lt_of_le_of_lt (Nat.zero_le _) (reverseBound less (Nat.le_refl _))
    have back : cap n - d ≤ (cap n - (d+1)) + 1 := by
      rw [Nat.sub_succ]
      exact Nat.le_of_eq (Nat.succ_pred_eq_of_pos
        (Nat.lt_of_le_of_lt (Nat.zero_le _) (reverseBound (Nat.lt_of_succ_lt less)
          (Nat.le_refl _)))).symm
    have hk := ih (Nat.le_of_succ_le hd)
    apply Iff.trans (acc.positive a d hd)
    constructor
    · rintro ⟨b,mem,h⟩
      have bound : cap n - d ≤ low (dual n t) (cap n) b := by
        apply Nat.le_of_not_lt
        intro lt
        obtain ⟨l,hl,small⟩ := (lower b (Nat.lt_of_lt_of_le lt (Nat.sub_le _ _))).mp
          (Nat.le_refl _)
        obtain ⟨y,eq⟩ := only a b mem l hl
        cases eq
        exact Nat.not_le.mpr lt (Nat.le_trans ((hk y).mp (h _ hl)) small)
      have atMost : low (dual n t) (cap n) b ≤ challenge r n t a :=
        (upper (r a)).mp (Nat.le_refl _) b mem
      rw [update a,Nat.sub_succ]
      exact Nat.pred_le_pred (Nat.le_trans bound atMost)
    · intro ge
      have cg : 0 < challenge r n t a :=
        Nat.lt_of_lt_of_le nonzero (Nat.le_trans ge
          (Nat.le_trans (Nat.le_of_eq (update a)) (Nat.pred_le _)))
      have bound : cap n - d ≤ challenge r n t a :=
        Nat.le_trans back (Nat.le_trans (Nat.succ_le_succ
          (Nat.le_trans ge (Nat.le_of_eq (update a)))) (Nat.le_of_eq (Nat.succ_pred_eq_of_pos cg)))
      obtain ⟨b,mem,h⟩ := frontier r n t a cg
      refine ⟨b,mem,?_⟩
      intro l hl
      obtain ⟨y,eq⟩ := only a b mem l hl
      cases eq
      exact (hk y).mpr (Nat.le_trans bound (h _ hl))

theorem winning (ok : Fixed r as.length t) (all : ∀ a, a ∈ as)
    (only : Positive r) (a : A) (wins : t.P a ≤ as.length) :
    t.N a = cap as.length - t.P a := by
  apply Nat.le_antisymm
  · have pos : 0 < t.P a := (project all ok).start a
    have e := Nat.succ_pred_eq_of_pos pos
    have lt := Nat.pred_lt (Nat.ne_of_gt pos)
    have smaller := positiveCut ok all only (Nat.le_trans (Nat.le_of_lt lt) wins) a
    have no := Nat.lt_of_not_ge (fun h => Nat.not_le.mpr lt (smaller.mpr h))
    have same : cap as.length - t.P a = (cap as.length - (t.P a).pred).pred :=
      (congrArg (fun x => cap as.length - x) e).symm.trans (Nat.sub_succ _ _)
    rw [same]
    exact Nat.le_pred_of_lt no
  · exact (positiveCut ok all only wins a).mp (Nat.le_refl _)

def recover (n : Nat) (row : A → Option Nat) : Table A :=
  ⟨fun a => match row a with | none => n+1 | some d => d+1,
   fun a => match row a with | none => 0 | some d => cap n - (d+1),
   fun _ => 0⟩

variable {I : Interface} {V B : Type} [DecidableEq B]
  (g : Strategy.Game I V B) (tab : Strategy.Table g)

abbrev gameRules := Rank.Connect.rules (Strategy.compile g tab.rows)

theorem restored : Flat (recover tab.atoms.length (Balance.depth g tab))
    (compute tab.atoms (gameRules g tab)) := by
  let t := compute tab.atoms (gameRules g tab)
  let n := tab.atoms.length
  have ok := computed tab.atoms tab.all (gameRules g tab)
  have acc := project tab.all ok
  intro a
  change (match Balance.depth g tab a with | none => n+1 | some d => d+1) = t.P a ∧
    (match Balance.depth g tab a with | none => 0 | some d => cap n - (d+1)) = t.N a
  have rule : Balance.depth g tab a = if t.P a ≤ n then some (t.P a - 1) else none := rfl
  cases Nat.lt_or_ge n (t.P a) with
  | inl gt =>
    rw [if_neg (Nat.not_le.mpr gt)] at rule
    have lost := (Balance.loss g tab a).mpr ((Strategy.impossible (optimal g tab) a).mp rule)
    have z := (roundCut n (t.N a) _ (Nat.succ_pos n)).mp (Nat.le_of_eq lost)
    rw [Nat.zero_mul] at z
    rw [rule]
    exact ⟨Nat.le_antisymm gt (acc.capP a),Nat.le_antisymm (Nat.zero_le _) z⟩
  | inr le =>
    rw [if_pos le] at rule
    have e : t.P a - 1 + 1 = t.P a := Nat.succ_pred_eq_of_pos (acc.start a)
    have h := winning ok tab.all (translated _ (Bridge.compiled g tab)) a le
    rw [rule]
    exact ⟨e,(congrArg (fun x => cap n - x) e).trans h.symm⟩

theorem acceptsDepth : Balance.check tab.atoms (gameRules g tab)
    (recover tab.atoms.length (Balance.depth g tab)) = true :=
  (precisely _ tab.all _ _).mpr (restored g tab)

theorem acceptsOnly (claim : B → Option Nat)
    (dom : ∀ b d, claim b = some d → d < tab.atoms.length)
    (ok : Balance.check tab.atoms (gameRules g tab)
      (recover tab.atoms.length claim) = true) (a : B) :
    claim a = Balance.depth g tab a := by
  have h := (precisely tab.atoms tab.all _ _).mp ok
  have eq := (h a).1.trans ((restored g tab a).1.symm)
  change (match claim a with | none => tab.atoms.length+1 | some d => d+1) =
    (match Balance.depth g tab a with | none => tab.atoms.length+1 | some d => d+1) at eq
  have small (d : Nat) (e : Balance.depth g tab a = some d) : d < tab.atoms.length := by
    unfold Balance.depth Rank.Connect.rankOf at e
    split at e
    · rename_i le
      cases e
      have pos := (project tab.all (computed tab.atoms tab.all (gameRules g tab))).start a
      exact Nat.lt_of_lt_of_le (Nat.pred_lt (Nat.ne_of_gt pos)) le
    · cases e
  cases left : claim a <;> cases right : Balance.depth g tab a <;> rw [left,right] at eq
  · exact False.elim (Nat.ne_of_lt (small _ right) (Nat.succ.inj eq).symm)
  · exact False.elim (Nat.ne_of_lt (dom _ _ left) (Nat.succ.inj eq))
  · exact congrArg some (Nat.succ.inj eq)

#print axioms winning
#print axioms restored
#print axioms acceptsDepth
#print axioms acceptsOnly
#print axioms translated
#print axioms space
#print axioms positiveCut
end Lion.Replies
