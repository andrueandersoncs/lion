import Std

/- GF.FLOW. Ordered finite row groups. A successful producer returns
   a stable list. Production and consumption share arbitrary state.
   For IE, generation has already succeeded before this loop starts. -/
namespace Lion.Flow

variable {G A S E : Type}

structure Batch (A : Type) where
  full : List (List A)
  rest : List A

-- The pure partition at one group boundary, starting with pending rows.
def pack (k : Nat) (buf : List A) : List A → Batch A
  | [] => ⟨[], buf⟩
  | a :: xs =>
    let b := buf ++ [a]
    if k ≤ b.length then
      let t := pack k [] xs
      ⟨b :: t.full, t.rest⟩
    else pack k b xs

def Valid (k : Nat) (rows : List A) (p : Batch A) : Prop :=
  p.full.flatten ++ p.rest = rows ∧
  (∀ b ∈ p.full, b.length = k) ∧ p.rest.length < k

-- Constructive versions avoid importing propositional extensionality.
private theorem appNil (xs : List A) : xs ++ [] = xs := by
  induction xs with
  | nil => rfl
  | cons a _ ih => exact congrArg (List.cons a) ih

private theorem appAssoc (xs ys zs : List A) :
    (xs ++ ys) ++ zs = xs ++ (ys ++ zs) := by
  induction xs with
  | nil => rfl
  | cons a _ ih => exact congrArg (List.cons a) ih

private theorem appLength (xs ys : List A) :
    (xs ++ ys).length = xs.length + ys.length := by
  induction xs with
  | nil => exact (Nat.zero_add _).symm
  | cons a xs ih =>
    rw [List.cons_append, List.length_cons, ih, List.length_cons, Nat.succ_add]

theorem partition (k : Nat) (pos : 0 < k) (buf xs : List A) (space : buf.length < k) :
    Valid k (buf ++ xs) (pack k buf xs) := by
  induction xs generalizing buf with
  | nil =>
    rw [appNil]
    exact ⟨rfl, fun _ h => (by cases h), space⟩
  | cons a xs ih =>
    dsimp only [pack]
    by_cases fills : k ≤ (buf ++ [a]).length
    · rw [if_pos fills]
      obtain ⟨order, sizes, short⟩ := ih [] pos
      refine ⟨?_, ?_, short⟩
      · dsimp only [List.flatten_cons]
        rw [appAssoc, order, appAssoc]
        rfl
      · intro b mem
        cases mem with
        | head =>
          apply Nat.le_antisymm _ fills
          rw [appLength]
          exact space
        | tail _ h => exact sizes b h
    · rw [if_neg fills]
      have h := ih (buf ++ [a]) (Nat.lt_of_not_le fills)
      rw [appAssoc] at h
      exact h

-- The length and order conditions determine the entire partition.
theorem unique (k : Nat) (rows : List A) (p q : Batch A)
    (hp : Valid k rows p) (hq : Valid k rows q) : p = q := by
  rcases p with ⟨ps,r⟩
  rcases q with ⟨qs,s⟩
  induction ps generalizing qs rows with
  | nil =>
    rcases hp with ⟨rfl,_,hr⟩
    rcases hq with ⟨eq,sizes,hs⟩
    cases qs with
    | nil => exact congrArg (Batch.mk []) eq.symm
    | cons b bs =>
      change (b ++ bs.flatten) ++ s = r at eq
      have h := congrArg List.length eq
      rw [appLength, appLength, sizes b (.head _)] at h
      exact False.elim (Nat.not_le_of_lt hr (h ▸ Nat.le_trans
        (Nat.le_add_right k bs.flatten.length) (Nat.le_add_right _ s.length)))
  | cons b bs ih =>
    rcases hp with ⟨rfl,sizes,hr⟩
    rcases hq with ⟨eq,other,hs⟩
    have len := sizes b (.head _)
    cases qs with
    | nil =>
      change s = (b ++ bs.flatten) ++ r at eq
      have h := congrArg List.length eq.symm
      rw [appLength, appLength, len] at h
      exact False.elim (Nat.not_le_of_lt hs (h ▸ Nat.le_trans
        (Nat.le_add_right k bs.flatten.length) (Nat.le_add_right _ r.length)))
    | cons c cs =>
      change (c ++ cs.flatten) ++ s = (b ++ bs.flatten) ++ r at eq
      rw [appAssoc, appAssoc] at eq
      have same := other c (.head _)
      have front := congrArg (List.take k) eq
      rw [← same, List.take_left, same, ← len, List.take_left] at front
      subst c
      have back := List.append_cancel_left eq
      have tails := ih (bs.flatten ++ r)
        ⟨rfl,fun x m => sizes x (.tail _ m),hr⟩ cs
        ⟨back,fun x m => other x (.tail _ m),hs⟩
      cases tails
      rfl

abbrev Source (G A S E : Type) := G → S → Except E (List A) × S
abbrev Sink (A S E : Type) := List A → S → Except E Unit × S

-- Every attempted call, its post-state, and the original failure are
-- visible. A failed send ends the trace without invoking its continuation.
inductive Trace (G A S E : Type) where
  | done (s : S) (status : Except E Unit)
  | group (g : G) (s : S) (next : Trace G A S E)
  | send (rows : List A) (s : S) (next : Trace G A S E)

abbrev Next (G A S E : Type) := List A → S → Trace G A S E

def offer (sink : Sink A S E) (rows : List A) (s : S) (next : S → Trace G A S E) : Trace G A S E :=
  match sink rows s with
  | (.error e,t) => .send rows t (.done t (.error e))
  | (.ok _,t) => .send rows t (next t)

-- Streaming loop. A send is completed before the next row is visited.
def push (k : Nat) (sink : Sink A S E) (next : Next G A S E) (buf : List A) :
    List A → S → Trace G A S E
  | [], s => next buf s
  | a :: xs, s =>
    let b := buf ++ [a]
    if k ≤ b.length then offer sink b s (push k sink next [] xs)
    else push k sink next b xs s

-- Specification. Deliver exactly the full blocks of one group, then
-- continue to the next group with its strict remainder.
def deliver (sink : Sink A S E) (next : Next G A S E) (rest : List A) :
    List (List A) → S → Trace G A S E
  | [], s => next rest s
  | b :: bs, s => offer sink b s (deliver sink next rest bs)

def blocks (k : Nat) (sink : Sink A S E) (next : Next G A S E) (buf xs : List A) :=
  let p := pack k buf xs
  deliver sink next p.rest p.full

theorem rows (k : Nat) (sink : Sink A S E) (next later : Next G A S E)
    (agree : ∀ b s, next b s = later b s) (buf xs : List A) (s : S) :
    push k sink next buf xs s = blocks k sink later buf xs s := by
  induction xs generalizing buf s with
  | nil => exact agree buf s
  | cons a xs ih =>
    dsimp only [push, blocks, pack]
    by_cases fills : k ≤ (buf ++ [a]).length
    · rw [if_pos fills, if_pos fills]
      dsimp only [deliver, offer]
      cases h : sink (buf ++ [a]) s with
      | mk reply t =>
        cases reply with
        | error e => rfl
        | ok _ => exact congrArg (Trace.send (buf ++ [a]) t) (ih [] t)
    · rw [if_neg fills, if_neg fills]
      exact ih _ s

abbrev Route (G A S E : Type) := Next G A S E → List A → List A → S → Trace G A S E

def drive (src : Source G A S E) (sink : Sink A S E) (route : Route G A S E) :
    List G → List A → S → Trace G A S E
  | [], buf, s => offer sink buf s (fun t => .done t (.ok ()))
  | g :: gs, buf, s =>
    match src g s with
    | (.error e,t) => .group g t (.done t (.error e))
    | (.ok xs,t) => .group g t (route (drive src sink route gs) buf xs t)

theorem flow (k : Nat) (src : Source G A S E) (sink : Sink A S E)
    (groups : List G) (buf : List A) (s : S) :
    drive src sink (push k sink) groups buf s =
    drive src sink (blocks k sink) groups buf s := by
  induction groups generalizing buf s with
  | nil => rfl
  | cons g gs ih =>
    dsimp only [drive]
    cases h : src g s with
    | mk reply t =>
      cases reply with
      | error e => rfl
      | ok xs => exact congrArg (Trace.group g t) (rows k sink _ _ ih buf xs t)

theorem lastSend (k : Nat) (src : Source G A S E) (sink : Sink A S E)
    (buf : List A) (s : S) :
    drive src sink (push k sink) [] buf s =
      Trace.send buf (sink buf s).2 (.done (sink buf s).2 (sink buf s).1) := by
  dsimp only [drive, offer]
  cases h : sink buf s with
  | mk reply t => cases reply <;> rfl

theorem producerFails (k : Nat) (src : Source G A S E) (sink : Sink A S E)
    (g : G) (gs : List G) (buf : List A) (s t : S) (e : E)
    (bad : src g s = (.error e,t)) :
    drive src sink (push k sink) (g :: gs) buf s = .group g t (.done t (.error e)) := by
  dsimp only [drive]
  rw [bad]

theorem consumerFails (sink : Sink A S E) (b : List A) (s t : S) (e : E)
    (next : S → Trace G A S E) (bad : sink b s = (.error e,t)) :
    offer sink b s next = .send b t (.done t (.error e)) := by
  unfold offer
  rw [bad]

-- A group with no error contributes its rows exactly once. After all
-- its full blocks the continuation receives its unique pending suffix.
theorem success (k : Nat) (pos : 0 < k) (src : Source G A S E) (sink : Sink A S E)
    (g : G) (gs : List G) (buf xs : List A) (space : buf.length < k)
    (s t : S) (made : src g s = (.ok xs,t))
    (p : Batch A) (valid : Valid k (buf ++ xs) p) :
    drive src sink (push k sink) (g :: gs) buf s =
      Trace.group g t (deliver sink (drive src sink (push k sink) gs) p.rest p.full t) := by
  rw [← unique k _ _ p (partition k pos buf xs space) valid]
  dsimp only [drive]
  rw [made]
  exact congrArg (Trace.group g t) (rows k sink _ _ (fun _ _ => rfl) buf xs t)

namespace Controls

def src : Source Nat Nat Nat Nat :=
  fun g s => (if g == 9 then .error 17 else .ok [g,g+1], s+1)

def pass : Sink Nat Nat Nat := fun _ s => (.ok (), s+1)
def fail : Sink Nat Nat Nat := fun _ s => (.error 23, s+1)

theorem exactMultiple :
    drive src pass (push 2 pass) [1] [] 0 =
      .group 1 1 (.send [1,2] 2 (.send [] 3 (.done 3 (.ok ())))) := rfl

theorem laterFailure :
    drive src pass (push 3 pass) [1,3,9] [] 0 =
      .group 1 1 (.group 3 2 (.send [1,2,3] 3 (.group 9 4 (.done 4 (.error 17))))) := rfl

theorem firstFailure :
    drive src fail (push 1 fail) [1,9] [] 0 =
      .group 1 1 (.send [1] 2 (.done 2 (.error 23))) := rfl

theorem zeroImpossible (p : Batch Nat) : ¬ Valid 0 [] p :=
  fun h => Nat.not_lt_zero _ h.2.2

end Controls

#print axioms partition
#print axioms unique
#print axioms rows
#print axioms flow
#print axioms lastSend
#print axioms producerFails
#print axioms consumerFails
#print axioms success
#print axioms Controls.exactMultiple
#print axioms Controls.laterFailure
#print axioms Controls.firstFailure
#print axioms Controls.zeroImpossible

end Lion.Flow
