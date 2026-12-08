-- tools/extract/fixture/Disproof.lean (core Lean only, no Mathlib)
import Lean  -- as in Fixture.lean: real proofs get Lean through Mathlib
-- LeftToSolve names the main theorem OMA.disproof when the result refutes the conjecture.
theorem OMA.disproof : ¬ (∀ n : Nat, n = 0) := by
  intro h
  exact absurd (h 1) (by decide)
