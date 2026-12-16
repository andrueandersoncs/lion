import Std

namespace Lion.Executed

-- A target is a total deterministic function. A call can include the
-- export and its arguments. Later calls may depend on earlier results.
variable {I O : Type}

inductive Check (I O : Type) where
  | refuse
  | judge (ok : Bool)
  | ask (input : I) (next : O → Check I O)

def run (f : I → O) : Check I O → List I × Option Bool
  | .refuse => ([], none)
  | .judge b => ([], some b)
  | .ask i k =>
    let s := run f (k (f i))
    (i :: s.1, s.2)

def credit : List I × Option Bool → Bool
  | (_ :: _, some b) => b
  | _ => false

def Pass (ts : List (Check I O)) (f : I → O) :=
  ts ≠ [] ∧ ∀ t, t ∈ ts → credit (run f t) = true

def Exact (ts : List (Check I O)) (ref : I → O) (allowed : (I → O) → Prop) :=
  ∀ f, allowed f → (Pass ts f ↔ ∀ i, f i = ref i)

theorem emptyRefused (f : I → O) : ¬Pass [] f :=
  fun h => absurd (Eq.refl ([] : List (Check I O))) h.1

-- Equality on just the calls of the reference run preserves the entire
-- path, including refusal. No assumption about calls off that path.
theorem replay (ref f : I → O) (t : Check I O)
    (same : ∀ i, i ∈ (run ref t).1 → f i = ref i) : run f t = run ref t := by
  induction t with
  | refuse | judge => rfl
  | ask i k ih =>
    have e := same i (.head _)
    have tail := ih (ref i) (fun j h => same j (.tail _ h))
    change (i :: (run f (k (f i))).1, (run f (k (f i))).2) =
      (i :: (run ref (k (ref i))).1, (run ref (k (ref i))).2)
    rw [e,tail]

private theorem splitList {A : Type} (p : A → Prop) [DecidablePred p] (xs : List A) :
    (∀ x, x ∈ xs → p x) ∨ ∃ x, x ∈ xs ∧ ¬p x := by
  induction xs with
  | nil => exact .inl (fun _ h => by cases h)
  | cons x xs ih =>
    by_cases ok : p x
    · rcases ih with yes | ⟨y,h,no⟩
      · left
        intro y hy
        cases hy with
        | head => exact ok
        | tail _ h => exact yes y h
      · exact .inr ⟨y,.tail _ h,no⟩
    · exact .inr ⟨x,.head _,ok⟩

-- Each wrong replacement needs an actual failed check. That check
-- must have queried an input where the replacement differs.
theorem criterion [DecidableEq O] (ts : List (Check I O)) (ref : I → O)
    (allowed : (I → O) → Prop) (admitRef : allowed ref) :
    Exact ts ref allowed ↔ Pass ts ref ∧
      ∀ f, allowed f → ∀ i, f i ≠ ref i →
        ∃ t, t ∈ ts ∧ credit (run f t) ≠ true ∧
          ∃ j, j ∈ (run ref t).1 ∧ f j ≠ ref j := by
  constructor
  · intro exactness
    have good := (exactness ref admitRef).mpr (fun _ => rfl)
    refine ⟨good,?_⟩
    intro f h i bad
    rcases splitList (fun t => credit (run f t) = true) ts with pass | ⟨t,ht,lost⟩
    · exact (bad ((exactness f h).mp ⟨good.1,pass⟩ i)).elim
    rcases splitList (fun j => f j = ref j) (run ref t).1 with same | diff
    · exact (lost (by rw [replay ref f t same]; exact good.2 t ht)).elim
    · exact ⟨t,ht,lost,diff⟩
  · rintro ⟨good,expose⟩ f h
    constructor
    · intro passes i
      by_cases yes : f i = ref i
      · exact yes
      obtain ⟨t,ht,no,_⟩ := expose f h i yes
      exact (no (passes.2 t ht)).elim
    · exact fun same => ⟨good.1,fun t ht => by
        rw [replay ref f t (fun j _ => same j)]
        exact good.2 t ht⟩

-- For unrestricted replacements, explicit comparisons on every input
-- suffice. Mere coverage can lose distinctions in the verdict.
def atInput [DecidableEq O] (ref : I → O) (i : I) : Check I O :=
  .ask i fun y => .judge (decide (y = ref i))

theorem exhaustive [DecidableEq O] (ts : List (Check I O)) (ref : I → O)
    (good : Pass ts ref) (all : ∀ i, atInput ref i ∈ ts) :
    Exact ts ref (fun _ => True) := by
  apply (criterion ts ref _ trivial).mpr
  refine ⟨good,?_⟩
  intro f _ i no
  exact ⟨_,all i,fun e => no (of_decide_eq_true e),i,.head _,no⟩

def observed (ref : I → O) : List (Check I O) → List I
  | [] => []
  | t :: ts => (run ref t).1 ++ observed ref ts

theorem finiteLimit [DecidableEq I] [DecidableEq O] (ts : List (Check I O))
    (ref : I → O) (change : O → O) (different : ∀ y, change y ≠ y)
    (exactness : Exact ts ref (fun _ => True)) (i : I) : i ∈ observed ref ts := by
  let f := fun j => if j = i then change (ref i) else ref j
  have bad : f i ≠ ref i := by unfold f; rw [if_pos rfl]; exact different _
  obtain ⟨t,ht,_,j,hj,diff⟩ :=
    ((criterion ts ref _ trivial).mp exactness).2 f trivial i bad
  have eq : j = i := by
    by_cases h : j = i
    · exact h
    · exact (diff (if_neg h)).elim
  subst j
  clear exactness
  induction ht with
  | head => exact List.mem_append_left _ hj
  | tail _ _ ih => exact List.mem_append_right _ ih

theorem noFinite [DecidableEq I] [DecidableEq O] (ts : List (Check I O))
    (ref : I → O) (change : O → O) (different : ∀ y, change y ≠ y)
    (fresh : ∀ xs : List I, ∃ i, i ∉ xs) : ¬Exact ts ref (fun _ => True) := by
  obtain ⟨i,h⟩ := fresh (observed ref ts)
  exact fun e => h (finiteLimit ts ref change different e i)

namespace Cartons

-- Exact on the indicated multiples of four. No model of JS arithmetic.
def source (cups : Nat) := cups / 4

def multiplied (cups : Nat) := cups * 4

def changed (cups : Nat) := if cups = 16 then 5 else source cups

def question : Check Nat Nat :=
  .ask 12 fun a => if a = 3 then .ask 20 fun b => .judge (decide (b = 5)) else .judge false

theorem sourceOnly : credit (run source question) = true ∧
    credit (run multiplied question) = false ∧ multiplied 12 ≠ source 12 :=
  ⟨rfl,rfl,by decide⟩

theorem outside : run changed question = run source question ∧
    credit (run changed question) = true ∧ changed 16 ≠ source 16 :=
  ⟨rfl,rfl,by decide⟩

theorem paths : run source question = ([12,20], some true) ∧
    run multiplied question = ([12], some false) ∧
    run source (.ask 12 fun _ => .refuse) = ([12], none) :=
  ⟨rfl,rfl,rfl⟩

theorem uncredited : credit (run source (.judge true)) = false ∧
    credit (run source (.ask 12 fun _ => .refuse)) = false := ⟨rfl,rfl⟩

theorem ignoredReply : credit (run source (.ask 12 fun _ => .judge true)) = true ∧
    credit (run multiplied (.ask 12 fun _ => .judge true)) = true ∧
    multiplied 12 ≠ source 12 := ⟨rfl,rfl,by decide⟩

end Cartons

#print axioms emptyRefused
#print axioms replay
#print axioms criterion
#print axioms exhaustive
#print axioms finiteLimit
#print axioms noFinite
#print axioms Cartons.sourceOnly
#print axioms Cartons.outside
#print axioms Cartons.paths
#print axioms Cartons.uncredited
#print axioms Cartons.ignoredReply

end Lion.Executed
