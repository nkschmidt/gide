#!/usr/bin/env bash
set -euo pipefail
bundle_directory="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
exec nix --extra-experimental-features 'nix-command flakes' run "path:$bundle_directory" -- "$@"
