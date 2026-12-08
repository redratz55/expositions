#!/usr/bin/env bash
# Fixture test for the extractor: core Lean only, no Mathlib.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
FIX="$HERE/fixture"
[ -f "$HERE/Dump.lean" ] || { echo "extractor fixture: FAIL (Dump.lean missing)" >&2; exit 1; }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
cat "$FIX/Fixture.lean" "$HERE/Dump.lean" > "$TMP/Sub.lean"
cp "$FIX/lean-toolchain" "$TMP/lean-toolchain"
MSGS="$(cd "$TMP" && lean --json Sub.lean)" || { echo "$MSGS" >&2; echo "extractor fixture: FAIL (lean)" >&2; exit 1; }
GRAPH="$(printf '%s\n' "$MSGS" | jq -r 'select(.data | startswith("EXPOSITIONS_GRAPH ")) | .data | ltrimstr("EXPOSITIONS_GRAPH ")')"
[ "$(printf '%s\n' "$GRAPH" | grep -c .)" = 1 ] || { echo "$MSGS" >&2; echo "extractor fixture: FAIL (expected one graph message)" >&2; exit 1; }
got="$(printf '%s' "$GRAPH" | jq -cS '[.nodes[]|{id,kind,deps}]')"
want="$(jq -cS . "$FIX/expected-nodes.json")"
[ "$got" = "$want" ] || { echo "got:  $got" >&2; echo "want: $want" >&2; echo "extractor fixture: FAIL (nodes)" >&2; exit 1; }
printf '%s' "$GRAPH" | jq -e '.root == "OMA.solution"' >/dev/null || { echo "extractor fixture: FAIL (root)" >&2; exit 1; }
printf '%s' "$GRAPH" | jq -e '(.premises | length > 0) and (.premises == (.premises | sort))' >/dev/null \
  || { echo "extractor fixture: FAIL (premises)" >&2; exit 1; }

# A disproof's main theorem is OMA.disproof, and the graph's root must say so.
cat "$FIX/Disproof.lean" "$HERE/Dump.lean" > "$TMP/Dis.lean"
MSGS="$(cd "$TMP" && lean --json Dis.lean)" || { echo "$MSGS" >&2; echo "extractor fixture: FAIL (lean, disproof)" >&2; exit 1; }
printf '%s\n' "$MSGS" | jq -r 'select(.data | startswith("EXPOSITIONS_GRAPH ")) | .data | ltrimstr("EXPOSITIONS_GRAPH ")' \
  | jq -e '.root == "OMA.disproof" and (.nodes | map(.id) | index("OMA.disproof") != null)' >/dev/null \
  || { echo "$MSGS" >&2; echo "extractor fixture: FAIL (disproof root)" >&2; exit 1; }

# Every dep is a node, and Lean's generated helpers (match_N, splitter, ...) are never nodes.
cat "$FIX/Split.lean" "$HERE/Dump.lean" > "$TMP/Split.lean"
MSGS="$(cd "$TMP" && lean --json Split.lean)" || { echo "$MSGS" >&2; echo "extractor fixture: FAIL (lean, split)" >&2; exit 1; }
printf '%s\n' "$MSGS" | jq -r 'select(.data | startswith("EXPOSITIONS_GRAPH ")) | .data | ltrimstr("EXPOSITIONS_GRAPH ")' \
  | jq -e '(.nodes | map(.id)) as $ids
      | (($ids | sort) == ["Fix.sw", "Fix.sw_pos", "OMA.solution"])
        and all(.nodes[]; all(.deps[]; . as $d | $ids | index($d) != null))' >/dev/null \
  || { echo "$MSGS" >&2; echo "extractor fixture: FAIL (split helpers leaked into the graph)" >&2; exit 1; }
echo "extractor fixture: ok"
