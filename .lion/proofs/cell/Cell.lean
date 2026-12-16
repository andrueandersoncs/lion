import Std

/- GF.CELL. Finite public request trees. Repeated occurrences of a request
   can receive different replies. Failure and blockage are terminal.
   Local binding, assignment and reading an initialized private cell
   make no public request in the model. -/
namespace Lion.Cell

inductive Tree (Q E A : Type) where
  | ret (value : A)
  | fail (reason : E)
  | blocked
  | ask (name : Q) (yes no : Tree Q E A)

open Tree

variable {Q E A B C V : Type}

def bind : Tree Q E A → (A → Tree Q E B) → Tree Q E B
  | ret a,k => k a
  | fail e,_ => fail e
  | blocked,_ => blocked
  | ask q l r,k => ask q (bind l k) (bind r k)

theorem bindCongr (p : Tree Q E A) {f g : A → Tree Q E B}
    (agree : ∀ a, f a = g a) : bind p f = bind p g := by
  induction p with
  | ret a => exact agree a
  | fail | blocked => rfl
  | ask _ _ _ l r => rw [bind,bind,l,r]

theorem pureRight (p : Tree Q E A) : bind p ret = p := by
  induction p with
  | ret | fail | blocked => rfl
  | ask _ _ _ l r => rw [bind,l,r]

theorem sequence (p : Tree Q E A) (f : A → Tree Q E B) (g : B → Tree Q E C) :
    bind (bind p f) g = bind p (fun a => bind (f a) g) := by
  induction p with
  | ret | fail | blocked => rfl
  | ask _ _ _ l r => rw [bind,bind,bind,l,r]

abbrev Bit (Q E : Type) := Tree Q E Bool

def choose (g : Bit Q E) (y n : Tree Q E A) :=
  bind g fun b => if b then y else n

def imp (a b : Bit Q E) := choose a b (ret true)
def neg (a : Bit Q E) := imp a (ret false)
def both (a b : Bit Q E) := neg (imp a (neg b))

-- Only the saved value is mentioned twice, never the request itself.
def formula (saved y n : Bit Q E) :=
  both (imp saved y) (imp (neg saved) n)

def savedGuard (g y n : Bit Q E) := bind g fun b => formula (ret b) y n

theorem twice (p : Bit Q E) : neg (neg p) = p := by
  unfold neg imp choose
  rw [sequence]
  -- Reduce the continuation on each possible Boolean reply.
  refine Eq.trans ?_ (pureRight p)
  apply bindCongr
  intro b
  cases b <;> rfl

theorem whenTrue (p : Bit Q E) : both p (ret true) = p := twice p
theorem whenFalse (p : Bit Q E) : both (ret true) p = p := twice p

theorem booleanChoice (g y n : Bit Q E) : savedGuard g y n = choose g y n := by
  apply bindCongr
  intro b
  cases b
  · exact whenFalse n
  · exact whenTrue y

-- A private store contains either no result or a single payload. Public
-- observers see neither the final store nor any intermediate assignment.
abbrev Local (Q E A X : Type) := Option A → Tree Q E (X × Option A)

def localBind (p : Local Q E A B) (f : B → Local Q E A C) : Local Q E A C :=
  fun s => bind (p s) (fun z => f z.1 z.2)

def pureLocal (x : B) : Local Q E A B := fun s => ret (x,s)

def lift (p : Tree Q E B) : Local Q E A B :=
  fun s => bind p (fun b => ret (b,s))

def put (a : A) : Local Q E A Bool := fun _ => ret (false,some a)
def get : Local Q E A A
  | some a => ret (a,some a)
  | none => blocked

def localImp (p q : Local Q E A Bool) :=
  localBind p (fun b => if b then q else pureLocal true)

def write (p : Local Q E A A) := localBind p put

def body (g : Local Q E A Bool) (y n : Local Q E A A) : Local Q E A A :=
  localBind (localImp (localImp g (write y)) (write n)) (fun _ => get)

def resume (p : Local Q E A B) (k : B → Option A → Tree Q E C) (s : Option A) :=
  bind (p s) (fun z => k z.1 z.2)

def erase (p : Local Q E A B) := resume p (fun b _ => ret b)
def privateAt (p : Local Q E A B) (public : Tree Q E B) :=
  ∀ s, erase p s = public

theorem lifted (p : Tree Q E B) : privateAt (A := A) (lift p) p := by
  intro s
  unfold erase resume lift
  rw [sequence]
  exact pureRight p

-- Public behavior can ignore even a privately changed store if the
-- continuation's observation is independent of its contents.
theorem hide {p : Local Q E A B} {public : Tree Q E B}
    (safe : privateAt p public) (s : Option A)
    (k : B → Option A → Tree Q E C) (f : B → Tree Q E C)
    (ignores : ∀ b t, k b t = f b) :
    resume p k s = bind public f := by
  rw [← safe s]
  unfold erase resume
  rw [sequence]
  exact bindCongr _ (fun z => ignores z.1 z.2)

theorem thenResume (p : Local Q E A B) (f : B → Local Q E A C)
    (k : C → Option A → Tree Q E V) (s : Option A) :
    resume (localBind p f) k s = resume p (fun b => resume (f b) k) s :=
  sequence _ _ _

theorem afterImp (p q : Local Q E A Bool) (k : Bool → Option A → Tree Q E C)
    (s : Option A) :
    resume (localImp p q) k s =
      resume p (fun b t => if b then resume q k t else k true t) s := by
  rw [localImp,thenResume]
  apply bindCongr
  rintro ⟨b,t⟩
  cases b <;> rfl

theorem afterWrite {p : Local Q E A A} {public : Tree Q E A}
    (safe : privateAt p public) (s : Option A) (k : Bool → Option A → Tree Q E A)
    (reads : ∀ a, k false (some a) = ret a) : resume (write p) k s = public := by
  rw [write,thenResume]
  exact (hide safe s _ ret (fun b _ => reads b)).trans (pureRight public)

theorem cellChoice {g : Local Q E A Bool} {y n : Local Q E A A}
    {guard : Bit Q E} {yes no : Tree Q E A}
    (hg : privateAt g guard) (hy : privateAt y yes) (hn : privateAt n no)
    (s : Option A) : erase (body g y n) s = choose guard yes no := by
  rw [erase,body,thenResume,afterImp,afterImp]
  apply hide hg
  intro b t
  let readBack : Bool → Option A → Tree Q E A := fun _ => erase get
  cases b
  · exact afterWrite hn t readBack (fun _ => rfl)
  · exact afterWrite hy t
      (fun v u => if v then resume (write n) readBack u else readBack true u)
      (fun _ => rfl)

theorem arbitraryChoice (g : Bit Q E) (y n : Tree Q E A) :
    erase (body (lift g) (lift y) (lift n)) none = choose g y n :=
  cellChoice (lifted g) (lifted y) (lifted n) none

namespace Pure

-- Two disjoint sorts, even if payload values happen to be Booleans.
-- Lexical bindings can save values of either sort. A test can inspect
-- any two values, but the only operations yielding payloads have payload
-- inputs exclusively. There are no effects or Boolean-to-data eliminators.
inductive Kind where
  | bit | data

def Val (A : Type) : Kind → Type
  | .bit => Bool
  | .data => A

inductive Expr (A : Type) : Kind → Type where
  | literal {s} (x : Val A s) : Expr A s
  | flag (i : Nat) : Expr A .bit
  | datum (i : Nat) : Expr A .data
  | test {s t} (op : Val A s → Val A t → Bool) (p : Expr A s) (q : Expr A t) :
      Expr A .bit
  | pair (op : A → A → A) (p q : Expr A .data) : Expr A .data
  | letBit {s} (rhs : Expr A .bit) (body : Expr A s) : Expr A s
  | letData {s} (rhs : Expr A .data) (body : Expr A s) : Expr A s

def extend (a : A) (xs : Nat → A) : Nat → A
  | 0 => a
  | i+1 => xs i

def eval : {s : Kind} → Expr A s → (Nat → Bool) → (Nat → A) → Val A s
  | _,.literal x,_,_ => x
  | _,.flag i,b,_ => b i
  | _,.datum i,_,d => d i
  | _,.test op p q,b,d => op (eval p b d) (eval q b d)
  | _,.pair op p q,b,d => op (eval p b d) (eval q b d)
  | _,.letBit p q,b,d => eval q (extend (eval p b d) b) d
  | _,.letData p q,b,d => eval q b (extend (eval p b d) d)

def Related (A : Type) : (s : Kind) → Val A s → Val A s → Prop
  | .bit,_,_ => True
  | .data,x,y => x = y

theorem independent {s : Kind} (e : Expr A s) (b c : Nat → Bool) (d : Nat → A) :
    Related A s (eval e b d) (eval e c d) := by
  induction e generalizing b c d with
  | @literal s x => cases s <;> first | rfl | trivial
  | flag | test => trivial
  | datum => rfl
  | pair op p q hp hq =>
    have l : eval p b d = eval p c d := hp b c d
    have r : eval q b d = eval q c d := hq b c d
    rw [eval,eval,l,r]
    rfl
  | letBit p q _ hq => exact hq _ _ d
  | letData p q hp hq =>
    have eq : eval p b d = eval p c d := hp b c d
    rw [eval,eval,eq]
    exact hq _ _ _

theorem noSelector (e : Expr A .data) (d : Nat → A) {y n : A} (diff : y ≠ n) :
    ¬ ∀ b : Bool, eval e (fun _ => b) d = (if b then y else n) := by
  intro h
  have eq : eval e (fun _ => true) d = eval e (fun _ => false) d :=
    independent e _ _ _
  exact diff ((h true).symm.trans (eq.trans (h false)))

end Pure

namespace Example

-- A single name suffices to separate saving the selected occurrence
-- from remembering the first reply to that name throughout the program.
abbrev Test := Bit Unit Unit
def x : Test := ask () (ret true) (ret false)
def constant (b : Bool) : Test → Test
  | ask _ y n => if b then constant b y else constant b n
  | p => p

def memo : Test → Test
  | ask q y n => ask q (constant true y) (constant false n)
  | p => p

def feed : Test → List Bool → Test
  | ask _ y _,true :: xs => feed y xs
  | ask _ _ n,false :: xs => feed n xs
  | p,_ => p

theorem globalReuse :
    let p := savedGuard x x (ret true)
    feed p [true,false] = ret false ∧ feed (memo p) [true,false] = ret true :=
  ⟨rfl,rfl⟩

theorem replayGuard :
    feed (savedGuard x (ret true) (ret false)) [false,true] = ret false ∧
    feed (formula x (ret true) (ret false)) [false,true] = ret true :=
  ⟨rfl,rfl⟩

-- A dynamically named variable has value 7 outside. Inlining the branch
-- inside a binding of the same name reveals its initial null instead.
abbrev Payload := Option Nat
def capture : Local Unit Unit Payload Payload := fun slot => ret (slot.getD none,slot)
def outer : Tree Unit Unit Payload := ret (some 7)
def pass : Test := ret true

theorem exposed :
    erase (body (lift pass) capture (lift blocked)) none = ret none ∧
    choose pass outer blocked = ret (some 7) ∧ ¬ privateAt capture outer := by
  refine ⟨rfl,rfl,?_⟩
  intro h
  cases h none

theorem isolated :
    erase (body (lift pass) (lift outer) (lift blocked)) none = ret (some 7) :=
  arbitraryChoice pass outer blocked

end Example

#print axioms bindCongr
#print axioms pureRight
#print axioms sequence
#print axioms twice
#print axioms booleanChoice
#print axioms lifted
#print axioms hide
#print axioms thenResume
#print axioms afterImp
#print axioms afterWrite
#print axioms cellChoice
#print axioms arbitraryChoice
#print axioms Pure.independent
#print axioms Pure.noSelector
#print axioms Example.globalReuse
#print axioms Example.replayGuard
#print axioms Example.exposed
#print axioms Example.isolated
end Lion.Cell
