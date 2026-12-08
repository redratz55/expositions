-- tools/extract/fixture/Split.lean: `split` on a `match` makes Lean add helpers such as
-- `Fix.sw.match_1.splitter` (arxiv-2404.06445 hit this). They must never show up as nodes or deps.
import Lean
namespace Fix
def sw (n : Nat) : Nat := match n with | 0 => 1 | _ + 1 => 2
theorem sw_pos (n : Nat) : 0 < sw n := by unfold sw; split <;> decide
end Fix
theorem OMA.solution : ∀ n, 0 < Fix.sw n := Fix.sw_pos
