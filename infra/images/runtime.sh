#!/bin/bash
# Assemble the final OS from patched, pinned builders. Keep dpkg provenance for
# every copied executable and shared object, including indirect dependencies.
set -euo pipefail
out=/runtime
pg=/usr/lib/postgresql/17
mkdir -p "$out"/{etc,usr/bin,usr/lib,usr/local,usr/share,var/lib/dpkg}
install -dm1777 "$out/tmp"
ln -s usr/bin "$out/bin"
ln -s usr/lib "$out/lib"

# Debian uses merged /usr but dpkg can record either form.
owner() {
  local file result
  file=$(realpath "$1")
  result=$(dpkg-query -S "$file" 2>/dev/null || dpkg-query -S "${file#/usr}")
  printf '%s\n' "${result%%: /*}"
}

declare -A packages=([base-files]=1 [libc-bin]=1 [tzdata]=1 [openssl]=1)
copy_binary() {
  local file="$1" path="$1"
  case "$file" in /lib/*|/lib64/*|/bin/*) path=/usr$file ;; esac
  install -D -m755 "$file" "$out$path"
  if [ "$file" != /usr/local/bin/node ]; then
    local name
    name=$(owner "$file")
    packages[$name]=1
  fi
}

cp -L /etc/{os-release,debian_version,passwd,group,nsswitch.conf} "$out/etc/"
cp -a /usr/share/zoneinfo "$out/usr/share/"
cp -a /usr/lib/locale "$out/usr/lib/"
mkdir -p "$out/etc/ssl/certs" "$out/usr/lib/ssl"
cp /etc/ssl/openssl.cnf "$out/etc/ssl/"
ln -s /etc/ssl/openssl.cnf "$out/usr/lib/ssl/openssl.cnf"
if [ -f /etc/ssl/certs/ca-certificates.crt ]; then
  packages[ca-certificates]=1
  cp /etc/ssl/certs/ca-certificates.crt "$out/etc/ssl/certs/"
  ln -s /etc/ssl/certs/ca-certificates.crt "$out/usr/lib/ssl/cert.pem"
fi

binaries=()
case "$1" in
  database)
    # Official entrypoint, non-root initialization and plain SQL init files.
    install -D /usr/local/bin/docker-entrypoint.sh "$out/usr/local/bin/docker-entrypoint.sh"
    # Locale-sensitive indexes must not silently cross libc or ICU versions.
    getconf GNU_LIBC_VERSION > "$out/etc/kivri-platform"
    dpkg-query -W -f='${binary:Package}\n' 'libicu[0-9]*' >> "$out/etc/kivri-platform"
    install -d -o postgres -g postgres -m 700 "$out/var/lib/postgresql/data"
    install -d -o postgres -g postgres -m 3775 "$out/run/postgresql"
    scripts=$(dirname "$0")
    install -Dm755 "$scripts/postgres.sh" "$out/usr/local/bin/kivri-postgres"
    install -Dm755 "$scripts/record-platform.sh" "$out/docker-entrypoint-initdb.d/zz-record-platform.sh"
    ln -s /run "$out/var/run"
    ln -s bash "$out/usr/bin/sh"
    binaries+=(/usr/bin/{bash,cat,chmod,env,getent,id,locale,ls,mkdir})
    binaries+=("$pg"/bin/{postgres,initdb,pg_ctl,pg_isready,psql,pg_dump,pg_restore})
    # Language, dictionaries and encoding conversions loaded via dlopen.
    binaries+=("$pg"/lib/{plpgsql,dict_snowball,pg_stat_statements,pgoutput,libpqwalreceiver}.so)
    binaries+=("$pg"/lib/{*_and_*,utf8_*,euc2004_sjis2004}.so)
    share=/usr/share/postgresql/17
    mkdir -p "$out$share/extension"
    cp -aL "$share"/*.{sample,bki,sql,txt} "$share"/{timezonesets,tsearch_data} "$out$share/"
    cp "$share"/extension/{plpgsql,pg_stat_statements}* "$out$share/extension/"
    ;;
  server|backup-sqlite|backup-postgresql)
    install -d -o 1000 -g 1000 -m 700 "$out/data"
    if [ "$1" != server ]; then install -d -o 1000 -g 1000 -m 700 "$out/backups"; fi
    binaries+=(/usr/local/bin/node)
    cp /usr/local/LICENSE "$out/usr/local/LICENSE"
    # Prisma locates OpenSSL by SONAME. Its engines are installed in /app.
    binaries+=(/usr/lib/*-linux-gnu*/libssl.so.3)
    # Both Debian amd64 Prisma engines link librt directly. Node itself does not.
    if [ "$(dpkg --print-architecture)" = amd64 ]; then
      binaries+=(/usr/lib/x86_64-linux-gnu/librt.so.1)
    fi
    if [ "$1" != server ]; then binaries+=(/usr/bin/tar); fi
    if [ "$1" = backup-postgresql ]; then binaries+=("$pg"/bin/{pg_dump,pg_restore,psql}); fi
    ;;
  *) exit 1 ;;
esac

for file in "${binaries[@]}"; do copy_binary "$file"; done
# ldd is restricted to the trusted OS and Node binaries, never uploaded files.
ldd "${binaries[@]}" > /tmp/linked
if grep 'not found' /tmp/linked; then exit 1; fi
awk '$2 == "=>" && $3 ~ /^\// {print $3} $1 ~ /^\// && NF > 1 {print $1}' /tmp/linked |
  sort -u > /tmp/needed
while read -r file; do copy_binary "$file"; done < /tmp/needed

# Preserve package metadata and licensing even without a package manager.
mapfile -t names < <(printf '%s\n' "${!packages[@]}" | LC_ALL=C sort)
for name in "${names[@]}"; do
  doc=/usr/share/doc/${name%%:*}/copyright
  install -D -m644 "$doc" "$out$doc"
done
dpkg-query -s "${names[@]}" > "$out/var/lib/dpkg/status"
dpkg-query -W -f='${source:Package}\t${source:Version}\t${binary:Package}\t${Architecture}\n' \
  "${names[@]}" > "$out/runtime-packages.txt"
paths=(usr/bin usr/lib usr/local)
# amd64 uses /lib64 for its loader. Only add the alias when a target exists.
if [ -d "$out/usr/lib64" ]; then
  ln -s usr/lib64 "$out/lib64"
  paths+=(usr/lib64)
fi
if [ "$1" = database ]; then paths+=(docker-entrypoint-initdb.d); fi
(cd "$out" && find "${paths[@]}" \( -type f -o -type l \) ! -path 'usr/lib/locale/*' -print | LC_ALL=C sort) > "$out/runtime-files.txt"
