#!/usr/bin/env bash
# Run only against your own build or a kit authenticated via a trusted channel.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."

version=$(node -p "require('./package.json').version")
react=$(node -p "require('./sdk/package.json').devDependencies.react")
base="kivri-$version"
[[ -z "${KIT_VARIANT:-}" || "$KIT_VARIANT" =~ ^[a-z0-9][a-z0-9-]{0,40}$ ]]
archive="${base}${KIT_VARIANT:+-$KIT_VARIANT}-kit.zip"
digest=$(shasum -a 256 "artifacts/$archive" | cut -d ' ' -f1)
if [[ -n "${KIT_SHA256:-}" && "$KIT_SHA256" != "$digest" ]]; then
  echo 'Kit differs from the trusted digest' >&2
  exit 1
fi
test "$(cat "artifacts/$archive.sha256")" = "$digest  $archive"
echo "Verified $archive ($digest)"

export PLAYWRIGHT_CHANNEL="${PLAYWRIGHT_CHANNEL:-chrome}" COPYFILE_DISABLE=1
export npm_config_userconfig=/dev/null
unset NODE_PATH NODE_AUTH_TOKEN NPM_TOKEN CODEPUSH_ACCESS_KEY CODEPUSH_SERVER_URL
# An inherited log filter can hide Prisma's missing-file signal for a fresh SQLite test.
unset RUST_LOG
tmpdir=$(mktemp -d "${TMPDIR:-/tmp}/kivri-check.XXXXXX")
trap 'rm -rf -- "$tmpdir"' EXIT
unzip -tq "artifacts/$archive"
unzip -q "artifacts/$archive" -d "$tmpdir"
cd "$tmpdir/$base"
shasum -a 256 --quiet -c CONTENTS.sha256
(cd artifacts && shasum -a 256 -c SHA256SUMS)
test -x cli/bin/kivri.mjs
test -x sdk/scripts/bundle-ios.sh
test -x example/android/gradlew

node --version
npm --version
npm run deps:check -- --offline
for project in . site site/mcp sdk example; do
  (cd "$project" && npm ci --no-fund --no-audit --ignore-scripts)
done

npm run deps:check
npm run deps:sbom
npm run format:check
npm --prefix example run tsc
npm --prefix example run lint
npm --prefix example test -- --runInBand --watchman=false
npm run verify
npm run test:example
npm run test:init
node src/demo.mjs
node src/demo-modules.mjs
npm run site:build
npm run docs:build
npm run docs:check
npm run test:mcp
npm run test:browser

# The npm package bytes must be reproducible even after a fresh build.
cp artifacts/SHA256SUMS "$tmpdir/original"
echo 'stale build output' >sdk/dist/stale.js
for mask in 077 022; do
  (umask "$mask" && npm run pack:release)
  cmp "$tmpdir/original" artifacts/SHA256SUMS
done
rm sdk/dist/stale.js
# Same inputs, different local times. A new SBOM would be a different input.
TZ=UTC npm run pack:kit
(cd artifacts && shasum -a 256 -c "$archive.sha256")
cp "artifacts/$archive" "$tmpdir/rebuilt.zip"
TZ=Pacific/Honolulu npm run pack:kit
cmp "$tmpdir/rebuilt.zip" "artifacts/$archive"
(cd artifacts && shasum -a 256 -c "$archive.sha256")

# Exercise the npm consumer paths without workspace or registry fallbacks.
mkdir "$tmpdir/user"
tarballs="$PWD/artifacts"
cd "$tmpdir/user"
echo '{"name":"example-consumer","version":"1.0.0","private":true}' >package.json
npm install --ignore-scripts --offline --no-fund --no-audit \
  "$tarballs/kivri-cli-$version.tgz" "$tarballs/kivri-react-native-sdk-$version.tgz" "react@$react"
test "$(node_modules/.bin/kivri --version)" = "$version"
test -x node_modules/@kivri/react-native-sdk/scripts/bundle-ios.sh
node_modules/.bin/kivri module --help >"$tmpdir/module"
grep -Fq 'module approve|reject' "$tmpdir/module"
node_modules/.bin/kivri --help >"$tmpdir/cli"
grep -Fq 'module release' "$tmpdir/module"
grep -Fq 'kivri deploy --plan' "$tmpdir/cli"
grep -Fq 'kivri bundle list' "$tmpdir/cli"
grep -Fq 'kivri console' "$tmpdir/cli"
test "$(wc -w <"$tmpdir/cli")" -le 70
node_modules/.bin/kivri help all >"$tmpdir/all"
grep -Fq 'module release' "$tmpdir/all"
node_modules/.bin/kivri bundle --help >"$tmpdir/bundle"
grep -Fq 'kivri bundle compare -p ios' "$tmpdir/bundle"
grep -Fq 'kivri bundle recovery v1 -p ios' "$tmpdir/bundle"
grep -Fq -- '--expected-revision' "$tmpdir/bundle"
grep -Fq 'kivri push Wallet 1.0.0' "$tmpdir/cli"
node_modules/.bin/kivri push --help >"$tmpdir/push"
grep -Fq 'kivri link Wallet' "$tmpdir/push"
node - <<'JS'
const assert = require('node:assert/strict');
const { createModuleHost, createClient } = require('@kivri/react-native-sdk');
const { moduleScreen, useConfigRefresh } = require('@kivri/react-native-sdk/react');

for (const method of [createModuleHost, createClient, moduleScreen, useConfigRefresh])
  assert.equal(typeof method, 'function');

const fallback = () => 42;
assert.equal(createModuleHost({}).module('training', fallback)(), 42);
console.log('New app SDK, React and CLI import check passed');
JS

# Fixed loopback endpoint. No registry account or publishing credentials.
# npm 11 requires an explicit tag even for an offline prerelease dry run.
if [[ "$version" == *-rc.* ]]; then export npm_config_tag=rc; fi
for p in "$tarballs"/{kivri-cli,kivri-react-native-sdk}-"$version".tgz; do
  npm publish --dry-run --offline --ignore-scripts --access public --registry=http://127.0.0.1:9/ "$p"
done
echo "Clean install passed for $base"
