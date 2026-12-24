#!/bin/sh
# Use only the base image's signed Debian archive. PGDG is pinned by the image digest.
set -eu
export DEBIAN_FRONTEND=noninteractive
. /etc/os-release
test "$VERSION_CODENAME" = trixie || { echo "Expected Debian 13 (trixie)" >&2; exit 1; }

debian_apt() {
  apt-get -o Dir::Etc::sourcelist=/etc/apt/sources.list.d/debian.sources \
    -o Dir::Etc::sourceparts=- -o APT::Update::Error-Mode=any "$@"
}

debian_apt update
debian_apt upgrade -y --no-install-recommends
if [ "$#" -gt 0 ]; then
  debian_apt install -y --no-install-recommends "$@"
fi

# Fail closed on a stale mirror. Check *all* installed binaries from each source.
dpkg-query -W -f='${source:Package} ${source:Version}\n' > /tmp/versions
while read -r source installed; do
  case "$source" in
    acl) minimum='2.3.2-2' ;;
    audit) minimum='1:4.0.2-2+deb13u1' ;;
    base-files) minimum='13.8+deb13u8' ;;
    bash) minimum='5.2.37-2' ;;
    ca-certificates) minimum='20250419+deb13u1' ;;
    coreutils) minimum='9.7-3' ;;
    cyrus-sasl2) minimum='2.1.28+dfsg1-9' ;;
    e2fsprogs) minimum='1.47.2-3' ;;
    gcc-14) minimum='14.2.0-19' ;;
    glibc) minimum='2.41-12+deb13u6' ;;
    icu) minimum='76.1-4' ;;
    keyutils) minimum='1.6.3-6' ;;
    krb5) minimum='1.21.3-5+deb13u2' ;;
    libcap-ng) minimum='0.8.5-4' ;;
    libcap2) minimum='1:2.75-10+deb13u1' ;;
    libselinux) minimum='3.8.1-1' ;;
    libxml2) minimum='2.12.7+dfsg+really2.9.14-2.1+deb13u3' ;;
    libzstd) minimum='1.5.7+dfsg-1+deb13u1' ;;
    lz4) minimum='1.10.0-4' ;;
    ncurses) minimum='6.5+20250216-2' ;;
    openldap) minimum='2.6.10+dfsg-1' ;;
    openssl) minimum='3.5.10-1~deb13u1' ;;
    pam) minimum='1.7.0-5' ;;
    pcre2) minimum='10.46-1~deb13u3' ;;
    postgresql-17) minimum='17.12-1.pgdg13+1' ;;
    postgresql-19) minimum='19.0-2.pgdg13+1' ;;
    readline) minimum='8.2-6' ;;
    shadow) minimum='1:4.17.5-0+deb13u1' ;;
    systemd) minimum='257.13-1~deb13u1' ;;
    tar) minimum='1.35+dfsg-3.1' ;;
    tzdata) minimum='2026f-0+deb13u1' ;;
    util-linux) minimum='2.41.5-0+deb13u1' ;;
    xxhash) minimum='0.8.3-2' ;;
    xz-utils) minimum='5.8.1-1+deb13u2' ;;
    zlib) minimum='1:1.3.dfsg+really1.3.1-1+deb13u1' ;;
    *) continue ;;
  esac
  if ! dpkg --compare-versions "$installed" ge "$minimum"; then
    echo "$source $installed needs at least $minimum" >&2
    exit 1
  fi
done < /tmp/versions

rm -f /tmp/versions
rm -rf /var/lib/apt/lists/*
