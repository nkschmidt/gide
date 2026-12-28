#!/usr/bin/env bash
set -euo pipefail
source_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
archive_path="${1:?Usage: source-archive.sh /absolute/path/to/source.tar.gz}"
if [[ "$archive_path" != /* ]]; then
    echo 'Choose an absolute archive path.' >&2
    exit 1
fi
cd "$source_root"
# Include every maintained workspace so the archive can use the normal build commands.
COPYFILE_DISABLE=1 tar --no-xattrs -czf "$archive_path" \
    --exclude=node_modules --exclude=lib --exclude=dist --exclude=src-gen \
    --exclude='gen-esbuild.*.mjs' --exclude=tsconfig.tsbuildinfo --exclude='._*' --exclude=.DS_Store \
    package.json yarn.lock tsconfig.json configs patches \
    theia-extensions/product applications/electron applications/browser packaging scripts LICENSE NOTICE.md
