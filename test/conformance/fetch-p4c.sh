#!/bin/sh
# Sparse checkout of the pinned p4c commit's test programs into .cache/p4c (test-only, not bundled).
set -e
cd "$(dirname "$0")/../.."
COMMIT=$(cat test/conformance/P4C_COMMIT)
DIR=.cache/p4c
if [ ! -d "$DIR/.git" ]; then
	git clone --filter=blob:none --no-checkout https://github.com/p4lang/p4c.git "$DIR"
fi
cd "$DIR"
git sparse-checkout set --no-cone 'testdata/p4_16_samples/*' 'testdata/p4_16_errors/*' 'p4include/*' 'backends/tofino/bf-p4c/p4include/*'
# Skip the network when the commit is already here, so this works offline after the first run.
if ! git cat-file -e "$COMMIT^{commit}" 2>/dev/null; then
	git fetch --depth 1 origin "$COMMIT"
fi
git checkout -q "$COMMIT"
echo "p4c at $COMMIT"
