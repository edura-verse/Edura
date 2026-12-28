#!/usr/bin/env bash
# Fetches OpenWA-OTP (MIT) at the reviewed commit, applies Edura's patch and builds it.
# Usage: tools/whatsapp-gateway/setup.sh <new folder OUTSIDE this repository>
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
dir=${1:?usage: setup.sh <new folder outside this repository>}
commit=1e86b6e94bcb0a54bfc06c017af1869918f36def

git clone --quiet https://github.com/UmangSattawan/OpenWA-OTP.git "$dir"
git -C "$dir" checkout --quiet "$commit"
git -C "$dir" apply "$here/edura.patch"
cd "$dir"
pnpm install --frozen-lockfile --ignore-workspace --ignore-scripts
pnpm build
echo "Built in $dir. Next: tools/whatsapp-gateway/README.md, step 2."
