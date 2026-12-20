#!/usr/bin/env bash
set -euo pipefail
root=$(cd -- "$(dirname -- "$0")/.." && pwd -P)
dest=${1:-$root/data}
repo=namvt48/market-replay-data
fail() { echo "$*" >&2; exit 1; }
(( $# <= 1 )) || fail 'Usage: bash deploy/download-data.sh [directory]'
[[ ! -L $dest ]] || fail 'Refusing a symlink destination'
if [[ ! -e $dest/.git ]]; then
    tag=$(gh release view -R "$repo" --json tagName --jq .tagName)
    [[ $tag =~ ^snapshot-[0-9][A-Za-z0-9.-]*$ ]] || fail 'Unexpected data release tag'
    gh repo clone "$repo" "$dest" -- --depth=1 --branch "$tag" --single-branch
fi
cd -- "$dest"
[[ $(git rev-parse --show-toplevel) == "$(pwd -P)" ]] || fail 'Not a standalone data checkout'
remote=$(git remote get-url origin)
[[ $remote == "git@github.com:$repo.git" || $remote == "https://github.com/$repo.git" || $remote == "https://github.com/$repo" ]] || fail 'Unexpected data remote'
[[ -f download.sh && ! -L download.sh && -f manifest.json && ! -L manifest.json ]] || fail 'Expected a release-based data checkout'
git ls-files --error-unmatch download.sh manifest.json >/dev/null
git diff --quiet HEAD -- download.sh manifest.json || fail 'Review local changes to the downloader or manifest first'
exec bash ./download.sh
