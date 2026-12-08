---
node: "58e8efffb45f2874"
level: full
lease: Ldbumoporoszp
leanRefs:
  - "OMA.BoundedGap.Q7"
---

The conjecture only speaks about matrices with a positive Perron root, so the counterexample must have one. This step shows that $r = 1$ qualifies.

Expanding $\det(xI - A)$ along the first row gives $(x - 1)$ times the determinant of the lower $2 \times 2$ block, which is $x^2 - \tfrac14$. Factoring,
$$\chi_A(x) = (x - 1)\bigl(x - \tfrac12\bigr)\bigl(x + \tfrac12\bigr).$$

So the eigenvalues of $A$, real or complex, are exactly $1$, $\tfrac12$ and $-\tfrac12$. Then:

- $r = 1$ is positive;
- it is a root of the characteristic polynomial;
- every complex root $z$ is one of the three numbers above, so $|z| \le 1 = r$.

These are the three conditions in the definition of a positive Perron root, which is why the conjecture applies to $A$ at all.
