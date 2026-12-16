import Std
/- A still successful proof supplies a necessary condition for a change.
   The plan type can already incorporate the legal edits. -/
namespace Lion.Cuts

variable {P E : Type}
variable (price : P → Nat) (goal : P → Prop) (hits : P → E → Prop)

def Best (ok : P → Prop) (p : P) :=
  ok p ∧ ∀ q, ok q → price p ≤ price q

def Allowed (edges : List E) (p : P) := ∀ e ∈ edges, hits p e

def Sound (edges : List E) := ∀ p, goal p → Allowed hits edges p

def Separates (p : P) (e : E) :=
  (∀ q, goal q → hits q e) ∧ ¬ hits p e

theorem broaden {edges : List E} {p : P} {e : E}
    (before : Sound goal hits edges) (learn : Separates goal hits p e) :
    Sound goal hits (e :: edges) := by
  intro q wins a ha
  cases ha with
  | head => exact learn.1 q wins
  | tail _ h => exact before q wins a h

theorem fresh {edges : List E} {p : P} {e : E}
    (eligible : Allowed hits edges p) (learn : Separates goal hits p e) :
    e ∉ edges ∧ ¬ Allowed hits (e :: edges) p :=
  ⟨fun mem => learn.2 (eligible e mem), fun ok => learn.2 (ok e (.head _))⟩

theorem priceBound {edges : List E} {p : P}
    (safe : Sound goal hits edges) (picked : Best price (Allowed hits edges) p)
    (valid : goal p) : Best price goal p :=
  ⟨valid, fun q works => picked.2 q (safe q works)⟩

theorem retained {edges : List E} {p : P}
    (safe : Sound goal hits edges) (picked : Best price goal p)
    (previous : Best price (Allowed hits edges) p) (e : E)
    (necessary : ∀ q, goal q → hits q e) :
    Best price (Allowed hits (e :: edges)) p := by
  constructor
  · intro a ha
    cases ha with
    | head => exact necessary p picked.1
    | tail _ h => exact safe p picked.1 a h
  · exact fun q eligible => previous.2 q fun a h => eligible a (List.Mem.tail _ h)

-- Repeated questions are unnecessary. The list stores exactly what
-- the oracle has confirmed. A still possible optimum may not be omitted.
structure State (P E : Type) where
  edges : List E
  answers : List P

def Valid (s : State P E) :=
  Sound goal hits s.edges ∧
  ∀ p ∈ s.answers, Best price goal p ∧ Best price (Allowed hits s.edges) p

def Pending (s : State P E) (p : P) :=
  Best price (Allowed hits s.edges) p ∧ p ∉ s.answers

inductive Advance : State P E → State P E → Prop where
  | success {s : State P E} {p : P} (openNow : Pending price hits s p) (works : goal p) :
      Advance s ⟨s.edges, p :: s.answers⟩
  | discover {s : State P E} {p : P} {e : E} (openNow : Pending price hits s p)
      (learn : Separates goal hits p e) :
      Advance s ⟨e :: s.edges, s.answers⟩

theorem initial : Valid price goal hits ⟨[],[]⟩ := by
  constructor
  · intro p h e he
    cases he
  · intro p h
    cases h

theorem transition {s t : State P E}
    (ok : Valid price goal hits s) (move : Advance price goal hits s t) :
    Valid price goal hits t := by
  cases move with
  | success demand yes =>
    refine ⟨ok.1, ?_⟩
    intro r member
    cases member with
    | head => exact ⟨priceBound price goal hits ok.1 demand.1 yes,demand.1⟩
    | tail _ h => exact ok.2 r h
  | discover demand learn =>
    refine ⟨broaden goal hits ok.1 learn, ?_⟩
    intro r h
    have prev := ok.2 r h
    exact ⟨prev.1, retained price goal hits ok.1 prev.1 prev.2 _ learn.1⟩

def Calls (s : State P E) := s.edges.length + s.answers.length

theorem progress {s t : State P E} (ok : s.edges.Nodup ∧ s.answers.Nodup)
    (move : Advance price goal hits s t) :
    (t.edges.Nodup ∧ t.answers.Nodup) ∧ Calls t = Calls s + 1 := by
  cases move with
  | success demand yes =>
    exact ⟨⟨ok.1,List.nodup_cons.mpr ⟨demand.2,ok.2⟩⟩,rfl⟩
  | discover demand learn =>
    exact ⟨⟨List.nodup_cons.mpr ⟨(fresh goal hits demand.1.1 learn).1,ok.1⟩,ok.2⟩,
      Nat.succ_add _ _⟩

-- Expose the single requirement on the lower bound solver. Its job is
-- to supply a cheapest candidate if any satisfy the known constraints.
def Minimizes (xs : List E) :=
  ∀ p, Allowed hits xs p → ∃ q, Best price (Allowed hits xs) q

def Closed (s : State P E) :=
  ∀ p, Best price (Allowed hits s.edges) p → p ∈ s.answers

theorem finished {s : State P E}
    (ok : Valid price goal hits s) (choose : Minimizes price hits s.edges)
    (done : Closed price hits s) (p : P) :
    p ∈ s.answers ↔ Best price goal p := by
  constructor
  · exact fun h => (ok.2 p h).1
  · intro best
    have allowed := ok.1 p best.1
    obtain ⟨q,low⟩ := choose p allowed
    have works := (ok.2 q (done q low)).1.1
    exact done p ⟨allowed,fun x h => Nat.le_trans (best.2 q works) (low.2 x h)⟩

theorem impossible {s : State P E}
    (ok : Valid price goal hits s) (choose : Minimizes price hits s.edges)
    (done : Closed price hits s) (empty : s.answers = []) (p : P) : ¬ goal p := by
  intro h
  obtain ⟨q,best⟩ := choose p (ok.1 p h)
  have mem := done q best
  rw [empty] at mem
  cases mem
theorem finiteMin (edges : List E) [DecidablePred (Allowed hits edges)]
    (domain : List P) (all : ∀ p, p ∈ domain) : Minimizes price hits edges := by
  intro p hp
  have step (xs : List P) : ∀ a, Allowed hits edges a →
      ∃ q, Allowed hits edges q ∧ price q ≤ price a ∧
        ∀ x ∈ xs, Allowed hits edges x → price q ≤ price x := by
    induction xs with
    | nil =>
      intro a h
      exact ⟨a,h,Nat.le_refl _, by intro x hx; cases hx⟩
    | cons b ys ih =>
      intro a ha
      obtain ⟨q,hq,low,rest⟩ := ih a ha
      by_cases cheaper : Allowed hits edges b ∧ price b < price q
      · have le := Nat.le_of_lt cheaper.2
        refine ⟨b,cheaper.1,Nat.le_trans le low,?_⟩
        intro x hx wins
        cases hx with
        | head => exact Nat.le_refl _
        | tail _ h => exact Nat.le_trans le (rest x h wins)
      · refine ⟨q,hq,low,?_⟩
        intro x hx wins
        cases hx with
        | head => exact Nat.le_of_not_gt fun lt => cheaper ⟨wins,lt⟩
        | tail _ h => exact rest x h wins
  obtain ⟨q,h,_,rest⟩ := step domain p hp
  exact ⟨q,h,fun x => rest x (all x)⟩

private theorem size {U : Type} [DecidableEq U] (xs ys : List U)
    (nd : xs.Nodup) (sub : ∀ x ∈ xs, x ∈ ys) : xs.length ≤ ys.length := by
  induction xs generalizing ys with
  | nil => exact Nat.zero_le _
  | cons a xs ih =>
    have inY := sub a (.head _)
    have fresh := List.nodup_cons.mp nd
    have shorter := ih (ys.erase a) fresh.2 (by
      intro x hx
      have ne : x ≠ a := fun eq => fresh.1 (eq ▸ hx)
      exact (List.mem_erase_of_ne ne).mpr (sub x (.tail a hx)))
    rw [List.length_erase_of_mem inY] at shorter
    cases ys with
    | nil => cases inY
    | cons => exact Nat.succ_le_succ shorter

inductive Run : Nat → State P E → Prop where
  | start : Run 0 ⟨[],[]⟩
  | more {n : Nat} {s t : State P E} (soFar : Run n s)
      (move : Advance price goal hits s t) : Run (n+1) t

theorem history {n : Nat} {s : State P E} (h : Run price goal hits n s) :
    Valid price goal hits s ∧ (s.edges.Nodup ∧ s.answers.Nodup) ∧ Calls s = n := by
  induction h with
  | start => exact ⟨initial price goal hits,⟨.nil,.nil⟩,rfl⟩
  | more _ move ih =>
    have m := progress price goal hits ih.2.1 move
    exact ⟨transition price goal hits ih.1 move, m.1,
      m.2.trans (congrArg Nat.succ ih.2.2)⟩

theorem callBound [DecidableEq P] [DecidableEq E]
    {n : Nat} {s : State P E} (h : Run price goal hits n s)
    (replies : List E) (possible : ∀ e ∈ s.edges, e ∈ replies)
    (ties : List P) (all : ∀ p, Best price goal p → p ∈ ties) :
    n ≤ replies.length + ties.length := by
  obtain ⟨ok,⟨left,right⟩,count⟩ := history price goal hits h
  rw [←count]
  exact Nat.add_le_add (size s.edges replies left possible)
    (size s.answers ties right fun p hp => all p (ok.2 p hp).1)

-- The certificate can discard the dynamic trace. To check that nothing
-- cheaper or tied is missing, branch on each member of a surviving proof.
namespace Check
variable {F : Type}

def Touch (p : F → Prop) (why : List F) := ∃ f ∈ why, p f
def Forced (xs : List F) (p : F → Prop) := ∀ f ∈ xs, p f

variable (wins : (F → Prop) → Prop) (cost : (F → Prop) → Nat)
variable (answers : (F → Prop) → Prop) (bill : Nat)

-- A terminal lower bound may prune only if *strictly* greater.
-- At a complete leaf any proper extension must cost strictly more.
inductive Checked : List F → Prop where
  | over {xs} (high : ∀ p, Forced xs p → bill < cost p) : Checked xs
  | leaf {xs} (exactCost : cost (fun f => f ∈ xs) = bill)
      (paid : answers (fun f => f ∈ xs))
      (positive : ∀ p, Forced xs p → ∀ f, p f → f ∉ xs → cost (fun i => i ∈ xs) < cost p) :
      Checked xs
  | split {xs} (why : List F) (basis : ∀ p, wins p → Touch p why)
      (children : ∀ f ∈ why, Checked (f::xs)) : Checked xs

theorem covers [DecidableEq F] {xs : List F} (check : Checked wins cost answers bill xs)
    (p : F → Prop) (target : wins p) (kept : Forced xs p) (low : cost p ≤ bill) :
    answers p := by
  induction check with
  | over high => exact False.elim (Nat.not_lt.mpr low (high p kept))
  | leaf exactCost paid positive =>
    rename_i xs
    have eq : p = (fun i => i ∈ xs) := by
      funext f
      apply propext
      constructor
      · intro used
        by_cases mem : f ∈ xs
        · exact mem
        · have more := positive p kept f used mem
          rw [exactCost] at more
          exact False.elim (Nat.not_lt.mpr low more)
      · exact kept f
    rw [eq]
    exact paid
  | split why basis _ ih =>
    obtain ⟨f,hf,h⟩ := basis p target
    apply ih f hf
    intro x hx
    cases hx with
    | head => exact h
    | tail _ h' => exact kept x h'

theorem replay [DecidableEq F] (check : Checked wins cost answers bill [])
    (valid : ∀ p, answers p → wins p ∧ cost p = bill)
    (inhabited : ∃ p, answers p) (p : F → Prop) :
    answers p ↔ Best cost wins p := by
  constructor
  · intro hp
    refine ⟨(valid p hp).1, ?_⟩
    intro q success
    rw [(valid p hp).2]
    apply Nat.le_of_not_gt
    intro lower
    have found := covers wins cost answers bill check q success
      (by intro x hx; cases hx) (Nat.le_of_lt lower)
    exact Nat.ne_of_lt lower (valid q found).2
  · intro low
    obtain ⟨q,hq⟩ := inhabited
    obtain ⟨yes,c⟩ := valid q hq
    apply covers wins cost answers bill check p low.1 (by intro x hx; cases hx)
    exact Nat.le_trans (low.2 q yes) (Nat.le_of_eq c)

end Check
namespace Grounds
open Check
variable {F : Type}

-- The editable facts are positive inputs. A ground clause suffices when
-- all of its members remain. Failure requires touching every clause.
def Defeat (rules : List (List F)) (p : F → Prop) :=
  ∀ xs ∈ rules, Touch p xs

def Justifies (rules : List (List F)) (facts : List F) :=
  ∃ xs ∈ rules, ∀ x ∈ xs, x ∈ facts

theorem ruleSound (rules : List (List F)) (facts : List F)
    (proof : Justifies rules facts) (p : F → Prop) (lost : Defeat rules p) :
    Touch p facts := by
  obtain ⟨xs,h,inside⟩ := proof
  obtain ⟨a,ha,taken⟩ := lost xs h
  exact ⟨a,inside a ha,taken⟩

theorem learn (rules : List (List F)) (facts : List F) (p : F → Prop)
    (proof : Justifies rules facts) (kept : ∀ a ∈ facts, ¬ p a) :
    Separates (Defeat rules) Touch p facts :=
  ⟨ruleSound rules facts proof, by
    rintro ⟨a,h,taken⟩
    exact kept a h taken⟩

theorem always (rules : List (List F)) (empty : Justifies rules [])
    (p : F → Prop) : ¬ Defeat rules p := by
  intro lost
  obtain ⟨a,h,_⟩ := ruleSound rules [] empty p lost
  cases h

-- A stored record alone can omit the fact it depends on.
def alive (p : Bool → Prop) := p false ∨ p true

theorem hidden : ¬ ∀ p, alive p → Touch p [true] := by
  intro bad
  obtain ⟨a,h,w⟩ := bad (fun i => i = false) (Or.inl rfl)
  cases h with
  | head => contradiction
  | tail _ h => cases h

-- With zero price on a second fact, the only inclusion-minimal set
-- can have a strictly larger extension of exactly the same cost.
def first (p : Bool → Prop) := p false

def flat (_p : Bool → Prop) := 1

theorem omitTie : Best flat first (fun _ => True) ∧
    Best flat first (fun i => i = false) :=
  ⟨⟨True.intro,fun _ _ => Nat.le_refl _⟩, ⟨rfl,fun _ _ => Nat.le_refl _⟩⟩

def pair (a b : Nat) := a * 9 + b + 1

def included (a b : Nat) := pair a b ≤ 64

theorem boundary : included 7 0 ∧ ¬ included 7 1 ∧ ¬ included 7 8 := by unfold included pair; decide

end Grounds

-- Adversarial reader. If a failed withdrawal cites every remaining fact,
-- then the learned condition excludes exactly the subsets of that attempt.
-- Strictly positive prices make every strict subset cheaper. Consequently
-- all of them have already been excluded when the attempt is selected.
namespace Waste
variable (sub : P → P → Prop)

def touches (q p : P) := ¬ sub q p

inductive Chosen : List P → Prop where
  | start : Chosen []
  | tried {p xs} (prev : Chosen xs)
      (least : Best price (Allowed (touches sub) xs) p) : Chosen (p :: xs)

theorem surviving {xs : List P} (h : Chosen price sub xs)
    (positive : ∀ a b, sub a b → a ≠ b → price a < price b)
    (q : P) (unseen : q ∉ xs) : Allowed (touches sub) xs q := by
  induction h with
  | start => intro p hp; cases hp
  | @tried p tail _ best ih =>
    have rest := ih (fun mem => unseen (.tail _ mem))
    intro a known
    cases known with
    | head =>
      intro contained
      have ne : q ≠ p := fun same => unseen (same.symm ▸ List.Mem.head _)
      exact Nat.not_lt.mpr (best.2 q rest) (positive q p contained ne)
    | tail _ hit => exact rest _ hit

variable [DecidableEq P]

theorem exhaustive {xs : List P} (h : Chosen price sub xs)
    (positive : ∀ a b, sub a b → a ≠ b → price a < price b)
    (target : P) (low : Best price (Allowed (touches sub) xs) target)
    (q : P) (cheap : price q < price target) : q ∈ xs := by
  by_cases seen : q ∈ xs
  · exact seen
  · have bound := low.2 q (surviving price sub h positive q seen)
    exact False.elim (Nat.not_lt.mpr bound cheap)

theorem lower {xs : List P} (h : Chosen price sub xs)
    (positive : ∀ a b, sub a b → a ≠ b → price a < price b)
    (target : P) (low : Best price (Allowed (touches sub) xs) target)
    (cheap : List P) (distinct : cheap.Nodup)
    (smaller : ∀ q ∈ cheap, price q < price target) :
    cheap.length ≤ xs.length :=
  size cheap xs distinct fun q mem => exhaustive price sub h positive target low q (smaller q mem)

end Waste

#print axioms broaden
#print axioms fresh
#print axioms priceBound
#print axioms retained
#print axioms initial
#print axioms transition
#print axioms progress
#print axioms finished
#print axioms impossible
#print axioms finiteMin
#print axioms history
#print axioms callBound
#print axioms Check.covers
#print axioms Check.replay
#print axioms Grounds.ruleSound
#print axioms Grounds.learn
#print axioms Grounds.always
#print axioms Grounds.hidden
#print axioms Grounds.omitTie
#print axioms Grounds.boundary
#print axioms Waste.surviving
#print axioms Waste.exhaustive
#print axioms Waste.lower
end Lion.Cuts
