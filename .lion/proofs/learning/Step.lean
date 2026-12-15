import Std

/- STEP.1. Every possible outcome terminates. A step with no outcomes is
   blocked. Only the report is visible when choosing the next answer. -/
namespace Step

variable {W O V P X A : Type}

def Enabled (T : W → O → V → Prop) (w : W) := ∃ o v, T w o v

def Before (T : W → O → V → Prop) (Q : V → A → Prop) (w : W) (f : O → A) :=
  Enabled T w ∧ ∀ o v, T w o v → Q v (f o)

def After (T : W → O → V → Prop) (S : W → Prop) (o : O) (v : V) :=
  ∃ w, S w ∧ T w o v

-- Unreachable reports need a default only because f is a total function.
theorem policy_iff [Nonempty A] (T : W → O → V → Prop) (Q : V → A → Prop) (S : W → Prop) :
    (∃ f, ∀ w, S w → Before T Q w f) ↔
      (∀ w, S w → Enabled T w) ∧
      ∀ o, (∃ v, After T S o v) → ∃ a, ∀ v, After T S o v → Q v a := by
  constructor
  · rintro ⟨f, hf⟩
    refine ⟨fun w sw => (hf w sw).1, fun o _ => ⟨f o, ?_⟩⟩
    rintro v ⟨w, sw, t⟩
    exact (hf w sw).2 o v t
  · rintro ⟨enabled, solve⟩
    have each : ∀ o, ∃ a, ∀ v, After T S o v → Q v a := by
      intro o
      by_cases seen : ∃ v, After T S o v
      · exact solve o seen
      · exact ⟨Classical.choice ‹Nonempty A›, fun v h => (seen ⟨v, h⟩).elim⟩
    obtain ⟨f, hf⟩ := Classical.axiomOfChoice each
    exact ⟨f, fun w sw => ⟨enabled w sw, fun o v t => hf o v ⟨w, sw, t⟩⟩⟩

-- Restrict ordinary paths to inputs where every first outcome can continue.
def seq (T : W → O → V → Prop) (U : V → P → X → Prop) (w : W) (r : O × P) (x : X) :=
  (∀ o v, T w o v → Enabled U v) ∧ ∃ v, T w r.1 v ∧ U v r.2 x

theorem seq_iff (T : W → O → V → Prop) (U : V → P → X → Prop)
    (Q : X → A → Prop) (w : W) (f : O × P → A) :
    Before (seq T U) Q w f ↔ Before T (Before U Q) w (fun o p => f (o, p)) := by
  constructor
  · rintro ⟨⟨⟨o, p⟩, x, ready, v, t, _⟩, valid⟩
    exact ⟨⟨o, v, t⟩, fun i y h => ⟨ready i y h,
      fun j z k => valid (i, j) z ⟨ready, y, h, k⟩⟩⟩
  · rintro ⟨⟨o, v, t⟩, next⟩
    obtain ⟨p, x, u⟩ := (next o v t).1
    refine ⟨⟨(o, p), x, fun i y h => (next i y h).1, v, t, u⟩, ?_⟩
    rintro ⟨i, j⟩ z ⟨_, y, h, k⟩
    exact (next i y h).2 j z k

def readOnly (R : W → O → Prop) (w : W) (o : O) (v : W) := R w o ∧ v = w

theorem read_iff (R : W → O → Prop) (Q : W → A → Prop) (f : O → A)
    (total : ∀ w, ∃ o, R w o) :
    (∀ w, Before (readOnly R) Q w f) ↔ ∀ w o, R w o → Q w (f o) := by
  constructor
  · exact fun h w o r => (h w).2 o w ⟨r, rfl⟩
  · intro h w
    obtain ⟨o, r⟩ := total w
    refine ⟨⟨o, w, r, rfl⟩, ?_⟩
    rintro i v ⟨s, same⟩
    rw [same]
    exact h w i s

#print axioms policy_iff
#print axioms seq_iff
#print axioms read_iff

end Step
