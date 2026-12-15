import Examples
import Outcomes

/- UNIFY.F. History is a parameter of the specification. It is neither an
   extra reply nor an extra command. This section works for all interfaces. -/
namespace Lion.History

variable {I : Interface} {H A : Type}

def extend (I : Interface) (H : Type) : Interface where
  World := H × I.World
  Cmd := I.Cmd
  Reply := I.Reply
  step c w r v := v.1 = w.1 ∧ I.step c w.2 r v.2

def erase : Tree (extend I H) A → Tree I A
  | .ret a => .ret a
  | .call c k => .call c (fun r => erase (k r))

def carry : Tree I A → Tree (extend I H) A
  | .ret a => .ret a
  | .call c k => .call c (fun r => carry (k r))

theorem erase_carry (t : Tree I A) : erase (carry (H:=H) t) = t := by
  induction t with
  | ret => rfl
  | call c k ih => exact congrArg (Tree.call c) (funext ih)

theorem carry_erase (t : Tree (extend I H) A) : carry (erase t) = t := by
  induction t with
  | ret => rfl
  | call c k ih => exact congrArg (Tree.call c) (funext ih)

-- A fixed historical value specializes the postcondition only. The erased
-- program is the same for every h, even if h matters to correctness.
theorem fixed (t : Tree (extend I H) A) (Q : Test (extend I H) A) (h : H) (w : I.World) :
    (t.may Q (h,w) ↔ (erase t).may (fun v a => Q (h,v) a) w) ∧
    (t.must Q (h,w) ↔ (erase t).must (fun v a => Q (h,v) a) w) := by
  induction t generalizing w with
  | ret => exact ⟨Iff.rfl,Iff.rfl⟩
  | call c k ih =>
    constructor
    · constructor
      · rintro ⟨r,⟨u,v⟩,⟨same,step⟩,ok⟩
        change u = h at same
        subst u
        exact ⟨r,v,step,(ih r v).1.mp ok⟩
      · rintro ⟨r,v,step,ok⟩
        exact ⟨r,(h,v),⟨rfl,step⟩,(ih r v).1.mpr ok⟩
    · constructor
      · rintro ⟨⟨r,⟨_,v⟩,_,step⟩,all⟩
        exact ⟨⟨r,v,step⟩, fun s x move => (ih s x).2.mp (all s (h,x) ⟨rfl,move⟩)⟩
      · rintro ⟨⟨r,v,step⟩,all⟩
        refine ⟨⟨r,(h,v),rfl,step⟩, ?_⟩
        rintro s ⟨u,x⟩ ⟨same,move⟩
        change u = h at same
        subst u
        exact (ih s x).2.mpr (all s x move)

-- Even a program using later observations cannot distinguish two histories
-- that have merged into the same public input and same current world.
theorem no_recovery (t : Tree (extend I H) H) (w : I.World) (h k : H) (diff : h ≠ k) :
    ¬ (t.must (fun p a => p.1 = a) (h,w) ∧ t.must (fun p a => p.1 = a) (k,w)) := by
  rintro ⟨first,second⟩
  have left := (fixed t (fun p a => p.1 = a) h w).2.mp first
  have right := (fixed t (fun p a => p.1 = a) k w).2.mp second
  obtain ⟨e,hit⟩ := Outcome.serial (erase t) w
  have hl := (Outcome.must_iff _ _ _).mp left e hit
  have hr := (Outcome.must_iff _ _ _).mp right e hit
  cases e with
  | none => exact hl
  | some va => exact diff (Eq.trans hl (Eq.symm hr))

-- Both arrows live in one category. The reference names the initial bit.
abbrev bit := extend (Example.memory true) Bool
abbrev mode := guaranteed bit
abbrev verified := questions mode
def start : Question bit := ⟨Unit,fun p _ => p.1 = p.2⟩
def observed : Question bit := ⟨Bool,fun p a => p.1 = a⟩
def finished : Question bit := ⟨Bool,fun p a => p.2 = false ∧ p.1 = a⟩

def inspect : verified.Hom start observed :=
  ⟨fun _ => .call none Tree.ret, by
    rintro ⟨h,w⟩ _ same
    refine ⟨⟨w,(h,w),rfl,rfl,rfl,rfl⟩, ?_⟩
    rintro r ⟨u,v⟩ ⟨frozen,_,reports,_⟩
    exact Eq.trans frozen (Eq.trans same (Eq.symm reports))⟩

def clear : verified.Hom observed finished :=
  ⟨fun a => .call (some false) (fun _ => .ret a), by
    rintro ⟨h,w⟩ a old
    refine ⟨⟨false,(h,false),rfl,rfl,rfl⟩, ?_⟩
    rintro r ⟨u,v⟩ ⟨frozen,_,writes⟩
    exact ⟨writes,Eq.trans frozen old⟩⟩

def remember : verified.Hom start finished := verified.seq inspect clear

theorem composed : Valid mode start finished
    (fun _ => .call none (fun r => .call (some false) (fun _ => .ret r))) :=
  remember.property

-- After the first overwrite the acknowledgement is always false, and the
-- bit is always false. Subsequent reads are still allowed.
theorem after_impossible (k : Bool → Tree bit Bool) :
    ¬ Valid mode start observed (fun _ => .call (some false) k) := by
  intro works
  have both (b : Bool) := (works (b,b) () rfl).2 false (b,false) ⟨rfl,rfl,rfl⟩
  exact no_recovery (k false) false false true (by decide) ⟨both false,both true⟩

#print axioms erase_carry
#print axioms carry_erase
#print axioms fixed
#print axioms no_recovery
#print axioms composed
#print axioms after_impossible

end Lion.History
