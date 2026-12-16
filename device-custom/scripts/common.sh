#!/bin/sh

CUSTOM=/mnt/userdata/custom
ETC=$CUSTOM/etc
STATE=$CUSTOM/state

uint_in_range() {
    case "$1" in ''|*[!0-9]*|0[0-9]*|?????*) return 1 ;; esac
    [ "$1" -ge "$2" ] && [ "$1" -le "$3" ]
}

flag() {
    case "$1" in 0|1) return 0 ;; *) return 1 ;; esac
}

save_value() {
    (umask 077; echo "$2" > "$1.new") && mv -f "$1.new" "$1"
}

config_value() {
    sed -n "s/^$2=//p" "$1" 2>/dev/null
}

valid_port() {
    case "$1" in ''|*[!0-9]*|0[0-9]*|??????*) return 1 ;; esac
    [ "$1" -ge 1 ] && [ "$1" -le 65535 ]
}

lan_ip() {
    ip=$(nv get lan_ipaddr)
    printf '%s\n' "${ip:-192.168.0.1}" | awk -F. '
        NF==4 && $1>=1 && $1<224 {
            for(i=1;i<=4;i++) if($i !~ /^(0|[1-9][0-9]?[0-9]?)$/ || $i>255) exit 1
            print; ok=1
        } END {if (!ok) exit 1}'
}
