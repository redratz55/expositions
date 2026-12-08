---
node: "776d48daad0d1b41"
level: summary
lease: Lid43ao23f6sx
leanRefs:
  - "OMA.disproof"
---

The question asked whether the normalized gaps between consecutive eigenvalues of $(A^{\top})^k A^k / r^{2k}$ always rise and then fall, for a non-negative matrix $A$ with Perron root $r$. They need not.

The counterexample is a $3 \times 3$ matrix that keeps one coordinate fixed and swaps the other two with weight $\tfrac14$. Its Perron root is $1$. Its powers alternate between a diagonal shape and a swapped shape, so the Gram matrices are diagonal at every time, and their eigenvalues can be read off directly. At even times the two smaller eigenvalues are equal, and at odd times they differ by a factor of $16$. The gap between them therefore drops to $0$ and jumps back up again forever, so it never settles into falling.
