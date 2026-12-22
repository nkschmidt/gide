#!/usr/bin/env bash
set -euo pipefail
source_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
archive_path="${1:?Usage: source-archive.sh /absolute/path/to/source.tar.gz}"
if [[ "$archive_path" != /* ]]; then
    echo 'Choose an absolute archive path.' >&2
    exit 1
fi
cd "$source_root"
# Only the desktop application and its product extension belong to this build.
# Other workspace applications carry unrelated test drivers and must not enter the release dependency graph.
COPYFILE_DISABLE=1 tar --no-xattrs -czf "$archive_path" \
    --exclude=node_modules --exclude=lib --exclude=dist --exclude=src-gen \
    --exclude='gen-esbuild.*.mjs' --exclude=tsconfig.tsbuildinfo --exclude='._*' --exclude=.DS_Store \
    package.json yarn.lock lerna.json tsconfig.json configs patches \
    theia-extensions/product applications/electron packaging scripts LICENSE
