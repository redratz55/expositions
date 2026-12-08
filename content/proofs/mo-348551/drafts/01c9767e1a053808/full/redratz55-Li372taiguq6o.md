---
node: "01c9767e1a053808"
level: full
lease: Li372taiguq6o
leanRefs:
  - "OMA.BoundedGap.s"
  - "OMA.BoundedGap.Q1"
  - "OMA.BoundedGap.Q2"
  - "OMA.BoundedGap.Q5"
---

The conjecture is about the eigenvalues of the normalized Gram matrices $M_k = r^{-2k} (A^{\top})^k A^k$, listed in decreasing order. With $r = 1$ the normalization does nothing, and the powers computed earlier make $M_k$ diagonal at every time, so its eigenvalues can be read off.

**Even times $k = 2m$.** $A^{2m}$ is diagonal, so
$$M_{2m} = \operatorname{diag}(1,\ q_m^2,\ q_m^2).$$

**Odd times $k = 2m+1$.** Multiplying the swap shape by its transpose gives a diagonal matrix again:
$$M_{2m+1} = \operatorname{diag}\bigl(1,\ q_m^2/16,\ q_m^2\bigr).$$

Sorting each into decreasing order gives the list $s_k$ in the statement, with $m = \lfloor k/2 \rfloor$:
- at even times the last two eigenvalues are equal, both $q_m^2$;
- at odd times they are $q_m^2$ and $q_m^2/16$, which differ.

The list really is decreasing because $0 < q_m \le 1$, so $1 \ge q_m^2 \ge q_m^2/16$. And it lists each eigenvalue with its multiplicity, because the characteristic polynomial of a diagonal matrix is the product of $(x - \text{entry})$ over its diagonal. Those are exactly the two conditions of an ordered spectrum in the statement.
