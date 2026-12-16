#!/bin/sh

set -u
. /mnt/userdata/custom/scripts/common.sh || exit 1

case "${1-}" in
    netwatch) binary=$CUSTOM/scripts/netwatch.sh ;;
    fm-ctld|smsd-fwd|microsocks) binary=/usr/local/bin/$1 ;;
    dropbear) binary=/usr/local/bin/dropbearmulti ;;
    *) echo invalid_service >&2; exit 2 ;;
esac
action=${2-}
case "$action" in start|stop|restart|status) ;; *) echo invalid_action >&2; exit 2 ;; esac
service=$1
launcher=$CUSTOM/scripts/$service.launch
run=/tmp/fm-ext-services
pid_file=$run/$service.pid

if [ ! -x "$binary" ]; then
    if [ "$action" = status ]; then echo stopped; exit 0; fi
    echo not_installed >&2
    exit 1
fi

umask 077
mkdir -p "$run" || exit 1
lock=$run/$service.lock
mkdir "$lock" 2>/dev/null || { echo busy >&2; exit 1; }
trap 'rmdir "$lock"' EXIT
trap 'exit 1' HUP INT TERM

start_time() {
    if [ -r "/proc/$1/stat" ]; then
        sed 's/^.*) //' "/proc/$1/stat" | awk '$1!="Z" {print $20}'
    fi
}

running() {
    [ -f "$pid_file" ] && read -r pid installed_at < "$pid_file" || return 1
    case "$pid" in ''|*[!0-9]*|0|1) return 1 ;; esac
    [ -n "$installed_at" ] && [ "$(start_time "$pid")" = "$installed_at" ]
}

start_service() {
    if running; then echo running; return 0; fi
    # The Stage 3/4 launcher must validate configuration and exec in foreground.
    [ -x "$launcher" ] || { echo not_configured >&2; return 1; }
    (
        trap '' HUP
        exec /usr/local/bin/fm-ctld --launch "$service"
    ) </dev/null >/dev/null 2>&1 &
    pid=$!
    installed_at=$(start_time "$pid")
    if [ -z "$installed_at" ] || ! save_value "$pid_file" "$pid $installed_at"; then
        kill -TERM "$pid" 2>/dev/null
        echo start_failed >&2
        return 1
    fi
    sleep 1
    if ! running; then
        rm -f "$pid_file"
        echo start_failed >&2
        return 1
    fi
    echo running
}

stop_service() {
    if running; then
        group=$(sed 's/^.*) //' "/proc/$pid/stat" | awk '{print $3, $4}')
        if [ "$group" = "$pid $pid" ]; then
            kill -TERM "-$pid" || return 1
        else
            kill -TERM "$pid" || return 1
        fi
        remaining=5
        while running && [ "$remaining" -gt 0 ]; do
            sleep 1
            remaining=$(expr "$remaining" - 1)
        done
        if running; then echo stop_timeout >&2; return 1; fi
    fi
    rm -f "$pid_file"
    echo stopped
}

case "$action" in
    start) start_service ;;
    stop) stop_service ;;
    restart) stop_service && start_service ;;
    status) if running; then echo running; else echo stopped; fi ;;
esac
