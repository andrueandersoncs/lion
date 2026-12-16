import Languages
import Outcomes

namespace Lion.Ports
open Languages

variable {I : Interface} {A B C : Type}

/- The caller sees the returned answer, not the path or final world.
   A port therefore accumulates every world reached with this answer. -/
abbrev Start (I : Interface) := Mode × Belief I

def port (s : Start I) (p : Tree I A) (a : A) : Start I :=
  (s.1,fun v => ∃ w, s.2 w ∧ Path p w v a)

def Clear (s : Start I) (p : Tree I A) :=
  match s.1 with
  | .guarantee => ∀ w, s.2 w → p.must (fun _ _ => True) w
  | .noSuccess => True

-- Demanding a move at each reached call is constructive. To express it
-- as the negation of a blocked leaf, decide whether a move exists.
def Moves (I : Interface) :=
  ∀ (c : I.Cmd) w, Decidable (∃ r v, I.step c w r v)

theorem noBlock (dec : Moves I) (p : Tree I A) (w : I.World) :
    p.must (fun _ _ => True) w ↔ ¬Outcome.leaf p w none := by
  induction p generalizing w with
  | ret => exact ⟨fun _ h => (by cases h),fun _ => trivial⟩
  | call c k ih =>
    constructor
    · rintro ⟨enabled,all⟩ (⟨_,bad⟩|⟨r,v,e,h⟩)
      · exact bad enabled
      · exact (ih r v).mp (all r v e) h
    · intro no
      cases dec c w with
      | isFalse h => exact False.elim (no (.inl ⟨rfl,h⟩))
      | isTrue yes => exact ⟨yes,fun r v e =>
          (ih r v).mpr (fun h => no (.inr ⟨r,v,e,h⟩))⟩

theorem pathBind (p : Tree I A) (k : A → Tree I B) (w v : I.World) (b : B) :
    Path (p.bind k) w v b ↔ ∃ u a, Path p w u a ∧ Path (k a) u v b := by
  induction p generalizing w with
  | ret a =>
    constructor
    · exact fun h => ⟨w,a,.ret w a,h⟩
    · rintro ⟨_,_,hit,rest⟩
      cases hit
      exact rest
  | call c next ih =>
    constructor
    · intro hit
      rw [Tree.bind] at hit
      cases hit with
      | call r e tail =>
        obtain ⟨u,a,h,t⟩ := (ih r _).mp tail
        exact ⟨u,a,.call r e h,t⟩
    · rintro ⟨u,a,h,t⟩
      cases h with
      | call r e tail => exact .call r e ((ih r _).mpr ⟨u,a,tail,t⟩)

variable (q : Test I B)

theorem mayBind (p : Tree I A) (k : A → Tree I B) (w : I.World) :
    (p.bind k).may q w ↔ ∃ v a, Path p w v a ∧ (k a).may q v := by
  apply (mayPath _ _ _).trans
  constructor
  · rintro ⟨v,b,h,yes⟩
    obtain ⟨u,a,m,n⟩ := (pathBind _ _ _ _ _).mp h
    exact ⟨u,a,m,(mayPath _ _ _).mpr ⟨v,b,n,yes⟩⟩
  · rintro ⟨u,a,m,ok⟩
    obtain ⟨v,b,n,yes⟩ := (mayPath _ _ _).mp ok
    exact ⟨v,b,(pathBind _ _ _ _ _).mpr ⟨u,a,m,n⟩,yes⟩

theorem mustBind (p : Tree I A) (k : A → Tree I B) (w : I.World) :
    (p.bind k).must q w ↔ p.must (fun _ _ => True) w ∧
      ∀ v a, Path p w v a → (k a).must q v := by
  induction p generalizing w with
  | ret a =>
    constructor
    · intro h
      refine ⟨trivial,?_⟩
      intro v b hit
      cases hit
      exact h
    · exact fun h => h.2 w a (.ret w a)
  | call c next ih =>
    constructor
    · intro h
      refine ⟨⟨h.1,fun r u e => ((ih r u).mp (h.2 r u e)).1⟩,?_⟩
      intro v a hit
      cases hit with
      | call r e tail => exact ((ih r _).mp (h.2 r _ e)).2 v a tail
    · rintro ⟨clear,all⟩
      exact ⟨clear.1,fun r u e => (ih r u).mpr
        ⟨clear.2 r u e,fun v a h => all v a (.call r e h)⟩⟩

def Accept (s : Start I) (t : Tree I B) := (Languages.questions q).accepts s t

def Fits (s : Start I) (p : Tree I A) (k : A → Tree I B) := Accept q s (p.bind k)

theorem substitution (s : Start I) (p : Tree I A) (k : A → Tree I B) :
    Fits q s p k ↔ Clear s p ∧ ∀ a, Accept q (port s p a) (k a) := by
  rcases s with ⟨mode,d⟩
  cases mode with
  | guarantee =>
    apply (guarantee _ _ _).trans
    constructor
    · intro h
      refine ⟨fun w m => ((mustBind _ _ _ _).mp (h w m)).1,?_⟩
      intro a
      apply (guarantee _ _ _).mpr
      rintro v ⟨w,m,hit⟩
      exact ((mustBind _ _ _ _).mp (h w m)).2 v a hit
    · rintro ⟨clear,all⟩ w m
      exact (mustBind _ _ _ _).mpr ⟨clear w m,fun v a hit =>
        (guarantee q (port (.guarantee,d) p a).2 _).mp (all a) v ⟨w,m,hit⟩⟩
  | noSuccess =>
    apply (noSuccess _ _ _).trans
    constructor
    · intro no
      refine ⟨trivial,?_⟩
      intro a
      apply (noSuccess _ _ _).mpr
      rintro ⟨v,⟨w,m,hit⟩,ok⟩
      exact no ⟨w,m,(mayBind _ _ _ _).mpr ⟨v,a,hit,ok⟩⟩
    · rintro ⟨_,all⟩ ⟨w,m,h⟩
      obtain ⟨v,a,hit,ok⟩ := (mayBind _ _ _ _).mp h
      exact (noSuccess q (port (.noSuccess,d) p a).2 _).mp (all a) ⟨v,⟨w,m,hit⟩,ok⟩

def Productive (s : Start I) (p : Tree I A) := ∃ k, Fits q s p k

def Same (s : Start I) (p : Tree I A) (t : Start I) (u : Tree I A) :=
  ∀ k, Fits q s p k ↔ Fits q t u k

theorem replace [DecidableEq A] (s : Start I) (p : Tree I A) (k : A → Tree I B)
    (ok : Fits q s p k) (a : A) (z : Tree I B) :
    Fits q s p (Machine.replace k a z) ↔ Accept q (port s p a) z := by
  apply (substitution _ _ _ _).trans
  obtain ⟨clear,all⟩ := (substitution _ _ _ _).mp ok
  constructor
  · intro h
    have hit := h.2 a
    unfold Machine.replace at hit
    rw [if_pos rfl] at hit
    exact hit
  · intro h
    refine ⟨clear,?_⟩
    intro b
    unfold Machine.replace
    split
    · rename_i e; subst b; exact h
    · exact all _

theorem criterion [DecidableEq A] (s : Start I) (p : Tree I A) (t : Start I) (u : Tree I A) :
    Same q s p t u ↔ (Productive q s p ↔ Productive q t u) ∧
      (Productive q s p → ∀ a,
        (Languages.questions q).Same (Languages.questions q) (port s p a) (port t u a)) := by
  constructor
  · intro eq
    refine ⟨⟨fun ⟨k,h⟩ => ⟨k,(eq k).mp h⟩,fun ⟨k,h⟩ => ⟨k,(eq k).mpr h⟩⟩,?_⟩
    rintro ⟨k,h⟩ a z
    exact ((replace q s p k h a z).symm.trans (eq _)).trans
      (replace q t u k ((eq k).mp h) a z)
  · rintro ⟨active,perAnswer⟩ k
    constructor
    · intro h
      obtain ⟨l,ok⟩ := active.mp ⟨k,h⟩
      exact (substitution _ _ _ _).mpr ⟨((substitution _ _ _ _).mp ok).1,
        fun a => (perAnswer ⟨k,h⟩ a _).mp (((substitution _ _ _ _).mp h).2 a)⟩
    · intro h
      obtain ⟨l,ok⟩ := active.mpr ⟨k,h⟩
      exact (substitution _ _ _ _).mpr ⟨((substitution _ _ _ _).mp ok).1,
        fun a => (perAnswer ⟨l,ok⟩ a _).mpr (((substitution _ _ _ _).mp h).2 a)⟩

-- A single separating completion suffices, even if the other prefix is dead.
theorem distinguish [DecidableEq A] (s : Start I) (p : Tree I A) (t : Start I) (u : Tree I A)
    (prod : Productive q s p) (a : A) (z : Tree I B)
    (yes : Accept q (port s p a) z) (no : ¬Accept q (port t u a) z) :
    ∃ k, Fits q s p k ∧ ¬Fits q t u k := by
  obtain ⟨k,h⟩ := prod
  refine ⟨Machine.replace k a z,(replace _ _ _ _ h a z).mpr yes,?_⟩
  intro ok
  have hit := ((substitution _ _ _ _).mp ok).2 a
  unfold Machine.replace at hit
  rw [if_pos rfl] at hit
  exact no hit

-- Finite choice, without a default tree or any inhabitation assumption.
private theorem select [DecidableEq A] (xs : List A) (L : A → C → Prop)
    (each : ∀ a, a ∈ xs → ∃ z, L a z) :
    ∃ k : (a : A) → a ∈ xs → C, ∀ a m, L a (k a m) := by
  induction xs with
  | nil => exact ⟨fun _ h => (nomatch h),fun _ h => by cases h⟩
  | cons x xs ih =>
    have tail : ∀ a, a ∈ x :: xs → a ≠ x → a ∈ xs := by
      intro a m ne
      cases m with
      | head => exact False.elim (ne rfl)
      | tail _ h => exact h
    obtain ⟨z,ok⟩ := each x (.head _)
    obtain ⟨k,good⟩ := ih (fun a m => each a (.tail _ m))
    refine ⟨fun a m => if e : a = x then z else k a (tail a m e),?_⟩
    intro a m
    change L a (if e : a = x then z else k a (tail a m e))
    split
    · rename_i e; subst a; exact ok
    · exact good a _

theorem finite [DecidableEq A] (xs : List A) (all : ∀ a, a ∈ xs)
    (s : Start I) (p : Tree I A) :
    Productive q s p ↔ Clear s p ∧ ∀ a, ∃ z, Accept q (port s p a) z := by
  constructor
  · rintro ⟨k,ok⟩
    obtain ⟨clear,h⟩ := (substitution _ _ _ _).mp ok
    exact ⟨clear,fun a => ⟨k a,h a⟩⟩
  · rintro ⟨clear,h⟩
    obtain ⟨k,good⟩ := select xs (fun a => Accept q (port s p a)) (fun a _ => h a)
    exact ⟨fun a => k a (all a),(substitution _ _ _ _).mpr ⟨clear,fun a => good a (all a)⟩⟩

-- Arbitrary indexed unions, including an empty family. A single tree
-- must satisfy the same observation in every contributing belief.
theorem intersection (mode : Mode) (d : Belief I) (bs : A → Belief I)
    (union : ∀ v, d v ↔ ∃ a, bs a v) (z : Tree I B) :
    Accept q (mode,d) z ↔ ∀ a, Accept q (mode,bs a) z := by
  cases mode with
  | guarantee =>
    apply (guarantee _ _ _).trans
    constructor
    · exact fun h a => (guarantee _ _ _).mpr (fun v m => h v ((union v).mpr ⟨a,m⟩))
    · intro h v m
      obtain ⟨a,hit⟩ := (union v).mp m
      exact (guarantee _ _ _).mp (h a) v hit
  | noSuccess =>
    apply (noSuccess _ _ _).trans
    constructor
    · exact fun h a => (noSuccess _ _ _).mpr
        (fun ⟨v,m,ok⟩ => h ⟨v,(union v).mpr ⟨a,m⟩,ok⟩)
    · rintro h ⟨v,m,ok⟩
      obtain ⟨a,hit⟩ := (union v).mp m
      exact (noSuccess _ _ _).mp (h a) ⟨v,hit,ok⟩

theorem portBind (s : Start I) (p : Tree I A) (k : A → Tree I C) (c : C) (v : I.World) :
    (port s (p.bind k) c).2 v ↔ ∃ a, (port (port s p a) (k a) c).2 v := by
  constructor
  · rintro ⟨w,m,h⟩
    obtain ⟨u,a,hit,rest⟩ := (pathBind _ _ _ _ _).mp h
    exact ⟨a,u,⟨w,m,hit⟩,rest⟩
  · rintro ⟨a,u,⟨w,m,hit⟩,rest⟩
    exact ⟨w,m,(pathBind _ _ _ _ _).mpr ⟨u,a,hit,rest⟩⟩

theorem intersectPorts (s : Start I) (p : Tree I A) (k : A → Tree I C) (c : C) (z : Tree I B) :
    Accept q (port s (p.bind k) c) z ↔ ∀ a, Accept q (port (port s p a) (k a) c) z :=
  intersection q s.1 _ (fun a => (port (port s p a) (k a) c).2) (portBind s p k c) z

theorem clearBind (s : Start I) (p : Tree I A) (k : A → Tree I C) :
    Clear s (p.bind k) ↔ Clear s p ∧ ∀ a, Clear (port s p a) (k a) := by
  rcases s with ⟨mode,d⟩
  cases mode with
  | noSuccess => exact ⟨fun _ => ⟨trivial,fun _ => trivial⟩,fun _ => trivial⟩
  | guarantee =>
    constructor
    · intro h
      refine ⟨fun w m => ((mustBind _ _ _ _).mp (h w m)).1,?_⟩
      rintro a v ⟨w,m,hit⟩
      exact ((mustBind _ _ _ _).mp (h w m)).2 v a hit
    · rintro ⟨clear,all⟩ w m
      exact (mustBind _ _ _ _).mpr ⟨clear w m,fun v a hit => all a v ⟨w,m,hit⟩⟩

theorem compose (s : Start I) (p : Tree I A) (k : A → Tree I C) (f : C → Tree I B) :
    Fits q s (p.bind k) f ↔ Fits q s p (fun a => (k a).bind f) := by
  apply (substitution _ _ _ _).trans
  apply Iff.trans _ (substitution _ _ _ _).symm
  constructor
  · rintro ⟨clear,h⟩
    obtain ⟨start,all⟩ := (clearBind _ _ _).mp clear
    exact ⟨start,fun a => (substitution q (port s p a) (k a) f).mpr
      ⟨all a,fun c => (intersectPorts _ _ _ _ _ _).mp (h c) a⟩⟩
  · rintro ⟨clear,h⟩
    have per := fun a => (substitution q (port s p a) (k a) f).mp (h a)
    exact ⟨(clearBind _ _ _).mpr ⟨clear,fun a => (per a).1⟩,
      fun c => (intersectPorts _ _ _ _ _ _).mpr (fun a => (per a).2 c)⟩

theorem preserve (s : Start I) (p : Tree I A) (t : Start I) (u : Tree I A)
    (eq : Same q s p t u) (k : A → Tree I C) :
    Same q s (p.bind k) t (u.bind k) :=
  fun f => ((compose q s p k f).trans (eq _)).trans (compose q t u k f).symm

-- The three checks for composing rows. No finiteness of the intermediate
-- alphabet A is needed. The finite inventory covers the final ports only.
theorem liveBind [DecidableEq C] (cs : List C) (all : ∀ c, c ∈ cs)
    (s : Start I) (p : Tree I A) (k : A → Tree I C) :
    Productive q s (p.bind k) ↔ Productive q s p ∧
      (∀ a, Productive q (port s p a) (k a)) ∧
      ∀ c, ∃ z, ∀ a, Accept q (port (port s p a) (k a) c) z := by
  constructor
  · rintro ⟨f,h⟩
    have ok := (compose q s p k f).mp h
    have later := ((substitution _ _ _ _).mp ok).2
    exact ⟨⟨_,ok⟩,fun a => ⟨f,later a⟩,fun c => ⟨f c,
      (intersectPorts _ _ _ _ _ _).mp (((substitution _ _ _ _).mp h).2 c)⟩⟩
  · rintro ⟨⟨g,h⟩,later,common⟩
    apply (finite q cs all _ _).mpr
    constructor
    · apply (clearBind _ _ _).mpr
      refine ⟨((substitution _ _ _ _).mp h).1,?_⟩
      intro a
      obtain ⟨f,ok⟩ := later a
      exact ((substitution _ _ _ _).mp ok).1
    · intro c
      obtain ⟨z,ok⟩ := common c
      exact ⟨z,(intersectPorts _ _ _ _ _ _).mpr ok⟩

namespace Controls

-- The only request stores its Boolean reply. No later command can move.
-- A continuation must return this stored bit using just the public answer.
def arena : Interface where
  World := Option Bool
  Cmd := Unit
  Reply _ := Bool
  step _ w r v := w = none ∧ v = some r

def start : Start arena := (.guarantee,fun w => w = none)

def goal : Test arena Bool := fun w b => w = some b

def hidden : Tree arena Unit := .call () (fun _ => .ret ())

def exposed : Tree arena Bool := .call () (fun r => .ret r)

theorem separate (b : Bool) :
    Accept goal (.guarantee,fun w => w = some b) (.ret b) := fun _ h => h

theorem visible : Productive goal start exposed := by
  refine ⟨Tree.ret,(guarantee goal start.2 _).mpr ?_⟩
  intro w m
  exact ⟨⟨false,some false,m,rfl⟩,fun _ _ h => h.2⟩

theorem hiddenClear : Clear start hidden := by
  intro w m
  exact ⟨⟨false,some false,m,rfl⟩,fun _ _ _ => trivial⟩

theorem hiddenDead : ¬Productive goal start hidden := by
  rintro ⟨k,ok⟩
  have all := (guarantee goal start.2 (hidden.bind k)).mp ok none rfl
  have both (r : Bool) : (k ()).must goal (some r) := all.2 r _ ⟨rfl,rfl⟩
  generalize k () = z at both
  cases z with
  | ret b =>
    have bad : some false = some true := (show some false = some b from both false).trans
      (show some true = some b from both true).symm
    cases bad
  | call c next =>
    obtain ⟨_,_,e⟩ := (both false).1
    cases e.1

-- A second request blocks in every reached world. It therefore passes
-- absence of possible success regardless of the continuation.
def twice : Tree arena Bool := exposed.bind (fun _ => exposed)

theorem blocked :
    ¬Productive goal start twice ∧ Productive goal (.noSuccess,start.2) twice := by
  constructor
  · rintro ⟨k,ok⟩
    have h := (guarantee goal start.2 (twice.bind k)).mp ok none rfl
    obtain ⟨_,_,e⟩ := (h.2 false (some false) ⟨rfl,rfl⟩).1
    cases e.1
  · refine ⟨Tree.ret,(noSuccess goal start.2 (twice.bind Tree.ret)).mpr ?_⟩
    rintro ⟨_,_,r,v,first,_,_,second,_⟩
    have impossible : some r = none := first.2.symm.trans second.1
    cases impossible

end Controls

#print axioms noBlock
#print axioms pathBind
#print axioms mayBind
#print axioms mustBind
#print axioms substitution
#print axioms replace
#print axioms criterion
#print axioms distinguish
#print axioms finite
#print axioms intersection
#print axioms portBind
#print axioms intersectPorts
#print axioms clearBind
#print axioms compose
#print axioms preserve
#print axioms liveBind
#print axioms Controls.separate
#print axioms Controls.visible
#print axioms Controls.hiddenClear
#print axioms Controls.hiddenDead
#print axioms Controls.blocked

end Lion.Ports
