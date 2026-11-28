#!/bin/sh

set -eu

# Temporary release exceptions for zlib and zstd Debian security fixes.
# Remove once the pinned upstream Node image includes these Debian security fixes.
apt-get update
apt-get install -y --no-install-recommends --only-upgrade zlib1g libzstd1
dpkg --compare-versions "$(dpkg-query -W -f='${Version}' zlib1g)" ge '1:1.3.dfsg+really1.3.1-1+deb13u1'
dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libzstd1)" ge '1.5.7+dfsg-1+deb13u1'
rm -rf /var/lib/apt/lists/*
