import Orbits

namespace Lion.Transfer
open Orbits

-- A pure, typed simultaneous substitution. Caller slots can refer to
-- arguments and to the combined literal table of caller and callees.
variable {I F K B A C : Type} {t : Ty}

structure Args (I F K B : Type) where
  num : I → Expr K B .num
  bit : F → Expr K B .bit

variable (s : Args I F K B)

def plug : {t : Ty} → Expr I F t → Expr K B t
  | _, .slot i => s.num i
  | _, .flag i => s.bit i
  | _, .lit b => .lit b
  | _, .neg a => .neg (plug a)
  | _, .combine op a b => .combine op (plug a) (plug b)
  | _, .cmp test a b => .cmp test (plug a) (plug b)
  | _, .extreme h a b => .extreme h (plug a) (plug b)
  | _, .branch g a b => .branch (plug g) (plug a) (plug b)

def actual (x : Env K B) : Env I F :=
  ⟨fun i => x.num (eval x (s.num i)), fun j => eval x (s.bit j)⟩

def liftValue (x : Env K B) : {t : Ty} → Value I t → Value K t
  | .num, i => eval x (s.num i)
  | .bit, b => b

private theorem select {X Y : Type} (f : X → Y) (p : Prop) [Decidable p] (a b : X) :
    (if p then f a else f b) = f (if p then a else b) := by
  split <;> rfl

theorem compose (x : Env K B) (e : Expr I F t) :
    eval x (plug s e) = liftValue s x (t := t) (eval (actual s x) e) := by
  induction e with
  | slot | flag | lit => rfl
  | neg _ ih => rw [plug,eval,ih]; rfl
  | combine _ _ _ u v => rw [plug,eval,u,v]; rfl
  | cmp _ _ _ u v => rw [plug,eval,u,v]; rfl
  | extreme h a b u v =>
    rw [plug,eval,u,v,eval,pick,pick]
    let env := actual s x
    let i := eval env a
    let j := eval env b
    exact select (liftValue s x (t := .num))
      ((order (env.num i) (env.num j)).1 == h) j i
  | branch g a b hg u v =>
    rw [plug,eval,hg,u,v,eval]
    cases eval (actual s x) g <;> rfl

theorem substitute (x : Env K B) (e : Expr I F t) :
    Orbits.read x (plug s e) = Orbits.read (actual s x) e := by
  cases t with
  | num => exact congrArg x.num (compose s x e)
  | bit => exact compose s x e

theorem arguments {x y : Env K B} (same : Same x y) :
    Same (actual s x) (actual s y) := by
  refine ⟨?_,fun j => selected same (s.bit j)⟩
  intro i j
  change order (x.num (eval x (s.num i))) (x.num (eval x (s.num j))) =
    order (y.num (eval y (s.num i))) (y.num (eval y (s.num j)))
  rw [selected same (s.num i),selected same (s.num j)]
  exact same.1 _ _

theorem invariant {x y : Env K B} (same : Same x y) (e : Expr I F t) :
    eval x (plug s e) = eval y (plug s e) := selected same _

-- A test checks the whole substituted predicate at each representative.
-- Request true for universal truth, false for absence of a witness.
def scan (literal : C → Int) (goal : Expr (A ⊕ C) B .bit) (want : Bool) :
    List (Env A B) → Bool
  | [] => true
  | p :: ps =>
    let reply : Bool := eval (extend literal p) goal
    decide (reply = want) && scan literal goal want ps

private theorem both (a b : Bool) : (a && b) = true ↔ a = true ∧ b = true := by
  cases a <;> cases b <;> decide

theorem scanned (literal : C → Int) (goal : Expr (A ⊕ C) B .bit) (want : Bool)
    (ps : List (Env A B)) :
    scan literal goal want ps = true ↔ ∀ p, p ∈ ps → (show Bool from eval (extend literal p) goal) = want := by
  induction ps with
  | nil => exact ⟨(fun _ _ h => by cases h),fun _ => rfl⟩
  | cons p ps ih =>
    rw [scan]
    apply (both _ _).trans
    constructor
    · rintro ⟨first,rest⟩ q h
      cases h with
      | head => exact of_decide_eq_true first
      | tail _ h => exact ih.mp rest q h
    · exact fun all => ⟨decide_eq_true (all p (.head _)),
        ih.mpr (fun q h => all q (.tail _ h))⟩

variable (literal : C → Int) (domain : Env A B → Prop) (ps : List (Env A B))
  (valid : ∀ p, p ∈ ps → domain p)
  (cover : ∀ p, domain p → ∃ q, q ∈ ps ∧ Same (extend literal q) (extend literal p))
  (args : Args I F (A ⊕ C) B) (goal : Expr I F .bit)

include valid cover in
theorem universal (want : Bool) :
    scan literal (plug args goal) want ps = true ↔
      ∀ p, domain p → eval (actual args (extend literal p)) goal = want := by
  apply (scanned _ _ _ _).trans
  have all := complete literal domain (fun p => p ∈ ps) valid cover (plug args goal) (.lit want)
  apply all.trans
  have eq (p) : Orbits.read (extend literal p) (plug args goal) =
      eval (actual args (extend literal p)) goal := substitute _ _ _
  exact ⟨fun h p hp => (eq p).symm.trans (h p hp),fun h p hp => (eq p).trans (h p hp)⟩

include valid cover in
theorem denied :
    scan literal (plug args goal) false ps = true ↔
      ¬∃ p, domain p ∧ eval (actual args (extend literal p)) goal = true := by
  apply (universal literal domain ps valid cover args goal false).trans
  exact ⟨fun h ⟨p,hp,e⟩ => Bool.eq_false_iff.mp (h p hp) e,
    fun h p hp => Bool.eq_false_iff.mpr (fun e => h ⟨p,hp,e⟩)⟩

namespace Controls
open Orbits.Controls

-- The identity function needs no literal. Only its caller tests for 7.
def caller : Expr (Unit ⊕ Unit) Empty .bit :=
  let args : Args Unit Empty (Unit ⊕ Unit) Empty := ⟨fun _ => .slot (.inl ()),Empty.elim⟩
  .cmp Prod.snd (plug args (.slot ())) (.slot (.inr ()))

def seven (_ : Unit) : Int := 7

theorem lost : Same (single 6) (single 7) ∧ scan seven caller false [single 6] = true ∧
    scan seven caller false [single 6,single 7] = false :=
  ⟨⟨fun _ _ => rfl,fun _ => rfl⟩,rfl,rfl⟩

theorem vacuous : scan seven caller true [] = true ∧ scan seven caller false [] = true ∧
    scan seven caller true [single 6] = false := ⟨rfl,rfl,rfl⟩

def whole : Expr (Unit ⊕ Unit) Empty .bit := .combine (· && ·) caller (.lit false)

theorem dropped : scan seven caller true [single 7] = true ∧
    scan seven whole true [single 7] = false := ⟨rfl,rfl⟩

end Controls

#print axioms compose
#print axioms substitute
#print axioms arguments
#print axioms invariant
#print axioms scanned
#print axioms universal
#print axioms denied
#print axioms Controls.lost
#print axioms Controls.vacuous
#print axioms Controls.dropped

end Lion.Transfer
