import Retraction
open Retraction

/- A set bit means a departure from a chosen default. Insert-only facts
   therefore use absence as the set bit. Each coordinate can be reset.
   The coordinates in r can also be set. Edits do not return receipts. -/
namespace Influence
variable {F A B : Type}
def polar (flip w : World F) : World F := fun i => ¬ (flip i ↔ w i)
def assign (w : World F) (f : F) (b : Prop) : World F :=
  fun i => (i = f ∧ b) ∨ (i ≠ f ∧ w i)
theorem involution (flip w : World F) : polar flip (polar flip w) = w := by
  funext i
  apply propext
  by_cases h : flip i <;> simp [polar, h]
theorem conjugate (flip w : World F) (f : F) (b : Prop) :
    polar flip (assign w f b) = assign (polar flip w) f (¬ (flip f ↔ b)) := by
  funext i
  apply propext
  unfold polar assign
  by_cases h : i = f <;> simp [h]

def fill (r w a : World F) : World F := fun i => w i ∨ (r i ∧ a i)
def enlarge (w r : World F) : World F := fun i => w i ∨ r i
def enrich (r : World F) (o : World F → A) (w a : World F) := o (fill r w a)
inductive Op (F : Type)
  | reset (mask : World F)
  | add (mask : World F)
def run (r : World F) : List (Op F) → World F → World F
  | [], w => w
  | .reset m :: tail, w => run r tail (keep w m)
  | .add a :: tail, w => run r tail (fill r w a)
variable (r : World F) (o : World F → A) (w v : World F)

-- One pair of masks for the whole word, independent of the starting world.
theorem normal (edits : List (Op F)) :
    ∃ k a, ∀ s, run r edits s = fill r (keep s k) a := by
  induction edits with
  | nil =>
    refine ⟨fun _ => True, fun _ => False, ?_⟩
    intro s
    funext i
    simp [run, keep, fill]
  | cons e es ih =>
    obtain ⟨k,a,h⟩ := ih
    cases e with
    | reset m =>
      exact ⟨keep m k,a,fun s => by rw [run,h,compose]⟩
    | add m =>
      refine ⟨k,enlarge (keep m k) a,?_⟩
      intro s
      rw [run,h]
      funext i
      apply propext
      by_cases a1 : r i <;> by_cases a2 : k i <;> by_cases a3 : m i <;> simp [fill,keep,enlarge,a1,a2,a3]

def same (r : World F) (o : World F → A) (w v : World F) :=
  ∀ edits, o (run r edits w) = o (run r edits v)
theorem reduce : same r o w v ↔ Eqv (enrich r o) w v := by
  constructor
  · intro h k
    funext a
    exact h [.reset k,.add a]
  · intro h es
    obtain ⟨k,a,word⟩ := normal r es
    rw [word,word]
    exact congrFun (h k) a

def retained (r : World F) (o : World F → A) (w : World F) :=
  keep w (core o (enlarge w r))

-- No independence, positivity or monotonicity assumption on the observation.
theorem formula : core (enrich r o) w = retained r o w := by
  funext f
  apply propext
  constructor
  · intro h
    refine ⟨inside (enrich r o) w f h, ?_⟩
    obtain ⟨s,sw,diff⟩ := h
    apply Classical.byContradiction
    intro no
    apply diff
    funext a
    by_cases added : r f ∧ a f
    · have eq : fill r s a = fill r (drop s f) a := by
        funext i
        by_cases e : i = f
        · simp [fill, e, added]
        · simp [fill, drop, e]
      exact congrArg o eq
    · have eq : fill r (drop s f) a = drop (fill r s a) f := by
        funext i
        by_cases e : i = f
        · simp [fill, drop, e, added]
        · simp [fill, drop, e]
      unfold enrich
      rw [eq]
      exact Classical.byContradiction (fun d => no ⟨fill r s a,
        fun i m => m.elim (fun t => Or.inl (sw i t)) (fun t => Or.inr t.1),d⟩)
  · rintro ⟨wf,t,incl,diff⟩
    let a : World F := fun i => t i ∧ ¬ w i
    have base : fill r (keep t w) a = t := by
      funext i
      apply propext
      have h : t i → w i ∨ r i := incl i
      by_cases h1 : w i <;> by_cases h2 : t i <;> simp_all [fill, keep, a]
    have removed : fill r (drop (keep t w) f) a = drop t f := by
      funext i
      by_cases e : i = f
      · simp [e,drop,fill,a,wf]
      · simpa [drop,fill,e] using congrFun base i
    refine ⟨keep t w, fun _ => And.right, fun h => diff ?_⟩
    have eq := congrFun h a
    unfold enrich at eq
    rwa [base,removed] at eq

theorem exact_mixed (fin : FiniteFacts F) :
    same r o w v ↔ retained r o w = retained r o v := by
  rw [reduce,exact_key _ _ _ fin,formula,formula]

theorem least_mixed (fin : FiniteFacts F) :
    same r o w (retained r o w) ∧ sub (retained r o w) w ∧
      ∀ u, same r o w u → sub (retained r o w) u := by
  rw [← formula]
  exact ⟨(reduce _ _ _ _).mpr (sufficient _ _ fin),inside _ _,
    fun _ h => necessary _ _ _ ((reduce _ _ _ _).mp h)⟩

theorem all_writes :
    retained (fun _ => True) o w = keep w (core o (fun _ => True)) := by
  have eq : enlarge w (fun _ => True) = (fun _ => True) := by
    funext i
    simp [enlarge]
  rw [retained,eq]

theorem determines (p : World F → B) (fin : FiniteFacts F) :
    (∀ x y, same r o x y → same r p x y) ↔
      ∀ x, sub (retained r p x) (retained r o x) := by
  simp only [reduce,← formula]
  exact factors _ _ fin

#print axioms involution
#print axioms conjugate
#print axioms normal
#print axioms reduce
#print axioms formula
#print axioms exact_mixed
#print axioms least_mixed
#print axioms all_writes
#print axioms determines
-- Cited givens are just sets. These hypotheses are obligations on an
-- interpreter, not consequences of positivity or of the mixed-edit law.
def Sound (cite : A → World F) := ∀ u, sub (cite (o u)) u
def Stable (cite : A → World F) := ∀ u v, sub v u → sub (cite (o u)) v → o v = o u

variable (cite : A → World F) (sound : Sound o cite) (stable : Stable o cite)
include sound stable in
theorem reconstruct : o (cite (o w)) = o w :=
  stable w _ (sound w) (fun _ t => t)

include sound stable in
theorem leaves_exact : o w = o v ↔ cite (o w) = cite (o v) := by
  refine ⟨congrArg cite, fun h => ?_⟩
  exact (reconstruct o w cite sound stable).symm.trans
    ((congrArg o h).trans (reconstruct o v cite sound stable))

include sound stable in
theorem drop_delta (f : F) : o w ≠ o (drop w f) ↔ cite (o w) f := by
  constructor
  · intro ne
    apply Classical.byContradiction
    intro no
    exact ne (stable w _ (fun _ h => h.1)
      (fun i h => ⟨sound w i h, fun e => no (e ▸ h)⟩)).symm
  · intro h eq
    have member := sound (drop w f) f (by rwa [← eq])
    exact member.2 rfl

include sound stable in
theorem cited_core (f : F) :
    core o w f ↔ ∃ u, sub u w ∧ cite (o u) f := by
  simp only [core, drop_delta o _ cite sound stable f]

#print axioms reconstruct
#print axioms leaves_exact
#print axioms drop_delta
#print axioms cited_core

-- The quotient is executable as a state machine. Reduce after each edit.
theorem concatenate (es fs : List (Op F)) :
    run r (es ++ fs) w = run r fs (run r es w) := by
  induction es generalizing w with
  | nil => rfl
  | cons e es ih => cases e <;> simp only [List.cons_append, run, ih]

theorem continuation (h : same r o w v) (es : List (Op F)) :
    same r o (run r es w) (run r es v) := by
  intro fs
  simpa only [concatenate] using h (es ++ fs)

theorem update (fin : FiniteFacts F) (es : List (Op F)) :
    retained r o (run r es w) = retained r o (run r es (retained r o w)) :=
  (exact_mixed r o _ _ fin).mp (continuation r o _ _ (least_mixed r o w fin).1 es)

def advance (s : World F) (e : Op F) := retained r o (run r [e] s)

theorem execute (fin : FiniteFacts F) (es : List (Op F)) :
    es.foldl (advance r o) (retained r o w) = retained r o (run r es w) := by
  induction es generalizing w with
  | nil => rfl
  | cons e es ih =>
    rw [List.foldl_cons, advance, ← update r o w fin [e], ih]
    exact congrArg (retained r o) (concatenate r w [e] es).symm

-- Even memories with history can only merge histories with identical futures.
-- No ordering, encoding or normal form is assumed for implementation states.
variable {M : Type} (store : World F → M) (view : M → A) (stepM : M → Op F → M)
theorem unavoidable (fin : FiniteFacts F)
    (correct : ∀ s es, view (List.foldl stepM (store s) es) = o (run r es s))
    (left right : List (Op F))
    (eq : left.foldl stepM (store w) = right.foldl stepM (store v)) :
    retained r o (run r left w) = retained r o (run r right v) := by
  apply (exact_mixed r o _ _ fin).mp
  intro es
  rw [← concatenate, ← concatenate, ← correct, ← correct, List.foldl_append,
      List.foldl_append, eq]

#print axioms concatenate
#print axioms continuation
#print axioms update
#print axioms execute
#print axioms unavoidable
end Influence
