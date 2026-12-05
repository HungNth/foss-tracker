# Stage 1: Build shared Web Dashboard UI
FROM node:22-alpine AS web-builder
WORKDIR /src
RUN npm install -g pnpm@12.23.0
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/ui/package.json packages/ui/tsconfig.json packages/ui/
COPY apps/web/package.json apps/web/tsconfig.json apps/web/
COPY apps/extension/package.json apps/extension/tsconfig.json apps/extension/
RUN pnpm install --frozen-lockfile
COPY packages/ui packages/ui
COPY apps/web apps/web
RUN mkdir -p web/dist && pnpm build:web

# Stage 2: Build static pure-Go binary with embedded Web UI
FROM golang:alpine AS go-builder
WORKDIR /src
ENV CGO_ENABLED=0 GOTOOLCHAIN=auto
COPY go.mod go.sum ./
RUN go mod download
COPY cmd cmd
COPY internal internal
COPY web/embed.go web/embed.go
COPY --from=web-builder /src/web/dist web/dist
RUN go build -ldflags="-s -w" -o /foss-tracker ./cmd/server

# Stage 3: Minimal runtime image
FROM alpine:3.21
RUN apk add --no-cache ca-certificates tzdata su-exec \
 && mkdir -p /data /config

COPY --from=go-builder /foss-tracker /foss-tracker
COPY scripts/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

VOLUME ["/data", "/config"]
ENV DB_PATH=/data/foss-tracker.db \
    LISTEN_ADDR=:8080 \
    CONFIG_PATH=/config/config.yaml \
    PUID=1000 \
    PGID=1000

EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
