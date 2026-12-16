#!/bin/sh

set -u
. /mnt/userdata/custom/scripts/common.sh || exit 1
. "$ETC/config.env" || exit 1
umask 077

for value in "$TTL_ENABLE" "$FASTNAT_HTTPS" "$ADBLOCK_ENABLE" "$CUSTOM_HOSTS_ENABLE"; do
    flag "$value" || { echo 'net: invalid flag' >&2; exit 1; }
done
uint_in_range "$TTL_VALUE" 1 255 || { echo 'net: invalid TTL' >&2; exit 1; }

lock=/tmp/fm-ext-net.lock
mkdir "$lock" 2>/dev/null || { echo 'net: another update is running' >&2; exit 1; }
trap 'rm -f "$ETC/dnsmasq.conf.new" "$lock/previous"; rmdir "$lock"' EXIT
trap 'exit 1' HUP INT TERM

ttl_file=/proc/sys/net/ipv4/ip_default_ttl
ttl_state=$STATE/ttl
fast_state=$STATE/nofast
fast_file=/proc/net/nofast_port
chain=FM_EXT_TTL

set_nv() {
    [ "$(nv get "$1")" = "$2" ] && return 0
    nv set "$1=$2" && [ "$(nv get "$1")" = "$2" ]
}

remove_chain() {
    table=$1
    "$table" -t mangle -S "$chain" >/dev/null 2>&1 || return 0
    while "$table" -t mangle -D PREROUTING -i br0 -j "$chain" 2>/dev/null; do :; done
    while "$table" -t mangle -D POSTROUTING -o wan1 -j "$chain" 2>/dev/null; do :; done
    "$table" -t mangle -F "$chain" && "$table" -t mangle -X "$chain"
}

install_chain() {
    table=$1 target=$2 option=$3
    remove_chain "$table" && "$table" -t mangle -N "$chain" || return 1
    if "$table" -t mangle -A "$chain" -j "$target" "$option" "$TTL_VALUE" &&
       "$table" -t mangle -A PREROUTING -i br0 -j "$chain" &&
       "$table" -t mangle -A POSTROUTING -o wan1 -j "$chain"; then
        return 0
    fi
    remove_chain "$table"
    return 1
}

clear_boot_ttl() {
    # /etc/rc may also apply its stock rules if TTL NV survives a reboot.
    # Remove the exact stock pair only when the captured original NV was empty.
    [ -z "$original_nv" ] || return 0
    current_nv=$(nv get ttl_value) || return 1
    uint_in_range "$current_nv" 1 255 || return 0
    wan_ttl=$(expr "$current_nv" + 1)
    if [ "$wan_ttl" -gt 255 ]; then
        # The stock hook cannot install its WAN rule when the LAN TTL is 255.
        if iptables -t mangle -C PREROUTING -i br0 -j TTL --ttl-set "$current_nv" 2>/dev/null; then
            iptables -t mangle -D PREROUTING -i br0 -j TTL --ttl-set "$current_nv"
        fi
        return $?
    fi
    if iptables -t mangle -C PREROUTING -i br0 -j TTL --ttl-set "$current_nv" 2>/dev/null &&
       iptables -t mangle -C PREROUTING -i wan1 -j TTL --ttl-set "$wan_ttl" 2>/dev/null; then
        iptables -t mangle -D PREROUTING -i br0 -j TTL --ttl-set "$current_nv" &&
        iptables -t mangle -D PREROUTING -i wan1 -j TTL --ttl-set "$wan_ttl"
    fi
}

restore_ttl() {
    clear_boot_ttl && remove_chain iptables && remove_chain ip6tables &&
        echo "$original_ttl" > "$ttl_file" &&
        set_nv ttl_value "$original_nv" && rm -f "$ttl_state"
}

apply_ttl() {
    [ "$TTL_ENABLE" = 1 ] || [ -f "$ttl_state" ] || return 0
    if [ ! -f "$ttl_state" ]; then
        original_ttl=$(cat "$ttl_file") && original_nv=$(nv get ttl_value) || return 1
        mkdir -p "$STATE" && save_value "$ttl_state" "$original_ttl $original_nv" || return 1
    fi
    read -r original_ttl original_nv < "$ttl_state" || return 1
    uint_in_range "$original_ttl" 1 255 || return 1
    [ -z "$original_nv" ] || uint_in_range "$original_nv" 1 255 || return 1
    if [ "$TTL_ENABLE" = 0 ]; then
        restore_ttl && echo 'net: TTL restored'
        return $?
    fi
    if ! clear_boot_ttl || ! install_chain iptables TTL --ttl-set ||
       ! echo "$TTL_VALUE" > "$ttl_file" ||
       ! set_nv ttl_value "$TTL_VALUE"; then
        restore_ttl
        return 1
    fi
    if command -v ip6tables >/dev/null && install_chain ip6tables HL --hl-set; then
        echo 'net: IPv6 HL applied'
    else
        echo 'net: IPv6 HL unavailable'
    fi
    echo 'net: IPv4 TTL applied'
}

live_ports() {
    sed -n '/^[0-9][0-9+]*$/p' "$fast_file"
}

valid_ports() {
    case "$1" in ''|*[!0-9+]*|+*|*+|*++*) return 1 ;; esac
}

restore_fastnat() {
    set_nv nofast_port "$original_nv" && echo "$original_ports" > "$fast_file" &&
        [ "$(live_ports)" = "$original_ports" ] && rm -f "$fast_state"
}

apply_fastnat() {
    [ "$FASTNAT_HTTPS" = 1 ] || [ -f "$fast_state" ] || return 0
    if [ ! -f "$fast_state" ]; then
        original_ports=$(live_ports) && original_nv=$(nv get nofast_port) || return 1
        valid_ports "$original_ports" && valid_ports "$original_nv" || return 1
        mkdir -p "$STATE" && save_value "$fast_state" "$original_ports $original_nv" || return 1
    fi
    read -r original_ports original_nv < "$fast_state" || return 1
    valid_ports "$original_ports" && valid_ports "$original_nv" || return 1
    if [ "$FASTNAT_HTTPS" = 0 ]; then
        restore_fastnat && echo 'net: FastNAT exclusions restored'
        return $?
    fi
    ports=$(echo "$original_ports" | awk -F+ '{s=""; for(i=1;i<=NF;i++) if($i != "443") {printf "%s%s",s,$i; s="+"} print ""}')
    ports_nv=$(echo "$original_nv" | awk -F+ '{s=""; for(i=1;i<=NF;i++) if($i != "443") {printf "%s%s",s,$i; s="+"} print ""}')
    if ! valid_ports "$ports" || ! valid_ports "$ports_nv" ||
       ! set_nv nofast_port "$ports_nv" || ! echo "$ports" > "$fast_file" ||
       [ "$(live_ports)" != "$ports" ]; then
        restore_fastnat
        return 1
    fi
    echo 'net: removed 443 from FastNAT exclusions'
}

dnsmasq_pids() {
    ps | awk '$4 == "dnsmasq" {print $1}'
}

find_dnsmasq() {
    set -- $(dnsmasq_pids)
    [ "$#" = 1 ] || return 1
    dns_pid=$1
    case "$(tr '\000' ' ' < "/proc/$dns_pid/cmdline")" in
        'dnsmasq -i br0 -r /etc_rw/resolv.conf ') dns_resolv=/etc_rw/resolv.conf ;;
        'dnsmasq -i br0 -r /etc_rw/dnsmasq.conf ') dns_resolv=/etc_rw/dnsmasq.conf ;;
        *) echo 'net: unexpected dnsmasq command line' >&2; return 1 ;;
    esac
}

start_dnsmasq() {
    dnsmasq -i br0 -r "$dns_resolv" && [ -n "$(dnsmasq_pids)" ]
}

apply_dns() {
    dns_config=$ETC/dnsmasq.conf
    marker='# FM-U8 managed DNS options'
    if [ "$ADBLOCK_ENABLE$CUSTOM_HOSTS_ENABLE" = 00 ] &&
       ! grep -q -E '^(addn-hosts|conf-file)=' "$dns_config"; then
        return 0
    fi
    sed "/^$marker\$/q" "$dns_config" > "$dns_config.new" || return 1
    if [ "$ADBLOCK_ENABLE" = 1 ]; then
        count=$(awk '!/^[[:space:]]*(#|$)/ {n+=NF-1} END {print n+0}' "$ETC/adblock.hosts") || return 1
        [ "$count" -le 5000 ] || { echo 'net: adblock list exceeds 5000 entries' >&2; return 1; }
        echo "addn-hosts=$ETC/adblock.hosts" >> "$dns_config.new" || return 1
    fi
    if [ "$CUSTOM_HOSTS_ENABLE" = 1 ]; then
        awk '!/^[[:space:]]*(#|$)/ && !/^address=\/[A-Za-z0-9.-]+\/[0-9.]+$/ {exit 1}' "$ETC/custom_hosts.conf" || return 1
        echo "conf-file=$ETC/custom_hosts.conf" >> "$dns_config.new" || return 1
    fi
    if [ "$(md5sum < "$dns_config")" = "$(md5sum < "$dns_config.new")" ] &&
       [ "$CUSTOM_HOSTS_ENABLE" = 0 ]; then
        [ "$ADBLOCK_ENABLE" = 0 ] || { find_dnsmasq && kill -HUP "$dns_pid"; }
        return $?
    fi
    dnsmasq --test -C "$dns_config.new" && find_dnsmasq || return 1
    cp "$dns_config" "$lock/previous" && mv -f "$dns_config.new" "$dns_config" || return 1
    if kill -TERM "$dns_pid"; then
        wait_count=5
        while kill -0 "$dns_pid" 2>/dev/null && [ "$wait_count" -gt 0 ]; do
            sleep 1
            wait_count=$(expr "$wait_count" - 1)
        done
        if ! kill -0 "$dns_pid" 2>/dev/null && start_dnsmasq; then
            echo 'net: dnsmasq configuration reloaded'
            return 0
        fi
    fi
    cp "$lock/previous" "$dns_config.new" && mv -f "$dns_config.new" "$dns_config"
    [ -n "$(dnsmasq_pids)" ] || start_dnsmasq
    return 1
}

result=0
apply_ttl || { echo 'net: TTL update failed' >&2; result=1; }
apply_fastnat || { echo 'net: FastNAT update failed' >&2; result=1; }
apply_dns || { echo 'net: DNS update failed' >&2; result=1; }
exit "$result"
