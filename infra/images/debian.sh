#!/bin/sh
# Use only the base image's signed Debian archive. PGDG is pinned by the image digest.
set -eu
export DEBIAN_FRONTEND=noninteractive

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
    glibc) minimum='2.36-9+deb12u15' ;;
    util-linux) minimum='2.38.1-5+deb12u4' ;;
    libzstd) minimum='1.5.4+dfsg2-5+deb12u1' ;;
    pam) minimum='1.5.2-6+deb12u3' ;;
    shadow) minimum='1:4.13.1+dfsg1-0+deb12u1' ;;
    zlib) minimum='1:1.2.13.dfsg-1+deb12u1' ;;
    *) continue ;;
  esac
  if ! dpkg --compare-versions "$installed" ge "$minimum"; then
    echo "$source $installed needs at least $minimum" >&2
    exit 1
  fi
done < /tmp/versions

rm -f /tmp/versions
rm -rf /var/lib/apt/lists/*
