import Core

/- KERNEL.P1 (Fiber). Indexed interfaces, interface morphisms, capability
   attenuation and conservative extension of unified/Core.lean.
   A morphism I -> J translates commands from source interface I into target
   interface J, pulls target replies back to source replies, and projects
   target worlds to source worlds while preserving enabledness (forward) and
   simulating every target transition by a source transition (backward). -/
namespace Lion.KernelV2

open Lion

structure Morphism (I J : Interface) : Type where
  world : J.World → I.World
  cmd : I.Cmd → J.Cmd
  reply : (c : I.Cmd) → J.Reply (cmd c) → I.Reply c
  forward : ∀ c w, (∃ r v, I.step c (world w) r v) → ∃ r' v', J.step (cmd c) w r' v'
  backward : ∀ c w r' v', J.step (cmd c) w r' v' →
    I.step c (world w) (reply c r') (world v')

namespace Morphism

def id (I : Interface) : Morphism I I where
  world := fun w => w
  cmd := fun c => c
  reply := fun _ r => r
  forward := fun _ _ h => h
  backward := fun _ _ _ _ h => h

def comp {I J K : Interface} (f : Morphism I J) (g : Morphism J K) : Morphism I K where
  world := fun w => f.world (g.world w)
  cmd := fun c => g.cmd (f.cmd c)
  reply := fun c r'' => f.reply c (g.reply (f.cmd c) r'')
  forward := fun c w h => g.forward (f.cmd c) w (f.forward c (g.world w) h)
  backward := fun c w r'' v'' h =>
    f.backward c (g.world w) (g.reply (f.cmd c) r'') (g.world v'')
      (g.backward (f.cmd c) w r'' v'' h)

theorem id_comp {I J : Interface} (f : Morphism I J) : comp (id I) f = f := rfl

theorem comp_id {I J : Interface} (f : Morphism I J) : comp f (id J) = f := rfl

theorem comp_assoc {I J K L : Interface}
    (f : Morphism I J) (g : Morphism J K) (h : Morphism K L) :
    comp (comp f g) h = comp f (comp g h) := rfl

-- The category of Lion interfaces.
def interfaces : Category Interface where
  Hom := Morphism
  ident := id
  seq := comp
  left := id_comp
  right := comp_id
  assoc := comp_assoc

-- Functorial translation of interaction trees along an interface morphism.
def mapTree {I J : Interface} {A : Type} (m : Morphism I J) : Tree I A → Tree J A
  | .ret a => .ret a
  | .call c next => .call (m.cmd c) (fun r' => mapTree m (next (m.reply c r')))

theorem mapTree_id {I : Interface} {A : Type} (t : Tree I A) :
    mapTree (id I) t = t := by
  induction t with
  | ret => rfl
  | call c next ih => exact congrArg (Tree.call c) (funext ih)

theorem mapTree_comp {I J K : Interface} {A : Type}
    (f : Morphism I J) (g : Morphism J K) (t : Tree I A) :
    mapTree (comp f g) t = mapTree g (mapTree f t) := by
  induction t with
  | ret => rfl
  | call c next ih =>
    exact congrArg (Tree.call (g.cmd (f.cmd c))) (funext fun r'' => ih (f.reply c (g.reply (f.cmd c) r'')))

theorem mapTree_bind {I J : Interface} {A B : Type}
    (m : Morphism I J) (t : Tree I A) (k : A → Tree I B) :
    mapTree m (t.bind k) = (mapTree m t).bind (fun a => mapTree m (k a)) := by
  induction t with
  | ret => rfl
  | call c next ih =>
    exact congrArg (Tree.call (m.cmd c)) (funext fun r' => ih (m.reply c r'))

-- Pull a test back along an interface morphism.
def pullTest {I J : Interface} {A : Type} (m : Morphism I J) (Q : Test I A) : Test J A :=
  fun w a => Q (m.world w) a

-- Guaranteed (must) properties transport forward along any interface morphism.
theorem must_map {I J : Interface} {A : Type} (m : Morphism I J)
    (t : Tree I A) (Q : Test I A) (w : J.World) :
    t.must Q (m.world w) → (mapTree m t).must (pullTest m Q) w := by
  induction t generalizing w with
  | ret a => exact fun h => h
  | call c next ih =>
    rintro ⟨enabled, all⟩
    refine ⟨m.forward c w enabled, fun r' v' stepJ => ?_⟩
    exact ih (m.reply c r') v' (all (m.reply c r') (m.world v') (m.backward c w r' v' stepJ))

-- Possible (may) witnesses reflect backward along any interface morphism.
theorem may_reflect {I J : Interface} {A : Type} (m : Morphism I J)
    (t : Tree I A) (Q : Test I A) (w : J.World) :
    (mapTree m t).may (pullTest m Q) w → t.may Q (m.world w) := by
  induction t generalizing w with
  | ret a => exact fun h => h
  | call c next ih =>
    rintro ⟨r', v', stepJ, ok⟩
    exact ⟨m.reply c r', m.world v', m.backward c w r' v' stepJ, ih (m.reply c r') v' ok⟩

-- Lift a verified question morphism from source interface I to target interface J.
def pullQuestion {I J : Interface} (m : Morphism I J) (X : Question I) : Question J where
  Answer := X.Answer
  accepts := pullTest m X.accepts

theorem valid_transport {I J : Interface} (m : Morphism I J)
    {X Y : Question I} (f : X.Answer → Tree I Y.Answer) :
    Valid (guaranteed I) X Y f →
    Valid (guaranteed J) (pullQuestion m X) (pullQuestion m Y) (fun a => mapTree m (f a)) := by
  intro ok w a h
  exact must_map m (f a) Y.accepts w (ok (m.world w) a h)

end Morphism

-- Capability attenuation: restrict an interface J to commands satisfying P.
-- Models stdlib -> safeStdlib -> planningScope -> replayScope and gated eval.
def restrict (J : Interface) (P : J.Cmd → Prop) : Interface where
  World := J.World
  Cmd := { c : J.Cmd // P c }
  Reply := fun c => J.Reply c.1
  step := fun c w r v => J.step c.1 w r v

def subMorphism (J : Interface) (P : J.Cmd → Prop) : Morphism (restrict J P) J where
  world := fun w => w
  cmd := fun c => c.1
  reply := fun _ r => r
  forward := fun _ _ h => h
  backward := fun _ _ _ _ h => h

-- On a restricted capability tier, both may and must agree identically with the host.
theorem sub_may_iff (J : Interface) (P : J.Cmd → Prop) {A : Type}
    (t : Tree (restrict J P) A) (Q : Test J A) (w : J.World) :
    (Morphism.mapTree (subMorphism J P) t).may Q w ↔ t.may Q w := by
  induction t generalizing w with
  | ret => exact Iff.rfl
  | call c next ih =>
    constructor
    · rintro ⟨r, v, step, ok⟩
      exact ⟨r, v, step, (ih r v).mp ok⟩
    · rintro ⟨r, v, step, ok⟩
      exact ⟨r, v, step, (ih r v).mpr ok⟩

theorem sub_must_iff (J : Interface) (P : J.Cmd → Prop) {A : Type}
    (t : Tree (restrict J P) A) (Q : Test J A) (w : J.World) :
    (Morphism.mapTree (subMorphism J P) t).must Q w ↔ t.must Q w := by
  induction t generalizing w with
  | ret => exact Iff.rfl
  | call c next ih =>
    constructor
    · rintro ⟨en, all⟩
      exact ⟨en, fun r v step => (ih r v).mp (all r v step)⟩
    · rintro ⟨en, all⟩
      exact ⟨en, fun r v step => (ih r v).mpr (all r v step)⟩

-- Any command invoked by a translated restricted tree satisfies the permission guard P.
def usesCmd {J : Interface} {A : Type} (c : J.Cmd) : Tree J A → Prop
  | .ret _ => False
  | .call d next => d = c ∨ ∃ r, usesCmd c (next r)

theorem restrict_blocks_forbidden (J : Interface) (P : J.Cmd → Prop) {A : Type}
    (t : Tree (restrict J P) A) (c : J.Cmd) (forbid : ¬P c) :
    ¬usesCmd c (Morphism.mapTree (subMorphism J P) t) := by
  induction t with
  | ret => intro h; exact h
  | call d next ih =>
    rintro (eq | ⟨r, hit⟩)
    · exact forbid (eq ▸ d.2)
    · exact ih r hit

-- Nested capability tiers compose transitively (e.g. replayScope -> planningScope -> safeStdlib -> stdlib).
def narrow (J : Interface) {P Q : J.Cmd → Prop} (sub : ∀ c, P c → Q c) :
    Morphism (restrict J P) (restrict J Q) where
  world := fun w => w
  cmd := fun c => ⟨c.1, sub c.1 c.2⟩
  reply := fun _ r => r
  forward := fun _ _ h => h
  backward := fun _ _ _ _ h => h

theorem narrow_commutes (J : Interface) {P Q : J.Cmd → Prop} (sub : ∀ c, P c → Q c) :
    Morphism.comp (narrow J sub) (subMorphism J Q) = subMorphism J P := rfl

namespace Controls

inductive HostCmd where
  | pureRead
  | dynamicEval
  | hostIO
  deriving DecidableEq

def hostInterface : Interface where
  World := Bool
  Cmd := HostCmd
  Reply := fun _ => Bool
  step := fun _ w r v => r = w ∧ v = w

-- Safe proof/rule scope excludes both dynamicEval and hostIO.
def ruleSafe : HostCmd → Prop
  | .pureRead => True
  | .dynamicEval => False
  | .hostIO => False

-- Capability gating makes invoking dynamicEval impossible in ruleSafe trees.
theorem eval_gated (t : Tree (restrict hostInterface ruleSafe) Bool) :
    ¬usesCmd HostCmd.dynamicEval (Morphism.mapTree (subMorphism hostInterface ruleSafe) t) :=
  restrict_blocks_forbidden hostInterface ruleSafe t HostCmd.dynamicEval (fun h => h)

-- Negative control: weakening the guard to admit dynamicEval immediately admits an eval call.
def weakSafe : HostCmd → Prop
  | .pureRead => True
  | .dynamicEval => True
  | .hostIO => False

def leakedEval : Tree (restrict hostInterface weakSafe) Bool :=
  .call ⟨.dynamicEval, trivial⟩ (fun b => .ret b)

theorem weakenedGuard :
    usesCmd HostCmd.dynamicEval (Morphism.mapTree (subMorphism hostInterface weakSafe) leakedEval) :=
  Or.inl rfl

end Controls

#print axioms Morphism.interfaces
#print axioms Morphism.mapTree_id
#print axioms Morphism.mapTree_comp
#print axioms Morphism.must_map
#print axioms Morphism.may_reflect
#print axioms Morphism.valid_transport
#print axioms sub_may_iff
#print axioms sub_must_iff
#print axioms restrict_blocks_forbidden
#print axioms narrow_commutes
#print axioms Controls.eval_gated
#print axioms Controls.weakenedGuard

end Lion.KernelV2
