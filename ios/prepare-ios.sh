#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IOS_DIR="$ROOT/ios"

cd "$ROOT"
if ! command -v pnpm >/dev/null 2>&1; then
  echo "pnpm is required. Install the version declared in package.json (pnpm@10.18.0)." >&2
  exit 1
fi

pnpm install --frozen-lockfile
pnpm build

rm -rf "$IOS_DIR/Resources/Web"
mkdir -p "$IOS_DIR/Resources/Web"
cp -R "$ROOT/dist/." "$IOS_DIR/Resources/Web/"

echo "iOS web bundle ready at ios/Resources/Web. Generate/open the Xcode project with XcodeGen."
