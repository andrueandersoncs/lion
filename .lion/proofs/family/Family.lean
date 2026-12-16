import Signed

/- GF.FAMILY. Lift the existing signed evaluator to any representation
   preserving the four Boolean operations at every public assignment.
   Only the converse direction for equality tests needs canonicity. -/
namespace Lion.Family
open Signed

structure Algebra (D W : Type) where
  ops : Ops D
  see : W → D → Bool
  bit : ∀ w b, see w (ops.bit b) = b
  both : ∀ w x y, see w (ops.both x y) = (see w x && see w y)
  either : ∀ w x y, see w (ops.either x y) = (see w x || see w y)
  flip : ∀ w x, see w (ops.flip x) = !(see w x)

variable {D W A : Type} (r : Algebra D W)

def Exact := ∀ x y, (∀ w, r.see w x = r.see w y) → x = y
def atWorld (w : W) (p : A → D) := fun a => r.see w (p a)
def Reads (w : W) (p : A → D) (s : Val A) := ∀ a, r.see w (p a) = s a
def Related (w : W) (b : Bounds A D) (d : Pair A) :=
  Reads r w b.lo d.lo ∧ Reads r w b.hi d.hi
def EqualRows (p q : A → D) := ∀ a, p a = q a
def EqualBounds (b d : Bounds A D) := EqualRows b.lo d.lo ∧ EqualRows b.hi d.hi

variable {r} {p q : A → D} {s t : Val A} {w : W}

theorem literal (x : Reads r w p s) (y : Reads r w q t) (l : Lit A) :
    r.see w (test r.ops p q l) = test scalar s t l := by
  cases l with
  | pos a => exact x a
  | neg a => exact (r.flip w (q a)).trans (congrArg Bool.not (y a))

theorem conjunction (x : Reads r w p s) (y : Reads r w q t) (ls : List (Lit A)) :
    r.see w (body r.ops p q ls) = body scalar s t ls := by
  induction ls with
  | nil => exact r.bit w true
  | cons l ls ih =>
    rw [body,r.both,literal x y l,ih]
    rfl

-- An ordered implementation may keep just the newly covered assignments
-- per rule. This identity concerns the total, not the selected proof.
theorem addFresh (r : Algebra D W) (w : W) (old candidate : D) :
    r.see w (r.ops.either old (r.ops.both (r.ops.flip old) candidate)) =
    r.see w (r.ops.either old candidate) := by
  rw [r.either,r.both,r.flip,r.either]
  cases r.see w old <;> rfl

variable [DecidableEq A]

theorem next (x : Reads r w p s) (y : Reads r w q t) (cs : List (Clause A)) :
    Reads r w (step r.ops p q cs) (step scalar s t cs) := by
  intro a
  induction cs with
  | nil => exact x a
  | cons c cs ih =>
    rw [step,step]
    by_cases hit : c.head = a
    · rw [if_pos hit,if_pos hit,r.either,conjunction x y c.body,ih]
      rfl
    · rw [if_neg hit,if_neg hit]; exact ih

theorem inside (x : Reads r w p s) (y : Reads r w q t)
    (cs : List (Clause A)) (k : Nat) :
    Reads r w (inner r.ops cs p q k) (inner scalar cs s t k) := by
  induction k with
  | zero => exact x
  | succ _ ih => exact next ih y cs

theorem alternate (x : Reads r w p s) (cs : List (Clause A)) (n k : Nat) :
    Related r w (run r.ops cs p n k) (run scalar cs s n k) := by
  induction k with
  | zero => exact ⟨fun _ => r.bit w false,fun _ => r.bit w true⟩
  | succ _ ih => exact ⟨inside x ih.2 cs n,inside x ih.1 cs n⟩

theorem answers (x : Reads r w p s) (cs : List (Clause A)) (n k : Nat) (l : Lit A) :
    let b := run r.ops cs p n k
    let d := run scalar cs s n k
    r.see w (lower r.ops b l) = lower scalar d l ∧
    r.see w (upper r.ops b l) = upper scalar d l := by
  have h := alternate x cs n k
  exact ⟨literal h.1 h.2 l,literal h.2 h.1 l⟩

variable (r) (cs : List (Clause A)) (f : A → D)

omit [DecidableEq A] in
private theorem reflexive (w : W) (p : A → D) : Reads r w p (atWorld r w p) := fun _ => rfl

theorem innerCheck (faithful : Exact r) (q : A → D) (i j : Nat) :
    EqualRows (inner r.ops cs f q i) (inner r.ops cs f q j) ↔
    ∀ w, Same (inner scalar cs (atWorld r w f) (atWorld r w q) i)
              (inner scalar cs (atWorld r w f) (atWorld r w q) j) := by
  constructor
  · intro eq w a
    have h := inside (reflexive r w f) (reflexive r w q) cs
    exact (h i a).symm.trans ((congrArg (r.see w) (eq a)).trans (h j a))
  · intro eq a
    apply faithful
    intro w
    have h := inside (reflexive r w f) (reflexive r w q) cs
    exact (h i a).trans ((eq w a).trans (h j a).symm)

theorem outerCheck (faithful : Exact r) (n i j : Nat) :
    EqualBounds (run r.ops cs f n i) (run r.ops cs f n j) ↔
    ∀ w, Equal (run scalar cs (atWorld r w f) n i)
               (run scalar cs (atWorld r w f) n j) := by
  constructor
  · intro eq w
    have x := alternate (reflexive r w f) cs n i
    have y := alternate (reflexive r w f) cs n j
    exact ⟨fun a => (x.1 a).symm.trans ((congrArg (r.see w) (eq.1 a)).trans (y.1 a)),
           fun a => (x.2 a).symm.trans ((congrArg (r.see w) (eq.2 a)).trans (y.2 a))⟩
  · intro eq
    constructor <;> intro a <;> apply faithful <;> intro w
    · exact ((alternate (reflexive r w f) cs n i).1 a).trans
        (((eq w).1 a).trans ((alternate (reflexive r w f) cs n j).1 a).symm)
    · exact ((alternate (reflexive r w f) cs n i).2 a).trans
        (((eq w).2 a).trans ((alternate (reflexive r w f) cs n j).2 a).symm)

theorem innerEarly (faithful : Exact r) (q : A → D) (k more : Nat)
    (fixed : EqualRows (inner r.ops cs f q k) (inner r.ops cs f q (k+1))) :
    EqualRows (inner r.ops cs f q k) (inner r.ops cs f q (k+more)) :=
  (innerCheck r cs f faithful q _ _).mpr fun w =>
    innerStop cs _ _ k ((innerCheck r cs f faithful q _ _).mp fixed w) more

theorem outerEarly (faithful : Exact r) (n k more : Nat)
    (fixed : EqualBounds (run r.ops cs f n k) (run r.ops cs f n (k+1))) :
    EqualBounds (run r.ops cs f n k) (run r.ops cs f n (k+more)) :=
  (outerCheck r cs f faithful n _ _).mpr fun w =>
    stop cs _ n k ((outerCheck r cs f faithful n _ _).mp fixed w) more

theorem settled (faithful : Exact r) (as : List A) (all : Complete as) :
    let n := as.length
    (∀ q, EqualRows (inner r.ops cs f q n) (inner r.ops cs f q (n+1))) ∧
    EqualBounds (run r.ops cs f n (2*n)) (run r.ops cs f n (2*n+1)) :=
  ⟨fun q => (innerCheck r cs f faithful q _ _).mpr (fun _ => innerFixed cs _ _ all),
    (outerCheck r cs f faithful _ _ _).mpr (fun _ => outerFixed cs _ all)⟩

/- A reduced ordered diagram as the tree implicit in its nodes. We do not
   assume a canonical node allocator. We prove uniqueness of this tree and
   state precisely what identifier comparison would additionally need. -/
namespace Diagram

inductive Node (I : Type) where
  | leaf (b : Bool)
  | split (i : I) (low high : Node I)
  deriving DecidableEq

variable {I J : Type} {i : I} {is : List I} {x y : Node I}

def eval (v : I → Bool) : Node I → Bool
  | .leaf b => b
  | .split j l h => if v j then eval v h else eval v l

inductive Ordered : List I → Node I → Prop where
  | endAt (b) : Ordered [] (.leaf b)
  | skip {is i t} : Ordered is t → Ordered (i :: is) t
  | fork {is i l h} : Ordered is l → Ordered is h → l ≠ h → Ordered (i :: is) (.split i l h)

theorem constant (is : List I) (b : Bool) : Ordered is (.leaf b) := by
  induction is with
  | nil => exact .endAt _
  | cons _ _ ih => exact .skip ih

theorem variableNode (mem : i ∈ is) : Ordered is (.split i (.leaf false) (.leaf true)) := by
  induction mem with
  | head => exact .fork (constant _ _) (constant _ _) (by intro h; cases h)
  | tail _ _ ih => exact .skip ih

theorem identity (v : I → Bool) (i : I) :
    eval v (.split i (.leaf false) (.leaf true)) = v i := by
  rw [eval]
  cases v i <;> rfl

theorem support (ok : Ordered is x) {v w : I → Bool}
    (same : ∀ j ∈ is, v j = w j) : eval v x = eval w x := by
  induction ok with
  | endAt => rfl
  | skip _ ih => exact ih (fun j h => same j (.tail _ h))
  | fork _ _ _ left right =>
    rw [eval,eval,same _ (.head _),left (fun j h => same j (.tail _ h)),
        right (fun j h => same j (.tail _ h))]

variable [DecidableEq I]

def mk (i : I) (l h : Node I) := if l = h then l else .split i l h

theorem reduce (i : I) (l h : Node I) (v : I → Bool) :
    eval v (mk i l h) = if v i then eval v h else eval v l := by
  unfold mk
  split
  · subst h; cases v i <;> rfl
  · rfl

private theorem make (i : I) (l : Ordered is x) (h : Ordered is y) :
    Ordered (i :: is) (mk i x y) := by
  unfold mk
  split
  · exact .skip l
  · exact .fork l h (by assumption)

def cut (i : I) (b : Bool) : Node I → Node I
  | .leaf a => .leaf a
  | .split j l h => if i = j then (if b then h else l) else .split j l h

private theorem skipCut (fresh : i ∉ is) (b : Bool) (ok : Ordered is x) : cut i b x = x := by
  induction ok with
  | endAt => rfl
  | skip _ ih => exact ih (fun h => fresh (.tail _ h))
  | fork =>
    rw [cut,if_neg]
    intro h; cases h; exact fresh (.head _)

private theorem tail (fresh : i ∉ is) (b : Bool) (ok : Ordered (i :: is) x) :
    Ordered is (cut i b x) := by
  cases ok with
  | skip a => rw [skipCut fresh b a]; exact a
  | fork l h _ =>
    rw [cut,if_pos rfl]
    cases b
    · exact l
    · exact h

private theorem rebuild (fresh : i ∉ is) (ok : Ordered (i :: is) x) :
    mk i (cut i false x) (cut i true x) = x := by
  cases ok with
  | skip a =>
    rw [skipCut fresh false a,skipCut fresh true a]
    unfold mk; rw [if_pos rfl]
  | fork _ _ ne =>
    rw [cut,cut,if_pos rfl,if_pos rfl]
    rw [if_neg (by decide : ¬false = true),if_pos rfl]
    unfold mk; rw [if_neg ne]

private theorem choose (fresh : i ∉ is) (ok : Ordered (i :: is) x)
    (v : I → Bool) (b : Bool) :
    eval (fun j => if i = j then b else v j) x = eval v (cut i b x) := by
  have same : ∀ j ∈ is, (if i = j then b else v j) = v j := by
    intro j m
    exact if_neg (fun (e : i = j) => fresh (e.symm ▸ m))
  cases ok with
  | skip a =>
    rw [skipCut fresh b a]
    exact support a same
  | fork l h _ =>
    rw [eval,cut,if_pos rfl,if_pos rfl]
    cases b
    · exact support l same
    · exact support h same

theorem canonical (keys : is.Nodup) (p : Ordered is x) (q : Ordered is y)
    (equal : ∀ v, eval v x = eval v y) : x = y := by
  induction keys generalizing x y with
  | nil =>
    cases p with
    | endAt a =>
      cases q with
      | endAt b => exact congrArg Node.leaf (show a = b from equal (fun _ => false))
  | @cons i is apart _ ih =>
    have fresh : i ∉ is := fun h => apart i h rfl
    have branch (b : Bool) : cut i b x = cut i b y := by
      apply ih (tail fresh b p) (tail fresh b q)
      intro v
      exact (choose fresh p v b).symm.trans ((equal _).trans (choose fresh q v b))
    exact (rebuild fresh p).symm.trans (by rw [branch false, branch true,rebuild fresh q])

-- Shannon expansion of an arbitrary binary operation. Reducible nodes
-- disappear via mk, including those skipped in both arguments.
def zip (op : Bool → Bool → Bool) : List I → Node I → Node I → Node I
  | [], a, b => .leaf (op (eval (fun _ => false) a) (eval (fun _ => false) b))
  | j :: js, a, b =>
    mk j (zip op js (cut j false a) (cut j false b))
         (zip op js (cut j true a) (cut j true b))

theorem applyOrdered (op : Bool → Bool → Bool) (keys : is.Nodup)
    (p : Ordered is x) (q : Ordered is y) : Ordered is (zip op is x y) := by
  induction keys generalizing x y with
  | nil => exact .endAt _
  | @cons i is apart _ ih =>
    have fresh : i ∉ is := fun h => apart i h rfl
    exact make i (ih (tail fresh false p) (tail fresh false q))
                 (ih (tail fresh true p) (tail fresh true q))

private theorem follows (fresh : i ∉ is) (ok : Ordered (i :: is) x) (v : I → Bool) :
    eval v (cut i (v i) x) = eval v x := by
  have e := congrArg (eval v) (rebuild fresh ok)
  rw [reduce] at e
  cases h : v i <;> rw [h] at e <;> exact e

theorem applyAt (op : Bool → Bool → Bool) (keys : is.Nodup)
    (p : Ordered is x) (q : Ordered is y) (v : I → Bool) :
    eval v (zip op is x y) = op (eval v x) (eval v y) := by
  induction keys generalizing x y with
  | nil => cases p; cases q; rfl
  | @cons i is apart _ ih =>
    have fresh : i ∉ is := fun h => apart i h rfl
    have l := follows fresh p v
    have r := follows fresh q v
    rw [zip,reduce,ih (tail fresh true p) (tail fresh true q),
        ih (tail fresh false p) (tail fresh false q)]
    cases h : v i <;> rw [h] at l r <;> rw [l,r] <;> rfl

abbrev Code (is : List I) := { t : Node I // Ordered is t }

def mix (keys : is.Nodup) (op : Bool → Bool → Bool) (x y : Code is) : Code is :=
  ⟨zip op is x.val y.val, applyOrdered op keys x.property y.property⟩

-- A public bit has a unique internal slot, even when multiple actions
-- address one fact. Every internal valuation has a public preimage.
structure Wiring (J I : Type) where
  slot : J → I
  label : I → J
  left : ∀ j, label (slot j) = j
  right : ∀ i, slot (label i) = i

def wires (u : Wiring J I) (v : J → Bool) (i : I) := v (u.label i)

def algebra (keys : is.Nodup) (u : Wiring J I) : Algebra (Code is) (J → Bool) where
  ops := {
    bit := fun b => ⟨.leaf b, constant is b⟩
    both := mix keys Bool.and
    either := mix keys Bool.or
    flip := fun x => mix keys (fun b _ => !b) x x
  }
  see v x := eval (wires u v) x.val
  bit _ _ := rfl
  both v x y := applyAt Bool.and keys x.2 y.2 (wires u v)
  either v x y := applyAt Bool.or keys x.2 y.2 (wires u v)
  flip v x := applyAt (fun b _ => !b) keys x.2 x.2 (wires u v)

theorem exactDiagram (keys : is.Nodup) (u : Wiring J I) : Exact (algebra keys u) := by
  intro x y e
  apply Subtype.ext
  apply canonical keys x.2 y.2
  intro v
  let w : J → Bool := fun j => v (u.slot j)
  have same : ∀ i ∈ is, wires u w i = v i := by
    intro i _
    unfold wires w
    rw [u.right]
  exact (support x.2 same).symm.trans ((e w).trans (support y.2 same))

def action (u : Wiring J I) (complete : ∀ i, i ∈ is) (j : J) : Code is :=
  ⟨.split (u.slot j) (.leaf false) (.leaf true),variableNode (complete _)⟩

theorem actionBit (keys : is.Nodup) (u : Wiring J I) (complete : ∀ i, i ∈ is)
    (v : J → Bool) (j : J) :
    (algebra keys u).see v (action u complete j) = v j :=
  (identity (wires u v) (u.slot j)).trans (congrArg v (u.left j))

theorem sameHandle {H : Type} (keys : is.Nodup) (u : Wiring J I)
    (tree : H → Code is) (unique : ∀ a b, tree a = tree b → a = b) (a b : H) :
    a = b ↔ ∀ v, (algebra keys u).see v (tree a) = (algebra keys u).see v (tree b) :=
  ⟨fun h _ => congrArg _ (congrArg tree h),fun h => unique _ _ (exactDiagram keys u _ _ h)⟩

theorem needReduction :
    let x := Node.split () (.leaf true) (.leaf true)
    let y := Node.leaf (I := Unit) true
    x ≠ y ∧ ∀ v, eval v x = eval v y := by
  refine ⟨(by intro h; cases h), ?_⟩
  intro v
  rw [eval,eval]
  cases v () <;> rfl

end Diagram

-- For one fixed atom, follow closure.mjs left to right. Fresh coverage
-- starts at the complement of the current result. Positive premises always
-- read the previous layer. Testing zero can cut off the rest of the body.
section
variable [DecidableEq D]

def narrow (r : Algebra D W) (p q : A → D) : List (Lit A) → D → D
  | [], old => old
  | l :: ls, old =>
    if old = r.ops.bit false then old
    else narrow r p q ls (r.ops.both old (test r.ops p q l))

omit [DecidableEq A] in
theorem narrowAt (x : Reads r w p s) (y : Reads r w q t) (ls : List (Lit A)) (old : D) :
    r.see w (narrow r p q ls old) = (r.see w old && body scalar s t ls) := by
  induction ls generalizing old with
  | nil => cases h : r.see w old <;> rw [narrow,h] <;> rfl
  | cons l ls ih =>
    rw [narrow]
    split
    · rename_i e; rw [e,r.bit]; rfl
    · rw [ih,r.both,literal x y,body]
      cases r.see w old <;> rfl

def appendNew (r : Algebra D W) (p q : A → D) (ls : List (Lit A)) (old : D) : D :=
  let fresh := narrow r p q ls (r.ops.flip old)
  if fresh = r.ops.bit false then old else r.ops.either old fresh

omit [DecidableEq A] in
theorem appendAt (x : Reads r w p s) (y : Reads r w q t) (ls : List (Lit A)) (old : D) :
    r.see w (appendNew r p q ls old) = (r.see w old || body scalar s t ls) := by
  have h := narrowAt r x y ls (r.ops.flip old)
  rw [r.flip] at h
  unfold appendNew
  dsimp only
  split
  · rename_i e
    rw [e,r.bit] at h
    cases k : r.see w old
    · rw [k] at h; exact h
    · rfl
  · rw [r.either,h]
    cases r.see w old <;> rfl

def scan (r : Algebra D W) (p q : A → D) (a : A) : List (Clause A) → D → D
  | [], old => old
  | c :: rest, old =>
    scan r p q a rest (if c.head = a then appendNew r p q c.body old else old)

private theorem accumulate (x : Reads r w p s) (y : Reads r w q t)
    (a : A) (old : D) (seen : r.see w old = (r.see w old || s a)) :
    r.see w (scan r p q a cs old) = (r.see w old || step scalar s t cs a) := by
  induction cs generalizing old with
  | nil => exact seen
  | cons c rest ih =>
    rw [scan,step]
    by_cases e : c.head = a
    · rw [if_pos e,if_pos e,ih,appendAt r x y]
      · cases r.see w old <;> rfl
      · rw [appendAt r x y]
        cases k : r.see w old
        · rw [k] at seen
          have u : false = s a := seen
          rw [← u]
          cases body scalar s t c.body <;> rfl
        · rfl
    · rw [if_neg e,if_neg e]
      exact ih _ seen

theorem scanAt (x : Reads r w p s) (y : Reads r w q t) (a : A) :
    r.see w (scan r p q a cs (p a)) = step scalar s t cs a := by
  have seen : r.see w (p a) = (r.see w (p a) || s a) := by
    rw [x a]
    cases s a <;> rfl
  rw [accumulate r cs x y a _ seen,x a]
  induction cs with
  | nil => rw [step]; cases s a <;> rfl
  | cons c rest ih =>
    rw [step]
    split
    · change (s a || (body scalar s t c.body || step scalar s t rest a)) =
          (body scalar s t c.body || step scalar s t rest a)
      cases body scalar s t c.body
      · exact ih
      · cases s a <;> rfl
    · exact ih

theorem scanStep (faithful : Exact r) (a : A) :
    scan r p q a cs (p a) = step r.ops p q cs a := by
  apply faithful
  intro w
  exact (scanAt r cs (reflexive r w p) (reflexive r w q) a).trans
    (next (reflexive r w p) (reflexive r w q) cs a).symm

end

-- Even for commuting writes, an endpoint check cannot validate the order.
namespace Prefix

def valid {S : Type} (safe : S → Prop) (s : S) : List (S → S) → Prop
  | [] => safe s
  | next :: rest => safe s ∧ valid safe (next s) rest

def allowed (s : Bool × Bool) := s.2 = true → s.1 = true
def grant (s : Bool × Bool) := (true,s.2)
def use (s : Bool × Bool) := (s.1,true)

theorem orderMatters :
    let start := (false,false)
    use (grant start) = grant (use start) ∧
    allowed (grant (use start)) ∧
    valid allowed start [grant,use] ∧ ¬ valid allowed start [use,grant] := by
  refine ⟨rfl,fun _ => rfl,⟨fun h => Bool.noConfusion h,fun _ => rfl,fun _ => rfl⟩,?_⟩
  intro e
  exact Bool.noConfusion (e.2.1 rfl)

end Prefix

#print axioms literal
#print axioms conjunction
#print axioms addFresh
#print axioms next
#print axioms inside
#print axioms alternate
#print axioms answers
#print axioms innerCheck
#print axioms outerCheck
#print axioms innerEarly
#print axioms outerEarly
#print axioms settled
#print axioms Diagram.constant
#print axioms Diagram.variableNode
#print axioms Diagram.identity
#print axioms Diagram.support
#print axioms Diagram.reduce
#print axioms Diagram.canonical
#print axioms Diagram.applyOrdered
#print axioms Diagram.applyAt
#print axioms Diagram.algebra
#print axioms Diagram.exactDiagram
#print axioms Diagram.actionBit
#print axioms Diagram.sameHandle
#print axioms Diagram.needReduction
#print axioms narrowAt
#print axioms appendAt
#print axioms scanAt
#print axioms scanStep
#print axioms Prefix.orderMatters

end Lion.Family
