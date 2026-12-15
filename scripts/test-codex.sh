#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
root=$PWD
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export PI_TEST_HOST="${PI_TEST_HOST:-${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/install/releases/$(pi --version)}"
test -d "$PI_TEST_HOST/node_modules/@earendil-works/pi-ai" || {
    echo 'Set PI_TEST_HOST to the Pi release directory containing node_modules.' >&2
    exit 1
}
export PI_CODING_AGENT_DIR="$work/agent"
pkg="$PI_CODING_AGENT_DIR/npm/node_modules/pi-codex-compaction"
mkdir -p "$pkg"
if [ -n "${PIUP_ORIGINALS:-}" ]; then
    cp -R "$PIUP_ORIGINALS/pi-codex-compaction/." "$pkg/"
else
    (cd "$work" && archive=$(npm pack pi-codex-compaction@0.3.1 --offline --ignore-scripts --silent) &&
        tar -xzf "$archive" -C "$pkg" --strip-components=1)
fi
# Compare a fresh install with an upgrade from the first personal patch.
cp -R "$pkg" "$work/old"
node plugins.mjs --apply compact
export COMPACT_FIXTURE="$work/fixture"
mv "$pkg" "$COMPACT_FIXTURE"
mv "$work/old" "$pkg"
(cd "$pkg" && git apply --no-index "$root/patches/plugins/compact.patch")
node plugins.mjs --apply compact
node plugins.mjs --apply compact
diff -r "$pkg" "$COMPACT_FIXTURE"
node --test scripts/codex.integration.mjs
