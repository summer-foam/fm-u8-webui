#!/bin/sh

. /mnt/userdata/custom/scripts/common.sh || exit 1
. "$ETC/config.env" || exit 1
umask 077
(set -C; : > /tmp/custom_boot.log) 2>/dev/null || exit 0

{
    echo 'custom: waiting for firmware startup'
    sleep 10
    remaining=30
    while [ "$remaining" -gt 0 ]; do
        if [ -d /sys/class/net/br0 ] && [ -d /sys/class/net/wlan0 ] &&
           [ -n "$(nv get path_conf)" ]; then
            break
        fi
        sleep 2
        remaining=$(expr "$remaining" - 1)
    done
    if [ "$remaining" -eq 0 ]; then
        echo 'custom: firmware startup timed out'
        exit 1
    fi

    result=0
    sh "$CUSTOM/scripts/apply_net.sh" || result=1
    sh "$CUSTOM/scripts/apply_wifi_rf.sh" || result=1
    if [ "$LOG_TRIM_ENABLE" = 1 ]; then
        for log in /etc_rw/wifi/realtek/slog*; do
            [ -f "$log" ] && [ ! -L "$log" ] || continue
            [ "$(wc -c < "$log")" -gt 65536 ] && : > "$log"
        done
    fi
    start_enabled() {
        [ "$1" = 1 ] || return 0
        sh "$CUSTOM/scripts/svc_ctrl.sh" "$2" start || result=1
    }
    start_enabled 1 fm-ctld
    if [ "$WATCHDOG_ENABLE" = 1 ] || [ "$NTP_AUTO" = 1 ] || [ "$LOG_TRIM_ENABLE" = 1 ]; then
        start_enabled 1 netwatch
    fi
    start_enabled "$SMSFWD_ENABLE" smsd-fwd
    start_enabled "$SSH_ENABLE" dropbear
    start_enabled "$SOCKS_ENABLE" microsocks
    echo "custom: startup complete (status=$result)"
    exit "$result"
} 2>&1 | awk 'BEGIN { bytes=0 } bytes+length($0)+1 <= 32768 { print; bytes+=length($0)+1 }' >> /tmp/custom_boot.log
