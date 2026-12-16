import Std

/- GF.AUTH. The caller supplies a world and a claim independently of the
   certificate. R is the caller's requirement. L means the local verifier
   accepted. Nothing about R is inferred from L without proof.
   These are semantic predicates. No computability of the greatest safe
   decision is assumed. An observation may itself include local replay. -/
namespace Lion.Authority

structure Request (W A C : Type) where
  world : W
  claim : A
  evidence : C

def Intended {W A C : Type} (R : W → A → Prop) (x : Request W A C) :=
  R x.world x.claim

variable {X Y O P : Type} {L R : X → Prop} {obs : X → O} {x : X}

-- The question the observer must discharge on each reply.
def Require (L : X → Prop) (obs : X → O) (R : X → Prop) (o : O) :=
  ∀ y, L y → obs y = o → R y

def Authorize (L : X → Prop) (obs : X → O) (R : X → Prop) (x : X) :=
  L x ∧ Require L obs R (obs x)

def Safe (test R : X → Prop) := ∀ x, test x → R x

-- The test may refuse locally accepted data. After acceptance it can
-- distinguish inputs only by the observations provided to it.
def Observable (L : X → Prop) (obs : X → O) (test : X → Prop) :=
  (∀ x, test x → L x) ∧
  (∀ x y, test x → L y → obs y = obs x → test y)

theorem observer {test : X → Prop} : Observable L obs test ↔
    ∃ check : O → Prop, ∀ x, test x ↔ L x ∧ check (obs x) := by
  constructor
  · rintro ⟨localOK, stable⟩
    exact ⟨Require L obs test, fun x =>
      ⟨fun h => ⟨localOK x h, fun y => stable x y h⟩, fun h => h.2 x h.1 rfl⟩⟩
  · rintro ⟨check, eq⟩
    refine ⟨fun x h => ((eq x).mp h).1, ?_⟩
    intro x y h ok same
    exact (eq y).mpr ⟨ok, same.symm ▸ ((eq x).mp h).2⟩

-- Pull a candidate decision back to inputs, or push the caller's
-- obligation to replies. Both express exactly the same safety condition.
theorem obligation (check : O → Prop) :
    Safe (fun x => L x ∧ check (obs x)) R ↔ Safe check (Require L obs R) := by
  constructor
  · intro safe o paid y ok same
    exact safe y ⟨ok, same.symm ▸ paid⟩
  · rintro safe x ⟨ok,paid⟩
    exact safe _ paid x ok rfl

theorem sound : Safe (Authorize L obs R) R :=
  fun x h => h.2 x h.1 rfl

theorem greatest :
    Observable L obs (Authorize L obs R) ∧ Safe (Authorize L obs R) R ∧
    ∀ test, Observable L obs test → Safe test R → Safe test (Authorize L obs R) := by
  refine ⟨observer.mpr ⟨Require L obs R, fun _ => Iff.rfl⟩, sound, ?_⟩
  intro test sees safe x h
  exact ⟨sees.1 x h, fun y ok same => safe y (sees.2 x y h ok same)⟩

theorem attainable : Authorize L obs R x ↔
    ∃ test, Observable L obs test ∧ Safe test R ∧ test x := by
  obtain ⟨sees,safe,maximal⟩ := greatest (L := L) (obs := obs) (R := R)
  exact ⟨fun h => ⟨_, sees, safe, h⟩,
    fun ⟨test,t,s,h⟩ => maximal test t s x h⟩

theorem obstruction {y : X} (ok : L y) (same : obs y = obs x) (fail : ¬R y) :
    ¬Authorize L obs R x :=
  fun h => fail (h.2 y ok same)

-- Exact comparison over *all* obligations. A finer observation need
-- distinguish only points which survive local verification.
theorem refinement (fine : X → P) :
    (∀ x y, L x → L y → fine y = fine x → obs y = obs x) ↔
    ∀ R, Safe (Authorize L obs R) (Authorize L fine R) := by
  constructor
  · intro separates _ x h
    exact ⟨h.1, fun y ok eq => h.2 y ok (separates x y h.1 ok eq)⟩
  · intro better x y ok valid same
    exact (better (fun z => obs z = obs x) x ⟨ok, fun _ _ eq => eq⟩).2 y valid same

-- Child contexts can change the world, claim or evidence. Each child
-- owes the parent requirement for *every* way that child can arise.
def Image (L : X → Prop) (child : X → Y) (y : Y) :=
  ∃ x, L x ∧ child x = y

theorem stages (child : X → Y) (see : Y → O) (o : O) :
    Require L (see ∘ child) R o ↔
    Require (Image L child) see (Require L child R) o := by
  constructor
  · intro pay y _ same x ok maps
    exact pay x ok ((congrArg see maps).trans same)
  · intro pay x ok same
    exact pay (child x) ⟨x,ok,rfl⟩ same x ok rfl

theorem pullback (child : X → Y) (see : Y → O) :
    Authorize L (see ∘ child) R x ↔
    L x ∧ Authorize (Image L child) see (Require L child R) (child x) := by
  constructor
  · rintro ⟨ok,pay⟩
    exact ⟨ok, ⟨x,ok,rfl⟩, (stages child see _).mp pay⟩
  · rintro ⟨ok,_,pay⟩
    exact ⟨ok, (stages child see _).mpr pay⟩

-- To substitute a child's own obligation, a wrapper must transport
-- local acceptance and observations, and discharge the parent claim.
structure Wrapper (L : X → Prop) (obs : X → O) (R : X → Prop)
    (child : X → Y) (K : Y → Prop) (see : Y → P) (Q : Y → Prop) : Prop where
  accepts : ∀ x, L x → K (child x)
  visible : ∀ x y, L x → L y → obs y = obs x → see (child y) = see (child x)
  entails : ∀ x, L x → Q (child x) → R x

variable {child : X → Y} {K Q : Y → Prop} {see : Y → P}

theorem wrapper (link : Wrapper L obs R child K see Q) (ok : L x)
    (paid : Authorize K see Q (child x)) : Authorize L obs R x := by
  refine ⟨ok, ?_⟩
  intro y valid same
  exact link.entails y valid (paid.2 _ (link.accepts y valid) (link.visible x y ok valid same))

-- Exact transfer if all locally accepted child inputs are attainable
-- and the child's obligation is exactly the parent's question there.
theorem exactWrapper (accepts : ∀ x, L x → K (child x))
    (lifts : ∀ y, K y → Image L child y)
    (equiv : ∀ x, L x → (R x ↔ Q (child x))) :
    Authorize L (see ∘ child) R x ↔ L x ∧ Authorize K see Q (child x) := by
  constructor
  · intro h
    refine ⟨h.1, accepts x h.1, ?_⟩
    intro y valid same
    obtain ⟨z,ok,rfl⟩ := lifts y valid
    exact (equiv z ok).mp (h.2 z ok same)
  · rintro ⟨ok,paid⟩
    exact wrapper ⟨accepts, fun _ _ _ _ eq => eq, fun z h => (equiv z h).mpr⟩ ok paid

-- Ordered arrays retain multiplicity and length. For independent
-- entries each position can be replaced while holding the others fixed.
def Every (p : X → Prop) : List X → Prop
  | [] => True
  | x :: xs => p x ∧ Every p xs

def NonemptyAll (p : X → Prop) (xs : List X) := xs ≠ [] ∧ Every p xs

-- Finite authority.mjs model. Elements of X identify rows, so equality
-- means the request is actually present. Order and duplicates are harmless.
def Listed (rows : List X) (check : X → Bool) (obs : X → O) (R : X → Prop) (x : X) :=
  let available := rows.filter check
  x ∈ available ∧ Every (fun y => obs y = obs x → R y) available

private theorem everyMember {p : X → Prop} {xs : List X} :
    Every p xs ↔ ∀ x ∈ xs, p x := by
  induction xs with
  | nil => exact ⟨(fun _ _ h => by cases h), fun _ => trivial⟩
  | cons y ys ih =>
    constructor
    · intro h x mem
      cases mem with
      | head => exact h.1
      | tail _ hit => exact ih.mp h.2 _ hit
    · exact fun h => ⟨h y (.head _), ih.mpr (fun _ hit => h _ (.tail y hit))⟩

private theorem available {rows : List X} {check : X → Bool} :
    x ∈ rows.filter check ↔ x ∈ rows ∧ check x = true := by
  induction rows with
  | nil => exact ⟨fun h => ⟨h, by cases h⟩, fun h => h.1⟩
  | cons y ys ih =>
    change x ∈ (match check y with
      | true => y :: ys.filter check
      | false => ys.filter check) ↔ _
    cases atHead : check y with
    | false =>
      constructor
      · intro h
        exact ⟨.tail _ (ih.mp h).1, (ih.mp h).2⟩
      · rintro ⟨mem,ok⟩
        cases mem with
        | head => cases atHead.symm.trans ok
        | tail _ hit => exact ih.mpr ⟨hit,ok⟩
    | true =>
      constructor
      · intro h
        cases h with
        | head => exact ⟨.head _,atHead⟩
        | tail _ hit => exact ⟨.tail _ (ih.mp hit).1,(ih.mp hit).2⟩
      · rintro ⟨mem,ok⟩
        cases mem with
        | head => exact .head _
        | tail _ hit => exact .tail _ (ih.mpr ⟨hit,ok⟩)

-- It suffices that all locally accepted alternatives have been listed.
theorem finite {rows : List X} {check : X → Bool}
    (covers : ∀ y, check y = true → y ∈ rows) :
    Listed rows check obs R x ↔ Authorize (fun y => check y = true) obs R x := by
  constructor
  · rintro ⟨ok,pay⟩
    exact ⟨(available.mp ok).2, fun y valid =>
      everyMember.mp pay y (available.mpr ⟨covers y valid,valid⟩)⟩
  · rintro ⟨ok,pay⟩
    exact ⟨available.mpr ⟨covers x ok,ok⟩,
      everyMember.mpr (fun y h => pay y (available.mp h).2)⟩

theorem entries (xs : List X) :
    Authorize (Every L) (List.map obs) (Every R) xs ↔
    Every (Authorize L obs R) xs := by
  induction xs with
  | nil =>
    refine ⟨fun _ => trivial, fun _ => ⟨trivial, ?_⟩⟩
    intro ys _ same
    cases ys with
    | nil => exact trivial
    | cons => cases same
  | cons x xs ih =>
    constructor
    · rintro ⟨⟨head,tail⟩,pay⟩
      refine ⟨⟨head, ?_⟩, ih.mp ⟨tail, ?_⟩⟩
      · intro y ok same
        exact (pay (y :: xs) ⟨ok,tail⟩
          (congrArg (fun a => a :: xs.map obs) same)).1
      · intro ys ok same
        exact (pay (x :: ys) ⟨head,ok⟩ (congrArg (List.cons (obs x)) same)).2
    · rintro ⟨head,tail⟩
      have rest := ih.mpr tail
      refine ⟨⟨head.1,rest.1⟩, ?_⟩
      intro ys ok same
      cases ys with
      | nil => cases same
      | cons y ys =>
        obtain ⟨first,later⟩ := List.cons.inj same
        exact ⟨head.2 y ok.1 first, rest.2 ys ok.2 later⟩

-- In the public array route the empty collection is rejected even
-- though its pointwise requirement would be vacuously satisfied.
theorem array (xs : List X) :
    Authorize (NonemptyAll L) (List.map obs) (Every R) xs ↔
    NonemptyAll (Authorize L obs R) xs := by
  constructor
  · rintro ⟨⟨ne,ok⟩,pay⟩
    refine ⟨ne, (entries xs).mp ⟨ok, ?_⟩⟩
    intro ys valid same
    refine pay ys ⟨?_,valid⟩ same
    intro empty
    cases empty
    cases xs with
    | nil => exact ne rfl
    | cons => cases same
  · rintro ⟨ne,all⟩
    have joint := (entries xs).mpr all
    exact ⟨⟨ne,joint.1⟩, fun ys valid => joint.2 ys valid.2⟩

-- A parent may correlate the children, for example by fixing one
-- common world. Independent authorization still suffices, provided
-- the transport obligations hold. Its converse needs a lifting law.
theorem children {parts : X → List Y}
    (link : Wrapper L obs R parts (NonemptyAll K) (List.map see) (Every Q))
    (ok : L x) (each : NonemptyAll (Authorize K see Q) (parts x)) :
    Authorize L obs R x :=
  wrapper link ok ((array _).mpr each)

namespace Controls

-- contexts.mjs facts: the original fact must still hold and the
-- requested claim must match. The two worlds can also model the
-- progress and bypass graphs, keeping the requested claim fixed.
abbrev Item := Request Bool Bool Bool
def accepted (x : Item) := x.evidence = true
def truth : Item → Prop := Intended (fun present matching => present = true ∧ matching = true)
def basis (x : Item) := (x.evidence,x.world)
def statement (x : Item) := (x.evidence,x.claim)
def both (x : Item) := (basis x,statement x)

def fresh : Item := ⟨true,true,true⟩
def stale : Item := ⟨false,true,true⟩
def swapped : Item := ⟨true,false,true⟩
def damaged : Item := ⟨true,true,false⟩

theorem joint (x : Item) : Authorize accepted both truth x ↔ accepted x ∧ truth x := by
  constructor
  · exact fun h => ⟨h.1, sound x h⟩
  · rintro ⟨ok,holds⟩
    refine ⟨ok, ?_⟩
    intro y _ same
    have w : y.world = x.world := congrArg (fun z => z.1.2) same
    have a : y.claim = x.claim := congrArg (fun z => z.2.2) same
    exact ⟨w.trans holds.1, a.trans holds.2⟩

-- One observation misses withdrawal, the other misses substitution.
-- In both cases accepting the original would force an unsafe decision.
theorem separate :
    Authorize accepted both truth fresh ∧
    (accepted stale ∧ statement stale = statement fresh ∧ ¬truth stale) ∧
    (accepted swapped ∧ basis swapped = basis fresh ∧ ¬truth swapped) ∧
    ¬Authorize accepted statement truth fresh ∧
    ¬Authorize accepted basis truth fresh := by
  have lost : ¬truth stale := fun h => Bool.noConfusion h.1
  have wrong : ¬truth swapped := fun h => Bool.noConfusion h.2
  exact ⟨(joint fresh).mpr ⟨rfl,rfl,rfl⟩, ⟨rfl,rfl,lost⟩, ⟨rfl,rfl,wrong⟩,
    obstruction (y := stale) rfl rfl lost, obstruction (y := swapped) rfl rfl wrong⟩

-- Checking a supplied snapshot establishes the property in the
-- supplied world. Using it for the live world breaks entailment.
def snapshot (x : Item) : Item := ⟨x.evidence,x.claim,x.evidence⟩

theorem supplied :
    snapshot stale = snapshot fresh ∧ accepted stale ∧
    Authorize accepted both truth (snapshot stale) ∧ ¬truth stale ∧
    ¬Authorize accepted (both ∘ snapshot) truth fresh ∧
    ¬Wrapper accepted (both ∘ snapshot) truth snapshot accepted both truth := by
  have lost : ¬truth stale := fun h => Bool.noConfusion h.1
  exact ⟨rfl,rfl,(joint _).mpr ⟨rfl,rfl,rfl⟩,lost,obstruction (y := stale) rfl rfl lost,
    fun link => lost (link.entails stale rfl ⟨rfl,rfl⟩)⟩

theorem nonvacuous :
    Require accepted both truth (both damaged) ∧
    ¬Authorize accepted both truth damaged ∧
    ¬Authorize (NonemptyAll accepted) (List.map both) (Every truth) [] := by
  refine ⟨?_, fun h => Bool.noConfusion h.1, fun h => h.1.1 rfl⟩
  intro y valid same
  have bad : y.evidence = false := congrArg (fun z => z.1.1) same
  exact Bool.noConfusion (valid.symm.trans bad)

theorem later :
    Authorize (NonemptyAll accepted) (List.map both) (Every truth) [fresh,fresh] ∧
    ¬Authorize (NonemptyAll accepted) (List.map both) (Every truth) [fresh,stale] := by
  have good := separate.1
  exact ⟨(array [fresh,fresh]).mpr ⟨(fun h => by cases h), good, good, trivial⟩,
    fun h => separate.2.1.2.2 (sound stale ((array _).mp h).2.2.1)⟩

-- Supplying only the successful row hides a real counterexample.
theorem omission :
    Listed [fresh] Request.evidence statement truth fresh ∧
    ¬Listed [fresh,stale] Request.evidence statement truth fresh := by
  constructor
  · exact ⟨.head _, (fun _ => ⟨rfl,rfl⟩), trivial⟩
  · intro h
    exact separate.2.1.2.2 (h.2.2.1 rfl)

-- contexts.mjs formulas: a fixed certificate body, the label placed
-- on it and a separately supplied query. The two labels stand for
-- x² < 0 and x² ≤ 0. Their truth table comes from nonnegativity and
-- the witness x = 0. This model assumes the table, not a solver.
abbrev Formula := Request Unit Bool Bool
def agrees (x : Formula) := x.evidence = x.claim
def unsat : Formula → Prop := Intended (fun _ strict => strict = true)
def original : Formula := ⟨(),true,true⟩
def relabeled : Formula := ⟨(),false,false⟩

theorem substitution :
    agrees original ∧ agrees relabeled ∧ ¬unsat relabeled ∧
    ¬Authorize agrees (fun _ => ()) unsat original ∧
    Authorize agrees Request.claim unsat original := by
  have model : ¬unsat relabeled := fun h => Bool.noConfusion h
  exact ⟨rfl,rfl,model,obstruction (y := relabeled) rfl rfl model,
    rfl, fun _ _ same => same⟩
end Controls

#print axioms observer
#print axioms obligation
#print axioms sound
#print axioms greatest
#print axioms attainable
#print axioms obstruction
#print axioms refinement
#print axioms stages
#print axioms pullback
#print axioms wrapper
#print axioms exactWrapper
#print axioms finite
#print axioms entries
#print axioms array
#print axioms children
#print axioms Controls.joint
#print axioms Controls.separate
#print axioms Controls.supplied
#print axioms Controls.nonvacuous
#print axioms Controls.later
#print axioms Controls.omission
#print axioms Controls.substitution

end Lion.Authority
