---
node: "62806aa0ced330bf"
level: full
lease: Lzawf7dlo7bak
leanRefs:
  - "OMA.BoundedGap.A"
  - "OMA.BoundedGap.Q0"
---

The whole disproof runs on one small example, so it pays to see why this matrix was chosen.

$A$ has non-negative entries, as the conjecture requires. It does two separate things. The first coordinate is simply kept: $A e_1 = e_1$. The other two coordinates are swapped, with a weight: $A$ sends $e_2$ to $\tfrac14 e_3$ and $e_3$ to $e_2$. Doing the swap twice brings each of those coordinates back to itself, scaled by $\tfrac14$.

So the first coordinate never shrinks, while the other two shrink by a factor $4$ every two steps, and in between they sit in swapped positions. The numbers $q_m = (1/4)^m$ record that shrinking: after $2m$ steps the swapped block has been scaled by $q_m$.

This "period two" behaviour is the point of the example. The conjecture expects the normalized spectral gaps to settle into a single rise-then-fall pattern; a matrix that keeps flipping between two shapes forever will make the gap flip as well.
