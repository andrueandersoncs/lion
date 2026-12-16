import Core

namespace Lion.Languages

/- Public programs are Core.Tree. They are well founded and finite for
   finite reply alphabets. A machine has one child state per reply. -/
structure Machine (I : Interface) (A S : Type) where
  answer : S → A → Prop
  enabled : S → I.Cmd → Prop
  after : S → (c : I.Cmd) → I.Reply c → S

variable {I : Interface} {A S T K : Type}

def Differs (p q : Prop) := (p ∧ ¬q) ∨ (q ∧ ¬p)

namespace Machine
variable (m : Machine I A S)

def accepts (x : S) : Tree I A → Prop
  | .ret a => m.answer x a
  | .call c k => m.enabled x c ∧ ∀ r, accepts (m.after x c r) (k r)

def Productive (x : S) (c : I.Cmd) :=
  ∃ k : I.Reply c → Tree I A, m.accepts x (.call c k)

def normalized : Machine I A S := { m with enabled := m.Productive }

theorem live {x : S} {c : I.Cmd} (h : m.Productive x c) : m.enabled x c := by
  obtain ⟨_,ok⟩ := h
  exact ok.1

theorem normalize (x : S) (p : Tree I A) : m.normalized.accepts x p ↔ m.accepts x p := by
  induction p generalizing x with
  | ret => exact Iff.rfl
  | call c k ih =>
    constructor
    · exact fun h => ⟨m.live h.1,fun r => (ih r _).mp (h.2 r)⟩
    · exact fun h => ⟨⟨k,h⟩,fun r => (ih r _).mpr (h.2 r)⟩

variable (n : Machine I A T)

def Same (x : S) (y : T) := ∀ p, m.accepts x p ↔ n.accepts y p

def Bisimulation (R : S → T → Prop) :=
  ∀ x y, R x y →
    (∀ a, m.answer x a ↔ n.answer y a) ∧
    ∀ c, (m.Productive x c ↔ n.Productive y c) ∧
      (m.Productive x c → ∀ r, R (m.after x c r) (n.after y c r))

-- A witness for a whole call supplies the other children. Replace exactly
-- one public reply, even if several replies go to the same child state.
def replace {R : Type} [DecidableEq R] (k : R → Tree I A)
    (r : R) (p : Tree I A) (j : R) := if j = r then p else k j

theorem insert {x : S} {c : I.Cmd} [DecidableEq (I.Reply c)]
    {k : I.Reply c → Tree I A} (ok : m.accepts x (.call c k))
    (r : I.Reply c) (p : Tree I A) :
    m.accepts x (.call c (replace k r p)) ↔ m.accepts (m.after x c r) p := by
  constructor
  · intro h
    have a := h.2 r
    unfold replace at a
    rw [if_pos rfl] at a
    exact a
  · intro h
    refine ⟨ok.1,?_⟩
    intro j
    unfold replace
    split
    · rename_i e
      subst j
      exact h
    · exact ok.2 j

theorem children {x : S} {y : T} (eq : m.Same n x y) (c : I.Cmd)
    [DecidableEq (I.Reply c)] (active : m.Productive x c) (r : I.Reply c) :
    m.Same n (m.after x c r) (n.after y c r) := by
  obtain ⟨k,h⟩ := active
  intro p
  exact ((m.insert h r p).symm.trans (eq _)).trans (n.insert ((eq _).mp h) r p)

theorem complete (compare : ∀ c, DecidableEq (I.Reply c)) :
    m.Bisimulation n (m.Same n) := by
  intro x y eq
  refine ⟨fun a => eq (.ret a),?_⟩
  intro c
  letI := compare c
  exact ⟨⟨fun ⟨k,h⟩ => ⟨k,(eq _).mp h⟩,
    fun ⟨k,h⟩ => ⟨k,(eq _).mpr h⟩⟩,m.children n eq c⟩

theorem sound (R : S → T → Prop) (sim : m.Bisimulation n R) (x : S) (y : T)
    (related : R x y) : m.Same n x y := by
  intro p
  induction p generalizing x y with
  | ret a => exact (sim x y related).1 a
  | call c k ih =>
    obtain ⟨liveBoth,child⟩ := (sim x y related).2 c
    constructor
    · intro h
      have left : m.Productive x c := ⟨k,h⟩
      exact ⟨n.live (liveBoth.mp left),fun r => (ih r _ _ (child left r)).mp (h.2 r)⟩
    · intro h
      have left := liveBoth.mpr ⟨k,h⟩
      exact ⟨m.live left,fun r => (ih r _ _ (child left r)).mpr (h.2 r)⟩

theorem criterion (compare : ∀ c, DecidableEq (I.Reply c)) (x : S) (y : T) :
    m.Same n x y ↔ ∃ R, m.Bisimulation n R ∧ R x y :=
  ⟨fun h => ⟨m.Same n,m.complete n compare,h⟩,
    fun ⟨R,h,r⟩ => m.sound n R h x y r⟩

-- A finite reason for splitting states can be read as a test program.
-- No decision procedure or classical extraction from ¬∀ is assumed.
inductive Split : S → T → Prop where
  | leaf {x y} (a : A) (h : Differs (m.answer x a) (n.answer y a)) : Split x y
  | head {x y} (c : I.Cmd) (h : Differs (m.Productive x c) (n.Productive y c)) : Split x y
  | child {x y} (c : I.Cmd) (r : I.Reply c)
      (left : m.Productive x c) (right : n.Productive y c)
      (sub : Split (m.after x c r) (n.after y c r)) : Split x y

theorem distinguish (compare : ∀ c, DecidableEq (I.Reply c)) (x : S) (y : T)
    (h : m.Split n x y) : ∃ p, Differs (m.accepts x p) (n.accepts y p) := by
  induction h with
  | leaf a bad => exact ⟨.ret a,bad⟩
  | head c bad =>
    rcases bad with ⟨⟨k,ok⟩,no⟩|⟨⟨k,ok⟩,no⟩
    · exact ⟨.call c k,.inl ⟨ok,fun h => no ⟨k,h⟩⟩⟩
    · exact ⟨.call c k,.inr ⟨ok,fun h => no ⟨k,h⟩⟩⟩
  | child c r left right _ ih =>
    letI := compare c
    obtain ⟨p,bad⟩ := ih
    rcases bad with ⟨ok,no⟩|⟨ok,no⟩
    · obtain ⟨k,h⟩ := left
      refine ⟨.call c (replace k r p),.inl ⟨(m.insert h r p).mpr ok,?_⟩⟩
      intro accepted
      have sub := accepted.2 r
      unfold replace at sub
      rw [if_pos rfl] at sub
      exact no sub
    · obtain ⟨k,h⟩ := right
      refine ⟨.call c (replace k r p),.inr ⟨(n.insert h r p).mpr ok,?_⟩⟩
      intro accepted
      have sub := accepted.2 r
      unfold replace at sub
      rw [if_pos rfl] at sub
      exact no sub

private theorem agree {p q : Prop} (a : Decidable p) (b : Decidable q) (no : ¬Differs p q) :
    p ↔ q := by
  constructor
  · intro hp
    cases b with
    | isTrue h => exact h
    | isFalse h => exact False.elim (no (.inl ⟨hp,h⟩))
  · intro hq
    cases a with
    | isTrue h => exact h
    | isFalse h => exact False.elim (no (.inr ⟨hq,h⟩))

structure Decided where
  leaves : ∀ x a, Decidable (m.answer x a)
  heads : ∀ x c, Decidable (m.Productive x c)

theorem unsplit (l : m.Decided) (r : n.Decided) (x : S) (y : T)
    (no : ¬m.Split n x y) : m.Same n x y := by
  refine m.sound n (fun u v => ¬m.Split n u v) ?_ x y no
  intro u v ok
  refine ⟨fun a => agree (l.leaves _ _) (r.leaves _ _) (fun e => ok (.leaf a e)),?_⟩
  intro c
  have h := agree (l.heads u c) (r.heads v c) (fun e => ok (.head c e))
  exact ⟨h,fun active reply sub => ok (.child c reply active (h.mp active) sub)⟩

theorem classified (compare : ∀ c, DecidableEq (I.Reply c)) (l : m.Decided) (r : n.Decided)
    (x : S) (y : T) (decideSplit : Decidable (m.Split n x y)) :
    m.Same n x y ∨ ∃ p, Differs (m.accepts x p) (n.accepts y p) := by
  cases decideSplit with
  | isTrue h => exact .inr (m.distinguish n compare x y h)
  | isFalse h => exact .inl (m.unsplit n l r x y h)

theorem injection (tag : S → T) (read : T → Tree I A → Prop)
    (faithful : ∀ x p, read (tag x) p ↔ m.accepts x p)
    (rep : K → S) (apart : ∀ i j, m.Same m (rep i) (rep j) → i = j) :
    ∀ i j, tag (rep i) = tag (rep j) → i = j := by
  intro i j eq
  apply apart
  intro p
  have a := faithful (rep i) p
  rw [eq] at a
  exact a.symm.trans (faithful (rep j) p)

end Machine

/- A successful path ends at a return. An observed reply alone never
   constitutes a path to a successful terminal. -/
inductive Path : Tree I A → I.World → I.World → A → Prop where
  | ret (w : I.World) (a : A) : Path (.ret a) w w a
  | call {w u v a} {c : I.Cmd} {k : I.Reply c → Tree I A}
      (r : I.Reply c) (step : I.step c w r u) (tail : Path (k r) u v a) :
      Path (.call c k) w v a

abbrev Belief (I : Interface) := I.World → Prop

def image (b : Belief I) (c : I.Cmd) (r : I.Reply c) : Belief I :=
  fun v => ∃ w, b w ∧ I.step c w r v

inductive Mode where
  | guarantee | noSuccess

variable (q : Test I A)

def terminal : Mode × Belief I → A → Prop
  | (.guarantee,b), a => ∀ w, b w → q w a
  | (.noSuccess,b), a => ∀ w, b w → ¬q w a

def enabled : Mode × Belief I → I.Cmd → Prop
  | (.guarantee,b), c => ∀ w, b w → ∃ r v, I.step c w r v
  | (.noSuccess,_), _ => True

def questions : Machine I A (Mode × Belief I) where
  answer := terminal q
  enabled := enabled
  after s c r := (s.1,image s.2 c r)

theorem mayPath (t : Tree I A) (w : I.World) :
    t.may q w ↔ ∃ v a, Path t w v a ∧ q v a := by
  induction t generalizing w with
  | ret a =>
    constructor
    · exact fun h => ⟨w,a,.ret w a,h⟩
    · rintro ⟨_,_,p,h⟩
      cases p
      exact h
  | call c k ih =>
    constructor
    · rintro ⟨r,u,step,h⟩
      obtain ⟨v,a,path,ok⟩ := (ih r u).mp h
      exact ⟨v,a,.call r step path,ok⟩
    · rintro ⟨v,a,p,h⟩
      cases p with
      | call r step tail => exact ⟨r,_,step,(ih r _).mpr ⟨v,a,tail,h⟩⟩

theorem noPath (t : Tree I A) (w : I.World) :
    ¬t.may q w ↔ ∀ v a, Path t w v a → ¬q v a :=
  ⟨fun no v a p h => no ((mayPath q t w).mpr ⟨v,a,p,h⟩),
    fun none yes => by
      obtain ⟨v,a,p,h⟩ := (mayPath q t w).mp yes
      exact none v a p h⟩

theorem guarantee (b : Belief I) (t : Tree I A) :
    (questions q).accepts (.guarantee,b) t ↔ ∀ w, b w → t.must q w := by
  induction t generalizing b with
  | ret => exact Iff.rfl
  | call c k ih =>
    constructor
    · intro h w hw
      exact ⟨h.1 w hw,fun r v e => (ih r (image b c r)).mp (h.2 r) v ⟨w,hw,e⟩⟩
    · intro h
      refine ⟨fun w hw => (h w hw).1,?_⟩
      intro r
      apply (ih r (image b c r)).mpr
      rintro v ⟨w,hw,e⟩
      exact (h w hw).2 r v e

theorem noSuccess (b : Belief I) (t : Tree I A) :
    (questions q).accepts (.noSuccess,b) t ↔ ¬∃ w, b w ∧ t.may q w := by
  induction t generalizing b with
  | ret a =>
    exact ⟨fun h ⟨w,hw,yes⟩ => h w hw yes,fun no w hw yes => no ⟨w,hw,yes⟩⟩
  | call c k ih =>
    constructor
    · rintro h ⟨w,hw,r,v,e,yes⟩
      exact (ih r (image b c r)).mp (h.2 r) ⟨v,⟨w,hw,e⟩,yes⟩
    · intro no
      refine ⟨trivial,?_⟩
      intro r
      apply (ih r (image b c r)).mpr
      rintro ⟨v,⟨w,hw,e⟩,yes⟩
      exact no ⟨w,hw,r,v,e,yes⟩

theorem unreachable (mode : Mode) (b : Belief I) (empty : ∀ w, ¬b w) (t : Tree I A) :
    (questions q).accepts (mode,b) t := by
  cases mode
  · exact (guarantee q b t).mpr (fun w hw => False.elim (empty w hw))
  · exact (noSuccess q b t).mpr (fun ⟨w,hw,_⟩ => empty w hw)

namespace Controls

inductive World where
  | dead | fork | win | loop

def transition (w : World) (r : Bool) (v : World) : Prop :=
  match w with
  | .fork => v = (if r then .win else .dead)
  | .loop => v = .loop
  | _ => False

def arena : Interface := ⟨World,Unit,fun _ => Bool,fun _ => transition⟩

def goal : Test arena Unit := fun w _ => w = World.win

def only (x : World) : Belief arena := fun w => w = x

def probe : Tree arena Unit := .call () (fun _ => .ret ())

theorem dead (t : Tree arena Unit) : ¬t.may goal World.dead := by
  cases t with
  | ret => intro h; cases h
  | call => exact fun ⟨_,_,bad,_⟩ => bad

theorem loop (t : Tree arena Unit) : ¬t.may goal World.loop := by
  induction t with
  | ret => intro h; cases h
  | call c k ih =>
    rintro ⟨r,v,e,h⟩
    change v = World.loop at e
    subst v
    exact ih r h

theorem fork (t : Tree arena Unit) : ¬t.must goal World.fork := by
  cases t with
  | ret => intro h; cases h
  | call c k =>
    intro h
    exact dead (k false) ((k false).must_may goal _ (h.2 false World.dead rfl))

private theorem rejects (x : World) (h : ∀ t : Tree arena Unit, ¬t.must goal x)
    (t : Tree arena Unit) : ¬(questions goal).accepts (.guarantee,only x) t :=
  fun ok => h t ((guarantee goal _ _).mp ok x rfl)

theorem blocked :
    ¬enabled (.guarantee,only .dead) () ∧ enabled (.guarantee,only .fork) () ∧
    ¬(questions goal).Productive (.guarantee,only .fork) () := by
  refine ⟨?_,?_,fun ⟨k,h⟩ => rejects .fork fork (.call () k) h⟩
  · intro h
    obtain ⟨_,_,bad⟩ := h World.dead rfl
    exact bad
  · intro w e
    change w = World.fork at e
    subst w
    exact ⟨true,World.win,rfl⟩

-- An unsuccessful branch defeats every guarantee. The other branch
-- can still succeed. Missing moves alone cannot detect this difference.
theorem hiddenPossibility :
    (questions goal).Same (questions goal) (.guarantee,only .dead) (.guarantee,only .fork) ∧
    (questions goal).accepts (.noSuccess,only .dead) probe ∧
    ¬(questions goal).accepts (.noSuccess,only .fork) probe := by
  have bad := rejects .dead (fun t h => dead t (t.must_may goal _ h))
  refine ⟨fun t => ⟨fun h => False.elim (bad t h),
    fun h => False.elim (rejects .fork fork t h)⟩,?_,?_⟩
  · apply (noSuccess goal _ _).mpr
    rintro ⟨w,e,h⟩
    change w = World.dead at e
    exact dead probe (e ▸ h)
  · intro h
    exact (noSuccess goal _ _).mp h ⟨World.fork,rfl,true,World.win,rfl,rfl⟩

-- At the fixed goal, a loop and an unavailable command have the same
-- two languages. Observing a move or changing the goal separates them.
theorem fixedOnly :
    (∀ mode, (questions goal).Same (questions goal)
      (mode,only .dead) (mode,only .loop)) ∧
    (∃ r v, arena.step () World.loop r v) ∧
    (¬∃ r v, arena.step () World.dead r v) ∧
    probe.must (fun _ _ => True) World.loop ∧
    ¬probe.must (fun _ _ => True) World.dead := by
  have never : ¬∃ r v, arena.step () World.dead r v := fun ⟨_,_,h⟩ => h
  have moves : ∃ r v, arena.step () World.loop r v := ⟨false,World.loop,rfl⟩
  refine ⟨?_,moves,never,⟨moves,fun _ _ _ => trivial⟩,fun h => never h.1⟩
  intro mode t
  cases mode with
  | guarantee =>
    have d := rejects .dead (fun p h => dead p (p.must_may goal _ h)) t
    have l := rejects .loop (fun p h => loop p (p.must_may goal _ h)) t
    exact ⟨fun h => False.elim (d h),fun h => False.elim (l h)⟩
  | noSuccess =>
    constructor
    · intro _
      apply (noSuccess goal _ _).mpr
      rintro ⟨w,e,h⟩
      change w = World.loop at e
      exact loop t (e ▸ h)
    · intro _
      apply (noSuccess goal _ _).mpr
      rintro ⟨w,e,h⟩
      change w = World.dead at e
      exact dead t (e ▸ h)

end Controls

#print axioms Machine.live
#print axioms Machine.normalize
#print axioms Machine.insert
#print axioms Machine.children
#print axioms Machine.complete
#print axioms Machine.sound
#print axioms Machine.criterion
#print axioms Machine.distinguish
#print axioms Machine.unsplit
#print axioms Machine.classified
#print axioms Machine.injection
#print axioms mayPath
#print axioms noPath
#print axioms guarantee
#print axioms noSuccess
#print axioms unreachable
#print axioms Controls.dead
#print axioms Controls.loop
#print axioms Controls.fork
#print axioms Controls.blocked
#print axioms Controls.hiddenPossibility
#print axioms Controls.fixedOnly

end Lion.Languages
