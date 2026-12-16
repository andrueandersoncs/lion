import Std

/- GF.RESIDUAL. A complete output names a request with its reply count
   or a terminal exit. The caller supplies the labels and their equality.
   A silent change outside this interface cannot be detected here. -/
namespace Lion.Residual

inductive Output (Q E : Type) where
  | ask (request : Q) (arity : Nat)
  | exit (result : E)
  deriving DecidableEq

variable {S C Q E : Type}

def width : Output Q E → Nat
  | .ask _ n => n
  | .exit _ => 0

structure Machine (S Q E : Type) where
  out : S → Output Q E
  edge : S → Nat → S

abbrev Word := List Nat

variable (m : Machine S Q E) {x y : S} {k : Nat}

-- Totalize by stuttering. Separating words below use only legal replies.
def step (s : S) (i : Nat) := if i < width (m.out s) then m.edge s i else s

def run (s : S) : Word → S
  | [] => s
  | i :: w => run (step m s i) w

def legal (s : S) : Word → Prop
  | [] => True
  | i :: w => i < width (m.out s) ∧ legal (step m s i) w

theorem terminal {e : E} (stop : m.out x = .exit e) (i : Nat) (w : Word) :
    step m x i = x ∧ ¬legal m x (i :: w) := by
  rw [step,legal,stop,width,if_neg (Nat.not_lt_zero _)]
  exact ⟨rfl,fun h => Nat.not_lt_zero _ h.1⟩

def trace (s : S) : Word → List (Output Q E)
  | [] => [m.out s]
  | i :: w => m.out s :: trace (step m s i) w

def Same (s t : S) := ∀ w, m.out (run m s w) = m.out (run m t w)
def Within (n : Nat) (s t : S) :=
  ∀ w : Word, w.length < n → m.out (run m s w) = m.out (run m t w)

def Stable (r : S → S → Prop) :=
  ∀ s t, r s t → m.out s = m.out t ∧
    ∀ i, i < width (m.out s) → r (step m s i) (step m t i)

theorem sameStable : Stable m (Same m) := by
  intro s t e
  exact ⟨e [],fun i _ w => e (i :: w)⟩

private theorem advances {r : S → S → Prop} (fixed : Stable m r)
    (e : r x y) (i : Nat) : r (step m x i) (step m y i) := by
  obtain ⟨out,next⟩ := fixed x y e
  by_cases h : i < width (m.out x)
  · exact next i h
  · unfold step
    rw [← out,if_neg h,if_neg h]
    exact e

theorem stableSound {r : S → S → Prop} (fixed : Stable m r) (e : r x y) : Same m x y := by
  intro w
  induction w generalizing x y with
  | nil => exact (fixed _ _ e).1
  | cons i _ ih => exact ih (advances m fixed e i)

theorem exactCriterion : Same m x y ↔ ∃ r, Stable m r ∧ r x y :=
  ⟨fun e => ⟨Same m,sameStable m,e⟩,fun ⟨_,fixed,e⟩ => stableSound m fixed e⟩

theorem prefixes (e : Same m x y) (w : Word) :
    trace m x w = trace m y w ∧ (legal m x w ↔ legal m y w) := by
  induction w generalizing x y with
  | nil => exact ⟨congrArg (fun o => [o]) (e []),Iff.rfl⟩
  | cons i w ih =>
    have out : m.out x = m.out y := e []
    obtain ⟨a,b⟩ := ih (advances m (sameStable m) e i)
    constructor
    · rw [trace,trace,out,a]
    · rw [legal,legal,out]
      exact ⟨fun z => ⟨z.1,b.mp z.2⟩,fun z => ⟨z.1,b.mpr z.2⟩⟩

theorem shorten (e : Within m (k+1) x y) : Within m k x y :=
  fun w h => e w (Nat.lt_succ_of_lt h)

-- The old class is included explicitly for invalid inputs.
theorem refineStep : Within m (k+1) x y ↔
    m.out x = m.out y ∧ Within m k x y ∧
    ∀ i, i < width (m.out x) → Within m k (step m x i) (step m y i) := by
  constructor
  · intro e
    exact ⟨e [] (Nat.zero_lt_succ _),shorten m e,fun i _ w h => e (i :: w) (Nat.succ_lt_succ h)⟩
  · rintro ⟨out,old,next⟩ w h
    cases w with
    | nil => exact out
    | cons i w =>
      have bound : w.length < k := Nat.lt_of_succ_lt_succ h
      by_cases ok : i < width (m.out x)
      · exact next i ok w bound
      · rw [run,run]
        unfold step
        rw [← out,if_neg ok,if_neg ok]
        exact old w bound

-- Thus the implementation needs only the label and ordered vector of
-- prior successor classes. Vector length already exposes the arity.
theorem signature : Within m (k+1) x y ↔
    m.out x = m.out y ∧ ∀ i, i < width (m.out x) →
      Within m k (step m x i) (step m y i) := by
  induction k with
  | zero =>
    exact ⟨fun e => ⟨((refineStep m).mp e).1,((refineStep m).mp e).2.2⟩,
      fun ⟨a,b⟩ => (refineStep m).mpr ⟨a,fun _ h => False.elim (Nat.not_lt_zero _ h),b⟩⟩
  | succ _ ih =>
    refine ⟨fun e => ⟨((refineStep m).mp e).1,((refineStep m).mp e).2.2⟩,?_⟩
    rintro ⟨out,next⟩
    exact (refineStep m).mpr ⟨out,ih.mpr ⟨out,fun i h => shorten m (next i h)⟩,next⟩

theorem fixedPoint (steady : ∀ a b, Within m k a b → Within m (k+1) a b)
    (e : Within m k x y) : Same m x y := by
  apply stableSound m _ e
  intro a b ab
  obtain ⟨out,_,next⟩ := (refineStep m).mp (steady a b ab)
  exact ⟨out,next⟩

variable [DecidableEq Q] [DecidableEq E]

def check : (n : Nat) → DecidableRel (Within m n)
  | 0 => fun _ _ => isTrue (fun _ h => False.elim (Nat.not_lt_zero _ h))
  | n+1 => fun x y =>
    letI : DecidableRel (Within m n) := check n
    decidable_of_iff _ (refineStep m (k := n) (x := x) (y := y)).symm

attribute [local instance] check

private theorem failedIndex (p : Nat → Prop) [DecidablePred p] (n : Nat)
    (bad : ¬ ∀ i, i < n → p i) : ∃ i, i < n ∧ ¬p i := by
  induction n with
  | zero => exact False.elim (bad (fun _ h => False.elim (Nat.not_lt_zero _ h)))
  | succ n ih =>
    by_cases good : p n
    · have old : ¬ ∀ i, i < n → p i := by
        intro h
        apply bad
        intro i lt
        cases Nat.eq_or_lt_of_le (Nat.le_of_lt_succ lt) with
        | inl e => exact e.symm ▸ good
        | inr l => exact h i l
      obtain ⟨i,lt,no⟩ := ih old
      exact ⟨i,Nat.lt_succ_of_lt lt,no⟩
    · exact ⟨n,Nat.lt_succ_self _,good⟩

theorem witness (bad : ¬ Within m k x y) :
    ∃ w : Word, w.length < k ∧ legal m x w ∧ legal m y w ∧
      m.out (run m x w) ≠ m.out (run m y w) := by
  induction k generalizing x y with
  | zero => exact False.elim (bad (fun _ h => False.elim (Nat.not_lt_zero _ h)))
  | succ k ih =>
    by_cases out : m.out x = m.out y
    · by_cases old : Within m k x y
      · obtain ⟨i,lt,no⟩ := failedIndex
          (fun i => Within m k (step m x i) (step m y i)) (width (m.out x))
          (fun next => bad ((refineStep m).mpr ⟨out,old,next⟩))
        obtain ⟨w,len,l,r,diff⟩ := ih no
        exact ⟨i :: w,Nat.succ_lt_succ len,⟨lt,l⟩,⟨out ▸ lt,r⟩,diff⟩
      · obtain ⟨w,len,l,r,diff⟩ := ih old
        exact ⟨w,Nat.lt_succ_of_lt len,l,r,diff⟩
    · exact ⟨[],Nat.zero_lt_succ _,True.intro,True.intro,out⟩

-- Count an equivalence class at its last occurrence in the state list.
-- The input can even repeat states. No equality test on states is needed.
namespace Partition
variable {r s : S → S → Prop}

def count (r : S → S → Prop) [DecidableRel r] : List S → Nat
  | [] => 0
  | a :: xs => if ∃ b ∈ xs, r a b then count r xs else count r xs + 1

private theorem restore (fine : Equivalence r) (coarse : Equivalence s)
    (sub : ∀ a b, r a b → s a b) {a : S} {xs : List S}
    (hit : (∃ b ∈ xs, s a b) → ∃ b ∈ xs, r a b)
    (agree : ∀ u ∈ xs, ∀ v ∈ xs, s u v → r u v) :
    ∀ u ∈ a :: xs, ∀ v ∈ a :: xs, s u v → r u v := by
  have left (b : S) (hb : b ∈ xs) (ab : s a b) : r a b := by
    obtain ⟨c,hc,ac⟩ := hit ⟨b,hb,ab⟩
    exact fine.trans ac (agree c hc b hb (coarse.trans (coarse.symm (sub a c ac)) ab))
  intro u hu v hv uv
  cases hu with
  | head =>
    cases hv with
    | head => exact fine.refl _
    | tail _ e => exact left _ e uv
  | tail _ u' =>
    cases hv with
    | head => exact fine.symm (left _ u' (coarse.symm uv))
    | tail _ v' => exact agree _ u' _ v' uv

variable [DecidableRel r] [DecidableRel s]

theorem refinement (fine : Equivalence r) (coarse : Equivalence s)
    (sub : ∀ a b, r a b → s a b) (xs : List S) :
    count s xs ≤ count r xs ∧
    (count s xs = count r xs → ∀ u ∈ xs, ∀ v ∈ xs, s u v → r u v) := by
  induction xs with
  | nil => exact ⟨Nat.le_refl _,by intro _ u h; cases h⟩
  | cons a xs ih =>
    rw [count,count]
    by_cases f : ∃ b ∈ xs, r a b
    · have c : ∃ b ∈ xs, s a b := by
        obtain ⟨b,t,e⟩ := f
        exact ⟨b,t,sub _ _ e⟩
      rw [if_pos c,if_pos f]
      exact ⟨ih.1,fun e => restore fine coarse sub (fun _ => f) (ih.2 e)⟩
    · rw [if_neg f]
      by_cases c : ∃ b ∈ xs, s a b
      · rw [if_pos c]
        have lt := Nat.lt_succ_of_le ih.1
        exact ⟨Nat.le_of_lt lt,fun e => False.elim (Nat.ne_of_lt lt e)⟩
      · rw [if_neg c]
        exact ⟨Nat.succ_le_succ ih.1,fun e => restore fine coarse sub
          (fun h => False.elim (c h)) (ih.2 (Nat.succ.inj e))⟩

theorem bounded (r : S → S → Prop) [DecidableRel r] (xs : List S) :
    count r xs ≤ xs.length := by
  induction xs with
  | nil => exact Nat.le_refl _
  | cons _ _ ih =>
    rw [count,List.length_cons]
    split
    · exact Nat.le_succ_of_le ih
    · exact Nat.succ_le_succ ih

theorem positive (r : S → S → Prop) [DecidableRel r] {xs : List S}
    (mem : x ∈ xs) : 1 ≤ count r xs := by
  induction xs generalizing x with
  | nil => cases mem
  | cons a xs ih =>
    rw [count]
    split
    · rename_i hit
      obtain ⟨b,h,_⟩ := hit
      exact ih h
    · exact Nat.succ_le_succ (Nat.zero_le _)

end Partition

omit [DecidableEq Q] [DecidableEq E] in
theorem equivalent (n : Nat) : Equivalence (Within m n) :=
  ⟨fun _ _ _ => rfl,fun e w h => (e w h).symm,
   fun a b w h => (a w h).trans (b w h)⟩

open Partition

variable (states : List S) (all : ∀ s, s ∈ states)

include all in
private theorem growth (held : Within m k x y) (apart : ¬ Same m x y) :
    k+1 ≤ count (Within m k) states := by
  induction k with
  | zero => exact positive _ (all x)
  | succ k ih =>
    have prev := shorten m held
    have refines := refinement (equivalent m (k+1)) (equivalent m k)
      (fun _ _ => shorten m) states
    have more := Nat.lt_of_le_of_ne refines.1 (fun eq => apart
      (fixedPoint m (fun u v => refines.2 eq u (all u) v (all v)) prev))
    exact Nat.le_trans (Nat.succ_le_succ (ih prev)) more

include all in
theorem finiteTest : Within m states.length x y ↔ Same m x y := by
  constructor
  · intro held w
    by_cases e : m.out (run m x w) = m.out (run m y w)
    · exact e
    · have tooMany := growth m states all held (fun h => e (h w))
      exact False.elim (Nat.not_succ_le_self _ (Nat.le_trans tooMany (bounded _ _)))
  · exact fun e w _ => e w

include all in
theorem finiteStable : Stable m (Within m states.length) := by
  intro x y e
  obtain ⟨out,next⟩ := sameStable m x y ((finiteTest m states all).mp e)
  exact ⟨out,fun i h => (finiteTest m states all).mpr (next i h)⟩

include all in
theorem distinguish (apart : ¬ Same m x y) :
    ∃ w : Word, w.length < states.length ∧ legal m x w ∧ legal m y w ∧
      m.out (run m x w) ≠ m.out (run m y w) :=
  witness m (fun e => apart ((finiteTest m states all).mp e))

-- Use explicit representatives rather than postulating a choice function.
-- A stable table can still split a single behavior among several classes.
section
variable (code : S → C) (pick : C → S) (rep : ∀ c, code (pick c) = c)

def merged (code : S → C) (s t : S) := code s = code t

def quotient : Machine C Q E where
  out c := m.out (pick c)
  edge c i := code (m.edge (pick c) i)

omit [DecidableEq Q] [DecidableEq E] in
include rep in
theorem commute (fixed : Stable m (merged code)) (s : S) :
    m.out s = (quotient m code pick).out (code s) ∧
    ∀ i, code (step m s i) = step (quotient m code pick) (code s) i := by
  have e : merged code s (pick (code s)) := (rep _).symm
  refine ⟨(fixed _ _ e).1,?_⟩
  intro i
  apply Eq.trans (show code (step m s i) = code (step m (pick (code s)) i) from
    advances m fixed e i)
  unfold step quotient
  dsimp only
  split
  · rfl
  · exact rep _

omit [DecidableEq Q] [DecidableEq E] in
include rep in
theorem replay (fixed : Stable m (merged code)) (s : S) (w : Word) :
    let q := quotient m code pick
    code (run m s w) = run q (code s) w ∧
    trace m s w = trace q (code s) w ∧
    (legal m s w ↔ legal q (code s) w) := by
  induction w generalizing s with
  | nil =>
    exact ⟨rfl,congrArg (fun o => [o]) (commute m code pick rep fixed s).1,Iff.rfl⟩
  | cons i w ih =>
    obtain ⟨out,next⟩ := commute m code pick rep fixed s
    obtain ⟨a,b,c⟩ := ih (step m s i)
    rw [next] at a b c
    refine ⟨a,?_,?_⟩
    · rw [trace,trace,out,b]
    · rw [legal,legal,out]
      exact ⟨fun z => ⟨z.1,c.mp z.2⟩,fun z => ⟨z.1,c.mpr z.2⟩⟩

omit [DecidableEq Q] [DecidableEq E] in
include rep in
theorem classOutput (fixed : Stable m (merged code)) (s : S) (w : Word) :
    m.out (run m s w) =
      (quotient m code pick).out (run (quotient m code pick) (code s) w) := by
  rw [← (replay m code pick rep fixed s w).1]
  exact (commute m code pick rep fixed _).1

def Exact := ∀ s t, code s = code t ↔ Same m s t

omit [DecidableEq Q] [DecidableEq E] in
theorem exactStable (exactly : Exact m code) : Stable m (merged code) := by
  intro s t e
  obtain ⟨out,next⟩ := sameStable m _ _ ((exactly s t).mp e)
  exact ⟨out,fun i h => (exactly _ _).mpr (next i h)⟩

include all rep in
theorem separateClasses (exactly : Exact m code) (c d : C) (diff : c ≠ d) :
    let q := quotient m code pick
    ∃ w : Word, w.length < states.length ∧ legal q c w ∧ legal q d w ∧
      q.out (run q c w) ≠ q.out (run q d w) := by
  have apart : ¬ Same m (pick c) (pick d) := by
    intro e
    exact diff ((rep _).symm.trans (((exactly _ _).mpr e).trans (rep _)))
  obtain ⟨w,len,l,r,ne⟩ := distinguish m states all apart
  have fixed := exactStable m code exactly
  have lc := (replay m code pick rep fixed _ w).2.2.mp l
  have rd := (replay m code pick rep fixed _ w).2.2.mp r
  rw [classOutput m code pick rep fixed,classOutput m code pick rep fixed] at ne
  rw [rep] at lc rd
  rw [rep,rep] at ne
  exact ⟨w,len,lc,rd,ne⟩

include all in
theorem verify [DecidableEq C] :
    Exact m code ↔ Stable m (merged code) ∧
    ∀ s t, code s ≠ code t → ∃ w : Word, w.length < states.length ∧
      legal m s w ∧ legal m t w ∧ m.out (run m s w) ≠ m.out (run m t w) := by
  constructor
  · intro ok
    exact ⟨exactStable m code ok,fun s t ne => distinguish m states all
      (fun e => ne ((ok s t).mpr e))⟩
  · rintro ⟨fixed,diff⟩ s t
    constructor
    · exact fun e => stableSound m fixed e
    · intro agree
      by_cases e : code s = code t
      · exact e
      · obtain ⟨w,_,_,_,ne⟩ := diff s t e
        exact False.elim (ne (agree w))

end

namespace Examples

inductive Request where
  | debit | callback | poll deriving DecidableEq
inductive End where
  | failure | exhausted | suspended deriving DecidableEq
inductive State where
  | before | after | paid | called | failed | cap | pause
  | stop | wait | unary | earlyCall | lateCall

open State

-- Reply zero allows a debit. Reply one interrupts before any further work.
def model : Machine State Request End where
  out
    | before | called | earlyCall | lateCall => .ask .debit 2
    | after | paid => .ask .callback 2
    | failed => .exit .failure
    | cap => .exit .exhausted
    | pause => .exit .suspended
    | stop | wait => .ask .poll 2
    | unary => .ask .poll 1
  edge
    | earlyCall, i => if i = 0 then after else cap
    | lateCall, i => if i = 0 then before else cap
    | before, i => if i = 0 then paid else cap
    | after, _ => called
    | paid, _ => failed
    | called, i => if i = 0 then failed else cap
    | wait, 1 => pause
    | _, _ => failed

def debits : List (Output Request End) → Nat
  | [] => 0
  | .ask .debit _ :: xs => debits xs + 1
  | _ :: xs => debits xs

theorem equalTotals :
    legal model before [0,0] ∧ legal model after [0,0] ∧
    debits (trace model before [0,0]) = 1 ∧ debits (trace model after [0,0]) = 1 ∧
    run model before [0,0] = failed ∧ run model after [0,0] = failed ∧
    ¬ Same model before after := by
  refine ⟨⟨by decide,by decide,True.intro⟩,⟨by decide,by decide,True.intro⟩,rfl,rfl,rfl,rfl,?_⟩
  intro e
  have h := e []
  cases h

theorem capChangesEffects :
    legal model before [1] ∧ legal model after [0,1] ∧
    trace model before [1] = [.ask .debit 2,.exit .exhausted] ∧
    trace model after [0,1] = [.ask .callback 2,.ask .debit 2,.exit .exhausted] :=
  ⟨⟨by decide,True.intro⟩,⟨by decide,by decide,True.intro⟩,rfl,rfl⟩

theorem sharedFirstDebit :
    model.out earlyCall = model.out lateCall ∧
    debits (trace model earlyCall [0,0,0]) = 2 ∧
    debits (trace model lateCall [0,0,0]) = 2 ∧
    run model earlyCall [0,0,0] = run model lateCall [0,0,0] ∧
    trace model earlyCall [0,1,1] =
      [.ask .debit 2,.ask .callback 2,.ask .debit 2,.exit .exhausted] ∧
    trace model lateCall [0,1,1] =
      [.ask .debit 2,.ask .debit 2,.exit .exhausted,.exit .exhausted] :=
  ⟨rfl,rfl,rfl,rfl,rfl,rfl⟩

theorem callbackBeforeFailure :
    run model paid [0] = failed ∧ ¬ Same model paid failed := by
  refine ⟨rfl,?_⟩
  intro e
  have h := e []
  cases h

theorem inspectAllReplies :
    model.out stop = model.out wait ∧ trace model stop [0] = trace model wait [0] ∧
    run model stop [1] = failed ∧ run model wait [1] = pause ∧
    ¬ Same model stop wait := by
  refine ⟨rfl,rfl,rfl,rfl,?_⟩
  intro e
  have h := e [1]
  cases h

theorem arityMatters :
    run model unary [1] = unary ∧ run model wait [1] = pause ∧
    run model failed [0] = failed ∧ ¬ Same model unary wait := by
  refine ⟨rfl,rfl,rfl,?_⟩
  intro e
  exact (by decide : model.out unary ≠ model.out wait) (e [])

def twins : Machine Bool Unit Unit := ⟨fun _ => .exit (),fun _ _ => false⟩

theorem stableCanOversplit : Stable twins (merged id) ∧ ¬ Exact twins id := by
  constructor
  · intro a b e
    have h : a = b := e
    cases h
    exact ⟨rfl,fun _ _ => rfl⟩
  · intro ok
    exact Bool.noConfusion ((ok true false).mpr (fun _ => rfl))

end Examples

#print axioms terminal
#print axioms sameStable
#print axioms stableSound
#print axioms exactCriterion
#print axioms prefixes
#print axioms shorten
#print axioms refineStep
#print axioms signature
#print axioms fixedPoint
#print axioms check
#print axioms witness
#print axioms Partition.refinement
#print axioms Partition.bounded
#print axioms Partition.positive
#print axioms equivalent
#print axioms finiteTest
#print axioms finiteStable
#print axioms distinguish
#print axioms commute
#print axioms replay
#print axioms classOutput
#print axioms exactStable
#print axioms separateClasses
#print axioms verify
#print axioms Examples.equalTotals
#print axioms Examples.capChangesEffects
#print axioms Examples.sharedFirstDebit
#print axioms Examples.callbackBeforeFailure
#print axioms Examples.inspectAllReplies
#print axioms Examples.arityMatters
#print axioms Examples.stableCanOversplit

end Lion.Residual
