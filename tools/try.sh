#!/bin/sh
# Builds and packs a private copy of the package, so that several people can work here at once. Usage: tools/try.sh <folder>  -> <folder>/friend-slop-engine.tgz
set -e
here=$(cd "$(dirname "$0")/.." && pwd); mkdir -p "$1"; to=$(cd "$1" && pwd)
rm -rf "$to/copy"; mkdir "$to/copy"
(cd "$here" && tar c --exclude=./node_modules --exclude=./dist --exclude=./.git .) | tar x -C "$to/copy"
ln -s "$here/node_modules" "$to/copy/node_modules"
cd "$to/copy" && npm run -s build && mv "$(npm pack -s | tail -1)" "$to/friend-slop-engine.tgz"
echo "$to/friend-slop-engine.tgz"
