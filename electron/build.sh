#!/bin/bash

set -e

cd "$(dirname "$0")/.."
VERSION=$(<VERSION)
VERSION=${VERSION%$'\r'}
if [[ ! $VERSION =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-(alpha|beta|rc|patch)\.[0-9]+)?\.[0-9]+$ ]]; then
    echo 'Expected a fork version such as v1.0.0-rc.52.1 in VERSION' >&2
    exit 1
fi
ELECTRON_VERSION=${VERSION#v}
if [[ $ELECTRON_VERSION =~ ^([0-9]+\.[0-9]+\.[0-9]+)\.([0-9]+)$ ]]; then
    ELECTRON_VERSION="${BASH_REMATCH[1]}-fork.${BASH_REMATCH[2]}"
fi

echo "Building LONGSHANG-NEWAPI $VERSION..."
cd web
bun install --frozen-lockfile
DISABLE_ESLINT_PLUGIN='true' VITE_REACT_APP_VERSION="$VERSION" bun run build
cd ..

if [[ "$OSTYPE" == "darwin"* ]]; then
    TARGET=mac
    BINARY=new-api
elif [[ "$OSTYPE" == "linux-gnu"* ]]; then
    TARGET=linux
    BINARY=new-api
elif [[ "$OSTYPE" == "msys" || "$OSTYPE" == "cygwin" || "$OSTYPE" == "win32" ]]; then
    TARGET=win
    BINARY=new-api.exe
else
    TARGET=''
    BINARY=new-api
fi

CGO_ENABLED=1 go build -pgo="$(go list -m -f '{{.Dir}}' github.com/MoeForge/moejs)/default.pgo" -ldflags "-s -w -X 'github.com/QuantumNous/new-api/common.Version=$VERSION'" -o "$BINARY"
cd electron
npm version "$ELECTRON_VERSION" --no-git-tag-version --allow-same-version
npm ci
if [[ -n $TARGET ]]; then
    npm run "build:$TARGET"
else
    npm run build
fi

echo 'Build complete! Check electron/dist/ for output.'
