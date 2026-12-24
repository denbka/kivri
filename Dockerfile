FROM node:22.24.0-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298 AS base
RUN --mount=type=bind,source=infra/images/debian.sh,target=/tmp/patch.sh sh /tmp/patch.sh openssl ca-certificates
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json ./server/package.json
COPY cli/package.json ./cli/package.json
COPY admin/package.json ./admin/package.json

FROM base AS build
RUN npm ci --ignore-scripts --workspace server --include-workspace-root --no-audit
COPY server ./server
# Prisma 5 binds the provider at generate time. Change only the container copy.
ARG DATABASE_PROVIDER=sqlite
RUN case "$DATABASE_PROVIDER" in \
    sqlite) ;; \
    postgresql) sed -i 's/provider = "sqlite"/provider = "postgresql"/' server/prisma/schema.prisma ;; \
    *) echo "Unsupported DATABASE_PROVIDER"; exit 1 ;; \
  esac && grep -q "provider = \"$DATABASE_PROVIDER\"" server/prisma/schema.prisma \
  && npm --workspace server run build

FROM base AS runtime
ENV NODE_ENV=production
RUN npm ci --ignore-scripts --workspace server --include-workspace-root --omit=dev --no-audit && npm cache clean --force
COPY --from=build /app/server/prisma ./server/prisma
RUN npm --workspace server run prisma:generate
COPY --from=build /app/server/dist ./server/dist
COPY LICENSE ./
WORKDIR /app/server

FROM postgres:17.12-trixie@sha256:00bac32e99d4924150fa2a55aa5ae7ef0cea493b04f9484af55219ca20152a57 AS pg-base
RUN --mount=type=bind,source=infra/images/debian.sh,target=/tmp/patch.sh sh /tmp/patch.sh ca-certificates

FROM pg-base AS database-files
RUN --mount=type=bind,source=infra/images,target=/tmp/images bash /tmp/images/runtime.sh database

FROM scratch AS database
COPY --from=database-files /runtime/ /
ENV PATH=/usr/lib/postgresql/17/bin:/usr/local/bin:/usr/bin:/bin \
    PGDATA=/var/lib/postgresql/data PG_MAJOR=17 LANG=en_US.utf8
ENV GLIBC_TUNABLES=glibc.pthread.stack_cache_size=0
USER 999:999
VOLUME /var/lib/postgresql/data
STOPSIGNAL SIGINT
EXPOSE 5432
ENTRYPOINT ["/usr/local/bin/kivri-postgres"]
CMD ["postgres", "-c", "jit=off"]

FROM pg-base AS backup-files
COPY --from=runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=runtime /usr/local/LICENSE /usr/local/LICENSE
ARG DATABASE_PROVIDER=sqlite
RUN --mount=type=bind,source=infra/images/runtime.sh,target=/tmp/runtime.sh bash /tmp/runtime.sh "backup-$DATABASE_PROVIDER"

FROM scratch AS backup
COPY --from=backup-files /runtime/ /
ENV NODE_ENV=production PATH=/usr/local/bin:/usr/bin:/bin
WORKDIR /app
COPY LICENSE ./
COPY --from=runtime /app/node_modules ./node_modules
WORKDIR /app/server
COPY --from=runtime /app/server/node_modules ./node_modules
COPY --from=runtime /app/server/dist ./dist
COPY infra/backup/backup.mjs infra/backup/snapshot.mjs infra/images/sqlite.cjs ./
ENV GLIBC_TUNABLES=glibc.pthread.stack_cache_size=0
ENV HOME=/nonexistent NODE_OPTIONS="--disable-sigusr1 --report-exclude-env --report-exclude-network --zero-fill-buffers"
USER 1000:1000
RUN --network=none --mount=type=bind,source=infra/images/check-engines.cjs,target=/tmp/check-engines.cjs ["node", "/tmp/check-engines.cjs"]
ENTRYPOINT ["node", "backup.mjs"]
CMD ["schedule"]

FROM base AS server-files
RUN --mount=type=bind,source=infra/images/runtime.sh,target=/tmp/runtime.sh bash /tmp/runtime.sh server

FROM scratch AS server
COPY --from=server-files /runtime/ /
COPY --from=runtime /app /app
WORKDIR /app/server
COPY infra/images/start.cjs infra/images/sqlite.cjs ./
ENV NODE_ENV=production CHECKPOINT_DISABLE=1 PATH=/usr/local/bin:/usr/bin:/bin
ENV GLIBC_TUNABLES=glibc.pthread.stack_cache_size=0
ENV HOME=/nonexistent NODE_OPTIONS="--disable-sigusr1 --report-exclude-env --report-exclude-network --zero-fill-buffers"
USER 1000:1000
RUN --network=none --mount=type=bind,source=infra/images/check-engines.cjs,target=/tmp/check-engines.cjs ["node", "/tmp/check-engines.cjs"]
EXPOSE 3000
CMD ["node", "start.cjs"]
