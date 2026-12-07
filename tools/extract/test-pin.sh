#!/usr/bin/env bash
# extract.sh must refuse a formal-conjectures checkout that is not at upstream's pinned commit:
# graphs from different Mathlib versions hash differently and would freeze the proof.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/up/data" "$TMP/up/tools" "$TMP/fc"
printf '#!/usr/bin/env bash\necho check.sh-ran >&2; exit 0\n' > "$TMP/up/tools/check.sh"; chmod +x "$TMP/up/tools/check.sh"
git -C "$TMP/fc" init -q
git -C "$TMP/fc" -c user.name=t -c user.email=t@t commit -q --allow-empty -m one
printf '{"meta":{"upstreamCommit":"%s"}}' 0000000000000000000000000000000000000000 > "$TMP/up/data/catalog.json"
set +e
OUT="$(OMA_FC="$TMP/fc" bash "$HERE/extract.sh" "$TMP/up" some-proof 2>&1)"; RC=$?
set -e
[ "$RC" = 3 ] || { echo "$OUT" >&2; echo "pin check: FAIL (exit $RC, want 3)" >&2; exit 1; }
case "$OUT" in *check.sh-ran*) echo "pin check: FAIL (check.sh ran)" >&2; exit 1 ;; esac
case "$OUT" in *formal-conjectures*) ;; *) echo "$OUT" >&2; echo "pin check: FAIL (message)" >&2; exit 1 ;; esac
echo "extractor pin check: ok"
