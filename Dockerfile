FROM oven/bun:1.4.4@sha256:1d22548f177f4ff38e0c15baa3c2c46c6c2060ba2d1bc573bb4720b407548f1d AS builder

WORKDIR /build/web
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile
COPY ./web ./
COPY common/email_templates.json /build/common/email_templates.json
COPY ./VERSION /build/VERSION
RUN DISABLE_ESLINT_PLUGIN='true' VITE_REACT_APP_VERSION=$(cat /build/VERSION) bun run build

FROM golang:1.26.12-alpine@sha256:d8fb4fff81351d1107e8cf6e1e542e556dcb78bb55e70631c65813e4a4e685dd AS builder2
ENV GO111MODULE=on CGO_ENABLED=1 GOWORK=off
ENV GOEXPERIMENT=greenteagc
RUN apk add --no-cache build-base rust

WORKDIR /build

ADD go.mod go.sum ./
# relaykit, tokenkit and pluginkit are local submodules referenced via replace;
# their go.mod files must be present for go mod download to resolve the main
# module graph.
ADD relaykit/go.mod ./relaykit/go.mod
ADD tokenkit/go.mod ./tokenkit/go.mod
ADD pluginkit/go.mod ./pluginkit/go.mod
RUN go mod download

# BuildKit runs this stage on the target platform for both supported architectures.
COPY tokenkit/ ./tokenkit/
RUN cd tokenkit/rust && go run build.go

COPY . .
COPY --from=builder /build/web/dist ./web/dist
# Only TokenKit needs cgo. Keep DNS and user lookup independent of libc.
RUN go build -tags=netgo,osusergo -pgo="$(go list -m -f '{{.Dir}}' github.com/MoeForge/moejs)/default.pgo" -ldflags "-s -w -X 'github.com/QuantumNous/new-api/common.Version=$(cat VERSION)' -linkmode=external -extldflags=-static" -o new-api

FROM debian:bookworm-slim@sha256:f06537653ac770703bc45b4b113475bd402f451e85223f0f2837acbf89ab020a

LABEL org.opencontainers.image.source="https://github.com/XiaoLong-Taiwan/LONGSHANG-NEWAPI" \
      org.opencontainers.image.authors="XiaoLong-Taiwan"

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates tzdata libasan8 wget \
    && rm -rf /var/lib/apt/lists/* \
    && update-ca-certificates

COPY --from=builder2 /build/new-api /
RUN /new-api --version
COPY LICENSE NOTICE THIRD-PARTY-LICENSES.md /licenses/
EXPOSE 3000
WORKDIR /data
ENTRYPOINT ["/new-api"]
