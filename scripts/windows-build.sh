#!/usr/bin/env bash
set -euo pipefail

repository_directory="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
windows_target="x86_64-pc-windows-msvc"

for required_command in node npm cargo cargo-xwin rustup clang-cl lld-link llvm-rc makensis; do
  if ! command -v "$required_command" >/dev/null 2>&1; then
    printf 'Missing prerequisite: %s. See docs/windows-build.md.\n' "$required_command" >&2
    exit 1
  fi
done

installed_targets="$(rustup target list --installed)"
if [[ $'\n'"$installed_targets"$'\n' != *$'\n'"$windows_target"$'\n'* ]]; then
  printf 'Install the Rust target first: rustup target add %s\n' "$windows_target" >&2
  exit 1
fi

cd -- "$repository_directory"
node --eval 'if (Number(process.versions.node.split(".")[0]) < 24) { throw new Error("MiliSync requires Node.js 24 or newer."); }'
npm ci
npm run desktop:build -- --runner cargo-xwin --target "$windows_target" --ci -- --locked

printf '\nWindows build completed. The NSIS installer is in the target directory printed above.\n'
printf 'Run the Windows smoke checks in docs/windows-build.md before distributing it.\n'
