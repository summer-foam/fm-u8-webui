#!/bin/sh

set -u
. /mnt/userdata/custom/scripts/common.sh || exit 1
. "$ETC/config.env" || exit 1
umask 077

flag "$WIFI_RF_ENABLE" && flag "$WIFI_SHORT_GI" && uint_in_range "$WIFI_POWER_PCT" 10 100 ||
    { echo 'wifi: invalid power or flag' >&2; exit 1; }
case "$WIFI_BW_MODE" in
    20) bonding=0 coexist=0 ;;
    auto40) bonding=1 coexist=1 ;;
    force40) bonding=1 coexist=0 ;;
    *) echo 'wifi: invalid bandwidth mode' >&2; exit 1 ;;
esac

lock=/tmp/fm-ext-wifi.lock
mkdir "$lock" 2>/dev/null || { echo 'wifi: another update is running' >&2; exit 1; }
trap 'rmdir "$lock"' EXIT
trap 'exit 1' HUP INT TERM

rf_config=/etc_rw/wifi/realtek/rtl8192c
radio_state=$STATE/wifi

get_mib() {
    iwpriv "$1" get_mib "$2" | awk -F 'get_mib:' 'NF==2 {split($2,n," "); print n[1]}'
}

put_mib() {
    iwpriv "$1" set_mib "$2=$3" && [ "$(get_mib "$1" "$2")" = "$3" ]
}

set_radio() {
    put_mib "$1" powerpercent "$2" && put_mib "$1" shortGI20M "$3" && put_mib "$1" shortGI40M "$4" &&
        if [ "$1" = wlan0 ]; then
            put_mib "$1" use40M "$5" && put_mib "$1" coexist "$6"
        fi
}

write_setting() {
    [ -f "$1" ] && [ ! -L "$1" ] || return 1
    [ "$(cat "$1")" = "$2" ] && return 0
    # Match the writer and the mode used by the Realtek firmware.
    echo "$2" > "$1.new" && chmod 644 "$1.new" && mv -f "$1.new" "$1"
}

save_radio() {
    old_power=$(get_mib "$1" powerpercent)
    old_gi20=$(get_mib "$1" shortGI20M)
    old_gi40=$(get_mib "$1" shortGI40M)
    old_bw=$(get_mib "$1" use40M)
    old_coex=$(get_mib "$1" coexist)
    uint_in_range "$old_power" 0 100 && flag "$old_gi20" && flag "$old_gi40" &&
        flag "$old_bw" && flag "$old_coex" || return 1
    save_value "$radio_state/$1" "$old_power $old_gi20 $old_gi40 $old_bw $old_coex"
}

restore_radio() {
    result=0
    for device in wlan0 wlan0-va0 wlan0-va1; do
        [ -f "$radio_state/$device" ] || continue
        if read -r old_power old_gi20 old_gi40 old_bw old_coex < "$radio_state/$device" &&
           set_radio "$device" "$old_power" "$old_gi20" "$old_gi40" "$old_bw" "$old_coex"; then
            rm -f "$radio_state/$device"
        else
            result=1
        fi
    done
    for key in tx_power_percet channel_bonding coexist_enabled short_gi; do
        [ -f "$radio_state/$key" ] || continue
        if cp "$radio_state/$key" "$rf_config/wlan0/$key.new" &&
           chmod 644 "$rf_config/wlan0/$key.new" && mv -f "$rf_config/wlan0/$key.new" "$rf_config/wlan0/$key"; then
            rm -f "$radio_state/$key"
        else
            result=1
        fi
    done
    if [ "$result" = 0 ]; then
        rmdir "$radio_state"
        echo 'wifi: baseline restored'
    fi
    return "$result"
}

if [ "$WIFI_RF_ENABLE" = 0 ]; then
    [ ! -d "$radio_state" ] || restore_radio
    exit $?
fi

apply_radio() {
    mkdir -p "$radio_state" || return 1
    for key in tx_power_percet channel_bonding coexist_enabled short_gi; do
        if [ ! -f "$radio_state/$key" ]; then
            cp "$rf_config/wlan0/$key" "$radio_state/$key.new" &&
                mv -f "$radio_state/$key.new" "$radio_state/$key" || return 1
        fi
    done
    for device in wlan0 wlan0-va0 wlan0-va1; do
        [ -r "/sys/class/net/$device/operstate" ] || continue
        [ "$(cat "/sys/class/net/$device/operstate")" != down ] || [ "$device" = wlan0 ] || continue
        [ -f "$radio_state/$device" ] || save_radio "$device" || return 1
        set_radio "$device" "$WIFI_POWER_PCT" "$WIFI_SHORT_GI" "$WIFI_SHORT_GI" "$bonding" "$coexist" || return 1
        echo "wifi: $device driver settings applied"
    done
    write_setting "$rf_config/wlan0/tx_power_percet" "$WIFI_POWER_PCT" &&
        write_setting "$rf_config/wlan0/channel_bonding" "$bonding" &&
        write_setting "$rf_config/wlan0/coexist_enabled" "$coexist" &&
        write_setting "$rf_config/wlan0/short_gi" "$WIFI_SHORT_GI"
}

if ! apply_radio; then
    restore_radio
    echo 'wifi: RF update failed' >&2
    exit 1
fi
