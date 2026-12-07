-- tools/extract/fixture/Fixture.lean (core Lean only, no Mathlib)
import Lean  -- real proofs get Lean through Mathlib; the core-only fixture imports it for Dump.lean
namespace Fix
def double (n : Nat) : Nat := n + n
theorem double_eq (n : Nat) : double n = 2 * n := by unfold double; omega
theorem double_even (n : Nat) : double n % 2 = 0 := by rw [double_eq]; omega
end Fix
theorem OMA.solution : ∀ n, Fix.double n % 2 = 0 := Fix.double_even
