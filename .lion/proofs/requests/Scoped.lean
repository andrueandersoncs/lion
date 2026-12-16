import Std

/- GF.REQUEST. A computation is constructed at an origin o and forced at a
   destination d. An immediate value is available while constructing it.
   A pending request can return any finite ordered list, including no rows
   or repeated rows. W can include an immutable database, evidence and
   bindings. This model uses pure readers and lexical edits. It makes no
   termination, effect or correctness claim about a JavaScript host. -/
namespace Lion.Scoped

variable {W A B C : Type}

inductive Phase (W A : Type) where
  | now (a : A)
  | later (replies : W → List A)

abbrev Program (W A : Type) := W → Phase W A

def give (a : A) : Program W A := fun _ => .now a

def request (q : W → List A) : Program W A := fun _ => .later q

def force (p : Program W A) (o d : W) : List A :=
  match p o with
  | .now a => [a]
  | .later q => q d

def run (p : Program W A) (w : W) := force p w w

def bind (p : Program W A) (k : A → Program W B) : Program W B :=
  fun o => match p o with
  | .now a => k a o
  | .later q => .later fun d => (q d).flatMap fun a => run (k a) d

-- The edit applies to the destination only. Even a ready body is wrapped
-- as a question. An enclosing consumer resumes in the unedited world.
def under (edit : W → W) (p : Program W A) : Program W A :=
  fun o => .later fun d => force p o (edit d)

-- A conditional that waited reopens the guard itself at the destination.
-- A ready guard already chose which arm to construct at the origin.
def recheck (p : Program W A) : Program W A :=
  fun o => match p o with
  | .now a => .now a
  | .later _ => .later (run p)

def branch (p : Program W Bool) (yes no : Program W B) :=
  bind (recheck p) (fun b => if b then yes else no)

-- Elementary list facts keep the extensional results axiom-free. There
-- is no equality test on worlds, functions or even the ordered replies.
private theorem appendNil (xs : List A) : xs ++ [] = xs := by
  induction xs with
  | nil => rfl
  | cons a _ ih => exact congrArg (List.cons a) ih

private theorem appendAssoc (xs ys zs : List A) :
    (xs ++ ys) ++ zs = xs ++ (ys ++ zs) := by
  induction xs with
  | nil => rfl
  | cons a _ ih => exact congrArg (List.cons a) ih

private theorem distribute (xs ys : List A) (k : A → List B) :
    (xs ++ ys).flatMap k = xs.flatMap k ++ ys.flatMap k := by
  induction xs with
  | nil => rfl
  | cons a xs ih =>
    exact (congrArg (k a ++ ·) ih).trans (appendAssoc _ _ _).symm

private theorem singleton (xs : List A) : xs.flatMap (fun x => [x]) = xs := by
  induction xs with
  | nil => rfl
  | cons a _ ih => exact congrArg (List.cons a) ih

theorem left (a : A) (k : A → Program W B) (o : W) :
    bind (give a) k o = k a o := rfl

theorem right (p : Program W A) (o d : W) :
    force (bind p give) o d = force p o d := by
  unfold force bind
  cases p o with
  | now => rfl
  | later q => exact singleton (q d)

theorem sequence (p : Program W A) (k : A → Program W B) (w : W) :
    run (bind p k) w = (run p w).flatMap fun a => run (k a) w := by
  unfold run force bind
  cases p w with
  | now a => exact (appendNil (run (k a) w)).symm
  | later => rfl

theorem assoc (p : Program W A) (k : A → Program W B) (h : B → Program W C) (o d : W) :
    force (bind (bind p k) h) o d = force (bind p (fun a => bind (k a) h)) o d := by
  unfold force bind
  cases p o with
  | now => rfl
  | later q =>
    change ((q d).flatMap fun a => run (k a) d).flatMap (fun b => run (h b) d) =
      (q d).flatMap (fun a => run (bind (k a) h) d)
    induction q d with
    | nil => rfl
    | cons a xs ih =>
      let f := fun a => run (k a) d
      let g := fun b => run (h b) d
      let t := fun a => run (bind (k a) h) d
      change (f a ++ xs.flatMap f).flatMap g = run (bind (k a) h) d ++ xs.flatMap t
      rw [distribute, sequence, ih]

theorem ready (edit : W → W) (p : Program W A) (o : W) (a : A) (h : p o = .now a) :
    ∀ d, force (under edit p) o d = [a] := by
  intro d
  change force p o (edit d) = [a]
  unfold force
  rw [h]

theorem nest (f g : W → W) (p : Program W A) (o d : W) :
    force (under f (under g p)) o d = force (under (g ∘ f) p) o d := rfl

theorem restore (edit : W → W) (p : Program W A) (k : A → Program W B) (o d : W) :
    force (bind (under edit p) k) o d =
      (force p o (edit d)).flatMap fun a => run (k a) d := rfl

theorem resume (p : Program W A) (q : W → List A) (k : A → Program W B)
    (o d : W) (waiting : p o = .later q) :
    force (bind (recheck p) k) o d =
      (run p d).flatMap fun a => run (k a) d := by
  unfold force bind recheck
  rw [waiting]

-- Profile of one use. Each occurrence records both where the consumer
-- starts and where any pending result of that consumer will be forced.
def start (p : Program W A) (o d : W) : W :=
  match p o with
  | .now _ => o
  | .later _ => d

def profile (p : Program W A) (o d : W) : List (A × W × W) :=
  (force p o d).map fun a => (a, start p o d, d)

-- The unit and association laws also preserve when a later consumer
-- starts. Answer equality alone would not justify that conclusion.
theorem bindLaws (a : A) (p : Program W A) (k : A → Program W B)
    (h : B → Program W C) (o d : W) :
    profile (bind (give a) k) o d = profile (k a) o d ∧
    profile (bind p give) o d = profile p o d ∧
    profile (bind (bind p k) h) o d = profile (bind p (fun x => bind (k x) h)) o d := by
  have unitTime : start (bind p give) o d = start p o d := by
    unfold start bind
    cases p o <;> rfl
  have assocTime : start (bind (bind p k) h) o d =
      start (bind p (fun x => bind (k x) h)) o d := by
    unfold start bind
    cases p o <;> rfl
  refine ⟨rfl, ?_, ?_⟩
  · unfold profile
    rw [right, unitTime]
  · unfold profile
    rw [assoc, assocTime]

def observe (k : A → Program W B) (entry : A × W × W) : List B :=
  force (k entry.1) entry.2.1 entry.2.2

theorem factor (p : Program W A) (k : A → Program W B) (o d : W) :
    force (bind p k) o d = (profile p o d).flatMap (observe k) := by
  unfold profile force bind start
  cases p o with
  | now a => exact (appendNil (force (k a) o d)).symm
  | later q =>
    change (q d).flatMap (fun a => run (k a) d) =
      ((q d).map fun a => (a, d, d)).flatMap (observe k)
    induction q d with
    | nil => rfl
    | cons a _ ih => exact congrArg (run (k a) d ++ ·) ih

def reveal (a : A) : Program W (A × W × W) :=
  fun o => .later fun d => [(a, o, d)]

theorem distinguish (p : Program W A) (o d : W) :
    force (bind p reveal) o d = profile p o d := by
  rw [factor]
  exact singleton _

-- Universal consumer equivalence has one separating consumer. Its reply
-- type is allowed here. A restricted language may observe fewer distinctions.
theorem contextual (p q : Program W A) (o d u v : W) :
    (∀ (B : Type) (k : A → Program W B),
      force (bind p k) o d = force (bind q k) u v) ↔
    profile p o d = profile q u v := by
  constructor
  · intro h
    exact (distinguish p o d).symm.trans ((h _ reveal).trans (distinguish q u v))
  · intro eq B k
    rw [factor, factor q, eq]

private theorem sameTags (xs : List A) (s t u v : W) :
    xs.map (fun a => (a,s,t)) = xs.map (fun a => (a,u,v)) ↔
      xs = [] ∨ (s = u ∧ t = v) := by
  constructor
  · intro eq
    cases xs with
    | nil => exact .inl rfl
    | cons a xs =>
      have head : (a,s,t) = (a,u,v) := (List.cons.inj eq).1
      exact .inr (Prod.mk.inj (Prod.mk.inj head).2)
  · rintro (rfl | ⟨rfl, rfl⟩) <;> rfl

-- Fix the producer. Moving every consumer across a scope is sound at
-- this occurrence exactly when it has no replies or both worlds agree.
theorem commute (edit : W → W) (p : Program W A) (o d : W) :
    (∀ (B : Type) (k : A → Program W B),
      force (under edit (bind p k)) o d = force (bind (under edit p) k) o d) ↔
    force p o (edit d) = [] ∨ (start p o (edit d) = d ∧ edit d = d) :=
  (contextual p (under edit p) o (edit d) o d).trans
    (sameTags (force p o (edit d)) (start p o (edit d)) (edit d) d d)

private theorem flatCongr (xs : List A) (f g : A → List B)
    (h : ∀ a, f a = g a) : xs.flatMap f = xs.flatMap g := by
  induction xs with
  | nil => rfl
  | cons a xs ih =>
    change f a ++ xs.flatMap f = g a ++ xs.flatMap g
    rw [h, ih]

-- Fix the consumer instead. On closed runs *both* tests are necessary.
-- Ready and suspended singleton producers supply the tests. They suffice
-- for arbitrary ordered sets of replies with arbitrary multiplicity.
theorem natural (edit : W → W) (k : A → Program W B) :
    (∀ (p : Program W A) (w : W),
      run (under edit (bind p k)) w = run (bind (under edit p) k) w) ↔
    (∀ a w, force (k a) w (edit w) = run (k a) w) ∧
    (∀ a w, run (k a) (edit w) = run (k a) w) := by
  constructor
  · intro h
    constructor
    · intro a w
      exact (h (give a) w).trans (appendNil (run (k a) w))
    · intro a w
      exact (appendNil (run (k a) (edit w))).symm.trans
        ((h (request fun _ => [a]) w).trans (appendNil (run (k a) w)))
  · rintro ⟨immediate, delayed⟩ p w
    change force (bind p k) w (edit w) =
      (force p w (edit w)).flatMap (fun a => run (k a) w)
    unfold force bind
    cases p w with
    | now a => exact (immediate a w).trans (appendNil (run (k a) w)).symm
    | later q =>
      exact flatCongr (q (edit w)) (fun a => run (k a) (edit w))
        (fun a => run (k a) w) (fun a => delayed a w)

-- First occurrences preserve source order. A denotes a full binding key,
-- including hidden witnesses. The public observer sees only f a.
variable [DecidableEq A] [DecidableEq B]

-- Use the supplied equality decision directly, so even the membership
-- proof does not depend on propositional extensionality.
private def membership (x : A) : (xs : List A) → Decidable (x ∈ xs)
  | [] => .isFalse List.not_mem_nil
  | a :: xs =>
    if h : x = a then .isTrue (h.symm ▸ List.Mem.head xs)
    else match membership x xs with
      | .isTrue found => .isTrue (.tail _ found)
      | .isFalse missing => .isFalse fun hit => by
        cases hit with
        | head => exact h rfl
        | tail _ t => exact missing t

local instance (priority := high) (x : A) (xs : List A) :
    Decidable (x ∈ xs) := membership x xs

def fresh (seen : List A) : List A → List A
  | [] => []
  | a :: xs =>
    if a ∈ seen then fresh seen xs else a :: fresh (a :: seen) xs

def unique (xs : List A) : List A := fresh [] xs

private theorem freshMember (seen xs : List A) (x : A) :
    x ∈ fresh seen xs ↔ x ∈ xs ∧ x ∉ seen := by
  induction xs generalizing seen with
  | nil =>
    constructor
    · intro h; cases h
    · rintro ⟨h, _⟩; cases h
  | cons a xs ih =>
    rw [fresh]
    by_cases h : a ∈ seen
    · rw [if_pos h]
      constructor
      · intro hit
        obtain ⟨row, new⟩ := (ih seen).mp hit
        exact ⟨.tail _ row, new⟩
      · rintro ⟨row, new⟩
        cases row with
        | head => exact (new h).elim
        | tail _ row => exact (ih seen).mpr ⟨row, new⟩
    · rw [if_neg h]
      constructor
      · intro hit
        cases hit with
        | head => exact ⟨.head _, h⟩
        | tail _ hit =>
          obtain ⟨row, new⟩ := (ih _).mp hit
          exact ⟨.tail _ row, fun prior => new (.tail _ prior)⟩
      · rintro ⟨row, new⟩
        by_cases eq : x = a
        · subst a; exact .head _
        · cases row with
          | head => exact (eq rfl).elim
          | tail _ row =>
            refine .tail _ ((ih _).mpr ⟨row, ?_⟩)
            intro prior
            cases prior with
            | head => exact eq rfl
            | tail _ prior => exact new prior

theorem retained (xs : List A) (x : A) : x ∈ unique xs ↔ x ∈ xs :=
  ⟨fun h => ((freshMember [] xs x).mp h).1,
    fun h => (freshMember [] xs x).mpr ⟨h, List.not_mem_nil⟩⟩

private theorem freshDistinct (seen xs : List A) : (fresh seen xs).Nodup := by
  induction xs generalizing seen with
  | nil => exact .nil
  | cons a xs ih =>
    rw [fresh]
    by_cases h : a ∈ seen
    · rw [if_pos h]; exact ih seen
    · rw [if_neg h]
      refine .cons ?_ (ih _)
      intro x hx eq
      subst x
      exact ((freshMember _ _ _).mp hx).2 (.head _)

theorem distinct (xs : List A) : (unique xs).Nodup := freshDistinct [] xs

private theorem untouched (seen xs : List A) (nd : xs.Nodup)
    (clear : ∀ x ∈ xs, x ∉ seen) : fresh seen xs = xs := by
  induction xs generalizing seen with
  | nil => rfl
  | cons a xs ih =>
    cases nd with
    | cons apart rest =>
      rw [fresh, if_neg (clear a (.head _))]
      apply congrArg (List.cons a)
      apply ih _ rest
      intro x row prior
      cases prior with
      | head => exact apart a row rfl
      | tail _ prior => exact clear x (.tail _ row) prior

omit [DecidableEq A] [DecidableEq B] in
private theorem projected (f : A → B) (xs : List A) (x : A)
    (hit : x ∈ xs) : f x ∈ xs.map f := by
  induction hit with
  | head => exact .head _
  | tail _ _ ih => exact .tail _ ih

-- Discarding exact repeats before a final public dedup leaves its ordered
-- rows unchanged. The two histories can differ after a hidden-key split.
private theorem absorb (f : A → B) (xs seen : List A) (visible : List B)
    (covers : ∀ x ∈ seen, f x ∈ visible) :
    fresh visible ((fresh seen xs).map f) = fresh visible (xs.map f) := by
  induction xs generalizing seen visible with
  | nil => rfl
  | cons a xs ih =>
    rw [fresh.eq_2 seen, List.map_cons, fresh.eq_2 visible (f a)]
    by_cases h : a ∈ seen
    · rw [if_pos h, if_pos (covers _ h)]
      exact ih seen visible covers
    · rw [if_neg h, List.map_cons, fresh]
      by_cases seenImage : f a ∈ visible
      · rw [if_pos seenImage, if_pos seenImage]
        apply ih
        intro x hit
        cases hit with
        | head => exact seenImage
        | tail _ hit => exact covers x hit
      · rw [if_neg seenImage, if_neg seenImage]
        apply congrArg (List.cons (f a))
        apply ih
        intro x hit
        cases hit with
        | head => exact .head _
        | tail _ hit => exact .tail _ (covers x hit)

theorem rows (f : A → B) (xs : List A) :
    unique ((unique xs).map f) = unique (xs.map f) :=
  absorb f xs [] [] (fun _ h => by cases h)

def Faithful (f : A → B) (xs : List A) :=
  ∀ x ∈ xs, ∀ y ∈ xs, f x = f y → x = y

omit [DecidableEq A] [DecidableEq B] in
private theorem reflects (f : A → B) (xs : List A) (nd : (xs.map f).Nodup) :
    Faithful f xs := by
  induction xs with
  | nil => intro _ h; cases h
  | cons a xs ih =>
    change (f a :: xs.map f).Nodup at nd
    cases nd with
    | cons apart tail =>
      intro x hx y hy eq
      cases hx with
      | head =>
        cases hy with
        | head => rfl
        | tail _ hy => exact (apart _ (projected f xs y hy) eq).elim
      | tail _ hx =>
        cases hy with
        | head => exact (apart _ (projected f xs x hx) eq.symm).elim
        | tail _ hy => exact ih tail x hx y hy eq

omit [DecidableEq A] [DecidableEq B] in
private theorem lifts (f : A → B) (xs : List A) (nd : xs.Nodup)
    (faithful : Faithful f xs) : (xs.map f).Nodup := by
  induction xs with
  | nil => exact .nil
  | cons a xs ih =>
    cases nd with
    | cons apart tail =>
      refine .cons ?_ (ih tail (fun x hx y hy => faithful x (.tail _ hx) y (.tail _ hy)))
      have hit (v : B) (h : v ∈ xs.map f) : ∃ x ∈ xs, f x = v := by
        clear apart tail faithful ih
        induction xs with
        | nil => cases h
        | cons x xs ih =>
          change v ∈ f x :: xs.map f at h
          cases h with
          | head => exact ⟨x, .head _, rfl⟩
          | tail _ h =>
            obtain ⟨y, hy, eq⟩ := ih h
            exact ⟨y, .tail _ hy, eq⟩
      intro v hv eq
      obtain ⟨y, hy, rfl⟩ := hit v hv
      exact apart y hy (faithful a (.head _) y (.tail _ hy) eq)

-- Equality of projected occurrence lists holds precisely when the public
-- key never identifies two distinct full bindings that actually occurred.
theorem projection (f : A → B) (xs : List A) :
    (unique xs).map f = unique (xs.map f) ↔ Faithful f xs := by
  constructor
  · intro eq
    have nd : ((unique xs).map f).Nodup := eq.symm ▸ distinct (xs.map f)
    intro x hx y hy
    exact reflects f _ nd x ((retained xs x).mpr hx) y ((retained xs y).mpr hy)
  · intro good
    have nd := lifts f (unique xs) (distinct xs)
      (fun x hx y hy => good x ((retained xs x).mp hx) y ((retained xs y).mp hy))
    exact (untouched [] _ nd (fun _ _ => List.not_mem_nil)).symm.trans (rows f xs)

theorem consumers (f : A → B) (xs : List A) :
    (∀ (C : Type) (use : B → List C),
      ((unique xs).map f).flatMap use = (unique (xs.map f)).flatMap use) ↔
    Faithful f xs := by
  constructor
  · intro h
    exact (projection f xs).mp ((singleton _).symm.trans
      ((h B (fun b => [b])).trans (singleton _)))
  · intro good C use
    rw [(projection f xs).mpr good]

namespace Controls

def bindings : List (Bool × Bool) :=
  [(false,false), (false,false), (true,false), (false,true)]

theorem splitKeys :
    unique bindings = [(false,false), (true,false), (false,true)] ∧
    (unique bindings).map Prod.fst = [false,true,false] ∧
    unique (bindings.map Prod.fst) = [false,true] ∧
    ¬Faithful Prod.fst bindings := by
  refine ⟨rfl, rfl, rfl, ?_⟩
  intro faithful
  have clash := faithful (false,false) (.head _) (false,true)
    (.tail _ (.tail _ (.tail _ (.head _)))) rfl
  exact Bool.noConfusion (congrArg Prod.snd clash)

-- The certificate in contexts/example.json is valid precisely when the
-- sole grant is present. Verification can be available at construction.
def valid : Program Bool Bool := fun origin => .now origin
def grant : Program Bool Bool := request fun d => [d]
def clear (_ : Bool) := false
def literal : Program Bool Bool := give true
def question : Program Bool Bool :=
  branch (request fun _ => [false]) literal literal
def check (g : Program Bool Bool) := branch g valid (give false)

theorem timing (o d : Bool) :
    force literal o d = [true] ∧ force question o d = [true] ∧
    run valid true = [true] ∧
    run (under clear grant) true = [false] ∧
    run (under clear (check literal)) true = [true] ∧
    run (under clear (check question)) true = [false] ∧
    run (check (under clear question)) true = [true] ∧
    run (bind (under clear grant) (fun _ => grant)) true = [true] :=
  ⟨rfl, rfl, rfl, rfl, rfl, rfl, rfl, rfl⟩

-- Literal and question agree on every forced answer but differ in which
-- basis a consumer uses. Reopening the guard can change even its own bit.
def captured : Program Bool Bool := fun o => .later fun _ => [o]

theorem reopen :
    force captured true false = [true] ∧
    force (recheck captured) true false = [false] ∧
    force (bind literal (fun _ => valid)) true false = [true] ∧
    force (bind question (fun _ => valid)) true false = [false] :=
  ⟨rfl, rfl, rfl, rfl⟩

-- Each test in natural can hold without the other. The first consumer
-- records the origin. The second tests origin and destination for equality.
def unchanged : Program Bool Bool :=
  fun o => .later fun d => [if o then d else !d]

theorem independent :
    (∀ w, force valid w (clear w) = run valid w) ∧
    run valid (clear true) ≠ run valid true ∧
    (∀ w, run unchanged (clear w) = run unchanged w) ∧
    force unchanged true (clear true) ≠ run unchanged true := by
  refine ⟨fun _ => rfl, ?_, ?_, ?_⟩
  · intro eq; exact Bool.noConfusion (List.cons.inj eq).1
  · intro w; cases w <;> rfl
  · intro eq; exact Bool.noConfusion (List.cons.inj eq).1

end Controls

#print axioms left
#print axioms right
#print axioms sequence
#print axioms assoc
#print axioms bindLaws
#print axioms ready
#print axioms nest
#print axioms restore
#print axioms resume
#print axioms factor
#print axioms distinguish
#print axioms contextual
#print axioms commute
#print axioms natural
#print axioms retained
#print axioms distinct
#print axioms rows
#print axioms projection
#print axioms consumers
#print axioms Controls.splitKeys
#print axioms Controls.timing
#print axioms Controls.reopen
#print axioms Controls.independent

end Lion.Scoped
