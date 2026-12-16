import Forest
import Unique

/- GF.REPLIES. Check one submitted proposal against the supplied game
   and legal move table. No definition used by check constructs a plan
   family. The lists of live replies retain their order and multiplicity. -/
namespace Lion.Replies
open Strategy Forest

variable {I : Interface} {A B R X Y : Type}

private theorem both (a b : Bool) : (a && b) = true ↔ a = true ∧ b = true := by
  cases a <;> cases b <;> decide

private theorem same [DecidableEq X] (x y : X) : decide (x = y) = true ↔ x = y :=
  ⟨of_decide_eq_true,fun h => decide_eq_true h⟩

private theorem mapped (f : X → Y) (xs : List X) (y : Y) :
    y ∈ xs.map f ↔ ∃ x ∈ xs, f x = y := by
  induction xs with
  | nil => exact ⟨fun h => (by cases h),fun ⟨_,h,_⟩ => by cases h⟩
  | cons x xs ih =>
    constructor
    · intro h
      cases h with
      | head => exact ⟨x,.head _,rfl⟩
      | tail _ hit =>
        obtain ⟨z,hz,eq⟩ := ih.mp hit
        exact ⟨z,.tail _ hz,eq⟩
    · rintro ⟨z,hz,rfl⟩
      cases hz with
      | head => exact .head _
      | tail _ hit => exact .tail _ (ih.mpr ⟨z,hit,rfl⟩)

-- Consume one child per position. Neither the labels nor the target
-- beliefs are looked up in a set. Both lists must end at the same time.
def children [DecidableEq X] (label : R → X) (accept : B → Y → Bool) :
    List (R × B) → List (X × Y) → Bool
  | [], [] => true
  | (r,z) :: ps, (x,y) :: ys =>
    decide (label r = x) && accept z y && children label accept ps ys
  | _, _ => false

theorem positions [DecidableEq X] (label : R → X) (accept : B → Y → Bool)
    (pool : B → List Y) (agrees : ∀ b y, accept b y = true ↔ y ∈ pool b)
    (ps : List (R × B)) (ys : List (X × Y)) :
    children label accept ps ys = true ↔ ys ∈ product label pool ps := by
  induction ps generalizing ys with
  | nil =>
    cases ys with
    | nil => exact ⟨fun _ => .head _,fun _ => rfl⟩
    | cons =>
      constructor
      · intro h; cases h
      · intro h; cases h with | tail _ h => cases h
  | cons p ps ih =>
    obtain ⟨r,z⟩ := p
    rw [product]
    apply Iff.trans _ (member _ _ _).symm
    cases ys with
    | nil =>
      constructor
      · intro h; cases h
      · rintro ⟨_,_,m⟩
        obtain ⟨_,_,e⟩ := (mapped _ _ _).mp m
        cases e
    | cons child ys =>
      obtain ⟨x,y⟩ := child
      rw [children]
      apply (both _ _).trans
      constructor
      · rintro ⟨front,tail⟩
        obtain ⟨tag,good⟩ := (both _ _).mp front
        have eq := (same (label r) x).mp tag
        subst x
        exact ⟨y,(agrees z y).mp good,(mapped _ _ _).mpr ⟨ys,(ih ys).mp tail,rfl⟩⟩
      · rintro ⟨w,hw,hit⟩
        obtain ⟨ws,tail,e⟩ := (mapped _ _ _).mp hit
        cases e
        exact ⟨(both _ _).mpr ⟨decide_eq_true rfl,(agrees _ _).mpr hw⟩,(ih _).mpr tail⟩

def root : Plan I A → Move I A
  | .answer a => .answer a
  | .command c _ => .command c

variable (g : Game I A B) (tab : Table g) (rank : Rank B)

section
variable [DecidableEq I.Cmd]

-- The tag includes the command since reply types may depend on it.
def labelEq : DecidableEq (Sigma I.Reply) := by
  rintro ⟨c,r⟩ ⟨k,s⟩
  by_cases h : c = k
  · subst k
    cases g.replyEq c r s with
    | isTrue eq => subst s; exact .isTrue rfl
    | isFalse ne => exact .isFalse fun eq => by cases eq; exact ne rfl
  · exact .isFalse fun eq => h (congrArg Sigma.fst eq)

def inspect (accept : B → Plan I A → Bool) (b : B) : Plan I A → Bool
  | .answer _ => true
  | .command c ys =>
    letI := labelEq g
    children (fun r => (⟨c,r⟩ : Sigma I.Reply)) accept (g.groups b c) ys

theorem expansion (accept : B → Plan I A → Bool) (pool : B → List (Plan I A))
    (agrees : ∀ b y, accept b y = true ↔ y ∈ pool b) (b : B) (p : Plan I A) (m : Move I A) :
    p ∈ emit g pool b m ↔ root p = m ∧ inspect g accept b p = true := by
  cases m with
  | answer a =>
    constructor
    · intro h
      cases h with
      | head => exact ⟨rfl,rfl⟩
      | tail _ h => cases h
    · rintro ⟨eq,_⟩
      cases p <;> cases eq
      exact .head _
  | command c =>
    letI := labelEq g
    have agree := positions (fun r => (⟨c,r⟩ : Sigma I.Reply)) accept pool agrees (g.groups b c)
    apply (mapped _ _ _).trans
    constructor
    · rintro ⟨ys,mem,rfl⟩
      exact ⟨rfl,(agree ys).mpr mem⟩
    · rintro ⟨eq,ok⟩
      cases p with
      | answer => cases eq
      | command k ys =>
        have tag : k = c := Move.command.inj eq
        subst k
        exact ⟨ys,(agree ys).mp ok,rfl⟩
end

private theorem present [DecidableEq X] (x : X) (xs : List X) :
    (xs.any fun y => decide (x = y)) = true ↔ x ∈ xs := by
  induction xs with
  | nil => exact ⟨fun h => (by cases h),fun h => by cases h⟩
  | cons y ys ih =>
    rw [List.any_cons]
    by_cases eq : x = y
    · subst y
      exact ⟨fun _ => .head _,fun _ => by rw [decide_eq_true rfl]; rfl⟩
    rw [decide_eq_false eq]
    exact ⟨fun h => .tail _ (ih.mp h),fun h => by
      cases h with
      | head => exact False.elim (eq rfl)
      | tail _ hit => exact ih.mpr hit⟩

variable [DecidableEq B] [DecidableEq I.Cmd] [DecidableEq A]

def moveEq : DecidableEq (Move I A)
  | .answer a, .answer a' =>
    if h : a = a' then .isTrue (congrArg Move.answer h)
    else .isFalse (fun eq => h (Move.answer.inj eq))
  | .command c, .command c' =>
    if h : c = c' then .isTrue (congrArg Move.command h)
    else .isFalse (fun eq => h (Move.command.inj eq))
  | .answer _, .command _ | .command _, .answer _ => .isFalse (fun eq => by cases eq)

def allowed (d : Nat) (b : B) (m : Move I A) : Bool :=
  letI : DecidableEq (Move I A) := moveEq
  (tab.rows.any fun row => decide ((b,m) = row)) && within d (price g rank b m)

theorem permission (d : Nat) (b : B) (m : Move I A) :
    allowed g tab rank d b m = true ↔ Legal g b m ∧ Under (d+1) (price g rank b m) := by
  letI : DecidableEq (Move I A) := moveEq
  apply (both _ _).trans
  exact and_congr ((present (b,m) tab.rows).trans (tab.exact b m)) (affordable _ _)

def node (accept : B → Plan I A → Bool) (d : Nat) (b : B) (p : Plan I A) : Bool :=
  allowed g tab rank d b (root p) && inspect g accept b p

theorem layer (accept : B → Plan I A → Bool) (pool : B → List (Plan I A))
    (agrees : ∀ b y, accept b y = true ↔ y ∈ pool b) (d : Nat) (b : B) (p : Plan I A) :
    node g tab rank accept d b p = true ↔ p ∈ layerOf g tab rank pool d b := by
  apply (both _ _).trans
  apply Iff.trans _ (alternative g tab rank pool d b p).symm
  constructor
  · rintro ⟨yes,ok⟩
    obtain ⟨legal,cheap⟩ := (permission _ _ _ _ _ _).mp yes
    exact ⟨root p,legal,cheap,(expansion g accept pool agrees b p _).mpr ⟨rfl,ok⟩⟩
  · rintro ⟨m,legal,cheap,mem⟩
    obtain ⟨eq,ok⟩ := (expansion g accept pool agrees b p m).mp mem
    subst m
    exact ⟨(permission _ _ _ _ _ _).mpr ⟨legal,cheap⟩,ok⟩

-- The budget decreases once per command. Siblings inherit the same
-- allowance, even when one could already answer without a command.
def check : Nat → B → Plan I A → Bool
  | 0 => node g tab rank (fun _ _ => false) 0
  | d+1 => node g tab rank (check d) (d+1)

theorem membership (d : Nat) (b : B) (p : Plan I A) :
    check g tab rank d b p = true ↔ p ∈ plans g tab rank d b := by
  induction d generalizing b p with
  | zero =>
    exact layer g tab rank _ (fun _ => []) (fun _ _ =>
      ⟨fun h => (by cases h),fun h => by cases h⟩) 0 b p
  | succ d ih => exact layer g tab rank _ _ ih (d+1) b p

-- The combinatorial equivalence above does not assume a correct rank or
-- distinct live labels. Realizability as one public policy requires both.
theorem guaranteed (ok : Local g rank) (groups : Grouped g) (d : Nat) (b : B) (p : Plan I A) :
    check g tab rank d b p = true ↔
      ∃ t, Fits g b (d+1) t ∧ project g d b t = p :=
  (membership g tab rank d b p).trans (exactPlans g tab rank ok groups d b p)

theorem cheapest (groups : Grouped g) (b : B) (p : Plan I A) (d : Nat)
    (h : Balance.depth g tab b = some d) :
    check g tab (Balance.depth g tab) d b p = true ↔ Cheapest g b p :=
  (membership g tab _ d b p).trans (Balance.programs g tab groups b p d h)

def submitted (b : B) (p : Plan I A) : Bool :=
  match rank b with
  | none => false
  | some d => check g tab rank d b p

theorem certified (ok : Local g rank) (groups : Grouped g) (b : B) (p : Plan I A) :
    submitted g tab rank b p = true ↔ Cheapest g b p := by
  unfold submitted
  cases h : rank b with
  | none =>
    constructor
    · intro e; cases e
    · rintro ⟨d,t,fit,_,_⟩
      exact False.elim ((impossible ok b).mp h ⟨d,t,fit⟩)
  | some d =>
    apply (guaranteed g tab rank ok groups d b p).trans
    constructor
    · rintro ⟨t,fit,eq⟩
      exact ⟨d,t,fit,((optimal ok b d).mp h).2,eq⟩
    · rintro ⟨j,t,fit,no,eq⟩
      have sameDepth := h.symm.trans ((optimal ok b j).mpr ⟨⟨t,fit⟩,no⟩)
      cases sameDepth
      exact ⟨t,fit,eq⟩

namespace ProposalControls

-- Two different reply labels refer to the very same destination.
-- Both answers are legal there. Command true, in contrast, is blocked.
def machine : Interface where
  World := Unit
  Cmd := Bool
  Reply _ := Bool
  step c _ _ _ := c = false

def game : Game machine Bool Unit where
  holds _ _ := True
  inhabited _ := ⟨(),trivial⟩
  goal _ _ := True
  groups _ c := bif c then [] else [(false,()),(true,())]
  replyEq _ := inferInstanceAs (DecidableEq Bool)
  covers _ c _ _ r _ _ h := by
    change c = false at h
    subst c
    cases r
    · exact ⟨_,.head _⟩
    · exact ⟨_,.tail _ (.head _)⟩
  exactGroup _ c _ _ mem _ := by
    cases c
    · exact ⟨fun _ => ⟨(),trivial,rfl⟩,fun _ => trivial⟩
    · cases mem

def table : Table game where
  atoms := [()]
  all _ := .head _
  rows := [((),.answer false),((),.answer true),((),.command false)]
  exact b m := by
    constructor
    · intro h
      cases h with
      | head => exact fun _ _ => trivial
      | tail _ h =>
        cases h with
        | head => exact fun _ _ => trivial
        | tail _ h =>
          cases h with
          | head => exact fun _ _ => ⟨false,(),rfl⟩
          | tail _ bad => cases bad
    · intro h
      cases m with
      | answer a =>
        cases a
        · exact .head _
        · exact .tail _ (.head _)
      | command c =>
        obtain ⟨_,_,eq⟩ := h () trivial
        change c = false at eq
        subst c
        exact .tail _ (.tail _ (.head _))

local instance : DecidableEq machine.Cmd := inferInstanceAs (DecidableEq Bool)

def test (d : Nat) (p : Plan machine Bool) : Bool :=
  check game table (fun _ => some 0) d () p

def left : Sigma machine.Reply × Plan machine Bool := (⟨false,false⟩,.answer true)
def right : Sigma machine.Reply × Plan machine Bool := (⟨false,true⟩,.answer false)

theorem ordered :
    test 1 (.command false [left,right]) = true ∧
    test 1 (.command false [right,left]) = false ∧
    test 1 (.command false [left]) = false ∧
    test 1 (.command false [left,right,right]) = false ∧
    test 1 (.command false [left,left]) = false ∧
    test 1 (.command false [(⟨true,false⟩,.answer true),right]) = false :=
  ⟨rfl,rfl,rfl,rfl,rfl,rfl⟩

def delayed : Plan machine Bool :=
  .command false [(⟨false,false⟩,.command false [left,right]),right]

theorem spending :
    test 0 (.answer true) = true ∧ test 0 (.command false [left,right]) = false ∧
    test 1 (.command true []) = false ∧ test 1 delayed = false ∧ test 2 delayed = true :=
  ⟨rfl,rfl,rfl,rfl,rfl⟩
end ProposalControls

#print axioms positions
#print axioms expansion
#print axioms permission
#print axioms layer
#print axioms membership
#print axioms guaranteed
#print axioms cheapest
#print axioms certified
#print axioms ProposalControls.ordered
#print axioms ProposalControls.spending

end Lion.Replies
