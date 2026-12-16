import Std

/- GF.FOOTPRINT. W is the type of admissible worlds. Same compares
   projections. An allowed edit can be directed, but equality of
   observations propagates along an edit in either direction. -/
namespace Lion.Footprint

variable {W I V A B : Type}

abbrev Rel (W : Type) := W → W → Prop

def Stable (r : Rel W) (f : W → A) := ∀ x y, r x y → f x = f y

inductive Path (e : Rel W) : Rel W
  | stay (x : W) : Path e x x
  | move {x y} : e x y → Path e x y
  | back {x y} : e y x → Path e x y
  | join {x y z} : Path e x y → Path e y z → Path e x z

def Connected (same e : Rel W) := ∀ x y, same x y → Path e x y

variable {same e : Rel W} {f : W → A}

theorem along (localOK : Stable e f) {x y : W} (p : Path e x y) : f x = f y := by
  induction p with
  | stay => rfl
  | move h => exact localOK _ _ h
  | back h => exact (localOK _ _ h).symm
  | join _ _ left right => exact left.trans right

theorem global (connected : Connected same e) (localOK : Stable e f) : Stable same f :=
  fun x y h => along localOK (connected x y h)

-- Every decidable component is itself a locally constant Boolean test.
section
variable [can : DecidableRel (Path e)]

def component (e : Rel W) [DecidableRel (Path e)] (a x : W) := decide (Path e a x)

theorem invariant (a : W) : Stable e (component e a) := by
  intro x y h
  unfold component
  by_cases found : Path e a x
  · rw [decide_eq_true found, decide_eq_true (.join found (.move h) : Path e a y)]
  · have miss : ¬Path e a y := fun p => found (.join p (.back h))
    rw [decide_eq_false found,decide_eq_false miss]

theorem necessary (enoughTests : ∀ g : W → Bool, Stable e g → Stable same g) :
    Connected same e := by
  intro x y eq
  have test := enoughTests (component e x) (invariant x) x y eq
  unfold component at test
  rw [decide_eq_true (Path.stay x)] at test
  exact of_decide_eq_true test.symm

theorem criterion (inside : ∀ x y, e x y → same x y) :
    (∀ g : W → Bool, Stable e g ↔ Stable same g) ↔ Connected same e :=
  ⟨fun h => necessary (fun g => (h g).mp),
   fun h _ => ⟨global h,fun valid x y step => valid x y (inside x y step)⟩⟩
end

-- Constructive reachability for any finite inventory. Closing through
-- one intermediate world preserves closure through the preceding ones.
def via (r : Rel W) (v : W) : Rel W := fun x y => r x y ∨ (r x v ∧ r v y)

def close (r : Rel W) : List W → Rel W
  | [] => r
  | v :: vs => close (via r v) vs

private def Closed (r : Rel W) (v : W) :=
  ∀ x y, r x v → r v y → r x y

private theorem pivot (r : Rel W) (v k : W) (ok : k = v ∨ Closed r k) :
    Closed (via r v) k := by
  intro x y left right
  rcases ok with rfl | old
  · exact .inr ⟨left.elim id And.left,right.elim id And.right⟩
  · rcases left with xk | ⟨xv,vk⟩ <;> rcases right with ky | ⟨kv,vy⟩
    · exact .inl (old x y xk ky)
    · exact .inr ⟨old x v xk kv,vy⟩
    · exact .inr ⟨xv,old v y vk ky⟩
    · exact .inr ⟨xv,vy⟩

private theorem closed (r : Rel W) (vs : List W) (k : W) (ok : k ∈ vs ∨ Closed r k) :
    Closed (close r vs) k := by
  induction vs generalizing r with
  | nil => exact ok.resolve_left (fun h => by cases h)
  | cons v vs ih =>
    apply ih
    rcases ok with mem | old
    · cases mem with
      | head => exact .inr (pivot r k k (.inl rfl))
      | tail _ m => exact .inl m
    · exact .inr (pivot r v k (.inr old))

private theorem retains (r : Rel W) (vs : List W) (x y : W) (h : r x y) :
    close r vs x y := by
  induction vs generalizing r with
  | nil => exact h
  | cons v vs ih => exact ih (via r v) (.inl h)

private theorem sound (r : Rel W) (vs : List W) (base : ∀ x y, r x y → Path e x y) :
    ∀ x y, close r vs x y → Path e x y := by
  induction vs generalizing r with
  | nil => exact base
  | cons v vs ih =>
    exact ih (via r v) (fun x y h =>
      h.elim (base x y) (fun p => .join (base x v p.1) (base v y p.2)))

def initial (e : Rel W) : Rel W := fun x y => x = y ∨ e x y ∨ e y x

theorem reachable (e : Rel W) (vs : List W) (all : ∀ x, x ∈ vs) (x y : W) :
    close (initial e) vs x y ↔ Path e x y := by
  constructor
  · apply sound
    intro a b h
    rcases h with rfl | s | s
    · exact .stay _
    · exact .move s
    · exact .back s
  · intro p
    induction p with
    | stay a => exact retains _ _ _ _ (Or.inl rfl)
    | move h => exact retains _ _ _ _ (Or.inr (.inl h))
    | back h => exact retains _ _ _ _ (Or.inr (.inr h))
    | @join a b c _ _ h k => exact closed _ _ b (.inl (all b)) a c h k

private def finiteClose (r : Rel W) (d : DecidableRel r) : (vs : List W) →
    DecidableRel (close r vs)
  | [] => d
  | v :: vs => finiteClose (via r v) (fun x y => by unfold via; infer_instance) vs

def paths [DecidableEq W] (e : Rel W) [DecidableRel e]
    (vs : List W) (all : ∀ x, x ∈ vs) : DecidableRel (Path e) :=
  fun x y =>
    letI d := finiteClose (initial e) (fun a b => by unfold initial; infer_instance) vs
    decidable_of_iff _ (reachable e vs all x y)

-- No independence of coordinates or completeness of the data domain yet.
variable (r : W → I → V) (keep : I → Prop)

def Agree : Rel W := fun x y => ∀ i, keep i → r x i = r y i

def Support (g : W → A) := Stable (Agree r keep) g

def Changes (i : I) (x y : W) :=
  r x i ≠ r y i ∧ ∀ j, j ≠ i → r x j = r y j

def Edit (allow : Rel W) : Rel W := fun x y =>
  allow x y ∧ ∃ i, ¬keep i ∧ Changes r i x y

theorem inside (allow : Rel W) : ∀ x y, Edit r keep allow x y → Agree r keep x y := by
  rintro x y ⟨_,i,no,_,rest⟩ j hj
  exact rest j (fun h => no (h ▸ hj))

def Hits (g : W → A) := ∀ x y, g x ≠ g y → ∃ i, keep i ∧ r x i ≠ r y i

theorem separation [DecidablePred keep] [DecidableEq V] [DecidableEq A]
    (is : List I) (all : ∀ i, i ∈ is) : Support r keep f ↔ Hits r keep f := by
  constructor
  · intro ok x y diff
    have one : ∃ i ∈ is, keep i ∧ r x i ≠ r y i := by
      apply Decidable.byContradiction
      intro bad
      apply diff
      apply ok x y
      intro i hi
      exact Decidable.byContradiction (fun ne => bad ⟨i,all i,hi,ne⟩)
    obtain ⟨i,_,h⟩ := one
    exact ⟨i,h⟩
  · intro hits x y eq
    apply Decidable.byContradiction
    intro diff
    obtain ⟨i,kept,ne⟩ := hits x y diff
    exact ne (eq i kept)

theorem joint (g : W → B) :
    Support r keep (fun x => (f x,g x)) ↔ Support r keep f ∧ Support r keep g :=
  ⟨fun valid => ⟨fun x y h => congrArg Prod.fst (valid x y h),
                 fun x y h => congrArg Prod.snd (valid x y h)⟩,
    fun pair x y h => Prod.ext (pair.1 x y h) (pair.2 x y h)⟩

def canEdit [DecidablePred keep] [DecidableEq V] [DecidableEq I]
    (allow : Rel W) [DecidableRel allow] (is : List I) (all : ∀ i, i ∈ is) :
    DecidableRel (Edit r keep allow) := by
  intro x y
  apply decidable_of_iff (allow x y ∧ ∃ i ∈ is, ¬keep i ∧ r x i ≠ r y i ∧
    ∀ j ∈ is, j ≠ i → r x j = r y j)
  constructor
  · rintro ⟨a,i,_,k,d,t⟩
    exact ⟨a,i,k,d,fun j => t j (all j)⟩
  · rintro ⟨a,i,k,d,t⟩
    exact ⟨a,i,all i,k,d,fun j _ => t j⟩

theorem finite [DecidablePred keep] [DecidableEq V] [DecidableEq I] [DecidableEq W]
    (allow : Rel W) [DecidableRel allow] (is : List I) (all : ∀ i, i ∈ is)
    (vs : List W) (worlds : ∀ w, w ∈ vs) :
    (∀ g : W → Bool, Stable (Edit r keep allow) g ↔ Support r keep g) ↔
      Connected (Agree r keep) (Edit r keep allow) := by
  letI ed := canEdit r keep allow is all
  letI dec := paths (Edit r keep allow) vs worlds
  exact criterion (inside r keep allow)

-- Only this specialization needs a full product of independent inputs.
def Essential (g : W → A) (i : I) := ∃ x y, Changes r i x y ∧ g x ≠ g y

theorem lower [DecidablePred keep] (ok : Support r keep f) :
    ∀ i, Essential r f i → keep i := by
  rintro i ⟨x,y,⟨_,rest⟩,ne⟩
  apply Decidable.byContradiction
  intro no
  exact ne (ok x y (fun j hj => rest j (fun h => no (h ▸ hj))))

def Full := (∀ x y, (∀ i, r x i = r y i) → x = y) ∧
  ∀ x i v, ∃ z, r z i = v ∧ ∀ j, j ≠ i → r x j = r z j

theorem cube [DecidableEq I] [DecidableEq V] (full : Full r)
    (is : List I) (all : ∀ i, i ∈ is) :
    Connected (Agree r keep) (Edit r keep (fun _ _ => True)) := by
  intro x y agree
  have todo : ∀ j, r x j ≠ r y j → j ∈ is := fun j _ => all j
  clear all
  induction is generalizing x with
  | nil =>
    have eq := full.1 x y (fun j => Decidable.byContradiction (fun ne =>
      List.not_mem_nil (todo j ne)))
    exact eq ▸ Path.stay x
  | cons i is ih =>
    obtain ⟨z,fixed,rest⟩ := full.2 x i (r y i)
    apply Path.join (y := z)
    · by_cases eq : r x i = r z i
      · have same := full.1 x z (fun j => by
          by_cases e : j = i
          · exact e.symm ▸ eq
          · exact rest j e)
        exact same ▸ Path.stay x
      · exact .move ⟨trivial,i,fun h => eq ((agree i h).trans fixed.symm),eq,rest⟩
    · apply ih z
      · intro j hj
        by_cases e : j = i
        · exact e.symm ▸ fixed
        · exact (rest j e).symm.trans (agree j hj)
      · intro j neq
        have d : j ≠ i := fun e => neq (e.symm ▸ fixed)
        have earlier := todo j (fun same => neq ((rest j d).symm.trans same))
        cases earlier with
        | head => exact False.elim (d rfl)
        | tail _ mem => exact mem

theorem essentialSupports [DecidableEq I] [DecidableEq V] [DecidableEq A]
    (full : Full r) (is : List I) (all : ∀ i, i ∈ is) :
    Support r (Essential r f) f := by
  apply global (cube r _ full is all)
  rintro x y ⟨_,i,no,change⟩
  exact Decidable.byContradiction (fun diff => no ⟨x,y,change,diff⟩)

theorem least [DecidableEq I] [DecidableEq V] [DecidableEq A] [DecidablePred keep]
    (full : Full r) (is : List I) (all : ∀ i, i ∈ is) :
    Support r keep f ↔ ∀ i, Essential r f i → keep i :=
  ⟨lower r keep,fun incl x y eq =>
    essentialSupports r full is all x y (fun i h => eq i (incl i h))⟩

-- Tied inputs admit only (false,false) and (true,true). A single-index
-- intervention cannot move, but either index identifies the world.
def tied (w : Bool) (_ : Bool) := w

def invisible (_ : Bool) := False

def only (i j : Bool) := j = i

theorem tiedLocal :
    Stable (Edit tied invisible (fun _ _ => True)) id := by
  rintro x y ⟨_,i,_,ne,same⟩
  exact False.elim (ne (same (!i) (by cases i <;> decide)))

theorem tiedGlobal : ¬Support tied invisible id := by
  intro h
  exact Bool.false_ne_true (h false true (fun _ bad => False.elim bad))

theorem disconnected :
    ¬Connected (Agree tied invisible) (Edit tied invisible (fun _ _ => True)) :=
  fun h => tiedGlobal (global h tiedLocal)

theorem minimal (i : Bool) :
    Support tied (only i) id ∧
      ∀ small : Bool → Prop, DecidablePred small → (∀ j, small j → only i j) →
        Support tied small id → ∀ j, only i j → small j := by
  constructor
  · exact fun _ _ agree => agree i rfl
  · intro small dec sub valid j equal
    change j = i at equal
    subst j
    apply Decidable.byContradiction
    intro miss
    apply tiedGlobal
    exact fun x y _ => valid x y (fun j hj =>
      False.elim (miss ((show j = i from sub j hj) ▸ hj)))

theorem noLeast :
    ¬∃ s, Support tied s id ∧ ∀ t, Support tied t id → ∀ i, s i → t i := by
  rintro ⟨s,ok,leastOf⟩
  apply tiedGlobal
  intro x y _
  apply ok x y
  intro i h
  have l : i = false := leastOf _ (minimal false).1 i h
  have r : i = true := leastOf _ (minimal true).1 i h
  exact False.elim (Bool.false_ne_true (l.symm.trans r))

-- A constant answer can coexist with changing evidence.
def answer (_ : Bool) := true

def certificate (w : Bool) := (answer w,w)

theorem evidence :
    Support tied invisible answer ∧ ¬Support tied invisible certificate :=
  ⟨fun _ _ _ => rfl,fun ok => tiedGlobal (fun x y h => congrArg Prod.snd (ok x y h))⟩

#print axioms along
#print axioms global
#print axioms invariant
#print axioms necessary
#print axioms criterion
#print axioms reachable
#print axioms paths
#print axioms inside
#print axioms separation
#print axioms joint
#print axioms canEdit
#print axioms finite
#print axioms lower
#print axioms cube
#print axioms essentialSupports
#print axioms least
#print axioms tiedLocal
#print axioms tiedGlobal
#print axioms disconnected
#print axioms minimal
#print axioms noLeast
#print axioms evidence

end Lion.Footprint
