# syntax=docker/dockerfile:1
# Build the static site, then serve it with an unprivileged nginx. No Node in the final image.
# For release builds, pin both base images by digest (BUILD_IMAGE / RUN_IMAGE build args).
ARG BUILD_IMAGE=node:22-alpine
ARG RUN_IMAGE=nginxinc/nginx-unprivileged:1.28-alpine

FROM ${BUILD_IMAGE} AS build
WORKDIR /app
# Lockfile first: dependency layer is cached until package-lock.json changes.
COPY web/package.json web/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY web/ ./
# `prebuild` downloads the DuckDB Parquet extension (if not already present) and verifies its pinned SHA-256.
# Behind a TLS-inspecting proxy: docker build --build-arg NODE_EXTRA_CA_CERTS=... or pre-run `npm run setup` on the host.
RUN npm run build

FROM ${RUN_IMAGE}
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY deploy/security-headers.inc /etc/nginx/conf.d/security-headers.inc
COPY --from=build /app/dist /usr/share/nginx/html
# The base image already runs as the non-root `nginx` user (uid 101).
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
