---
node: "1b3423eb7c43a770"
level: full
lease: Loqs3m7kzewmj
leanRefs:
  - "OMA.BoundedGap.E"
  - "OMA.BoundedGap.O"
  - "OMA.BoundedGap.Q6"
  - "OMA.BoundedGap.Q3"
  - "OMA.BoundedGap.Q4"
---

This step computes every power of $A$ exactly, which is what makes the later eigenvalue claims checkable by hand.

**Even powers.** Squaring $A$ undoes the swap: $A^2$ is diagonal with entries $1, \tfrac14, \tfrac14$. Each further pair of factors multiplies the last two diagonal entries by another $\tfrac14$, so by induction on $m$,
$$A^{2m} = \operatorname{diag}(1,\ q_m,\ q_m), \qquad q_m = (1/4)^m.$$
For $m = 0$ this is the identity, as it should be.

**Odd powers.** One more factor of $A$ applies the swap once to that diagonal matrix:
$$A^{2m+1} = A^{2m} A = \begin{pmatrix} 1 & 0 & 0 \\ 0 & 0 & q_m \\ 0 & q_m/4 & 0 \end{pmatrix}.$$

In the Lean proof these two shapes are named $E(t)$ (diagonal, with $t$ in the last two places) and $O(t)$ (the weighted swap scaled by $t$). The lemmas say $A^{2m} = E(q_m)$ and $A^{2m+1} = O(q_m)$; both are checked entry by entry on the $3 \times 3$ grid. A small helper lemma only tells Lean how to read the third entry of a vector written as a list.
