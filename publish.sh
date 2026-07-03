#!/bin/bash

set -euxo pipefail

cd "$(dirname "$0")"

if [ "$(id -u)" = "0" ]; then
    echo "Error: cannot run as root. Exiting."
    exit 1
fi

if [ -z "$1" ]; then
    echo "Error: first parameter (comment) must not be null. Exiting."
    echo "Usage: $0 <comment>"
    exit 1
fi

npm ci
npm run build
npm pack --dry-run
git commit -am "$1"
git push
npm version patch -m "kvstore: %s - $1"
npm publish --access public
git push --follow-tags origin main
