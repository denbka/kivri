# Build context: repository root (needs the workspace lockfile).
FROM node:22.24.0-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298 AS build
RUN --mount=type=bind,source=infra/images/debian.sh,target=/tmp/patch.sh sh /tmp/patch.sh
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json ./server/package.json
COPY cli/package.json ./cli/package.json
COPY admin/package.json ./admin/package.json
RUN npm ci --ignore-scripts --no-audit --workspace admin --include-workspace-root=false
COPY admin ./admin
COPY LICENSE ./
ARG VITE_DOCS_URL
RUN npm --workspace admin run build

FROM nginx:1.30.9-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce AS nginx

# Only install the shared libraries needed by the pinned Nginx binary.
RUN mkdir -p /runtime/etc/apk \
  && cp -R /etc/apk/keys /etc/apk/repositories /runtime/etc/apk/ \
  && apk --root /runtime --no-cache --initdb add --no-scripts \
    'musl>=1.2.6-r3' 'libcrypto3>=3.5.10-r0' 'libssl3>=3.5.10-r0' \
    'pcre2>=10.49-r0' 'zlib>=1.4-r0' \
  && apk --root /runtime list --installed > /runtime/runtime-packages.txt \
  && test "$(wc -l < /runtime/runtime-packages.txt)" -eq 5 \
  && apk list --installed nginx >> /runtime/runtime-packages.txt \
  && rm -rf /runtime/etc/apk

FROM scratch
COPY --from=nginx /runtime /
COPY --from=nginx /usr/sbin/nginx /usr/sbin/nginx
COPY --from=nginx /usr/share/licenses/nginx /usr/share/licenses/nginx
COPY --from=nginx /etc/nginx/mime.types /etc/nginx/mime.types
COPY admin/nginx-main.conf /etc/nginx/nginx.conf
COPY admin/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/admin/dist /usr/share/nginx/html
USER 101:101
EXPOSE 8080
STOPSIGNAL SIGQUIT
ENTRYPOINT ["/usr/sbin/nginx", "-e", "stderr"]
CMD ["-g", "daemon off;"]
