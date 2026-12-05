#!/bin/bash
# copies the static site (no tools/tests) to dist/
set -e; cd "$(dirname "$0")/.."; rm -rf dist; mkdir -p dist
cp -r index.html styles.css src vendor data dist/
echo "dist ready: $(du -sh dist | cut -f1)"
