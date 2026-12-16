#!/bin/sh
set -u
. /mnt/userdata/custom/scripts/common.sh || exit 1
. "$ETC/config.env" || exit 1
interval=${WATCHDOG_INTERVAL:-60}
threshold=${WATCHDOG_FAIL_COUNT:-3}
allow_reboot=${WATCHDOG_ALLOW_REBOOT:-0}
uint_in_range "$interval" 10 3600 && uint_in_range "$threshold" 2 20 &&
    flag "$allow_reboot" || exit 1
umask 077
status=/tmp/netwatch.status
pause=
trap '[ -z "$pause" ] || kill "$pause" 2>/dev/null; rm -f "$status"; exit 0' HUP INT TERM

eligible() {
    [ "$(nv get modem_main_state)" = modem_init_complete ] &&
    [ "$(nv get wifi_sta_connection)" != 1 ] &&
    [ "$(nv get dial_mode)" != manual_dial ]
}

reboot_if_allowed() {
    [ "$allow_reboot" = 1 ] || return 1
    now=$(date +%s) || return 1
    [ "$now" -ge 1735689600 ] || return 1
    history=$ETC/last_watchdog.log
    recent=$(awk -v now="$now" '$1>=now-3600' "$history" 2>/dev/null)
    count=$(printf '%s\n' "$recent" | awk 'NF {n++} END {print n+0}')
    [ "$count" -lt 2 ] || return 1
    eligible || return 1
    save_value "$history" "${recent:+$recent
}$now L3 consecutive connectivity failures after two redials" || return 1
    sync
    /sbin/reboot
}

trim_logs() {
    for file in /etc_rw/wifi/realtek/slog* /var/log/te.log; do
        [ -f "$file" ] && [ ! -L "$file" ] || continue
        [ "$(wc -c < "$file")" -gt 65536 ] || continue
        # BusyBox tail limits the input even when the log is one very long line.
        tail -c 32768 "$file" | tail -n 100 > /tmp/netwatch.trim &&
            cat /tmp/netwatch.trim > "$file"
        rm -f /tmp/netwatch.trim
    done
}

next_sync=0 retry_sync=0 next_trim=0 failures=0 level=0 target=223.5.5.5
while :; do
    read -r uptime remainder < /proc/uptime
    now=${uptime%.*}
    event=idle
    if [ "$WATCHDOG_ENABLE" = 1 ]; then
        if ! eligible; then
            failures=0 level=0 event=paused_modem
        elif ping -c 1 -W 3 "$target" >/dev/null 2>&1; then
            failures=0 level=0 event=reachable
        else
            failures=$(expr "$failures" + 1)
            event=ping_failed
            if [ "$failures" -ge "$threshold" ]; then
                failures=0
                if [ "$level" -lt 2 ] && eligible; then
                    level=$(expr "$level" + 1)
                    event=L${level}_redial
                    if ! /usr/local/bin/fm-ctld --redial "$level" >/dev/null 2>&1; then
                        event=${event}_failed
                    fi
                elif reboot_if_allowed; then
                    event=L3_reboot_requested
                else
                    event=L3_reboot_suppressed
                fi
            fi
        fi
        case "$target" in 223.5.5.5) target=119.29.29.29 ;; *) target=223.5.5.5 ;; esac
    fi
    if [ "$NTP_AUTO" = 1 ] && [ "$now" -ge "$retry_sync" ] &&
       { [ "$now" -ge "$next_sync" ] || [ "$(date +%Y)" -lt 2025 ]; } &&
       awk '$2=="00000000" && $8=="00000000" {ok=1} END {exit !ok}' /proc/net/route; then
        if /usr/local/bin/tiny-sntp >/dev/null; then
            next_sync=$(expr "$now" + 21600)
            event=${event},ntp_ok
        else
            retry_sync=$(expr "$now" + 300)
            event=${event},ntp_failed
        fi
    fi
    if [ "$LOG_TRIM_ENABLE" = 1 ] && [ "$now" -ge "$next_trim" ]; then
        trim_logs
        next_trim=$(expr "$now" + 86400)
    fi
    save_value "$status" "$event"
    sleep "$interval" &
    pause=$!
    wait "$pause"
    pause=
done
