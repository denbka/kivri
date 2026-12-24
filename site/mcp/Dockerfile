# Build at the repository root after the static site. Only the public snapshot
# and this service enter the runtime. No CLI, site source or OTA credentials.
FROM node:22.24.0-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298 AS build
RUN --mount=type=bind,source=infra/images/debian.sh,target=/tmp/patch.sh sh /tmp/patch.sh
WORKDIR /app/site/mcp
COPY site/mcp/package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-fund --no-audit
# Copy the pinned Node runtime and its resolved libraries for this architecture.
RUN set -eu; mkdir /runtime; \
    ldd /usr/local/bin/node | awk '{for (i=1; i<=NF; i++) if ($i ~ /^\//) print $i}' > /tmp/libs; \
    cp -L --parents /usr/local/bin/node /usr/local/LICENSE $(cat /tmp/libs) \
      /usr/share/doc/libc6/copyright /usr/share/doc/libgcc-s1/copyright \
      /usr/share/doc/libstdc++6/copyright /runtime; \
    dpkg-query -W -f='${source:Package}\t${source:Version}\n' libc6 libgcc-s1 libstdc++6 \
      | sort -u > /runtime/runtime-packages.txt
COPY site/mcp/catalog.mjs site/mcp/http.mjs site/mcp/service.mjs site/mcp/start.mjs ./
COPY LICENSE /app/LICENSE
# The snapshot includes CLI help under MIT.
COPY cli/LICENSE /app/LICENSES/CLI-MIT.txt
ARG DOCS_BUILD=dist-docs
COPY site/${DOCS_BUILD}/mcp-docs.json ../dist-docs/mcp-docs.json

FROM scratch
COPY --from=build /runtime /
COPY --from=build /app /app
WORKDIR /app/site/mcp
ENV NODE_ENV=production DOCS_MCP_BIND=0.0.0.0
ENV GLIBC_TUNABLES=glibc.pthread.stack_cache_size=0
USER 1000:1000
EXPOSE 8787
ENTRYPOINT ["/usr/local/bin/node", "--disable-sigusr1", "--report-exclude-env", "--report-exclude-network", "--zero-fill-buffers", "--permission", "--allow-fs-read=/app", "start.mjs"]
