#!/bin/bash
set -euo pipefail
cd -- "$(dirname -- "$0")"

release=armv5-eabi--musl--stable-2020.08-1
archive=$release.tar.bz2
sha=732edab571d017c550d74b8c53dc703fc650de7aab66e68c70a0bc19d66d0a22
cache=${FM_BUILD_CACHE:-"${XDG_CACHE_HOME:-$HOME/.cache}/fm-firmware"}
mkdir -p "$cache" out
cache=$(cd "$cache" && pwd)
exec 9>"$cache/.lock"
flock 9
if [[ ! -x "$cache/$release/bin/arm-linux-gcc" ]]; then
    if [[ ! -f "$cache/$archive" ]]; then
        if [[ -n ${FM_TOOLCHAIN_ARCHIVE:-} ]]; then
            cp -- "$FM_TOOLCHAIN_ARCHIVE" "$cache/$archive.part"
        else
            curl --fail --silent --show-error --location --retry 2 --output "$cache/$archive.part" \
                "https://toolchains.bootlin.com/downloads/releases/toolchains/armv5-eabi/tarballs/$archive"
        fi
        printf '%s  %s\n' "$sha" "$cache/$archive.part" | sha256sum --check
        mv -- "$cache/$archive.part" "$cache/$archive"
    fi
    printf '%s  %s\n' "$sha" "$cache/$archive" | sha256sum --check
    unpack=$(mktemp -d "$cache/unpack.XXXXXXXX")
    trap 'rm -rf -- "$unpack"' EXIT
    tar -xf "$cache/$archive" -C "$unpack"
    mv -- "$unpack/$release" "$cache/"
fi

cross=$cache/$release/bin/arm-linux-
case ${1:-probe} in
    probe) make CROSS_COMPILE="$cross" probe ;;
    tools)
        make CROSS_COMPILE="$cross" probe
        read -r digest _ < out/abi_probe.accepted
        actual=$(sha256sum out/abi_probe)
        [[ $digest == "${actual%% *}" ]] || {
            echo 'The current probe must pass on the target before building tools.' >&2
            exit 1
        }
        bash build-deps.sh "$cache" "$cross"
        make CROSS_COMPILE="$cross" DEPS="$cache/sources" tools
        ;;
    *) echo 'Usage: bash build.sh [probe|tools]' >&2; exit 2 ;;
esac
