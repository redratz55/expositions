-- tools/extract/fixture/Fixture.lean (core Lean only, no Mathlib)
import Lean  -- real proofs get Lean through Mathlib; the core-only fixture imports it for Dump.lean
namespace Fix
def double (n : Nat) : Nat := n + n
theorem double_eq (n : Nat) : double n = 2 * n := by unfold double; omega
private theorem two_mul_mod (n : Nat) : 2 * n % 2 = 0 := by omega
theorem double_even (n : Nat) : double n % 2 = 0 := by rw [double_eq]; exact two_mul_mod n
end Fix
theorem OMA.solution : ∀ n, Fix.double n % 2 = 0 := Fix.double_even
