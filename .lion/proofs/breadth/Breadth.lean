import Preference
import Gap

namespace Lion.Breadth

open Preference
variable {A F : Type}

-- Each row includes its occurrence identity. Values and ranks can repeat.
-- There is no order assumption on a different selector of the same group.
def winners (xs : List A) : List (Order A) → List A
  | [] => []
  | o :: os =>
    match scan o xs with
    | none => winners xs os
    | some x => x :: winners xs os

theorem member (xs : List A) (os : List (Order A)) :
    ∀ x, x ∈ winners xs os → x ∈ xs := by
  induction os with
  | nil => intro _ m; cases m
  | cons o os ih =>
    intro x m
    rw [winners] at m
    cases e : scan o xs with
    | none => rw [e] at m; exact ih x m
    | some y =>
      rw [e] at m
      cases m with
      | head => exact (minimum _ _ _ e).1
      | tail _ h => exact ih _ h

theorem slots (xs : List A) (os : List (Order A)) :
    (winners xs os).length ≤ os.length := by
  induction os with
  | nil => exact Nat.zero_le _
  | cons o os ih =>
    rw [winners]
    cases scan o xs with
    | none => exact Nat.le.step ih
    | some => exact Nat.succ_le_succ ih

private theorem later (o : Order A) (a x : A) (xs : List A)
    (h : scan o (a :: xs) = some x) (ne : a ≠ x) :
    scan o xs = some x ∧ ¬o.le a x := by
  rw [scan] at h
  cases e : scan o xs with
  | none =>
    rw [e] at h
    exact False.elim (ne (Option.some.inj h))
  | some y =>
    rw [e,merge,pick] at h
    split at h
    · exact False.elim (ne (Option.some.inj h))
    · rename_i no; cases h; exact ⟨rfl,no⟩

-- Deleting losing occurrences cannot reverse the order of tied records.
theorem restrict (o : Order A) {xs ys : List A} (sub : ys.Sublist xs)
    (unique : xs.Nodup) (x : A) (win : scan o xs = some x) (kept : x ∈ ys) :
    scan o ys = some x := by
  induction sub with
  | slnil => cases kept
  | cons a sub ih =>
    cases unique with
    | cons fresh nd =>
      exact ih nd (later o a x _ win (fresh _ (sub.mem kept))).1 kept
  | cons₂ a sub ih =>
    cases kept with
    | head =>
      apply (active _ _ _).mpr
      exact ⟨[],_,rfl,(fun _ h => by cases h),fun y m =>
        (minimum _ _ _ win).2 y (.tail _ (sub.mem m))⟩
    | tail _ m =>
      cases unique with
      | cons fresh nd =>
        obtain ⟨h,no⟩ := later o a x _ win (fresh _ (sub.mem m))
        rw [scan,ih nd h m,merge,pick,if_neg no]

def Includes (xs ys : List A) := ∀ x, x ∈ xs → x ∈ ys

theorem intermediate (os : List (Order A)) {xs ys : List A} (unique : xs.Nodup)
    (sub : ys.Sublist xs) (kept : Includes (winners xs os) ys) :
    winners ys os = winners xs os := by
  induction os with
  | nil => rfl
  | cons o os ih =>
    rw [winners,winners]
    rw [winners] at kept
    cases e : scan o xs with
    | none =>
      have h := (empty _ _).mp e
      subst xs
      cases sub
      rfl
    | some x =>
      rw [e] at kept
      have win := restrict o sub unique x e (kept x (.head _))
      have tail := ih (fun y m => kept y (.tail _ m))
      rw [win,tail]

theorem precise (os : List (Order A)) {xs ys : List A} (unique : xs.Nodup)
    (sub : ys.Sublist xs) :
    winners ys os = winners xs os ↔ Includes (winners xs os) ys := by
  constructor
  · intro eq
    rw [← eq]
    exact member _ _
  · exact intermediate os unique sub

-- Insert one requested occurrence into an existing sublist while retaining
-- order. An already present occurrence need not be inserted twice.
private theorem addOne {xs ys : List A} (sub : ys.Sublist xs) (x : A) (m : x ∈ xs) :
    ∃ zs, zs.Sublist xs ∧ ys.Sublist zs ∧ x ∈ zs ∧ zs.length ≤ ys.length + 1 := by
  induction sub with
  | slnil => cases m
  | cons a sub ih =>
    cases m with
    | head =>
      exact ⟨_,.cons₂ _ sub,.cons _ (.refl _),.head _,Nat.le_refl _⟩
    | tail _ h =>
      obtain ⟨zs,s,u,p,b⟩ := ih h
      exact ⟨zs,.cons a s,u,p,b⟩
  | cons₂ a sub ih =>
    cases m with
    | head => exact ⟨_,.cons₂ _ sub,.refl _,.head _,Nat.le.step (Nat.le_refl _)⟩
    | tail _ h =>
      obtain ⟨zs,s,u,p,b⟩ := ih h
      exact ⟨a :: zs,.cons₂ a s,.cons₂ a u,.tail _ p,Nat.succ_le_succ b⟩

private theorem cover (xs needs : List A) (source : Includes needs xs) :
    ∃ ys, ys.Sublist xs ∧ ys.length ≤ needs.length ∧ Includes needs ys := by
  induction needs with
  | nil =>
    have sub : [].Sublist xs := by
      clear source
      induction xs with
      | nil => exact .slnil
      | cons _ _ ih => exact .cons _ ih
    exact ⟨[],sub,Nat.le_refl _,fun _ m => by cases m⟩
  | cons x needs ih =>
    obtain ⟨ys,sub,bound,all⟩ := ih (fun y m => source y (.tail _ m))
    obtain ⟨zs,s,u,p,b⟩ := addOne sub x (source x (.head _))
    refine ⟨zs,s,Nat.le_trans b (Nat.succ_le_succ bound),?_⟩
    intro y m
    cases m with
    | head => exact p
    | tail _ h => exact u.mem (all _ h)

theorem support (os : List (Order A)) (xs : List A) (unique : xs.Nodup) :
    ∃ ys, ys.Sublist xs ∧ ys.length ≤ os.length ∧ Includes (winners xs os) ys ∧
      ∀ zs, ys.Sublist zs → zs.Sublist xs → winners zs os = winners xs os := by
  obtain ⟨ys,s,n,h⟩ := cover xs (winners xs os) (member xs os)
  exact ⟨ys,s,Nat.le_trans n (slots xs os),h,fun _ up down =>
    intermediate os unique down (fun x m => up.mem (h x m))⟩

theorem nonempty {xs ys : List A} {os : List (Order A)}
    (row : xs ≠ []) (one : os ≠ []) (keep : Includes (winners xs os) ys) : ys ≠ [] := by
  intro e; subst ys
  cases os with
  | nil => exact one rfl
  | cons o os =>
    rw [winners] at keep
    cases w : scan o xs with
    | none => exact row ((empty _ _).mp w)
    | some x =>
      rw [w] at keep
      cases keep x (.head _)

-- A joint claim may project the selected records in arbitrary ways.
-- Only its dependence on the ordered tuple of winners matters.
theorem cutoff (os : List (Order A)) (one : os ≠ [])
    (legal claim : List A → Prop)
    (closed : ∀ xs ys, legal xs → ys.Sublist xs → ys ≠ [] → legal ys) :
    (∀ xs, legal xs → xs.Nodup → xs ≠ [] → claim (winners xs os)) ↔
    (∀ xs, legal xs → xs.Nodup → xs ≠ [] → xs.length ≤ os.length → claim (winners xs os)) := by
  constructor
  · exact fun all xs ok nd live _ => all xs ok nd live
  · intro small xs ok nd live
    obtain ⟨ys,s,b,h,eq⟩ := support os xs nd
    have has := nonempty live one h
    rw [← eq ys (.refl _) s]
    exact small ys (closed xs ys ok s has) (nd.sublist s) has b

-- Sufficient facts for one occurrence. Extra facts from the original
-- database must not destroy the derivation. This excludes general negation.
def Justifies (run : List F → List A) (db : List F) (b : Nat) (x : A) :=
  ∃ facts, Includes facts db ∧ facts.length ≤ b ∧
    ∀ smaller, smaller.Sublist db → Includes facts smaller → x ∈ run smaller

private theorem plus (xs ys : List F) : (xs ++ ys).length = xs.length + ys.length := by
  induction xs with
  | nil => exact (Nat.zero_add _).symm
  | cons _ _ ih =>
    rw [List.cons_append,List.length_cons,List.length_cons,Nat.succ_add,ih]

private theorem collect (run : List F → List A) (db : List F) (b : Nat)
    (xs : List A) (why : ∀ x, x ∈ xs → Justifies run db b x) :
    ∃ facts, Includes facts db ∧ facts.length ≤ b * xs.length ∧
      ∀ smaller, smaller.Sublist db → Includes facts smaller → Includes xs (run smaller) := by
  induction xs with
  | nil => exact ⟨[],(fun _ m => by cases m),Nat.zero_le _,fun _ _ _ _ m => by cases m⟩
  | cons x xs ih =>
    obtain ⟨one,base,cost,first⟩ := why x (.head _)
    obtain ⟨rest,inside,lim,others⟩ := ih (fun y m => why y (.tail _ m))
    refine ⟨rest ++ one,?_,?_,?_⟩
    · intro a m
      have union (fs : List F) (sub : Includes fs db) : a ∈ fs ++ one → a ∈ db := by
        induction fs with
        | nil => exact base _
        | cons _ _ step =>
          intro h
          cases h with
          | head => exact sub _ (.head _)
          | tail _ w => exact step (fun y p => sub y (.tail _ p)) w
      exact union rest inside m
    · rw [plus,List.length_cons,Nat.mul_succ]
      exact Nat.add_le_add lim cost
    · intro smaller sub enough y m
      cases m with
      | head => exact first _ sub (fun z h => enough z (List.mem_append_right _ h))
      | tail _ h => exact others _ sub (fun z p => enough z (List.mem_append_left _ p)) _ h

-- For example, b is a bound on extensional atoms in a positive join.
-- The reduced join can produce more than k rows, all in their original order.
theorem join (run : List F → List A) (db : List F) (b : Nat)
    (os : List (Order A)) (one : os ≠ []) (live : run db ≠ []) (nd : (run db).Nodup)
    (why : ∀ x, x ∈ run db → Justifies run db b x)
    (stable : ∀ smaller, smaller.Sublist db → (run smaller).Sublist (run db)) :
    ∃ smaller, smaller.Sublist db ∧ smaller.length ≤ b * os.length ∧
      run smaller ≠ [] ∧ winners (run smaller) os = winners (run db) os := by
  obtain ⟨facts,sub,lim,enough⟩ := collect run db b (winners (run db) os)
    (fun x m => why x (member _ _ x m))
  obtain ⟨small,s,n,all⟩ := cover db facts sub
  have kept := enough small s all
  exact ⟨small,s,Nat.le_trans n (Nat.le_trans lim (Nat.mul_le_mul_left b (slots _ _))),
    nonempty live one kept,intermediate os nd (stable small s) kept⟩

-- Legality is a separate premise. Checking small legal databases suffices
-- at this database only if the retained supporting facts are legal too.
theorem checkJoin (run : List F → List A) (db : List F) (b : Nat)
    (os : List (Order A)) (one : os ≠ []) (live : run db ≠ []) (nd : (run db).Nodup)
    (why : ∀ x, x ∈ run db → Justifies run db b x)
    (stable : ∀ smaller, smaller.Sublist db → (run smaller).Sublist (run db))
    (legal : List F → Prop) (claim : List A → Prop)
    (closed : ∀ smaller, smaller.Sublist db → legal smaller)
    (checked : ∀ d, legal d → d.length ≤ b * os.length → run d ≠ [] → claim (winners (run d) os)) :
    claim (winners (run db) os) := by
  obtain ⟨d,s,bound,has,e⟩ := join run db b os one live nd why stable
  rw [← e]
  exact checked d (closed d s) bound has

-- Each of k selectors gives its own label rank zero, all others rank one.
def labels : Nat → List Nat
  | 0 => []
  | n + 1 => n :: labels n

def named (i : Nat) := rank (fun x => if x = i then 0 else 1)

def family : Nat → List (Order Nat)
  | 0 => []
  | n + 1 => named n :: family n

theorem width (k : Nat) : (family k).length = k ∧ (labels k).length = k := by
  induction k with
  | zero => exact ⟨rfl,rfl⟩
  | succ n ih => exact ⟨congrArg Nat.succ ih.1,congrArg Nat.succ ih.2⟩

private theorem range (i k : Nat) : i ∈ labels k ↔ i < k := by
  induction k with
  | zero => exact ⟨fun m => (by cases m),fun h => (Nat.not_succ_le_zero _ h).elim⟩
  | succ n ih =>
    constructor
    · intro m
      cases m with
      | head => exact Nat.lt_succ_self _
      | tail _ h => exact Nat.lt_succ_of_lt (ih.mp h)
    · intro h
      cases Nat.lt_or_eq_of_le (Nat.le_of_lt_succ h) with
      | inl lt => exact .tail _ (ih.mpr lt)
      | inr eq => subst i; exact .head _

theorem admissible (k : Nat) : (labels k).Nodup := by
  induction k with
  | zero => exact .nil
  | succ n ih =>
    refine .cons ?_ ih
    intro x m eq
    subst x
    exact Nat.lt_irrefl _ ((range _ _).mp m)

private theorem namedWins (i : Nat) (xs : List Nat) (mem : i ∈ xs) :
    scan (named i) xs = some i := by
  cases h : scan (named i) xs with
  | none =>
    rw [(empty _ _).mp h] at mem
    cases mem
  | some y =>
    have least := (minimum _ _ _ h).2 i mem
    change (if y = i then 0 else 1) ≤ (if i = i then 0 else 1) at least
    rw [if_pos rfl] at least
    split at least
    · rename_i eq; exact congrArg some eq
    · exact (Nat.not_succ_le_zero 0 least).elim

theorem allWin (xs : List Nat) (k : Nat) (all : Includes (labels k) xs) :
    winners xs (family k) = labels k := by
  induction k with
  | zero => rfl
  | succ n ih =>
    rw [family,winners,namedWins n xs (all n (.head _))]
    exact congrArg (List.cons n) (ih (fun i m => all i (.tail _ m)))

-- The claim "these outputs are not the complete tuple" holds at all
-- smaller inputs, yet fails on a legal group of exactly k distinct rows.
theorem sharp (k : Nat) :
    winners (labels k) (family k) = labels k ∧
      ∀ xs, xs.length < k → winners xs (family k) ≠ labels k := by
  refine ⟨allWin _ _ (fun _ m => m),?_⟩
  intro xs short e
  apply Nat.not_le_of_lt short
  apply Balance.interval xs id 0 k
  intro i lt
  have m : i ∈ winners xs (family k) := by rw [e]; exact (range _ _).mpr lt
  exact ⟨i,member _ _ _ m,(Nat.zero_add i).symm⟩

-- The lower bound survives even an output of one bit per field. In
-- column i row i has the only one, so its occurrence maximizes that bit.
def bit (xs : List Nat) (i : Nat) :=
  (scan (named i) xs).map (fun x => decide (x = i))

theorem present (xs : List Nat) (i : Nat) : bit xs i = some true ↔ i ∈ xs := by
  unfold bit
  constructor
  · intro one
    cases h : scan (named i) xs with
    | none => rw [h] at one; cases one
    | some y =>
      rw [h] at one
      have e : y = i := of_decide_eq_true (Option.some.inj one)
      exact e ▸ (minimum _ _ _ h).1
  · intro m
    rw [namedWins _ _ m]
    exact congrArg some (decide_eq_true rfl)

theorem binarySharp (k : Nat) :
    (∀ i, i < k → bit (labels k) i = some true) ∧
      ∀ xs, (∀ i, i < k → bit xs i = some true) → k ≤ xs.length := by
  refine ⟨fun i lt => (present _ _).mpr ((range _ _).mpr lt),?_⟩
  intro xs full
  exact Balance.interval xs id 0 k
    (fun i lt => ⟨i,(present _ _).mp (full i lt),(Nat.zero_add i).symm⟩)

namespace Controls

def extremes := [rank (fun x : Nat => x),reverse (rank (fun x : Nat => x))]

def agree : List Nat → Prop
  | [lo,hi] => lo = hi
  | _ => False

theorem joint :
    (∀ n, agree (winners [n] extremes)) ∧ ¬agree (winners [0,1] extremes) :=
  ⟨fun _ => rfl,fun h => by change 0 = 1 at h; cases h⟩

theorem hidden :
    winners [0] extremes ≠ winners [0,1] extremes ∧
    (winners [0] extremes).map (fun _ => true) =
      (winners [0,1] extremes).map (fun _ => true) :=
  ⟨(fun e => by cases e),rfl⟩

theorem shared :
    winners [0,1] [named 1,named 1] = winners [1] [named 1,named 1] := rfl

-- Only [0] and [0,1] are legal. The sole winner of the larger group
-- is not legal on its own, so the small legal test misses a failure.
def coupled (xs : List Nat) := xs = [0] ∨ xs = [0,1]

theorem integrity :
    (∀ xs, coupled xs → xs.length ≤ 1 → winners xs [named 1] = [0]) ∧
    coupled [0,1] ∧ winners [0,1] [named 1] ≠ [0] := by
  refine ⟨?_,.inr rfl,fun e => by cases e⟩
  rintro xs (rfl|rfl) size
  · rfl
  · exact (Nat.not_succ_le_self 1 size).elim

-- A request for the exact count has no analogous constant cutoff.
theorem count (k : Nat) :
    ∀ xs : List Nat, xs.length ≤ k → xs.length ≠ (labels (k+1)).length := by
  intro xs short
  rw [(width _).2]
  intro e
  rw [e] at short
  exact Nat.not_succ_le_self _ short

end Controls

#print axioms member
#print axioms slots
#print axioms restrict
#print axioms intermediate
#print axioms precise
#print axioms support
#print axioms nonempty
#print axioms cutoff
#print axioms join
#print axioms checkJoin
#print axioms width
#print axioms admissible
#print axioms allWin
#print axioms sharp
#print axioms present
#print axioms binarySharp
#print axioms Controls.joint
#print axioms Controls.hidden
#print axioms Controls.shared
#print axioms Controls.integrity
#print axioms Controls.count

end Lion.Breadth
