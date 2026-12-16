import Std

/- GF.DUAL. The unit fixes Boolean answers. The observation contract fixes
   which calls must be made. An item may carry its occurrence index. -/
namespace Lion.Dual

def join (u x y : Bool) := if x == u then y else x

structure Laws (u : Bool) (f : Bool → Bool → Bool) : Prop where
  left : ∀ b, f u b = b
  right : ∀ b, f b u = b
  idem : ∀ b, f b b = b

theorem existsLaw (u : Bool) : Laws u (join u) := by
  constructor <;> intro b <;> cases u <;> cases b <;> rfl

theorem unique (u : Bool) {f : Bool → Bool → Bool} (h : Laws u f) (x y : Bool) :
    f x y = join u x y := by
  cases u <;> cases x <;> cases y <;>
    first | exact h.left _ | exact h.right _ | exact h.idem _

theorem decisive (u : Bool) {f : Bool → Bool → Bool} (h : Laws u f) (x y : Bool) :
    (f x y = x ∧ f x (!y) = x) ↔ x = !u := by
  rw [unique u h, unique u h]
  cases u <;> cases x <;> cases y <;> decide

variable {A S E : Type}

def first (u : Bool) : List (A × Bool) → Option A
  | [] => none
  | (a,b) :: xs => if b == u then first u xs else some a

def truth (u : Bool) : Option A → Bool
  | none => u
  | some _ => !u

theorem total (u : Bool) {f : Bool → Bool → Bool} (h : Laws u f)
    (xs : List (A × Bool)) :
    (xs.map Prod.snd).foldr f u = truth u (first u xs) := by
  induction xs with
  | nil => rfl
  | cons x xs ih =>
    rcases x with ⟨a,b⟩
    rw [List.map_cons, List.foldr_cons, ih, unique u h]
    cases u <;> cases b <;> rfl

-- Any length of neutral prefix is immaterial to selection. All later
-- occurrences, even other witnesses with different identities, lose.
theorem earliest (u : Bool) (pre : List A) (a : A) (rest : List (A × Bool)) :
    first u (pre.map (fun x => (x,u)) ++ (a,!u) :: rest) = some a := by
  induction pre with
  | nil => cases u <;> rfl
  | cons _ _ ih => cases u <;> exact ih

theorem fallback (u : Bool) (xs : List A) (other : A) :
    (first u (xs.map (fun x => (x,u)))).getD other = other := by
  induction xs with
  | nil => rfl
  | cons _ _ ih => cases u <;> exact ih

inductive Mode where | short | full

-- These are deterministic handlers, with no purity restriction on the
-- state changes. Both failed and successful calls appear in the log.
abbrev Handler (S A E : Type) := S → A → Except E Bool × S
abbrev Log (A E : Type) := List (A × Except E Bool)
structure Run (S A E : Type) where
  state : S
  log : Log A E
  answer : Except E (Option A)

-- Reference semantics. First collect the mandatory observations, then
-- select on a successful log. An error takes priority even over a witness.
def inspect (h : Handler S A E) (stop : Bool → Bool) :
    List A → S → S × Log A E
  | [], s => (s, [])
  | a :: xs, s =>
    match h s a with
    | (.error e, t) => (t, [(a, .error e)])
    | (.ok b, t) =>
      if stop b then (t, [(a, .ok b)])
      else
        let (z, rest) := inspect h stop xs t
        (z, (a, .ok b) :: rest)

def readLog (u : Bool) : Log A E → Except E (Option A)
  | [] => .ok none
  | (_, .error e) :: _ => .error e
  | (a, .ok b) :: rest =>
    match readLog u rest with
    | .error e => .error e
    | .ok later => .ok (if b == u then later else some a)

def policy (m : Mode) (u : Bool) : Bool → Bool :=
  match m with
  | .short => fun b => b == !u
  | .full => fun _ => false

def reference (h : Handler S A E) (m : Mode) (u : Bool) (xs : List A) (s : S) :
    Run S A E :=
  let (t, log) := inspect h (policy m u) xs s
  ⟨t, log, readLog u log⟩

-- Fused evaluator. Propagate errors and preserve the first decisive
-- occurrence even when the contract requires later calls.
def scan (h : Handler S A E) (m : Mode) (u : Bool) :
    List A → S → Run S A E
  | [], s => ⟨s, [], .ok none⟩
  | a :: xs, s =>
    match h s a with
    | (.error e, t) => ⟨t, [(a, .error e)], .error e⟩
    | (.ok b, t) =>
      let hit := b != u
      if hit && (match m with | .short => true | .full => false) then
        ⟨t, [(a, .ok b)], .ok (some a)⟩
      else
        let tail := scan h m u xs t
        ⟨tail.state, (a, .ok b) :: tail.log,
          match tail.answer with
          | .error e => .error e
          | .ok later => .ok (if hit then some a else later)⟩

theorem preserves (h : Handler S A E) (m : Mode) (u : Bool)
    (xs : List A) (s : S) : scan h m u xs s = reference h m u xs s := by
  induction xs generalizing s with
  | nil => rfl
  | cons a xs ih =>
    unfold reference
    dsimp only [scan, inspect]
    cases r : h s a with
    | mk reply t =>
      cases reply with
      | error e => rfl
      | ok b =>
        dsimp only
        rw [ih t]
        unfold reference
        cases q : inspect h (policy m u) xs t with
        | mk z rest =>
          cases m <;> cases u <;> cases b <;> rfl

-- If all callbacks give their prescribed answer in any state, the
-- effects on the state may still vary. Only the selected item agrees.
theorem selected (p : A → Bool) (h : Handler S A E)
    (gives : ∀ s a, (h s a).1 = .ok (p a))
    (m : Mode) (u : Bool) (xs : List A) (s : S) :
    (scan h m u xs s).answer = .ok (first u (xs.map fun a => (a, p a))) := by
  induction xs generalizing s with
  | nil => rfl
  | cons a xs ih =>
    dsimp only [scan, List.map_cons, first]
    have answer := gives s a
    cases r : h s a with
    | mk reply t =>
      rw [r] at answer
      change reply = _ at answer
      subst reply
      dsimp only
      rw [ih t]
      cases e : p a <;> cases m <;> cases u <;> rfl

namespace Controls

-- Dropping idempotence admits parity instead of disjunction.
theorem withoutIdem :
    (∀ b : Bool, (false ^^ b) = b ∧ (b ^^ false) = b) ∧
    (true ^^ true) ≠ join false true true := by decide

theorem withoutUnit :
    (∀ b : Bool, join true b b = b) ∧ join true true false ≠ join false true false :=
  by decide

def probe (s a : Nat) : Except Nat Bool × Nat :=
  (if a = 7 then .error 73 else .ok true, s + 1)

theorem failedSuffix :
    scan probe .short false [4,7,9] 0 =
      ⟨1, [(4,.ok true)], .ok (some 4)⟩ ∧
    scan probe .full false [4,7,9] 0 =
      ⟨2, [(4,.ok true), (7,.error 73)], .error 73⟩ :=
  ⟨rfl, rfl⟩

theorem successfulSuffix :
    scan probe .short false [4,5] 0 = ⟨1, [(4,.ok true)], .ok (some 4)⟩ ∧
    scan probe .full false [4,5] 0 =
      ⟨2, [(4,.ok true), (5,.ok true)], .ok (some 4)⟩ :=
  ⟨rfl, rfl⟩

end Controls

#print axioms existsLaw
#print axioms unique
#print axioms decisive
#print axioms total
#print axioms earliest
#print axioms fallback
#print axioms preserves
#print axioms selected
#print axioms Controls.withoutIdem
#print axioms Controls.withoutUnit
#print axioms Controls.failedSuffix
#print axioms Controls.successfulSuffix

end Lion.Dual
