#!/usr/bin/env bash
# Updates Blood and its packages to the latest release: workspace.blood, package.lock and blood.sha256, and the code as far as Blood
# can migrate it by itself. Changes nothing if the latest release is already used.
#
#   ./update-blood.sh    needs Linux (x86-64) or WSL, curl and git; afterwards install this version and run the checks of the README

set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

releases=https://github.com/anomalyco/blood/releases
current="$(sed -n 's/^ *toolchain: "\(.*\)"$/\1/p' workspace.blood)"
# The address of the latest release redirects to that of its tag, for example .../releases/tag/v0.0.28.
latest="$(curl -fsSL --retry 3 -o /dev/null -w '%{url_effective}' "$releases/latest")"
latest="${latest##*/v}"

for version in "$current" "$latest"; do
    if [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
        echo "Not a version of Blood: '$version'" >&2
        exit 1
    fi
done
if [[ "$current" == "$latest" ]]; then
    echo "Blood $current is the latest version."
    exit 0
fi
echo "Updating Blood $current to $latest"

temp="$(mktemp -d)"
trap 'rm -rf "$temp"' EXIT
archive="blood-$latest-linux-x86_64.tar.gz"
curl -fsSL --retry 3 -o "$temp/$archive" "$releases/download/v$latest/$archive"
curl -fsSL --retry 3 -o "$temp/SHA256SUMS.txt" "$releases/download/v$latest/SHA256SUMS.txt"
# The name has to match completely, and sha256sum fails if there is no such line.
awk -v name="$archive" '$2 == name' "$temp/SHA256SUMS.txt" > "$temp/blood.sha256"
(cd "$temp" && sha256sum -c blood.sha256 && mkdir blood && tar -xzf "$archive" -C blood)

# "local" keeps the new version from handing over to the one which workspace.blood still asks for.
export BLOOD_TOOLCHAIN=local
"$temp/blood/blood" pkg update
"$temp/blood/blood" rewrite --to "$latest" --from "$current" --apply --allow-dirty
cp "$temp/blood.sha256" blood.sha256

if ! grep -qF "toolchain: \"$latest\"" workspace.blood; then
    echo "Blood did not migrate to $latest completely, see $releases/tag/v$latest" >&2
    exit 1
fi
echo "Updated Blood $current to $latest"
