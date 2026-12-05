#!/bin/sh

set -eu

# Temporary release exceptions for zlib, zstd, and OpenSSL Debian security fixes.
# Remove once the pinned upstream Node image includes these Debian security fixes.
apt-get update
apt-get install -y --no-install-recommends --only-upgrade zlib1g libzstd1 libssl3t64 openssl-provider-legacy
dpkg --compare-versions "$(dpkg-query -W -f='${Version}' zlib1g)" ge '1:1.3.dfsg+really1.3.1-1+deb13u1'
dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libzstd1)" ge '1.5.7+dfsg-1+deb13u1'
dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libssl3t64)" ge '3.5.10-1~deb13u1'
dpkg --compare-versions "$(dpkg-query -W -f='${Version}' openssl-provider-legacy)" ge '3.5.10-1~deb13u1'
rm -rf /var/lib/apt/lists/*
