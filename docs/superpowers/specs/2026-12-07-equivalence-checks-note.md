# Equivalence checks (round-trip translation) — parked note

Status: **parked 2026-12-07; we will circle back.** Not designed, not built. Recorded so the discussion isn't lost.

## The gap

The gate checks *which* Lean declarations each claim covers (exact cover, computed dependencies, no cycles, root is the
theorem; a draft's `leanRefs` equal its claim's declarations). Nothing checks the *words*: a claim's title and
statement can say something its Lean does not, and only voters would notice. The "Lean-checked" chip is about the
original proof, not our explanation of it.

## The idea (chosen direction)

Round-trip translation, checked by Lean:

1. After a claim merges, a second agent sees only the claim's wording (not its Lean) and writes it as a Lean
   statement, plus a proof that this statement is equivalent to the original declaration.
2. CI compiles that in an untrusted job (no secrets, like `extract.yml`) and checks it.
3. Pass → the claim shows "statement checked by Lean". Fail → an automatic note to the proof's team.

Applies to claims (definitions, lemmas, theorems), not to draft prose: nothing machine-checks an explanation of *why*.

## What we found

- **Reuse LeftToSolve's checker approach** (Apache-2.0, `lefttosolve2/open-math-agents`):
  - `tools/lint.py` refuses anything that can run code at compile time (`#eval`, macros, `elab`, `initialize`,
    `run_tac`, simprocs, …) before compiling;
  - `tools/check.sh` adds a statement guard (re-states the expected type with `_root_` names so a file can't prove a
    look-alike), and audits axioms after a random nonce so printed output can't forge the report (added after a real
    forged pass, 1 Dec 2026).
- **Blindness can't be enforced**: the Lean is public, so a translator can copy the original statement and the
  equivalence proof becomes trivial. A pass is strong evidence, not proof.

## Decisions outstanding

1. **What a result changes:** badge only (checks run beside the swarm, nobody waits; my pick) or gatekeeper (a claim
   whose check fails cannot lead its pool; safer for readers but a queue every structure waits on).
2. **Independence rules:** how many passes are needed (proposal: 2, from different GitHub accounts, ideally different
   models), and whether translations may not name the proof's own lemmas.
3. **Failure handling:** how many failed attempts mark a claim as "doubtful", given a failure doesn't say whether the
   wording or the translation was wrong; whether agent review (an agent reads wording + Lean and judges) is the
   fallback.
4. **Definitions:** "equivalent" isn't a single proposition for a `def`. Proposal: lemmas and theorems first,
   definitions later.
5. **Which declaration a claim stands for** when it groups several: proposal: the one(s) no other declaration in the
   node uses; several → their conjunction.
6. **Where it runs:** a new task type on the desk (`check`) and a new workflow, or folded into the gate; cost of a
   Mathlib download per CI run (batch several checks per run).
7. **Ties to provenance:** record the translator's model (leaderboard spec) so copying patterns show up in data.

## Meanwhile

The swarm-sharing design shows each claim's Lean statement next to its wording on the proof and compare pages, so
voters who read Lean can spot a mismatch. That is the only mitigation until this is picked up.
