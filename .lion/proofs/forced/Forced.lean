import Choice

/- GF.FORCED. A guard sees an answer, not the world that produced it.
   A permission can specify an arbitrary observable requirement on the
   continuation. Passing a type test is a different possible requirement. -/
namespace Lion.Forced

variable {W O I : Type} (see : W → O) (allow : W → Bool → Prop)

def Live (o : O) := ∃ w, see w = o

def Common (o : O) (a : Bool) := ∀ w, see w = o → allow w a

def Safe (p : O → Bool) := ∀ w, allow w (p (see w))

def Total := ∀ o, Live see o → ∃ a, Common see allow o a

def Unique := ∃ p, Safe see allow p ∧
  ∀ q, Safe see allow q → ∀ o, Live see o → q o = p o

def Ambiguous := ∃ p q, Safe see allow p ∧ Safe see allow q ∧
  ∃ o, Live see o ∧ p o ≠ q o

def Conflict := ∃ o, Live see o ∧ ¬∃ a, Common see allow o a

def ForcedAt (o : O) :=
  ∃ a, Common see allow o a ∧ ∀ b, Common see allow o b → b = a

theorem factor (p : O → Bool) :
    Safe see allow p ↔ ∀ o, Common see allow o (p o) := by
  constructor
  · rintro safe _ w rfl
    exact safe w
  · exact fun h w => h (see w) w rfl

theorem unreachable (o : O) (off : ¬Live see o) (a : Bool) :
    Common see allow o a :=
  fun w eq => False.elim (off ⟨w,eq⟩)

theorem incompatible (bad : Conflict see allow) : ¬∃ p, Safe see allow p := by
  obtain ⟨o,_,none⟩ := bad
  rintro ⟨p,safe⟩
  exact none ⟨_,(factor see allow p).mp safe o⟩

theorem exclusive (unique : Unique see allow) : ¬Ambiguous see allow := by
  obtain ⟨p,_,fixed⟩ := unique
  rintro ⟨q,r,hq,hr,o,live,ne⟩
  exact ne ((fixed q hq o live).trans (fixed r hr o live).symm)

-- Deciding the first action's common permission suffices to build a
-- policy, even if neither the worlds nor the answers can be enumerated.
section
variable [can : ∀ o, Decidable (Common see allow o false)]

def choose (o : O) := if Common see allow o false then false else true

theorem select (total : Total see allow) : Safe see allow (choose see allow) := by
  intro w
  obtain ⟨a,h⟩ := total (see w) ⟨w,rfl⟩
  unfold choose
  split
  · rename_i yes
    exact yes w rfl
  · rename_i no
    cases a with
    | false => exact False.elim (no h)
    | true => exact h w rfl

include can in
theorem possible : (∃ p, Safe see allow p) ↔ Total see allow :=
  ⟨fun ⟨p,h⟩ o _ => ⟨_,(factor see allow p).mp h o⟩,
    fun total => ⟨_,select see allow total⟩⟩
end

variable [DecidableEq O]

theorem exchange (p : O → Bool) (safe : Safe see allow p) (o : O) (a : Bool) :
    Safe see allow (Choice.edit p o a) ↔ Common see allow o a := by
  constructor
  · intro h
    have yes := (factor _ _ _).mp h o
    rw [Choice.edit,if_pos rfl] at yes
    exact yes
  · intro yes
    refine (factor see allow (Choice.edit p o a)).mpr ?_
    intro z
    unfold Choice.edit
    split
    · rename_i e
      exact e.symm ▸ yes
    · exact (factor _ _ _).mp safe z

theorem atLive (unique : Unique see allow) (o : O) (live : Live see o) :
    ForcedAt see allow o := by
  obtain ⟨p,safe,fixed⟩ := unique
  refine ⟨p o,(factor _ _ p).mp safe o,?_⟩
  intro a h
  have eq := fixed _ ((exchange _ _ p safe o a).mpr h) o live
  rw [Choice.edit,if_pos rfl] at eq
  exact eq

theorem criterion [can : ∀ o, Decidable (Common see allow o false)] :
    Unique see allow ↔ ∀ o, Live see o → ForcedAt see allow o := by
  refine ⟨atLive _ _,?_⟩
  intro each
  have total : Total see allow := by
    intro o live
    obtain ⟨a,h,_⟩ := each o live
    exact ⟨a,h⟩
  obtain ⟨p,safe⟩ := (possible _ _).mpr total
  refine ⟨p,safe,?_⟩
  intro q good o live
  obtain ⟨a,_,only⟩ := each o live
  exact (only _ ((factor _ _ _).mp good o)).trans (only _ ((factor _ _ _).mp safe o)).symm

-- One ambiguous answer does not suffice if some other answer has no
-- possible action. Construct both policies starting from a feasible one.
theorem alternatives :
    Ambiguous see allow ↔ (∃ p, Safe see allow p) ∧
      ∃ o, Live see o ∧ Common see allow o false ∧ Common see allow o true := by
  constructor
  · rintro ⟨p,q,hp,hq,o,live,diff⟩
    refine ⟨⟨p,hp⟩,o,live,?_⟩
    have left := (factor _ _ _).mp hp o
    have right := (factor _ _ _).mp hq o
    cases e : p o <;> cases f : q o <;> rw [e] at left <;> rw [f] at right
    · exact False.elim (diff (e.trans f.symm))
    · exact ⟨left,right⟩
    · exact ⟨right,left⟩
    · exact False.elim (diff (e.trans f.symm))
  · rintro ⟨⟨p,h⟩,o,live,left,right⟩
    refine ⟨_,_,(exchange _ _ p h o false).mpr left,
      (exchange _ _ p h o true).mpr right,o,live,?_⟩
    unfold Choice.edit
    rw [if_pos rfl,if_pos rfl]
    intro e; cases e

-- Repetitions in the finite inventory of live answers are harmless.
omit [DecidableEq O] in
private theorem scan (test : O → Prop) [DecidablePred test] (xs : List O) :
    (∀ o ∈ xs, test o) ∨ (∃ o ∈ xs, ¬test o) := by
  induction xs with
  | nil => exact .inl (fun _ h => by cases h)
  | cons x xs ih =>
    by_cases hit : test x
    · rcases ih with all | ⟨o,mem,bad⟩
      · refine .inl (fun o mem => ?_)
        cases mem with
        | head => exact hit
        | tail _ m => exact all o m
      · exact .inr ⟨o,.tail _ mem,bad⟩
    · exact .inr ⟨x,.head _,hit⟩

section
variable [mask : ∀ o a, Decidable (Common see allow o a)]
variable (xs : List O) (exactList : ∀ o, o ∈ xs ↔ Live see o)

include mask exactList
omit [DecidableEq O] in
theorem zero : (¬∃ p, Safe see allow p) ↔ Conflict see allow := by
  refine ⟨?_,incompatible _ _⟩
  intro none
  letI : ∀ o, DecidablePred (Common see allow o) := mask
  rcases scan (fun o => ∃ a, Common see allow o a) xs with all | ⟨o,mem,bad⟩
  · letI : ∀ o, Decidable (Common see allow o false) := fun o => mask o false
    exact False.elim (none ((possible see allow).mpr
      (fun o h => all o ((exactList o).mpr h))))
  · exact ⟨o,(exactList o).mp mem,bad⟩

theorem classify : Conflict see allow ∨ Unique see allow ∨ Ambiguous see allow := by
  letI : ∀ o, DecidablePred (Common see allow o) := mask
  letI : ∀ o, Decidable (Common see allow o false) := fun o => mask o false
  rcases scan (fun o => ∃ a, Common see allow o a) xs with all | ⟨o,m,bad⟩
  · have total : Total see allow := fun o h => all o ((exactList o).mpr h)
    rcases scan (fun o => ¬(Common see allow o false ∧ Common see allow o true)) xs with
      single | ⟨o,m,both⟩
    · refine .inr (.inl ((criterion see allow).mpr ?_))
      intro o live
      obtain ⟨a,h⟩ := total o live
      have only := single o ((exactList o).mpr live)
      refine ⟨a,h,?_⟩
      intro b hb
      cases a <;> cases b
      · rfl
      · exact False.elim (only ⟨h,hb⟩)
      · exact False.elim (only ⟨hb,h⟩)
      · rfl
    · exact .inr (.inr ((alternatives _ _).mpr
        ⟨(possible _ _).mpr total,o,(exactList o).mp m,Decidable.of_not_not both⟩))
  · exact .inl ⟨o,(exactList o).mp m,bad⟩
end

-- As in GF.CONTRACT, a disclosure fixes values in a designated, accepted
-- original. Use pointwise equality of all Boolean coordinates to avoid
-- requiring function extensionality. The lower bound allows any constraint.
section
variable (ok : (I → Bool) → Prop) (base : I → Bool) (held : I → Prop)

def Forces := ok base ∧
  ∀ x, ok x → Choice.Agrees base held x → ∀ i, x i = base i

theorem fromChoice (h : Choice.Recovers ok base held) : Forces ok base held :=
  ⟨h.1,fun x good agree i => congrFun (h.2 x good agree) i⟩

private theorem flipped (b : Bool) : (!b) ≠ b := by
  cases b <;> intro e <;> cases e

variable [DecidableEq I]

def Isolated (i : I) := ok (Choice.edit base i (!base i))

theorem mandatory (i : I) :
    Isolated ok base i ↔ Choice.Mandatory ok base i := by
  constructor
  · exact fun h => ⟨_,h,flipped _⟩
  · rintro ⟨b,h,ne⟩
    unfold Isolated
    exact (Bool.eq_not_of_ne ne) ▸ h

-- Withholding any isolated change leaves an accepted competitor agreeing
-- with everything disclosed, regardless of which other sites were hidden.
theorem witness (i : I) (accepted : Isolated ok base i) (off : ¬held i) :
    ∃ x, ok x ∧ Choice.Agrees base held x ∧ x i ≠ base i := by
  refine ⟨_,accepted,?_,?_⟩
  · intro j fixed
    have ne : j ≠ i := fun e => off (e ▸ fixed)
    exact if_neg ne
  · rw [Choice.edit,if_pos rfl]
    exact flipped _

theorem necessary [DecidablePred held] (h : Forces ok base held) (i : I) :
    Isolated ok base i → held i := by
  intro accepted
  by_cases fixed : held i
  · exact fixed
  obtain ⟨x,good,agree,diff⟩ := witness ok base held i accepted fixed
  exact False.elim (diff (h.2 x good agree i))

theorem lower [DecidablePred held] (h : Choice.Recovers ok base held) (i : I) :
    Isolated ok base i → held i := necessary ok base held (fromChoice _ _ _ h) i

variable (allows : I → Bool → Prop) (valid : ok base)
  (product : ∀ x, ok x ↔ ∀ i, allows i (x i))

include valid product
theorem alternative (i : I) :
    Isolated ok base i ↔ allows i (!base i) := by
  constructor
  · intro h
    have hit := (product _).mp h i
    rw [Choice.edit,if_pos rfl] at hit
    exact hit
  · intro hit
    refine (product _).mpr ?_
    intro j
    by_cases e : j = i
    · subst j
      rw [Choice.edit,if_pos rfl]
      exact hit
    · rw [Choice.edit,if_neg e]
      exact (product base).mp valid j

theorem sufficient (all : ∀ i, Isolated ok base i → held i) : Forces ok base held := by
  refine ⟨valid,?_⟩
  intro x good agree i
  by_cases e : x i = base i
  · exact e
  have localAlt : allows i (!base i) := (Bool.eq_not_of_ne e) ▸ ((product x).mp good i)
  exact agree i (all i ((alternative ok base allows valid product i).mpr localAlt))

-- The same set works against every competing completion. It is least
-- by inclusion, so also cheapest under any monotone disclosure price.
theorem least :
    Forces ok base (Isolated ok base) ∧
    ∀ other, DecidablePred other → Forces ok base other → ∀ i, Isolated ok base i → other i :=
  ⟨sufficient ok base _ allows valid product (fun _ h => h),
    fun other dec h => @necessary I ok base other _ dec h⟩
end

-- Reachable uniqueness and exact recovery make different demands. Every
-- invisible coordinate is free to change in the full table of policies.
theorem isolatedAction (p : O → Bool) (safe : Safe see allow p) (o : O) :
    Isolated (Safe see allow) p o ↔ Common see allow o (!p o) :=
  exchange _ _ p safe o _

-- Given one actual policy, there is no need to decide permissions to
-- characterize uniqueness. Only the observable coordinates matter.
theorem reachable (p : O → Bool) (safe : Safe see allow p) :
    Unique see allow ↔ ∀ o, Live see o → ¬Isolated (Safe see allow) p o := by
  constructor
  · intro h o live flip
    obtain ⟨_,_,only⟩ := atLive _ _ h o live
    have other := (isolatedAction _ _ p safe o).mp flip
    exact flipped _ ((only _ other).trans (only _ ((factor _ _ _).mp safe o)).symm)
  · intro no
    refine ⟨p,safe,?_⟩
    intro q good o live
    by_cases same : q o = p o
    · exact same
    have alt := (factor _ _ _).mp good o
    rw [Bool.eq_not_of_ne same] at alt
    exact False.elim (no o live ((isolatedAction _ _ p safe o).mpr alt))

theorem fullTable (p : O → Bool) (safe : Safe see allow p) (held : O → Prop)
    [DecidablePred held] :
    Forces (Safe see allow) p held ↔
      ∀ o, Common see allow o (!p o) → held o := by
  constructor
  · exact fun h o a => necessary _ _ _ h o ((isolatedAction _ _ p safe o).mpr a)
  · exact fun h => sufficient _ p held (Common see allow) safe (factor see allow)
      (fun o a => h o ((isolatedAction _ _ p safe o).mp a))

namespace Controls

def constant (v : Bool) : Bool → Bool := fun _ => v
def matchBit (w a : Bool) := w = a

-- Both worlds allow an action but no one action works for both.
theorem conflict :
    (∀ w, ∃ a, matchBit w a) ∧ ¬∃ p, Safe (constant false) matchBit p := by
  refine ⟨fun w => ⟨w,rfl⟩,incompatible _ _ ⟨false,⟨false,rfl⟩,?_⟩⟩
  rintro ⟨a,h⟩
  have left : false = a := h false rfl
  have right : true = a := h true rfl
  cases left.trans right.symm

-- One world allows both actions, but another one rules out true.
def overlap (w a : Bool) := w = false ∨ a = false

theorem invisible :
    Unique (constant false) overlap ∧
    Isolated (Safe (constant false) overlap) (constant false) true ∧
    ¬ForcedAt (constant false) overlap true := by
  have safe : Safe (constant false) overlap (constant false) := fun _ => .inr rfl
  have off : ¬ Live (constant false) true := by
    rintro ⟨_,e⟩
    cases e
  refine ⟨⟨_,safe,?_⟩,(isolatedAction _ _ _ safe _).mpr (unreachable _ _ _ off _),?_⟩
  · rintro q ok _ ⟨w,rfl⟩
    exact (ok true).elim (fun e => by cases e) id
  · rintro ⟨_,_,fixed⟩
    have left := fixed false (unreachable _ _ _ off false)
    have right := fixed true (unreachable _ _ _ off true)
    cases left.trans right.symm

theorem two :
    Ambiguous (constant false) (fun _ _ => True) :=
  ⟨constant false,constant true,fun _ => trivial,fun _ => trivial,
   false,⟨true,rfl⟩,by intro h; cases h⟩

-- The two equal bits of GF.CONTRACT permit 00 and 11. Neither isolated
-- change is allowed. Either disclosure is sufficient, so the true cost is
-- one revealed bit and there is no single least set by inclusion.
open Choice.Controls

theorem coupled (bit i : Bool) :
    equalBits (pair bit) ∧ ¬Isolated equalBits (pair bit) i ∧
    equalBits (pair (!bit)) ∧ ¬Forces equalBits (pair bit) (fun _ => False) := by
  refine ⟨rfl,?_,rfl,?_⟩
  · intro h
    cases i
    · exact flipped bit h
    · exact flipped bit (Eq.symm h)
  · intro forced
    exact flipped bit (forced.2 (pair (!bit)) rfl (fun _ h => h.elim) false)

theorem eitherBit (bit : Bool) (held : Bool → Prop) [DecidablePred held] :
    Forces equalBits (pair bit) held ↔ held false ∨ held true := by
  constructor
  · intro forced
    by_cases l : held false
    · exact .inl l
    by_cases r : held true
    · exact .inr r
    have empty : Choice.Agrees (pair bit) held (pair (!bit)) := by
      intro i h
      cases i
      · exact False.elim (l h)
      · exact False.elim (r h)
    exact False.elim (flipped bit (forced.2 (pair (!bit)) rfl empty false))
  · intro one
    refine ⟨rfl,?_⟩
    intro x hx same i
    cases one with
    | inl l =>
      cases i
      · exact same false l
      · exact (Eq.symm hx).trans (same false l)
    | inr r =>
      cases i
      · exact hx.trans (same true r)
      · exact same true r
end Controls

#print axioms factor
#print axioms unreachable
#print axioms incompatible
#print axioms exclusive
#print axioms select
#print axioms possible
#print axioms exchange
#print axioms atLive
#print axioms criterion
#print axioms alternatives
#print axioms zero
#print axioms classify
#print axioms fromChoice
#print axioms mandatory
#print axioms witness
#print axioms necessary
#print axioms lower
#print axioms alternative
#print axioms sufficient
#print axioms least
#print axioms isolatedAction
#print axioms reachable
#print axioms fullTable
#print axioms Controls.conflict
#print axioms Controls.invisible
#print axioms Controls.two
#print axioms Controls.coupled
#print axioms Controls.eitherBit

end Lion.Forced
