#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
root=$PWD
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export PIUP_ORIGINALS="$work/originals"
export CC_ORIGINAL="$PIUP_ORIGINALS/pi-cc-extensions/extensions/feature/shell/footer.ts"
node --input-type=module -e 'import { specs } from "./scripts/patches.mjs"; for (const p of Object.values(specs)) console.log(p.package, p.version)' > "$work/packages"
while read -r name version; do
    dir="$PIUP_ORIGINALS/$name"
    mkdir -p "$dir"
    (cd "$work" && archive=$(npm pack "$name@$version" --offline --ignore-scripts --silent) && tar -xzf "$archive" -C "$dir" --strip-components=1)
done < "$work/packages"
node --test "$root/test.mjs" "$root/piup.test.mjs"
