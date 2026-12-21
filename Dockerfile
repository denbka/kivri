FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS base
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

FROM postgres:17.12-bookworm@sha256:d37cf83f425854e3332fe14def56d7f1562ee512fe7b7888b9754e3b62d32a85 AS database
RUN --mount=type=bind,source=infra/images/debian.sh,target=/tmp/patch.sh sh /tmp/patch.sh

FROM database AS backup
WORKDIR /app
COPY LICENSE ./
COPY --from=runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=runtime /usr/local/LICENSE /usr/local/LICENSE
COPY --from=runtime /app/node_modules ./node_modules
WORKDIR /app/server
COPY --from=runtime /app/server/node_modules ./node_modules
COPY --from=runtime /app/server/dist ./dist
COPY infra/backup/backup.mjs infra/backup/snapshot.mjs ./
ENTRYPOINT ["node", "backup.mjs"]
CMD ["schedule"]

FROM runtime AS server
# The API only runs Node and its installed Prisma CLI. Keep package managers in build stages.
RUN rm -rf /usr/local/lib/node_modules /opt/yarn-* \
  && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    /usr/local/bin/yarn /usr/local/bin/yarnpkg
EXPOSE 3000
CMD ["sh", "-c", "../node_modules/.bin/prisma db push --skip-generate && exec node dist/main.js"]
