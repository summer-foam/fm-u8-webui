# 飞猫WIFI

扒了一遍你备份的 mtd4_rootfs.bin、rc.orig 和 nv_show.txt，你目前已经把去云控 + 自研 WebUI + 外插 eSIM 管理/免拔卡下载这一套最核心的玩法打通了。
但这套中兴微（ZX297520V3）固件底层还藏着不少原厂已写好代码、但界面没开放的能力，以及结合你这台机器（16MB NOR / 23MB RAM / 12MB zram / 无屏）还能继续深挖的玩法。按实用度与折腾门槛分四类整理如下：
一、固件原生已支持、可直接接入 WebUI 的隐藏功能（低风险、最实用）
从 /bin/goahead 和 /sbin/*.sh 提取出的现成接口，你目前的 api.js 还没接进去：

1. 自定义 APN 与 IPv4/IPv6 双栈管理（APN_PROC_EX）
- 配合你外插各种海外/虚拟运营商 eSIM 非常刚需（很多卡必须手动填 APN 或切纯 IPv4/IPv4v6）。目前 nv_show.txt 里还是写死的 3gnet / ctnet。
2. USSD 交互（USSD_PROCESS / AT+CUSD）
- 固件默认开了 ussd_enable=1，接入后可直接在网页里发 *#...# 查海外卡余额、有效性和套餐。
3. Wi-Fi 中继 / AP+STA 共存（wlan0-vxd + WIFI_STA_CONTROL）
- 固件内置了 wpa_supplicant（458KB）和 Realtek 虚拟中继口 wlan0-vxd，goahead 已有扫描/连接/配置接口（WLAN_SET_STA_CON、WIFI_SPOT_PROFILE_UPDATE），支持优先连上级 Wi-Fi 当 WAN、断开回落 4G。
4. 双 SSID（访客热点）与客户端隔离（wlan0-va1）
- goahead 有 SET_WIFI_SSID2_SETTINGS，NV 里有 m_ssid_enable=0 和 NoForwarding=0（AP 隔离），可以开一个隔离的访客或 IoT 热点。
5. 单终端限速 / QoS（tc + ADD_RATE_LIMIT / ip_ratelimit.sh）
- 固件自带完整 /bin/tc（186KB），支持按终端 IP 做上下行限速，防止单台设备跑满 4G 拖垮其他终端。
6. 路由器进阶规则
- 均有现成接口：端口转发（ADD_PORT_MAP）、DHCP 静态 IP 绑定（BIND_STATIC_ADDRESS_ADD）、MAC 黑白名单（WIFI_MAC_FILTER）、IP/端口及 URL 过滤（ADD_IP_PORT_FILETER_V4V6 / URL_FILTER_ADD）、MTU/MSS 调整（SET_DEVICE_MTU，当前 mtu=1400）、Wi-Fi 定时开关与无连接休眠（MSG_CMD_WIFI_TSW_SET / SET_WIFI_SLEEP_INFO）。
二、改几行 NV / 脚本就能解锁的极客网络特性
1. 原生 TTL 伪装锁（原厂 /etc/rc 已写死支持！）
- rc.orig 原生读取 nv get ttl_value，只要设置 nv set ttl_value=64（或 65），开机自动改 ip_default_ttl 并下发 iptables -t mangle 改 br0/wan1 的 TTL。
- 对会检测 TTL 限制共享热点的海外流量卡/校园卡非常有用，零额外开销。
2. 网络性能与 Wi-Fi 无线调优
- FastNAT 放行 HTTPS：nv_show.txt 里 fastnat_level=2，但 nofast_port 把 443 排除在了硬件/快速转发之外！把 443 从 nofast_port 移除，能明显降低 4G 满速下载时的 CPU 占用、改善吞吐。
- Realtek Wi-Fi 深度参数：/sbin/wlan_8192c.sh 暴露了 use40M（40MHz 频宽）、shortGI20M/40M、powerpercent（精细发射功率，插电可调低降温防热衰），当前机器默认是 wifi_coverage=short_mode、Channel=0。
3. USB 网卡模式定制 & 关闭虚拟光驱
- 当前 cdrom_state=1，每次插电脑都会弹出 SZXF USB SCSI CD-ROM。可调整 cdrom_state、usb_devices_user 以及 RNDIS / ECM（macOS/Linux 免驱更稳）和 RNDIS_PKT_NUM=10（聚合包数，影响延迟和带宽）。
4. 用内置 dnsmasq 做全设备去广告 / 自定义域名
- 固件自带完整 dnsmasq（216KB），配合 /mnt/userdata/etc_rw/dnsmasq.conf 可以挂载轻量广告拦截列表或指定上游 DNS，不额外占常驻进程内存。
5. 无线 Telnet 调试（/sbin/start_telnetd.sh）
- 固件自带 telnetd，nv set telnetd_enable=y 即可在 4719 端口开启（建议配合改密或仅内网访问，无线调试不用一直插 USB）。
三、Flash 大瘦身（可腾 ~1.5MB）+ 轻量自编译常驻玩法
system_info.txt 里 / 分区只剩 28KB，但按 JFFS2 压缩后占用统计，mtd4_rootfs 里有大量冗余：
- 原厂 /etc_ro/web.zip（774KB）+ 展开残留的 /etc_ro/web/（527KB）——替换为你 ~40KB 的新版并清掉旧目录就能腾出 ~1.2MB；
- 这台无屏设备（lcd_id=0）用不到的 /etc_ro/mmi/（147KB）、/sbin/png2bmp（83KB）、/sbin/qrencode（66KB）；
- 已停用的 /bin/fota_upi（58KB）、/usr/bin/P2x（48KB）。
再加上 /mnt/userdata 本身有 916KB 可写空间，空间其实相当宽裕（真正瓶颈是 23MB RAM + 12MB zram，所以不要塞 Go 大程序，C/Shell 小工具非常合适）：
1. 纯本机 24 小时短信转发 / eSIM 接码机（最推荐！）
- 短信直接落在 /mnt/userdata/etc_rw/sms.db（SQLite），系统自带 libsqlite.so。写一个几十 KB 的 C 程序（静态或链接自带 uClibc/libsqlite）轮询或监听 sms.db，收到新短信自动 HTTP POST 转发到 Bark / 飞书 / 钉钉 / Telegram / 自建中继。配合你已做的外插 eSIM，直接变身超低功耗多卡云接码终端。
2. 断流看门狗 & 自动校时脚本
- Busybox 没编译 crond，但放一个几 KB 的守护 shell 到 /mnt/userdata 就能实现：定时检测公网连通性、断流自动重拨或 AT+CFUN=0/1 恢复基带；顺带修掉 nv_show.txt 里时间停在 1987 年的问题（配置国内 NTP 服务器并定期触发同步）。
3. 交叉编译 Dropbear SSH / MicroSocks / Socat
- ARMv7 uClibc 静态编译的 dropbear 仅 ~250KB、内存占用 <1MB，可替代明文 telnet 并支持 SSH 反向隧道（ssh -R）远程回连管理随身 Wi-Fi；microsocks 仅几十 KB，可把设备变成独立的 4G 代理出口。
四、偏研究/硬件向的进阶探索
- 双卡切卡机制（AT+ZCARDSWITCH / sim_switch / vSim.bin）：set_info.json 标记了 support_switchsim: 1，zte_mifi 支持 AT+ZCARDSWITCH 和 /mnt/userdata/vSim.bin，可以查一下主板是否保留了机内贴片卡焊盘（外插卡槽 + 机内空焊盘双卡切换）。
- 内核网络诊断神器 netdog：/sbin/netdog.sh 内置了查看 skb、slab、fastnat 计数、网络热插拔与内核 errno 的全套命令，调 4G 断流或内存压力时非常好用。
如果你对其中某几个方向感兴趣（比如给 WebUI 补上 APN / USSD / Wi-Fi 中继 / TTL / 限速页面，或者做一套本机短信自动转发 / 断流守护 / 无线性能调优），可以直接告诉我优先想玩哪一块，我们基于当前固件实测推进。