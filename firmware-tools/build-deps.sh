#!/bin/bash
set -euo pipefail
here=$PWD
deps=$1/sources
cross=$2
mkdir -p "$deps"
cd "$deps"

source_archive() {
    local dir=$1 archive=$2 sha=$3 url=$4
    if [[ ! -f $archive ]]; then
        curl -fsSL --retry 2 -o "$archive.part" "$url"
        printf '%s  %s\n' "$sha" "$archive.part" | sha256sum --check
        mv -- "$archive.part" "$archive"
    fi
    printf '%s  %s\n' "$sha" "$archive" | sha256sum --check
    if [[ ! -d $dir ]]; then
        if [[ $archive == *.zip ]]; then
            python3 -m zipfile -e "$archive" .
        else
            tar -xf "$archive"
        fi
    fi
}

source_archive sqlite-amalgamation-3500400 sqlite-amalgamation-3500400.zip \
    1d3049dd0f830a025a53105fc79fd2ab9431aea99e137809d064d8ee8356b032 \
    https://www.sqlite.org/2025/sqlite-amalgamation-3500400.zip
source_archive mbedtls-2.28.10 mbedtls-2.28.10.tar.gz \
    0f2e0525903a89ae1d39ce439d858be66933bda54c5b6102b72a29ed8fe7c088 \
    https://codeload.github.com/Mbed-TLS/mbedtls/tar.gz/refs/tags/v2.28.10
source_archive dropbear-2025.89 dropbear-2025.89.tar.bz2 \
    0d1f7ca711cfc336dc8a85e672cab9cfd8223a02fe2da0a4a7aeb58c9e113634 \
    https://matt.ucc.asn.au/dropbear/releases/dropbear-2025.89.tar.bz2
source_archive microsocks-1.0.5 microsocks-1.0.5.tar.gz \
    939d1851a18a4c03f3cc5c92ff7a50eaf045da7814764b4cb9e26921db15abc8 \
    https://codeload.github.com/rofl0r/microsocks/tar.gz/refs/tags/v1.0.5

python3 "$here/configure-sources.py"

flags='-march=armv5te -mfloat-abi=soft -Os -ffunction-sections -fdata-sections'
link='-static -Wl,--gc-sections -s'

(
    cd mbedtls-2.28.10
    if ! cmp -s "$here/mbedtls-config.h" include/mbedtls/config.h; then
        make clean >/dev/null
        cp "$here/mbedtls-config.h" include/mbedtls/config.h
    fi
    make -j 4 lib CC="${cross}gcc" AR="${cross}ar" CFLAGS="$flags"
)

(
    cd dropbear-2025.89
    if ! cmp -s "$here/localoptions.h" localoptions.h; then
        if [[ -f Makefile ]]; then make clean >/dev/null; fi
        cp "$here/localoptions.h" localoptions.h
    fi
    if [[ ! -f Makefile || ! -f .fm-legacy-rng ]]; then
        if [[ -f Makefile ]]; then make clean >/dev/null; fi
        ac_cv_func_getrandom=no CC="${cross}gcc" AR="${cross}ar" RANLIB="${cross}ranlib" CFLAGS="$flags" LDFLAGS="$link" \
            ./configure --host=arm-linux-musleabi --enable-static --disable-zlib \
            --disable-lastlog --disable-utmp --disable-utmpx --disable-wtmp --disable-wtmpx \
            --disable-loginfunc --disable-pututline --disable-pututxline
        touch .fm-legacy-rng
    fi
    make -j 4 PROGRAMS='dropbear dbclient dropbearkey' MULTI=1
    cp dropbearmulti "$here/out/"
)

(
    cd microsocks-1.0.5
    make -j 4 CC="${cross}gcc" CFLAGS="$flags -std=c99" LDFLAGS="$link"
    cp microsocks "$here/out/"
)
