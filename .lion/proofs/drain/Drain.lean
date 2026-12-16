import Std

/- GF.DRAIN. A finite listed search protocol. A request can return the
   ordered children to visit, or a leaf. The state can include a reply tape,
   the budget and the entire observation history. -/
namespace Lion.Drain

inductive Status (E A : Type) where
  | ok (value : A)
  | fail (reason : E)
  | blocked

abbrev Outcome (S E A : Type) := Status E A × S
abbrev Host (Q R S E : Type) := Q → S → Outcome S E R
abbrev Resume (S E B : Type) := S → Outcome S E B

inductive Visit (A : Type) where
  | listed (count : Nat)
  | leaf (value : A)

inductive Search (Q R A : Type) where
  | ask (q : Q) (next : R → Search Q R A)
  | emit (v : Visit A)
  | done
  | seq (first rest : Search Q R A)

variable {Q R S E A B : Type}

def series : List (Search Q R A) → Search Q R A
  | [] => .done
  | x :: xs => .seq x (series xs)

-- A listed domain of size zero is an observation, unlike the end of a suffix.
def listed (xs : List (Search Q R A)) : Search Q R A :=
  .seq (.emit (.listed xs.length)) (series xs)

abbrev Handler (S E A B : Type) := Visit A → Resume S E B → Resume S E B

variable (host : Host Q R S E)

def run (onVisit : Handler S E A B) : Search Q R A → Resume S E B → Resume S E B
  | .done => id
  | .seq x y => fun k => run onVisit x (run onVisit y k)
  | .emit v => onVisit v
  | .ask q next => fun k s =>
    match host q s with
    | (.ok r,t) => run onVisit (next r) k t
    | (.fail e,t) => (.fail e,t)
    | (.blocked,t) => (.blocked,t)

theorem append (onVisit : Handler S E A B) (xs ys : List (Search Q R A))
    (k : Resume S E B) :
    run host onVisit (series (xs ++ ys)) k =
      run host onVisit (series xs) (run host onVisit (series ys) k) := by
  induction xs with
  | nil => rfl
  | cons x xs ih =>
    change run host onVisit x (run host onVisit (series (xs ++ ys)) k) = _
    rw [ih]
    rfl

-- Applies to arbitrary suffix representations, including suspended searches.
theorem unique {X K : Type} (f g : List X → K → K)
    (fe : ∀ k, f [] k = k) (ge : ∀ k, g [] k = k)
    (fc : ∀ xs ys k, f (xs ++ ys) k = f xs (f ys k))
    (gc : ∀ xs ys k, g (xs ++ ys) k = g xs (g ys k))
    (one : ∀ x k, f [x] k = g [x] k) (xs : List X) (k : K) :
    f xs k = g xs k := by
  induction xs with
  | nil => rw [fe,ge]
  | cons x xs ih =>
    change f ([x] ++ xs) k = g ([x] ++ xs) k
    rw [fc,gc,one,ih]

theorem decompose (onVisit : Handler S E A B)
    (f : List (Search Q R A) → Resume S E B → Resume S E B)
    (empty : ∀ k, f [] k = k)
    (split : ∀ xs ys k, f (xs ++ ys) k = f xs (f ys k))
    (one : ∀ x k, f [x] k = run host onVisit x k)
    (xs : List (Search Q R A)) (k : Resume S E B) :
    f xs k = run host onVisit (series xs) k :=
  unique f (fun ys => run host onVisit (series ys)) empty (fun _ => rfl)
    split (append host onVisit) one xs k

-- A solved leaf supplies a batch. Stop-first preserves the whole first
-- nonempty batch. A witness consumer may later project just its head.
def batch : Visit (List A) → List A
  | .listed _ => []
  | .leaf xs => xs

abbrev Answers (S E A : Type) := Outcome S E (List A)

def push (a : A) (xs : List A) : Answers S E A → Answers S E A
  | (.ok ys,t) => (.ok (a :: (xs ++ ys)),t)
  | (.fail e,t) => (.fail e,t)
  | (.blocked,t) => (.blocked,t)

def join (stop : Bool) (x : Answers S E A) (k : Resume S E (List A)) :
    Answers S E A :=
  match x with
  | (.ok [],s) => k s
  | (.ok (a :: xs),s) =>
    match stop with
    | true => x
    | false => push a xs (k s)
  | (.fail e,s) => (.fail e,s)
  | (.blocked,s) => (.blocked,s)

-- Independent direct equations combine a finished left result with the
-- right computation. Unlike run, no caller suffix is threaded through them.
def direct (stop : Bool) : Search Q R (List A) → Resume S E (List A)
  | .done => fun s => (.ok [],s)
  | .emit v => fun s => (.ok (batch v),s)
  | .seq x y => fun s => join stop (direct stop x s) (direct stop y)
  | .ask q next => fun s =>
    match host q s with
    | (.ok r,t) => direct stop (next r) t
    | (.fail e,t) => (.fail e,t)
    | (.blocked,t) => (.blocked,t)

private theorem endList (xs : List A) : xs ++ [] = xs := by
  induction xs with
  | nil => rfl
  | cons x _ ih => exact congrArg (List.cons x) ih

private theorem groupList (xs ys zs : List A) : (xs ++ ys) ++ zs = xs ++ (ys ++ zs) := by
  induction xs with
  | nil => rfl
  | cons x _ ih => exact congrArg (List.cons x) ih

theorem assoc (stop : Bool) (x : Answers S E A) (y k : Resume S E (List A)) :
    join stop (join stop x y) k = join stop x (fun s => join stop (y s) k) := by
  obtain ⟨a,s⟩ := x
  cases a with
  | blocked | fail => rfl
  | ok xs =>
    cases xs with
    | nil => rfl
    | cons a xs =>
      cases stop with
      | true => rfl
      | false =>
        change join false (push a xs (y s)) k = push a xs (join false (y s) k)
        cases y s with
        | mk b t =>
          cases b with
          | blocked | fail => rfl
          | ok ys =>
            cases ys with
            | nil => rw [push,endList]; rfl
            | cons b ys =>
              change push a (xs ++ b :: ys) (k t) = push a xs (push b ys (k t))
              cases k t with
              | mk c u =>
                cases c with
                | blocked | fail => rfl
                | ok zs => rw [push,groupList]; rfl

def observe (stop : Bool) : Handler S E (List A) (List A) :=
  fun v k s => join stop (.ok (batch v),s) k

theorem specialize (stop : Bool) (p : Search Q R (List A))
    (k : Resume S E (List A)) (s : S) :
    run host (observe stop) p k s = join stop (direct host stop p s) k := by
  induction p generalizing k s with
  | done | emit => rfl
  | ask q next ih =>
    rw [run,direct]
    dsimp only
    cases host q s with
    | mk a t =>
      cases a with
      | ok r => exact ih r k t
      | blocked | fail => rfl
  | seq x y hx hy =>
    dsimp only [run,direct]
    rw [hx,assoc]
    cases direct host stop x s with
    | mk a t =>
      cases a with
      | blocked | fail => rfl
      | ok xs =>
        cases xs with
        | nil => exact hy k t
        | cons a xs =>
          cases stop with
          | true => rfl
          | false => exact congrArg (push a xs) (hy k t)

def finish : Resume S E (List A) := fun s => (.ok [],s)

theorem answers (stop : Bool) (p : Search Q R (List A)) (s : S) :
    run host (observe stop) p finish s = direct host stop p s := by
  rw [specialize]
  cases direct host stop p s with
  | mk a t =>
    cases a with
    | blocked | fail => rfl
    | ok xs =>
      cases xs with
      | nil => rfl
      | cons a xs =>
        cases stop with
        | true => rfl
        | false =>
          change push a xs (.ok [],t) = _
          rw [push,endList]

-- A change of observation commutes with a whole search if it commutes
-- with each visit (including its resumption) and both abnormal replies.
-- In particular the visit law is necessary: take a single emit instruction.
def Compatible {C : Type} (f : Outcome S E B → Outcome S E C)
    (a : Handler S E A B) (b : Handler S E A C) :=
  ∀ v (k : Resume S E B) (l : Resume S E C),
    (∀ t, l t = f (k t)) → ∀ s, b v l s = f (a v k s)

theorem fusion {C : Type} (f : Outcome S E B → Outcome S E C)
    (a : Handler S E A B) (b : Handler S E A C)
    (err : ∀ e t, f (.fail e,t) = (.fail e,t))
    (block : ∀ t, f (.blocked,t) = (.blocked,t))
    (each : Compatible f a b) (p : Search Q R A)
    (k : Resume S E B) (l : Resume S E C)
    (tail : ∀ t, l t = f (k t)) (s : S) :
    run host b p l s = f (run host a p k s) := by
  induction p generalizing k l s with
  | done => exact tail s
  | emit v => exact each v k l tail s
  | seq x y hx hy => exact hx _ _ (hy k l tail) s
  | ask q next ih =>
    rw [run,run]
    dsimp only
    cases host q s with
    | mk r t =>
      cases r with
      | ok r => exact ih r k l tail t
      | fail e => exact (err e t).symm
      | blocked => exact (block t).symm

theorem criterion {C : Type} (f : Outcome S E B → Outcome S E C)
    (a : Handler S E A B) (b : Handler S E A C)
    (err : ∀ e t, f (.fail e,t) = (.fail e,t))
    (block : ∀ t, f (.blocked,t) = (.blocked,t)) :
    Compatible f a b ↔
      ∀ (p : Search Q R A) (k : Resume S E B) (l : Resume S E C),
        (∀ t, l t = f (k t)) → ∀ s, run host b p l s = f (run host a p k s) :=
  ⟨fusion host f a b err block,fun h v => h (.emit v)⟩

def head : Answers S E A → Outcome S E (Option A)
  | (.ok xs,t) => (.ok xs.head?,t)
  | (.fail e,t) => (.fail e,t)
  | (.blocked,t) => (.blocked,t)

-- The pending computation is always resumed, even on a hit.
def drain : Handler S E (List A) (Option A) := fun v k s =>
  match batch v with
  | [] => k s
  | x :: _ =>
    match k s with
    | (.ok _,t) => (.ok (some x),t)
    | (.fail e,t) => (.fail e,t)
    | (.blocked,t) => (.blocked,t)

theorem keepHead : Compatible (head (S := S) (E := E) (A := A)) (observe false) drain := by
  intro v k l tail s
  unfold drain observe
  cases batch v with
  | nil => exact tail s
  | cons x xs =>
    rw [tail]
    change _ = head (push x xs (k s))
    cases k s with
    | mk r t => cases r <;> rfl

theorem firstWithDrain (p : Search Q R (List A)) (s : S) :
    run host drain p (fun t => (.ok none,t)) s = head (direct host false p s) := by
  rw [← answers]
  exact fusion host head (observe false) drain (fun _ _ => rfl)
    (fun _ => rfl) keepHead p finish _ (fun _ => rfl) s

namespace Example

abbrev Request := Status Nat Nat
abbrev Plan := Search Request Nat (List Nat)
def reply : Host Request Nat Nat Nat := fun q s => (q,s+1)
def row (n : Nat) : Plan := .ask (.ok n) (fun r => .emit (.leaf [r]))
def two (last : Request) := listed [row 7,.ask last (fun r => .emit (.leaf [r]))]
def first (p : Plan) := run reply (observe true) p finish 0
def kept (p : Plan) := run reply drain p (fun t => (.ok none,t)) 0
def allRows (p : Plan) := run reply (observe false) p finish 0

-- One reply determines the domain. Only the nonempty domain forces
-- another two requests, and the first answer batch is not a singleton.
def dynamic (n : Nat) : Plan := .ask (.ok n) fun
  | 0 => listed []
  | m+1 => listed [.emit (.leaf []),
      .ask (.ok m) (fun r => .emit (.leaf [r,8])),row 9]

theorem suppliedChildren :
    first (dynamic 0) = (.ok [],1) ∧
    first (dynamic 4) = (.ok [3,8],2) ∧
    allRows (dynamic 4) = (.ok [3,8,9],3) ∧
    kept (dynamic 4) = (.ok (some 3),3) :=
  ⟨rfl,rfl,rfl,rfl⟩

theorem orderAndWork :
    first (two (.ok 9)) = (.ok [7],1) ∧
    kept (two (.ok 9)) = (.ok (some 7),2) ∧
    allRows (two (.ok 9)) = (.ok [7,9],2) ∧
    allRows (two (.ok 7)) = (.ok [7,7],2) :=
  ⟨rfl,rfl,rfl,rfl⟩

theorem laterFailure :
    first (two (.fail 4)) = (.ok [7],1) ∧
    kept (two (.fail 4)) = (.fail 4,2) ∧
    first (two .blocked) = (.ok [7],1) ∧
    kept (two .blocked) = (.blocked,2) :=
  ⟨rfl,rfl,rfl,rfl⟩

-- A minimal check on supplied evidence, restricted to one listed tree.
-- Below any enumeration each child must supply nonempty evidence. At
-- the root an unlisted ground refutation can instead supply an empty list.
def check : Handler Bool Nat (List Nat) Bool
  | .listed 0,_,s => (.ok false,s)
  | .listed (_+1),k,_ => k true
  | .leaf [],_,true => (.ok false,true)
  | .leaf _,k,s => k s

def accepts (p : Plan) :=
  (run (fun q s => (q,s)) check p (fun t => (.ok true,t)) false).1

def singleton : Plan := .emit (.leaf [3])
def ground : Plan := .emit (.leaf [])

theorem lostDomain :
    allRows (listed [singleton,listed []]) = allRows (listed [singleton]) ∧
    accepts (listed [singleton,listed []]) = .ok false ∧
    accepts (listed [singleton]) = .ok true :=
  ⟨rfl,rfl,rfl⟩

theorem lostBoundary :
    allRows ground = allRows (listed [ground]) ∧
    accepts ground = .ok true ∧ accepts (listed [ground]) = .ok false :=
  ⟨rfl,rfl,rfl⟩

theorem noProjection :
    ¬ ∃ f : Answers Nat Nat Nat → Status Nat Bool, ∀ p : Plan, f (allRows p) = accepts p := by
  rintro ⟨f,h⟩
  have eq := (h ground).symm.trans (h (listed [ground]))
  cases eq

end Example

#print axioms append
#print axioms unique
#print axioms decompose
#print axioms assoc
#print axioms specialize
#print axioms answers
#print axioms fusion
#print axioms criterion
#print axioms keepHead
#print axioms firstWithDrain
#print axioms Example.suppliedChildren
#print axioms Example.orderAndWork
#print axioms Example.laterFailure
#print axioms Example.lostDomain
#print axioms Example.lostBoundary
#print axioms Example.noProjection

end Lion.Drain
