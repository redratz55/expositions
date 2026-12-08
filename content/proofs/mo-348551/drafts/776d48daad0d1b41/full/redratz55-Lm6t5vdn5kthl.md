---
node: "776d48daad0d1b41"
level: full
lease: Lm6t5vdn5kthl
leanRefs:
  - "OMA.disproof"
---

The conjecture says: for every admissible matrix and every adjacent pair of eigenvalues, the normalized gap $g(k) = (s_k(i) - s_k(i+1))/k$ first rises and then, from some time $k_0$ on, never rises again. To refute it, one example and one pair of eigenvalues are enough.

Take the matrix $A$ from the first step, its Perron root $r = 1$, its ordered spectra $s_k$, and the pair formed by the second and third eigenvalues. All the hypotheses hold: $A$ is non-negative, $r = 1$ is a positive Perron root, and $s_k$ is an ordered spectrum of $M_k$ at every positive time.

Suppose some $k_0 > 0$ had $g(k+1) \le g(k)$ for every $k \ge k_0$. Look at the even time $k = 2k_0 \ge k_0$, with $m = k_0$:

- at time $2m$ the second and third eigenvalues are equal, so $g(2m) = 0$;
- at time $2m+1$ they are $q_m^2$ and $q_m^2/16$, so $g(2m+1) = \dfrac{\tfrac{15}{16}\, q_m^2}{2m+1} > 0$.

So $g(2m+1) > g(2m)$, contradicting the assumption. In fact the gap jumps up like this at every even time, forever, so no $k_0$ can work and the gap is not unimodal.
