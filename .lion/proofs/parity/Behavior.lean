import Std

/- GF.EXACT. Keep the generation check and the semantic implication separate.
   Equality here includes module names, order and all bytes. The external
   validator must establish it for the complete artifact consumed by the
   context. This file does not model the JS engine or authenticate files. -/
namespace Lion.Parity

abbrev Modules := List (String × ByteArray)

-- Context can contain any client, Lion program, mutable initial environment,
-- clock, scheduler and external inputs. An observation can itself be a set
-- of executions. The same interpretation and context are used on both sides.
theorem exactGeneration {Source Context Observation : Type}
    (emit : Source → Modules) (src : Source) (baseline : Modules)
    (verified : emit src = baseline) (meaning : Modules → Context → Observation) :
    ∀ c, meaning (emit src) c = meaning baseline c := by
  intro c
  rw [verified]

-- What would be required for DIFFERENT artifacts. The client, evaluator and
-- host can be closed into one machine. Two internal state types may differ.
-- Include every visible part of state (including effects at failure) in View.
structure Interface where
  View : Type
  Call : Type
  Reply : Type
  Value : Type
  Error : Type

inductive Event (I : Interface) where
  | tick
  | host (call : I.Call) (reply : I.Reply)

inductive Result (I : Interface) where
  | ok (value : I.Value)
  | failed (error : I.Error)
  | blocked

abbrev Mark (I : Interface) := I.View × Event I

inductive Behavior (I : Interface) where
  | finite (trace : List (Mark I)) (last : I.View) (outcome : Result I)
  | infinite (trace : Nat → Mark I)

-- A state can offer several stops and steps simultaneously. A stuck command
-- must include a blocked stop. Silent divergence generates infinitely many
-- ticks, so the following is strong bisimulation, without a fairness filter.
structure Machine (I : Interface) (S : Type) where
  view : S → I.View
  stop : S → Result I → Prop
  step : S → Event I → S → Prop
  progress : ∀ s, (∃ r, stop s r) ∨ ∃ a u, step s a u

variable {I : Interface} {S T : Type}

def path (M : Machine I S) : S → List (Mark I) → S → Prop
  | s, [], u => u = s
  | s, x :: xs, u => x.1 = M.view s ∧ ∃ v, M.step s x.2 v ∧ path M v xs u

def prefixAt (M : Machine I S) (s : S) (xs : List (Mark I)) (v : I.View) :=
  ∃ u, path M s xs u ∧ M.view u = v

def runs (M : Machine I S) (s : S) : Behavior I → Prop
  | .finite xs v r => ∃ u, path M s xs u ∧ M.view u = v ∧ M.stop u r
  | .infinite xs => ∃ p : Nat → S, p 0 = s ∧
      ∀ n, (xs n).1 = M.view (p n) ∧ M.step (p n) (xs n).2 (p (n+1))

-- Nonvacuity. If no finite stop is reachable, choose successive transitions
-- inside the states from which a finite stop is still impossible.
theorem serial (M : Machine I S) (s : S) : ∃ b, runs M s b := by
  let live (x : S) := ¬∃ xs u r, path M x xs u ∧ M.stop u r
  by_cases h : ∃ xs u r, path M s xs u ∧ M.stop u r
  · obtain ⟨xs,u,r,hit,last⟩ := h
    exact ⟨.finite xs (M.view u) r, u, hit, rfl, last⟩
  · have move (x : {z // live z}) :
        ∃ y : Event I × {z // live z}, M.step x.val y.1 y.2.val := by
      rcases M.progress x.val with ⟨r,stop⟩ | ⟨a,t,step⟩
      · exact False.elim (x.property ⟨[],x.val,r,rfl,stop⟩)
      · have next : live t := by
          rintro ⟨xs,u,r,hit,last⟩
          exact x.property ⟨(M.view x.val,a)::xs,u,r,⟨rfl,t,step,hit⟩,last⟩
        exact ⟨(a,⟨t,next⟩),step⟩
    let p : Nat → {z // live z} :=
      Nat.rec ⟨s,h⟩ (fun _ x => (Classical.choose (move x)).2)
    exact ⟨.infinite (fun n => (M.view (p n).val,(Classical.choose (move (p n))).1)),
      fun n => (p n).val, rfl, fun n => ⟨rfl,Classical.choose_spec (move (p n))⟩⟩

structure Simulation (M : Machine I S) (N : Machine I T) (R : S → T → Prop) : Prop where
  same : ∀ {s t}, R s t → M.view s = N.view t
  halt : ∀ {s t r}, R s t → M.stop s r → N.stop t r
  next : ∀ {s t a u}, R s t → M.step s a u → ∃ v, N.step t a v ∧ R u v

structure Bisim (M : Machine I S) (N : Machine I T) (R : S → T → Prop) : Prop where
  forward : Simulation M N R
  backward : Simulation N M (fun t s => R s t)

variable {M : Machine I S} {N : Machine I T} {R : S → T → Prop} {s : S} {t : T}

theorem Simulation.path_lift (h : Simulation M N R) (related : R s t)
    {xs : List (Mark I)} {u : S} (hit : path M s xs u) :
    ∃ v, path N t xs v ∧ R u v := by
  induction xs generalizing s t with
  | nil =>
    change u = s at hit
    exact ⟨t,rfl,hit.symm ▸ related⟩
  | cons x xs ih =>
    obtain ⟨view,y,step,rest⟩ := hit
    obtain ⟨z,move,pair⟩ := h.next related step
    obtain ⟨v,tail,last⟩ := ih pair rest
    exact ⟨v,⟨view.trans (h.same related),z,move,tail⟩,last⟩

theorem Simulation.prefix_lift (h : Simulation M N R) (related : R s t)
    {xs : List (Mark I)} {v : I.View} :
    prefixAt M s xs v → prefixAt N t xs v := by
  rintro ⟨u,hit,view⟩
  obtain ⟨z,tail,last⟩ := h.path_lift related hit
  exact ⟨z,tail,(h.same last).symm.trans view⟩

-- In the infinite case we construct ONE coherent matching run, a stronger
-- requirement than being able to match each finite prefix separately.
theorem Simulation.run_lift (h : Simulation M N R) (related : R s t)
    (b : Behavior I) : runs M s b → runs N t b := by
  cases b with
  | finite xs v r =>
    rintro ⟨u,hit,view,stop⟩
    obtain ⟨z,tail,last⟩ := h.path_lift related hit
    exact ⟨z,tail,(h.same last).symm.trans view,h.halt last stop⟩
  | infinite xs =>
    rintro ⟨p,first,every⟩
    let At (n : Nat) := {z // R (p n) z}
    have move (n : Nat) (x : At n) : ∃ y : At (n+1), N.step x.val (xs n).2 y.val := by
      obtain ⟨y,step,pair⟩ := h.next x.property (every n).2
      exact ⟨⟨y,pair⟩,step⟩
    let q : (n : Nat) → At n :=
      Nat.rec (motive:=At) ⟨t,first.symm ▸ related⟩ (fun n x => Classical.choose (move n x))
    have zero : q 0 = ⟨t,first.symm ▸ related⟩ := rfl
    exact ⟨fun n => (q n).val,congrArg Subtype.val zero,fun n =>
      ⟨(every n).1.trans (h.same (q n).property), Classical.choose_spec (move n (q n))⟩⟩

def Equivalent (M : Machine I S) (s : S) (N : Machine I T) (t : T) :=
  (∀ xs v, prefixAt M s xs v ↔ prefixAt N t xs v) ∧
  (∀ b, runs M s b ↔ runs N t b)

theorem Bisim.preserve (h : Bisim M N R) (related : R s t) : Equivalent M s N t :=
  ⟨fun _ _ => ⟨h.forward.prefix_lift related,h.backward.prefix_lift related⟩,
    fun b => ⟨h.forward.run_lift related b,h.backward.run_lift related b⟩⟩

abbrev Test (I : Interface) := List (Mark I) → I.View → I.Value → Prop
def passes (Q : Test I) : Behavior I → Prop
  | .finite xs v (.ok a) => Q xs v a
  | _ => False

def may (M : Machine I S) (s : S) (Q : Test I) := ∃ b, runs M s b ∧ passes Q b
def must (M : Machine I S) (s : S) (Q : Test I) := ∀ b, runs M s b → passes Q b

theorem must_may (Q : Test I) (h : must M s Q) : may M s Q := by
  obtain ⟨b,hit⟩ := serial M s
  exact ⟨b,hit,h b hit⟩

theorem Equivalent.tests (eq : Equivalent M s N t) (Q : Test I) :
    (may M s Q ↔ may N t Q) ∧ (must M s Q ↔ must N t Q) := by
  simp only [may,must,eq.2,and_self,iff_self]

-- Close the client and evaluator together before applying the simulation.
-- A proof for one test client does not supply the premise for every client.
theorem contextual {C : Type} (m : C → Machine I S) (n : C → Machine I T)
    (start : C → S) (other : C → T)
    (link : ∀ c, ∃ rel, Bisim (m c) (n c) rel ∧ rel (start c) (other c)) :
    ∀ c, Equivalent (m c) (start c) (n c) (other c) := by
  intro c
  obtain ⟨_,h,pair⟩ := link c
  exact h.preserve pair

-- A nonidentical representation. Toggling a private bookkeeping bit on
-- every transition is immaterial if clients cannot inspect that bit.
def tagged (M : Machine I S) : Machine I (S × Bool) where
  view p := M.view p.1
  stop p := M.stop p.1
  step p a q := M.step p.1 a q.1 ∧ q.2 = !p.2
  progress p := by
    rcases M.progress p.1 with stop | ⟨a,u,step⟩
    · exact .inl stop
    · exact .inr ⟨a,(u,!p.2),step,rfl⟩

theorem private_bit (M : Machine I S) (s : S) (bit : Bool) :
    Equivalent M s (tagged M) (s,bit) := by
  have bisim : Bisim M (tagged M) (fun u p => u = p.1) := by
    constructor
    · constructor
      · exact fun eq => congrArg M.view eq
      · rintro _ p _ rfl stop
        exact stop
      · rintro _ p _ u rfl step
        exact ⟨(u,!p.2),⟨step,rfl⟩,rfl⟩
    · constructor
      · exact fun eq => congrArg M.view eq.symm
      · rintro p _ _ rfl stop
        exact stop
      · rintro p _ _ q rfl step
        exact ⟨q.1,step.1,rfl⟩
  exact bisim.preserve rfl

namespace Controls

abbrev test : Interface := ⟨Unit, Unit, Bool, Bool, Unit⟩

-- The larger system still permits the original return. It can also
-- return a different answer, fail, block or run forever.
def choices (extra : Bool) : Machine test Unit where
  view _ := ()
  stop _ r := r = .ok false ∨ extra = true
  step _ e _ := extra = true ∧ e = .tick
  progress _ := .inl ⟨.ok false,.inl rfl⟩

theorem directional :
    Simulation (choices false) (choices true) Eq ∧
    ¬ Bisim (choices false) (choices true) Eq ∧
    ¬ may (choices false) () (fun _ _ a => a = true) ∧
    may (choices true) () (fun _ _ a => a = true) ∧
    must (choices false) () (fun _ _ _ => True) ∧
    ¬ must (choices true) () (fun _ _ _ => True) := by
  have failure : runs (choices true) () (.finite [] () (.failed ())) :=
    ⟨(),rfl,rfl,.inr rfl⟩
  have only (b : Behavior test) (hit : runs (choices false) () b) :
      ∃ xs v, b = .finite xs v (.ok false) := by
    cases b with
    | finite xs v r =>
      obtain ⟨_,_,_,stop⟩ := hit
      exact ⟨xs,v,congrArg (Behavior.finite xs v) (stop.resolve_right (by decide))⟩
    | infinite xs =>
      obtain ⟨_,_,steps⟩ := hit
      exact Bool.noConfusion (show false = true from (steps 0).2.1)
  refine ⟨?_,?_,?_,?_,?_,?_⟩
  · exact ⟨fun _ => rfl,fun _ _ => .inr rfl,fun _ step =>
      Bool.noConfusion (show false = true from step.1)⟩
  · intro h
    obtain ⟨_,_,bad⟩ := only _ (h.backward.run_lift rfl _ failure)
    cases bad
  · rintro ⟨b,hit,pass⟩
    obtain ⟨_,_,rfl⟩ := only b hit
    exact Bool.noConfusion (show false = true from pass)
  · exact ⟨.finite [] () (.ok true),⟨(),rfl,rfl,.inr rfl⟩,rfl⟩
  · intro b hit
    obtain ⟨_,_,rfl⟩ := only b hit
    trivial
  · exact fun all => all (.finite [] () .blocked) ⟨(),rfl,rfl,.inr rfl⟩

-- A divergence witness can refute a guarantee independently of any
-- observed finite error or blockage.
theorem diverges : runs (choices true) () (.infinite (fun _ => ((),.tick))) ∧
    ¬ must (choices true) () (fun _ _ _ => True) := by
  have loop : runs (choices true) () (.infinite (fun _ => ((),.tick))) :=
    ⟨fun _ => (),rfl,fun _ => ⟨rfl,rfl,rfl⟩⟩
  exact ⟨loop,fun all => all _ loop⟩

end Controls

#print axioms exactGeneration
#print axioms serial
#print axioms Simulation.run_lift
#print axioms Bisim.preserve
#print axioms must_may
#print axioms Equivalent.tests
#print axioms contextual
#print axioms private_bit
#print axioms Controls.directional
#print axioms Controls.diverges

end Lion.Parity
