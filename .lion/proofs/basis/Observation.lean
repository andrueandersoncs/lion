/- Equality of replies after each finite prefix. Reads are self-loops.
   Both parts of a joint observation use the very same successor. -/
namespace Observation
variable {S A O P K : Type}

def Determines (q : S → O) (r : S → P) : Prop :=
  ∀ s t, q s = q t → r s = r t

-- On the image, even an empty domain needs no default result. This
-- set-theoretic factorization is not an algorithm for synthesizing the map.
def Image (q : S → O) := {o : O // ∃ s, q s = o}
def project (q : S → O) (s : S) : Image q := ⟨q s, s, rfl⟩

theorem factors (q : S → O) (r : S → P) :
    Determines q r ↔ ∃ f : Image q → P, ∀ s, f (project q s) = r s := by
  constructor
  · intro h
    exact ⟨fun o => r (Classical.choose o.property),
      fun s => h _ s (Classical.choose_spec (project q s).property)⟩
  · rintro ⟨f, hf⟩ s t h
    have e : project q s = project q t := Subtype.ext h
    exact (hf s).symm.trans ((congrArg f e).trans (hf t))

variable (step : S → A → S)
def after (s : S) : List A → S
  | [] => s
  | a :: w => after (step s a) w

def profile (out : S → A → O) (s : S) (w : List A) :=
  out (after step s w)

variable (out : S → A → O) (other : S → A → P)
theorem joint (s t : S) :
    profile step (fun x a => (out x a, other x a)) s =
      profile step (fun x a => (out x a, other x a)) t ↔
    profile step out s = profile step out t ∧
    profile step other s = profile step other t := by
  constructor
  · intro h
    exact ⟨funext fun w => funext fun a =>
      congrArg Prod.fst (congrFun (congrFun h w) a),
      funext fun w => funext fun a =>
      congrArg Prod.snd (congrFun (congrFun h w) a)⟩
  · rintro ⟨h, g⟩
    funext w a
    exact Prod.ext (congrFun (congrFun h w) a) (congrFun (congrFun g w) a)

-- Exactly the equalities needed to produce the reply and next key
-- from the current key and request alone.
def Stable (key : S → K) : Prop :=
  Determines key out ∧ ∀ a, Determines key (fun s => key (step s a))

theorem canonical : Stable step out (profile step out) := by
  constructor
  · intro s t h
    exact congrFun h []
  · intro a s t h
    funext w
    exact congrFun h (a :: w)

theorem least (key : S → K) (h : Stable step out key) :
    Determines key (profile step out) := by
  intro s t e
  funext w
  induction w generalizing s t with
  | nil => exact h.1 s t e
  | cons a w ih => exact ih _ _ (h.2 a s t e)

#print axioms factors
#print axioms joint
#print axioms canonical
#print axioms least
end Observation
