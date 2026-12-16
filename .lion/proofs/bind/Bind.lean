import Std

/- GF.BIND. W retains the observable state and effect history. An absent
   value is a delivered value of type V. Failure and lack of a reply both
   bypass the handler. The source is evaluated once, and classification
   of the delivered input is pure. Input includes exactly what a handler
   may use. This proof does not infer that input from TypeScript. -/
namespace Lion.Bind

inductive Outcome (V W E : Type) where
  | returned (value : V) (state : W)
  | failed (error : E) (state : W)
  | stopped (state : W)

variable {V W E A : Type}

abbrev Action (V W E A : Type) := V × W → Outcome A W E

-- none selects the continuing computation. A handler can itself fail or
-- stop, even though its triggering observation was successful.
def policy (missing : V × W → Bool) (exit : Action V W E A) (x : V × W) :=
  if missing x then some (exit x) else none

def choose {Y : Type} (pick : Option Y) (otherwise : Unit → Y) : Y :=
  match pick with
  | some out => out
  | none => otherwise ()

def run (pick : V × W → Option (Outcome A W E)) (next : Action V W E A) :
    Outcome V W E → Outcome A W E
  | .returned v s => choose (pick (v,s)) (fun _ => next (v,s))
  | .failed e s => .failed e s
  | .stopped s => .stopped s

def Agrees (reachable : Outcome V W E → Bool)
    (p q : V × W → Option (Outcome A W E)) :=
  ∀ r, reachable r = true → ∀ (next : Action V W E A) (X : Type)
    (observe : Outcome A W E → X), observe (run p next r) = observe (run q next r)

private theorem separate {Y : Type} (a b : Y) (ne : a ≠ b) (p q : Option Y)
    (same : ∀ y, choose p (fun _ => y) = choose q (fun _ => y)) : p = q := by
  cases p <;> cases q
  · rfl
  · exact (ne ((same a).trans (same b).symm)).elim
  · exact (ne ((same a).symm.trans (same b))).elim
  · exact congrArg some (same a)

-- One ordinary return and one absence of a reply distinguish the two
-- control paths. The observer may also inspect the whole output history.
theorem contextual (sample : A) (reachable : Outcome V W E → Bool)
    (p q : V × W → Option (Outcome A W E)) :
    Agrees reachable p q ↔
    ∀ x : V × W, reachable (.returned x.1 x.2) = true → p x = q x := by
  constructor
  · intro same x hit
    apply separate (.returned sample x.2) (.stopped x.2) (fun eq => by cases eq)
    intro y
    exact same _ hit (fun _ => y) _ id
  · intro same r hit next X observe
    cases r with
    | failed | stopped => rfl
    | returned v s => rw [run, run, same (v,s) hit]

-- Omitting both the guard and the response requires agreement on the
-- guard wherever reached, and on the complete exit only where missing.
theorem omission (sample : A) (reachable : Outcome V W E → Bool)
    (missing inferred : V × W → Bool) (exit handler : Action V W E A) :
    Agrees reachable (policy missing exit) (policy inferred handler) ↔
    ∀ x : V × W, reachable (.returned x.1 x.2) = true →
      missing x = inferred x ∧ (missing x = true → exit x = handler x) := by
  refine (contextual sample _ _ _).trans ?_
  constructor
  · intro agree x hit
    have eq := agree x hit
    unfold policy at eq
    cases m : missing x <;> cases n : inferred x <;> rw [m,n] at eq
    · exact ⟨rfl, fun impossible => by cases impossible⟩
    · cases eq
    · cases eq
    · exact ⟨rfl, fun _ => Option.some.inj eq⟩
  · intro agree x hit
    obtain ⟨eq, output⟩ := agree x hit
    unfold policy
    rw [← eq]
    cases m : missing x
    · rfl
    · rw [output m]

-- Each site has a partial requirement on a common input space I. For
-- a fixed correct test, these inputs are the reachable missing replies.
-- If inferring both, use all reachable deliveries with policy as output.
variable {Site I O : Type}

structure Family (Site I O : Type) where
  demand : Site → I → Bool
  required : Site → I → O

def exits (reach : Site → Outcome V W E → Bool) (test : Site → V × W → Bool)
    (action : Site → Action V W E A) : Family Site (V × W) (Outcome A W E) where
  demand i x := reach i (.returned x.1 x.2) && test i x
  required := action

variable {n : Nat}

def Fits (family : Family Site I O) (tag : Site → Fin n) (handlers : Fin n → I → O) :=
  ∀ i x, family.demand i x = true → handlers (tag i) x = family.required i x

theorem handlers (sample : A) (reach : Site → Outcome V W E → Bool)
    (test : Site → V × W → Bool) (action : Site → Action V W E A)
    (tag : Site → Fin n) (shared : Fin n → Action V W E A) :
    (∀ i, Agrees (reach i) (policy (test i) (action i))
      (policy (test i) (shared (tag i)))) ↔ Fits (exits reach test action) tag shared := by
  constructor
  · intro safe i x demanded
    have both : (reach i (.returned x.1 x.2) && test i x) = true := demanded
    cases h : reach i (.returned x.1 x.2) with
    | false => rw [h] at both; cases both
    | true =>
      rw [h] at both
      exact (((omission sample _ _ _ _ _).mp (safe i) x h).2 both).symm
  · intro fits i
    apply (omission sample _ _ _ _ _).mpr
    intro x hit
    refine ⟨rfl, fun missing => (fits i x ?_).symm⟩
    change (reach i (.returned x.1 x.2) && test i x) = true
    rw [hit, missing]; rfl

-- A conflict edge links two sites that require different exits on some
-- common demanded input. A coloring gives each site a static handler tag.
-- Sites sharing a tag must agree on the intersection of their demands.
def Coloring (family : Family Site I O) (tag : Site → Fin n) :=
  ∀ i j, tag i = tag j → ∀ x, family.demand i x = true →
    family.demand j x = true → family.required i x = family.required j x

variable (family : Family Site I O)

-- A constructive witness for the upper bound. Use the first matching
-- requirement. The default fills inputs on which no site needs an answer.
def merge (tag : Site → Fin n) (fallback : O) (key : Fin n) (x : I) : List Site → O
  | [] => fallback
  | i :: rest =>
    if tag i = key ∧ family.demand i x = true then family.required i x
    else merge tag fallback key x rest

theorem sharing (sites : List Site) (all : ∀ i, i ∈ sites) (fallback : O)
    (tag : Site → Fin n) :
    (∃ impl, Fits family tag impl) ↔ Coloring family tag := by
  constructor
  · rintro ⟨impl, fits⟩ i j same x left right
    rw [← fits i x left, ← fits j x right, same]
  · intro compatible
    refine ⟨fun key x => merge family tag fallback key x sites, ?_⟩
    intro i x demanded
    change merge family tag fallback (tag i) x sites = family.required i x
    have hit := all i
    clear all
    induction sites with
    | nil => cases hit
    | cons j rest ih =>
      rw [merge]
      split
      · rename_i selected
        exact compatible j i selected.1 x selected.2 demanded
      · rename_i skipped
        cases hit with
        | head => exact (skipped ⟨rfl, demanded⟩).elim
        | tail _ h => exact ih h

def Can (n : Nat) := ∃ tag : Site → Fin n, ∃ impl, Fits family tag impl
def Colors (n : Nat) := ∃ tag : Site → Fin n, Coloring family tag

theorem count (sites : List Site) (all : ∀ i, i ∈ sites) (fallback : O) (k : Nat) :
    Can family k ↔ Colors family k := by
  constructor
  · rintro ⟨tag, fits⟩
    exact ⟨tag, (sharing family sites all fallback tag).mp fits⟩
  · rintro ⟨tag, color⟩
    exact ⟨tag, (sharing family sites all fallback tag).mpr color⟩

-- Minimum number of handlers, with no bound on code inside each handler.
-- This measures independent choices of tag, not implementation size.
theorem minimum (sites : List Site) (all : ∀ i, i ∈ sites) (fallback : O) (k : Nat) :
    (Can family k ∧ ∀ j, Can family j → k ≤ j) ↔
    (Colors family k ∧ ∀ j, Colors family j → k ≤ j) := by
  have eq := count family sites all fallback
  exact ⟨fun h => ⟨(eq k).mp h.1, fun j a => h.2 j ((eq j).mpr a)⟩,
    fun h => ⟨(eq k).mpr h.1, fun j a => h.2 j ((eq j).mp a)⟩⟩

namespace Controls

-- The sites overlap on true. Only the second can observe false, the
-- single point at which the two total response functions disagree.
def sparse : Family Bool Bool Bool where
  demand site x := site || x
  required site x := site || x

theorem oneEnough :
    sparse.required false false ≠ sparse.required true false ∧
    Can sparse 1 ∧ ¬Can sparse 0 := by
  refine ⟨(fun h => by cases h), ?_, ?_⟩
  · refine ⟨fun _ => ⟨0, Nat.lt_succ_self 0⟩, fun _ _ => true, ?_⟩
    exact fun _ _ reach => reach.symm
  · rintro ⟨tag, _⟩
    exact Nat.not_lt_zero _ (tag false).isLt

abbrev Reply := Outcome (Option Bool) (List Bool) Unit
abbrev Result := Outcome Bool (List Bool) Unit

def returned (bit : Bool) : Action (Option Bool) (List Bool) Unit Bool :=
  fun x => .returned true (bit :: x.2)

def test (x : Option Bool × List Bool) := x.1.isNone
def check (b : Bool) (r : Reply) := run (policy test (returned b)) (fun x => .returned false x.2) r

-- The reported result alone would accept the wrong handler. The same
-- returned Boolean has different effects on the observed log.
theorem effects :
    check true (.returned none []) = .returned true [true] ∧
    check false (.returned none []) = .returned true [false] ∧
    check true (.returned (some false) []) = .returned false [] ∧
    check true (.failed () [false]) = .failed () [false] ∧
    check true (.stopped [false]) = .stopped [false] ∧
    ¬Agrees (fun _ => true) (policy test (returned true)) (policy test (returned false)) := by
  refine ⟨rfl, rfl, rfl, rfl, rfl, ?_⟩
  intro same
  cases same (.returned none []) rfl (returned true) Result id

def collision : Family Bool Unit Result where
  demand _ _ := true
  required i _ := returned i (none, [])

theorem conflict : ¬Can collision 1 := by
  rintro ⟨tag, impl, fits⟩
  have zero (i : Bool) : (tag i).val = 0 := Nat.eq_zero_of_le_zero
    (Nat.le_of_lt_succ (tag i).isLt)
  have same : tag false = tag true := Fin.ext ((zero false).trans (zero true).symm)
  have a := fits false () rfl
  have b := fits true () rfl
  rw [same] at a
  cases a.symm.trans b

end Controls

#print axioms contextual
#print axioms omission
#print axioms handlers
#print axioms sharing
#print axioms count
#print axioms minimum
#print axioms Controls.oneEnough
#print axioms Controls.effects
#print axioms Controls.conflict

end Lion.Bind
