import Std

/- GF.PRESENCE. Control information and the value passed to the selected
   continuation have different jobs. A receiver runs once, with its result
   restricted to the values admitted by the producer type. The result domain
   X is arbitrary. It may record traces, state, pending requests or failure.
   The proof uses extensional receivers and pure predicates. It assumes no
   particular compiler computes a sound type or a correct erasure. -/
namespace Lion.Guard

variable {V X I H : Type}

abbrev Receiver (admit : V → Prop) (X : Type) := ({v // admit v} → X) → X

def branch {admit : V → Prop} (test : V → Bool)
    (source : Receiver admit X) (yes no : V → X) : X :=
  source fun v => if test v.val then yes v.val else no v.val

def Same (admit : V → Prop) (p q : V → Bool) : Prop :=
  ∀ (X : Type) (source : Receiver admit X) (yes no : V → X),
    branch p source yes no = branch q source yes no

-- A distinguishing caller only needs a single admitted value and two
-- different bits. The reverse implication preserves arbitrary continuations.
theorem contextual (admit : V → Prop) (p q : V → Bool) :
    Same admit p q ↔ ∀ v, admit v → p v = q v := by
  constructor
  · intro h v hv
    have test := h Bool (fun k => k ⟨v, hv⟩) (fun _ => true) (fun _ => false)
    simpa [branch] using test
  · intro h X source yes no
    apply congrArg source
    funext v
    rw [h _ v.property]

-- One classifier works for a family of tests exactly when its fibers
-- refine every test on the admitted domain. The existential decoder below
-- establishes a criterion. A concrete finite decoder is given separately.
def Supports (admit : V → Prop) (test : I → V → Bool) (see : V → H) : Prop :=
  ∃ decode : I → H → Bool, ∀ i, Same admit (test i) (decode i ∘ see)

theorem classifier (admit : V → Prop) (test : I → V → Bool) (see : V → H) :
    Supports admit test see ↔
      ∀ x y, admit x → admit y → see x = see y → ∀ i, test i x = test i y := by
  constructor
  · rintro ⟨decode, same⟩ x y hx hy eq i
    have matchAt := (contextual _ _ _).mp (same i)
    rw [matchAt x hx, matchAt y hy, Function.comp_apply, Function.comp_apply, eq]
  · classical
    intro refines
    let decode := fun i h => decide (∃ v, admit v ∧ see v = h ∧ test i v = true)
    refine ⟨decode, fun i => (contextual _ _ _).mpr ?_⟩
    intro v hv
    simp only [Function.comp_apply, decode]
    apply Bool.eq_iff_iff.mpr
    rw [decide_eq_true_eq]
    constructor
    · intro yes
      exact ⟨v, hv, rfl, yes⟩
    · rintro ⟨w, hw, eq, yes⟩
      exact (refines v w hv hw eq.symm i).trans yes

-- Other falsy payloads include the empty string and NaN. Distinct payloads
-- remain observable to continuations even when all these tests agree.
inductive Value (A : Type) where
  | undef | null | falsity | zero | otherFalsy (a : A) | truthy (a : A)
  deriving DecidableEq

inductive Shape where
  | undef | null | falsy | truthy
  deriving DecidableEq

inductive Test where
  | isUndef | isNull | notUndef | notNull | truthy | present
  deriving DecidableEq

variable {A : Type}

def shape : Value A → Shape
  | .undef => .undef
  | .null => .null
  | .falsity | .zero | .otherFalsy _ => .falsy
  | .truthy _ => .truthy

def test : Test → Value A → Bool
  | .isUndef, .undef | .isNull, .null | .truthy, .truthy _ => true
  | .isUndef, _ | .isNull, _ | .truthy, _ => false
  | .notUndef, .undef | .notNull, .null | .present, .undef | .present, .null => false
  | .notUndef, _ | .notNull, _ | .present, _ => true

def decode : Test → Shape → Bool
  | .isUndef, s => decide (s = .undef)
  | .isNull, s => decide (s = .null)
  | .notUndef, s => decide (s ≠ .undef)
  | .notNull, s => decide (s ≠ .null)
  | .truthy, s => decide (s = .truthy)
  | .present, s => decide (s ≠ .undef ∧ s ≠ .null)

theorem guards (admit : Value A → Prop) (t : Test) :
    Same admit (test t) (decode t ∘ shape) := by
  apply (contextual _ _ _).mpr
  intro v _
  cases t <;> cases v <;> rfl

theorem coarsest (admit : Value A → Prop) (see : Value A → H) :
    Supports admit test see ↔
      ∀ x y, admit x → admit y → see x = see y → shape x = shape y := by
  rw [classifier]
  constructor
  · intro h x y hx hy eq
    have u := h x y hx hy eq .isUndef
    have n := h x y hx hy eq .isNull
    have t := h x y hx hy eq .truthy
    cases x <;> cases y <;> first | rfl | contradiction
  · intro h x y hx hy eq i
    have agree := (contextual _ _ _).mp (guards admit i)
    rw [agree x hx, agree y hy, Function.comp_apply, Function.comp_apply, h x y hx hy eq]

-- Missing optional receivers return undefined. Access, arguments and the
-- remainder of the guarded chain belong inside use, which receives the
-- original receiver, even if it is zero or false.
def optional {admit : Value A → Prop} (source : Receiver admit X)
    (ret use : Value A → X) : X :=
  source fun v =>
    match v.val with
    | .undef | .null => ret .undef
    | v => use v

theorem propagation {admit : Value A → Prop} (source : Receiver admit X)
    (ret use : Value A → X) :
    optional source ret use =
      branch (decode .present ∘ shape) source use (fun _ => ret .undef) := by
  rw [← guards admit .present X source use (fun _ => ret .undef)]
  apply congrArg source
  funext v
  cases v with
  | mk v _ => cases v <;> rfl

-- Even with a fixed undefined result for the missing branch, classifying a
-- receiver differently can be witnessed by observing whether access ran.
theorem optionalIff (admit : Value A → Prop) (eligible : Value A → Bool) :
    (∀ (X : Type) (source : Receiver admit X) (ret use : Value A → X),
      optional source ret use = branch eligible source use (fun _ => ret .undef)) ↔
    ∀ v, admit v → test .present v = eligible v := by
  constructor
  · intro h v hv
    have e := h Bool (fun k => k ⟨v,hv⟩) (fun _ => false) (fun _ => true)
    rw [propagation, ← guards admit .present] at e
    simpa [branch] using e
  · intro eq X source ret use
    rw [propagation, ← guards admit .present]
    exact (contextual _ _ _).mpr eq X source use (fun _ => ret .undef)

-- Effects that never deliver a value are outside the four test classes.
-- They bypass both branch continuations, including the optional fallback.
inductive Response (V E : Type) where
  | delivered (v : V)
  | unavailable
  | failed (e : E)
  deriving DecidableEq

variable {E : Type}

def receive {A E : Type} (answer : Response (Value A) E) :
    Receiver (fun _ : Value A => True) (Response (Value A) E) :=
  fun k => match answer with
  | .delivered v => k ⟨v, trivial⟩
  | .unavailable => .unavailable
  | .failed e => .failed e

theorem bypass (t : Test) (e : E) (yes no : Value A → Response (Value A) E) :
    branch (test t) (receive .unavailable) yes no = .unavailable ∧
    branch (test t) (receive (.failed e)) yes no = .failed e ∧
    optional (receive .unavailable) yes no = .unavailable ∧
    optional (receive (.failed e)) yes no = .failed e :=
  ⟨rfl, rfl, rfl, rfl⟩

-- Simultaneous source elaboration. Site and legal choices can depend on
-- the whole erased program. The predictor receives that program only,
-- without a mask of successful guesses or any corrected predecessors.
-- This requires a stable inventory of candidate sites after erasure.
structure Language where
  Raw : Type
  Site : Raw → Type
  Op : (r : Raw) → Site r → Type

abbrev Assignment (L : Language) (r : L.Raw) := ∀ i, L.Op r i
abbrev Predictor (L : Language) := (r : L.Raw) → Assignment L r
abbrev Patch (L : Language) (r : L.Raw) := ∀ i, Option (L.Op r i)

variable {L : Language} (predict : Predictor L) (r : L.Raw)

def elaborate (patch : Patch L r) : Assignment L r :=
  fun i => (patch i).getD (predict r i)

-- Every mismatch forces a pointwise exception with its exact value.
theorem necessary (actual : Assignment L r) (patch : Patch L r)
    (correct : elaborate predict r patch = actual) (i : L.Site r)
    (wrong : predict r i ≠ actual i) : patch i = some (actual i) := by
  have eq := congrFun correct i
  unfold elaborate at eq
  cases h : patch i with
  | none => rw [h] at eq; exact (wrong eq).elim
  | some op => rw [h] at eq; exact congrArg some eq

variable [eqOp : ∀ i, DecidableEq (L.Op r i)]

def corrections (actual : Assignment L r) : Patch L r :=
  fun i => if predict r i = actual i then none else some (actual i)

theorem recover (actual : Assignment L r) :
    elaborate predict r (corrections predict r actual) = actual := by
  funext i
  unfold elaborate corrections
  split
  · assumption
  · rfl

-- The same residual package cannot describe two distinct originals.
theorem deterministic (a b : Assignment L r) :
    corrections predict r a = corrections predict r b ↔ a = b := by
  constructor
  · intro same
    exact (recover predict r a).symm.trans
      ((congrArg (elaborate predict r) same).trans (recover predict r b))
  · intro eq
    rw [eq]

theorem emit (render : (raw : L.Raw) → Assignment L raw → X) (actual : Assignment L r) :
    render r (elaborate predict r (corrections predict r actual)) = render r actual :=
  congrArg (render r) (recover predict r actual)

-- Minimum exception count on any finite inventory, in its own order.
-- This compares fixed predictors and pointwise patches only. A shared
-- correction, a different predictor or a different coding can cost less.
def disclosed (inventory : List (L.Site r)) (patch : Patch L r) : List (L.Site r) :=
  inventory.filter fun i => (patch i).isSome

theorem minimum (actual : Assignment L r) (patch : Patch L r)
    (correct : elaborate predict r patch = actual) (inventory : List (L.Site r)) :
    (disclosed r inventory (corrections predict r actual)).length ≤
      (disclosed r inventory patch).length := by
  let need := fun i => (corrections predict r actual i).isSome
  have subset : (fun i => need i && (patch i).isSome) = need := by
    funext i
    by_cases eq : predict r i = actual i
    · simp [need, corrections, eq]
    · simp [necessary predict r actual patch correct i eq]
  have sub := List.filter_sublist (p := need) (l := disclosed r inventory patch)
  unfold disclosed at sub
  rw [List.filter_filter, subset] at sub
  exact sub.length_le

namespace Controls

-- One optional boolean producer with identical then/else result types can
-- validly feed either a definedness check or an ordinary truthiness check.
def maybeBool : Value Unit → Prop
  | .undef | .falsity | .truthy _ => True
  | _ => False

theorem typeAlone :
    ¬∃ infer : (Value Unit → Prop) → Value Unit → Bool,
      Same maybeBool (test .notUndef) (infer maybeBool) ∧
      Same maybeBool (test .truthy) (infer maybeBool) := by
  rintro ⟨infer, defined, truthy⟩
  have one := (contextual _ _ _).mp defined .falsity trivial
  have two := (contextual _ _ _).mp truthy .falsity trivial
  exact Bool.noConfusion (one.trans two.symm)

theorem collapsed :
    ¬Supports (fun _ : Value Unit => True) test (test .present) ∧
    ¬Supports (fun _ : Value Unit => True) test (test .truthy) := by
  constructor
  · intro sufficient
    have e := (coarsest _ _).mp sufficient .undef .null trivial trivial rfl
    contradiction
  · intro sufficient
    have e := (coarsest _ _).mp sufficient .undef .zero trivial trivial rfl
    contradiction

-- Counting receiver executions distinguishes a repeated fetch even when
-- both executions supply the very same value.
def tick (v : Value Unit) : Receiver (fun _ : Value Unit => True) (Nat × Value Unit) :=
  fun k => let out := k ⟨v, trivial⟩; (out.1 + 1, out.2)

def result (v : Value Unit) : Nat × Value Unit := (0, v)

theorem single :
    branch (test .present) (tick .zero) result (fun _ => result .undef) = (1, .zero) ∧
    optional (tick .falsity) result result = (1, .falsity) ∧
    optional (tick .zero) result result = (1, .zero) ∧
    optional (tick .null) result result = (1, .undef) ∧
    tick .zero (fun _ => optional (tick .zero) result result) = (2, .zero) :=
  ⟨rfl, rfl, rfl, rfl, rfl⟩

-- Each prediction examines the erased input. Inverting that input changes
-- which site must be explicitly switched off. An omitted correction changes
-- the reconstructed program, and a redundant one raises the count.
abbrev bits : Language := ⟨Bool, fun _ => Bool, fun _ _ => Bool⟩

def guess : Predictor bits := fun raw i => xor raw i
def disabled (raw : Bool) : Assignment bits raw := fun _ => false

theorem sites :
    disclosed (L := bits) true [false,true] (corrections guess true (disabled true)) = [false] ∧
    disclosed (L := bits) false [false,true] (corrections guess false (disabled false)) = [true] ∧
    elaborate guess true (fun _ => none) false = true ∧
    elaborate guess true (corrections guess true (disabled true)) false = false ∧
    disclosed (L := bits) true [false,true] (fun _ => some false) = [false,true] :=
  ⟨rfl, rfl, rfl, rfl, rfl⟩

end Controls

#print axioms contextual
#print axioms classifier
#print axioms guards
#print axioms coarsest
#print axioms propagation
#print axioms optionalIff
#print axioms bypass
#print axioms necessary
#print axioms recover
#print axioms deterministic
#print axioms emit
#print axioms minimum
#print axioms Controls.typeAlone
#print axioms Controls.collapsed
#print axioms Controls.single
#print axioms Controls.sites

end Lion.Guard
