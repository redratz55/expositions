#!/usr/bin/env bash
# Usage: OMA_FC=<formal-conjectures checkout> tools/extract/extract.sh <upstream_checkout> <proof_id>
# Prints one Graph JSON object on stdout. Exit 2 if upstream tools/check.sh does not accept the proof,
# exit 3 if OMA_FC is not at the formal-conjectures commit upstream pins (data/catalog.json).
set -euo pipefail
[ $# -eq 2 ] || { echo "usage: extract.sh <upstream_checkout> <proof_id>" >&2; exit 64; }
UP="$(cd "$1" && pwd)"; ID="$2"
HERE="$(cd "$(dirname "$0")" && pwd)"
[[ "$ID" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "bad proof id: $ID" >&2; exit 64; }
: "${OMA_FC:?set OMA_FC to the formal-conjectures checkout (see upstream VERIFY.md)}"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

# 0. Statements are pretty-printed against Mathlib, so the graph (and its hash) depends on the
#    formal-conjectures version. Extract and verify must both use the commit upstream pins.
PIN="$(jq -r '.meta.upstreamCommit // empty' "$UP/data/catalog.json" 2>/dev/null || true)"
HAVE="$(git -C "$OMA_FC" rev-parse HEAD 2>/dev/null || true)"
if [ -z "$PIN" ] || [ "$HAVE" != "$PIN" ]; then
  echo "formal-conjectures at $OMA_FC is at ${HAVE:-unknown}, but upstream pins ${PIN:-nothing}." >&2
  echo "Check out the pinned commit (see upstream VERIFY.md) before extracting." >&2
  exit 3
fi

# 1. Upstream's own checker: stages the statement library the proof imports, and must accept the proof.
(cd "$UP" && OMA_FC="$OMA_FC" tools/check.sh "proofs/$ID.lean" "$TMP/verdict.json") >&2 || true
VERDICT="$(jq -r '.verdict // empty' "$TMP/verdict.json" 2>/dev/null || true)"
[ "$VERDICT" = accepted ] || { echo "check.sh verdict: ${VERDICT:-none}; not extracting" >&2; exit 2; }

# 2. Compile the proof with the dump appended, in the formal-conjectures environment.
#    Proof files get no extra options in check.sh (its OPTS array is empty for type "proof").
cat "$UP/proofs/$ID.lean" "$HERE/Dump.lean" > "$TMP/Sub.lean"
MSGS="$(cd "$OMA_FC" && lake env lean --json "$TMP/Sub.lean")" || { echo "$MSGS" >&2; echo "lean failed" >&2; exit 1; }

# 3. Take the graph message and wrap it.
GRAPH="$(printf '%s\n' "$MSGS" | jq -r 'select(.data | startswith("EXPOSITIONS_GRAPH ")) | .data | ltrimstr("EXPOSITIONS_GRAPH ")')"
[ "$(printf '%s\n' "$GRAPH" | grep -c .)" = 1 ] || { echo "expected exactly one EXPOSITIONS_GRAPH message" >&2; exit 1; }
printf '%s' "$GRAPH" | jq -S --arg id "$ID" '{proofId: $id, extractorVersion: "0.1.0"} + .'
