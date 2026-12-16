# 飞猫 FM-U8 固件全量进阶改造方案（v1.1）

> 适用设备：**飞猫 FM-U8**（中兴微 `ZX297520V3` / 16 MB SPI NOR / 23 MB RAM + 12 MB zram / Realtek RTL8189ES `024C:8179` 2.4 GHz Wi-Fi 4 / 无屏 `lcd_id=0`），已去云控并部署自研 WebUI 与外插 eSIM 管理。  
> 本文档基于真机全量备份（`backup/mtd4_rootfs.bin`、`backup/mtd5_userdata.bin`、`backup/nv_show.txt`、`backup/pre_debloat/`）逆向核实，并结合用户偏好（**Bark + Telegram 短信转发、USB 网卡模式不动、所有进阶能力默认按需开启且可在 WebUI 内直接配置、Wi-Fi 补齐协议/信道/频宽/精细功率**）定稿。

---

## 1. 总体范围与硬件红线

### 1.1 纳入改造范围与用户偏好锁定

| 维度 | 最终决策 |
|---|---|
| **排除项** | **不做双卡切卡**（`AT+ZCARDSWITCH` / `sim_switch` / `vSim.bin`）、**不动 USB 网卡模式**（保持原厂 RNDIS / 虚拟光驱 / ADB 行为不变）、不做 FOTA / TR069 / 改 IMEI / 任何云控上报 |
| **启停策略** | **全部进阶功能默认按需开启**（TTL 锁、FastNAT 放行 443、dnsmasq 去广告、断流看门狗、Bark/TG 短信转发、Dropbear SSH、MicroSocks 代理），**全部在 WebUI 提供统一开关与参数配置界面**，日常免插电脑/免登终端 |
| **短信转发渠道** | 聚焦 **Bark** 与 **Telegram（TG）**（预留自定义 API Base URL / 反代地址，解决国内直连 TG 问题），支持直连 HTTPS（按需建连释放内存）与一键测试推送 |
| **Wi-Fi 深度控制** | 补齐 **无线模式（802.11 b/g/n / n-only）**、**国家码与信道（1–13 / 自动）**、**频宽（20 MHz / 20/40 MHz 自动 / 强制 40 MHz）**、**Short GI** 与 **精细发射功率（10%–100%，5% 步进滑块 + 多档快选）**；明确标注硬件仅支持 **2.4 GHz 单频（无 5 GHz 射频）** |

分 4 个递进阶段实施（Stage 1–4）：

| 阶段 | 模块 | 核心交付 |
|---|---|---|
| **Stage 1** | Flash 瘦身、启动挂钩与底层调优（**已完成**） | 清理无屏/云控/旧日志释放空间（`/` 剩 1.4 MB、`userdata` 剩 980 KiB）；部署 `/mnt/userdata/custom/` 统一扩展目录、`/etc/rc` 非阻塞挂钩、`/etc/dnsmasq.conf` 软链；实测确认 `goahead` 不支持通用 `/cgi-bin/`，确定控制桥走 `fm-ctld`；完成 TTL（IPv4+IPv6 HL）/ FastNAT 443 / Wi-Fi 射频（`powerpercent` / `use40M` / `coexist` / `shortGI`）/ dnsmasq 底层脚本与整机重启验收（默认全关） |
| **Stage 3+4** | 原生 C 工具链、`fm-ctld`、守护服务与诊断工具（**已完成**） | 基于 WSL2 Debian + Bootlin `armv5-eabi--musl--stable-2020.08-1`（`-march=armv5te -mfloat-abi=soft`）通过真机 ABI 探针并部署：① `fm-ctld`（`192.168.0.1:8088`，RSS 124 KiB，开机常驻）；② `tiny-sntp`；③ `smsd-fwd`（Bark + Telegram HTTP/TLS 1.2）；④ `dropbearmulti`；⑤ `microsocks`；同步落地 `netwatch.sh`、各服务 `.launch` 与 `tools/fm_diag.py`；五服务全开 5 分钟压测可用内存最低 `6,052 KiB`，`/` 剩 `716 KiB`，`userdata` 剩 `996 KiB` |
| **Stage 2** | 原生 WebUI v2.0 全面升级（**已完成**） | ① 接入原厂 `goahead` 隐藏接口（APN 与 IPv4/IPv6、USSD、Wi-Fi 中继、访客双 SSID 与隔离、限速 QoS、端口映射、静态 DHCP、MAC/IP/URL 过滤、MTU/MSS、休眠/定时、SNTP）；② 直连 `fm-ctld` 实现所有进阶功能按需开关与精细 Wi-Fi 射频控制；最终包 `299,374` 字节，静态 S1–S11、10/10 组新增单测、52 组真机 Chrome 路由/主题/断点巡检及 Wi-Fi 精细功率/TTL/FastNAT/静态 DHCP 真机写入回环全部通过 |

### 1.2 硬件硬约束（已从固件与真机信息核实）

| 维度 | 实测基线 | 对改造方案的硬约束 |
|---|---|---|
| **CPU / ABI** | ARMv7l（`Features: swp half thumb fastmult edsp tls`），**无 VFP/NEON 硬件浮点**，ELF 标志 `0x5000002`（EABI v5 软浮点） | 自编译二进制**必须软浮点**（`-march=armv5te -mfloat-abi=soft`），严禁 `armhf` / 硬浮点，否则直接 `SIGILL` |
| **内核与 C 库** | Linux `3.4.110-rt140` PREEMPT RT；`/lib/ld-uClibc-0.9.33.2.so`；系统自带 `libsqlite.so`、`libz.so.1`、`libnvram.so`、`libcares.so.2` | 静态 musl 编译须验证 Linux 3.4 系统调用兼容（避免 `time64` 返回 `ENOSYS`），必要时固定 `musl 1.1.24` 或 `uClibc-ng` |
| **Wi-Fi 硬件能力** | Realtek `SDIO_ID=024C:8179`（RTL8189ES / 8188EUS），**2.4 GHz 单频 1T1R 802.11b/g/n**（20 MHz 最高 72.2 Mbps / 40 MHz 最高 150 Mbps） | **硬件物理不支持 5 GHz 频段**；WebUI 如实标注 `2.4 GHz 单频`，不可出现虚假 5 GHz 切换项；同时 **Wi-Fi 中继（`wlan0-vxd`）与访客第二 SSID（`wlan0-va1`）驱动层互斥** |
| **RAM 压力** | 物理内存 `23,696 KB`（空闲 ~4.2 MB + 缓存 ~2.7 MB）+ `12 MB` zram；**`panic_on_oom=2`** | **OOM 会直接触发内核 Panic 重启**！所有启用状态的常驻服务总 RSS 必须 ≤ **2.2 MB**，保持可用内存 ≥ 4 MB；未开启的服务零内存占用 |
| **Flash 空间** | `/`（`mtd4`，9.4 MB JFFS2+LZMA）瘦身后余 ~1.4 MB；`/mnt/userdata`（`mtd5`，1.3 MB）当前余 `916 KB`（清旧日志后 ~1.1 MB） | 静态只读二进制放 `/usr/local/bin/`（享 JFFS2 LZMA 压缩）；配置放 `/mnt/userdata/custom/etc/`；高频运行日志一律写 `/tmp`（tmpfs）保护闪存寿命 |
| **分区红线** | 绝不刷写 `mtd0`（zloader）、`mtd1`（nvrofs）、`mtd2`（uboot）、`mtd3`（imagefs） | 仅操作 `mtd4`（一次性最小改动后恢复 `ro`）与 `mtd5`（`userdata`） |

### 1.3 总体资源预算（按“全部开启”最坏情况估算）

| 组件 | 存放位置 | Flash 占用 | 常驻 RAM（未开启 / 开启后） |
|---|---|---:|---:|
| WebUI v2.0（`/etc_ro/web.zip`） | `/`（替换原包） | +25–35 KB（总包 ≤ 320 KB < 350 KB 上限） | 0 / 0 |
| `fm_ext` 控制桥 + 调优/看门狗脚本 | `/mnt/userdata/custom/` | ~35 KB | 0 / ~150 KB（仅看门狗开时） |
| `dnsmasq` 轻量去广告表（≤ 5,000 条） | `/mnt/userdata/custom/etc/` | ~80–120 KB | 0 / +0.6–1.2 MB |
| `smsd-fwd`（Bark + TG，裁剪 mbedTLS） | `/usr/local/bin/` | ~160–200 KB（LZMA 压缩后） | 0 / 空载 ~300 KB，发信瞬间 ~1.2 MB |
| `dropbearmulti`（SSH + `dbclient`） | `/usr/local/bin/` | ~130–160 KB（LZMA 压缩后） | 0 / 空载 ~500 KB，单会话 ~900 KB |
| `microsocks` + `tiny-sntp` | `/usr/local/bin/` | ~25 KB（LZMA 压缩后） | 0 / 空载 ~200 KB（`tiny-sntp` 0） |
| **合计（全部开启最坏值）** | **`/` 仍余 ≥ 1.0 MB；`userdata` 仍余 ≥ 800 KB** | — | **空载 ≤ 2.1 MB（默认关闭时 0 MB）** |

---

## 2. Stage 0：基线备份与安全纪律

1. **实时快照**：部署前通过 ADB 导出 `df -h`、`free`、`ps`、当前 `/etc/rc` 与 `nv show` 至本地 `backup/pre_mod_<日期>/`。
2. **原子写入**：修改 `/` 任何文件遵守 `remount,rw` → 写 `.new` → 校验 MD5/语法 → `mv -f` → `sync` → `remount,ro`。
3. **非阻塞启动**：`/etc/rc` 仅在末尾追加异步后台调用 `boot.sh &`，并保留 `/etc/rc.orig` 备份，绝不阻塞 `adbd`/`goahead`。
4. **USB 保持原状**：全程不改动 `usb_modetype`、`usb_devices_*`、`cdrom_state`、`select_type` 等 USB 枚举参数，确保 ADB 始终可靠。

---

## 3. Stage 1：Flash 瘦身、扩展控制桥与底层调优

### 3.1 Flash 瘦身清理清单（预计释放 ~1.3–1.5 MB）

| 路径 | 压缩后占用 | 处理方式 |
|---|---:|---|
| `/etc_ro/web/`（未打包旧目录） | 527.2 KB | 删除（`goahead` 只读 `/etc_ro/web.zip`） |
| `/etc_ro/mmi/`（85 张 LCD 图片） | 146.7 KB | 无屏 `lcd_id=0`；先重命名重启验证 `zte_mifi` 无异常后再删 |
| `/sbin/png2bmp` + `/sbin/qrencode` | 149.6 KB | 同上，仅 LCD 二维码位图使用 |
| `/bin/fota_upi` + `/usr/bin/P2x` | 105.6 KB | 确认 `backup/pre_debloat/` 已备份后删除 |
| `/mnt/userdata/var/log/flymodem_smtcrd.txt*` | ~235 KB | 删除旧云控日志 |
| `/mnt/userdata/etc_rw/wifi/realtek/slog*` | ~136 KB | 截断清理 |

> **严禁删除**：`/lib/cpko/*`、`/recovery/*`、`/etc_ro/default/*`、`/etc_ro/config/auto_apn/auto_apn.db`、`/bin/wpa_supplicant`（Wi-Fi 中继必需）。

### 3.2 WebUI 扩展控制桥设计（`fm_ext`）

为了实现**所有自定义进阶能力（TTL、FastNAT、精细 Wi-Fi 功率/强制 40MHz、去广告、看门狗、Bark/TG 短信转发、SSH、MicroSocks）都能在 WebUI 上按需开关和配置**，且不修改原厂 `/bin/goahead` 二进制，采用以下架构：

- **首选通道：利用 `goahead` 原生 `/cgi-bin/` 机制（零常驻 RAM、同源 `http://192.168.0.1`）**
  - 已从 `/bin/goahead` 核实：`goahead` 内置 `WEBS_CGI_REQUEST`，CGI 根目录为 `/etc_ro/cgi-bin`。
  - 在 `/` 建立一条软链：`/etc_ro/cgi-bin -> /mnt/userdata/custom/cgi-bin`，放置可执行脚本 `/mnt/userdata/custom/cgi-bin/fm_ext.cgi`。
  - **Stage 1 首要真机验证**：实测 `GET /cgi-bin/fm_ext.cgi?action=status` 与 `POST /cgi-bin/fm_ext.cgi` 在当前 `goahead` 上是否畅通。
  - **平滑降级预案**：若真机实测 `goahead` 未注册通用 `/cgi-bin/` 路由或存在路径过滤，则改由极简 C HTTP 微服务 `fm-ctld`（约 20 KB、常驻 < 250 KB RAM，仅监听 `192.168.0.1:8088`，带同源 CORS `http://192.168.0.1`）提供完全一致的 JSON API，前端 `api.js` 仅需切换 Base URL，UI 零改动。
- **强制安全与鉴权边界（绝不裸奔）**：
  1. **严格鉴权**：每次请求必须校验当前 `goahead` 登录态（`nv get loginfo == ok`）**且**要求请求头携带基于当前 WebUI 登录会话或管理密码派生的校验令牌（防止局域网未登录设备直接调 CGI）；
  2. **严格白名单动作**：`fm_ext` 绝不提供通用 shell 执行接口！所有 `action` 与参数均经严格正则校验（数字范围、布尔值 `0/1`、合法域名/URL/Token 字符集），参数只写入结构化配置文件，禁止拼接进 `eval`。
  3. **凭据脱敏返回**：`action=status` 返回 Bark Key / TG Bot Token / SSH 密码 / SOCKS 密码时，支持脱敏掩码或仅在编辑时覆盖，避免明文泄露到前端日志。

### 3.3 统一目录架构与 `/etc/rc` 单点挂钩

在 `/` 仅做两处一次性改动：
1. `/etc/rc` 末尾追加异步挂钩：`[ -x /mnt/userdata/custom/boot.sh ] && /bin/sh /mnt/userdata/custom/boot.sh >/tmp/custom_boot.log 2>&1 &`
2. 创建两条软链：
   - `/etc/dnsmasq.conf -> /mnt/userdata/custom/etc/dnsmasq.conf`
   - `/etc_ro/cgi-bin -> /mnt/userdata/custom/cgi-bin`

可写目录 `/mnt/userdata/custom/` 布局：

```text
/mnt/userdata/custom/
├── boot.sh                 # 统一开机引导（读取 config.env，仅启动用户已开启的功能）
├── cgi-bin/
│   └── fm_ext.cgi          # WebUI 扩展控制接口（GET status / POST save & action）
├── etc/
│   ├── config.env          # 统一开关与参数（全部进阶功能默认 =0 关闭）
│   ├── dnsmasq.conf        # dnsmasq 主配置（按开关动态包含 adblock.hosts 与自定义域名）
│   ├── adblock.hosts       # 轻量去广告表（≤ 5000 条）
│   ├── custom_hosts.conf   # 用户自定义内网域名映射
│   ├── smsfwd.conf         # Bark / Telegram 短信转发配置（权限 600）
│   ├── smsfwd.state        # 已转发最大 sms.id
│   └── authorized_keys     # Dropbear SSH 公钥
├── scripts/
│   ├── apply_net.sh        # 应用 TTL 锁 / FastNAT 放行 443 / dnsmasq 重载
│   ├── apply_wifi_rf.sh    # 应用精细 Wi-Fi 功率(10-100%) / 强制 40MHz / Short GI
│   ├── netwatch.sh         # 断流看门狗 + 定时校时守护
│   └── svc_ctrl.sh         # 统一启停 smsd-fwd / dropbear / microsocks / netwatch
└── hostkeys/               # Dropbear 主机密钥
```

### 3.4 底层调优细则（全部默认关闭，由 WebUI 按需启用）

1. **TTL 伪装锁（默认关闭）**
   - 启用后：写入 `nv set ttl_value=<N>`（提供常用值 `64` / `65` 及自定义 `1–255`），即时生效 `/proc/sys/net/ipv4/ip_default_ttl` 与 `iptables -t mangle`（`PREROUTING -i br0` / `POSTROUTING -o wan1`）；若内核支持 `ip6tables -j HL` 则同步锁 IPv6 Hop Limit。关闭时清理 mangle 规则并清空 `ttl_value`。
2. **FastNAT 放行 HTTPS 443（默认按需开关）**
   - 原厂 `nofast_port` 默认含 `443`，导致 HTTPS 流量绕过快速转发。
   - WebUI 提供“FastNAT 加速 HTTPS（放行 443）”开关：开启时从 `nofast_port` 移除 `443` 并即时写入 `/proc/net/nofast_port`；关闭时恢复原值。
   - **冲突联动**：页面实时读取 `/proc/net/fastnat_level`，若用户启用了单终端限速 QoS（固件 `ip_ratelimit.sh` 会自动置 `fastnat_level=0`），界面给出清晰状态说明。
3. **Wi-Fi 射频深度参数（频宽 + 模式 + 信道 + 精细功率）**
   - **频宽**：
     - `20 MHz`（原生 `wifi_11n_cap=0`，对应 `channel_bonding=0`，抗干扰最强）；
     - `20/40 MHz 自动`（原生 `wifi_11n_cap=1`，对应 `channel_bonding=1, coexist_enabled=1`）；
     - `强制 40 MHz`（经 `fm_ext` 写 `channel_bonding=1, coexist_enabled=0` 并 `iwpriv wlan0 set_mib use40M=1` + `coexist=0`，不向周边 AP 退避）。
   - **无线模式与频段**：
     - 硬件芯片 `RTL8189ES`（`024C:8179`）仅支持 **2.4 GHz**，UI 明确标明 `2.4 GHz 单频（硬件不支持 5 GHz）`；
     - 协议模式支持 `802.11 b/g/n 混合` / `仅 802.11 n`（原生 `SET_WIFI_INFO` `wifiMode`）；
     - 国家码支持 `CN`（解锁 1–13 信道）/ `US`（1–11）/ `JP`（1–14），信道支持 `自动` 或手动指定 `1–13`；
     - 附 `Short GI`（`shortGI20M` / `shortGI40M`）开关与 `wifi_lte_intr`（LTE 邻频抗干扰）状态。
   - **精细发射功率（10%–100%）**：
     - 原厂 `SET_WIFI_COVERAGE` 仅有 `short_mode` / `medium_mode` / `long_mode` 三档粗调。
     - 经 `fm_ext` + `apply_wifi_rf.sh` 升级为 **10%–100%（5% 步进滑块 + 快捷档位 `15% / 30% / 50% / 70% / 85% / 100%`）**：
       - 即时下发 `iwpriv wlan0 set_mib powerpercent=<P>`（及 `wlan0-va0`/`wlan0-va1`），**无需断 Wi-Fi 重启即可生效**；
       - 同步持久化写入 `/etc_rw/wifi/realtek/rtl8192c/wlan0/tx_power_percet` 与 `config.env`，开机由 `boot.sh` 覆写兜底，防止 `zte_mifi` 启 Wi-Fi 时按 `wifi_coverage` 覆盖回三档粗值。
4. **`dnsmasq` 去广告与自定义域名（默认关闭）**
   - 依赖 `/etc/dnsmasq.conf -> /mnt/userdata/custom/etc/dnsmasq.conf` 软链，与 `/sbin/defwan_set.sh` 覆写 `/etc_rw/dnsmasq.conf` 零冲突。
   - WebUI 可独立开关“轻量去广告（≤ 5,000 条规则）”与管理自定义局域网域名解析（如 `u8.lan -> 192.168.0.1`），保存后平滑 `killall -HUP dnsmasq`（或重启 `dnsmasq`）立即生效。

---

## 4. Stage 2：原生 WebUI v2.0 全面升级方案

### 4.1 架构与体积红线

- 延续 [webui-spec.md](file:///C:/Users/Ryo/Desktop/moden/webui-spec.md) 的精密仪器工业风、浅/深双主题、零框架、零外链、ES2020 兼容基线与 `FM.get` 单次 ≤ 10 字段串行队列。
- 仍保持 `webui/pack.py` 既有的 6 文件清单，总包严格 `< 350 KB`（当前 `276.7 KB`，新增功能压缩后约 `+25–35 KB`）。
- 若设备尚未部署 `fm_ext`（例如用户仅先刷了 WebUI），扩展控制卡片优雅降级为“未检测到机内扩展控制模块”提示，不影响原厂所有功能使用。

### 4.2 页面信息架构（5 主导航 + 子 Tab）

| 主导航 | 子 Tab | 承载功能 |
|---|---|---|
| **概览** `#/overview` | 单页 | 既有仪表盘 + 当前 WAN 来源（4G / Wi-Fi 中继）、已启用的扩展服务微标（TTL / 短信转发 / SSH / 代理）、系统时间异常提示 |
| **无线** `#/wifi/*` | `basic` 基础与射频 | ① **主热点**：开关、SSID、隐藏、加密、密码、AP 隔离（`NoForwarding`）、最大终端数；<br>② **射频与功率（升级重点）**：工作频段铭牌（`2.4 GHz · RTL8189ES 单频`）、协议模式（`802.11 b/g/n` / `仅 802.11 n`）、国家码（`CN/US/JP`）与信道（`自动 / 1–13`）、**频宽（`20 MHz` / `20/40 MHz 自动` / `强制 40 MHz`）**、`Short GI` 开关、**精细发射功率滑块（`10%–100%`，5% 步进 + `15/30/50/70/85/100%` 快选）**；<br>③ **访客/IoT 第二 SSID（`wlan0-va1`）**：独立开关、SSID、加密、密码、AP 隔离（若已开 Wi-Fi 中继则提示互斥） |
| | `repeater` Wi-Fi 中继 | AP+STA 总开关、扫描周边 Wi-Fi 列表、输入密码连接/断开、已保存热点配置与连接状态（与访客 SSID 互斥提示） |
| | `policy` 访问与节能 | MAC 黑白名单（白名单防锁死当前设备校验）、无连接自动休眠（`Sleep_interval`）、Wi-Fi 定时开关（`SAVE_TSW`） |
| **网络** `#/network/*` | `mobile` 移动网络 | 既有拨号/制式/漫游 + **APN 与 IPv4/IPv6 管理**（自动/手动、增删改、设默认）+ **MTU 设置**（`1280–1500`） |
| | `band` 频段与小区 | 既有 LTE/WCDMA 锁频与小区锁定 |
| | `esim` eSIM 卡 | 既有外插 eSIM 全套管理 |
| | `ussd` USSD 交互 | 发送 `*#...#` 指令、异步轮询响应、支持多轮菜单回复与取消 |
| | `lan` 局域网 | 既有 LAN/DHCP/DMZ/UPnP + **DHCP 静态 IP 绑定**（支持从在线终端一键绑定）+ **手动 DNS** + **dnsmasq 去广告与自定义域名**（按需开关） |
| | `rules` 路由与流控 | **单终端限速 QoS**（附 FastNAT 互斥提示）、**端口映射**（附 CGNAT 说明）、**IP/端口过滤（IPv4/IPv6）**、**URL 过滤**、**防 WAN Ping**（公网管理始终锁死关闭） |
| **短信** `#/sms` | 单页 | 既有收发与验证码提取；顶栏提供跳转至“短信自动转发（Bark / TG）”设置的快捷入口 |
| **系统** `#/system/*` | `tools` 终端与系统 | 既有 AT 指令终端、ADB 开关、**时间与 SNTP 校时**（国内 NTP 预设 + 立即校时）、改密、重启/关机/恢复出厂 |
| | `extend` **进阶插件与调优** | **全部按需开关的统一控制中心**（通过 `fm_ext`）：<br>① **网络极客调优**：TTL 伪装锁（开关 + `64/65/自定义`）、FastNAT 放行 HTTPS 443 开关、实时 `fastnat_level` 与内存余量显示；<br>② **短信自动转发（Bark / Telegram）**：总开关、**Bark**（Server URL / Device Key / 分组 / 铃声 / 开关）、**Telegram**（Bot Token / Chat ID / 自定义 API 反代地址 / 开关）、验证码提取附带开关、**一键测试推送**、最近状态；<br>③ **断流看门狗与校时**：开关、探测周期、失败阈值、是否允许 L3 自动重启；<br>④ **远程与代理服务**：**Dropbear SSH**（开关、公钥文本框、是否禁用密码、可选反向隧道开关与参数）、**MicroSocks SOCKS5 代理**（开关、端口、账号/密码） |

### 4.3 已核实的 `goahead` 原生接口契约总表

以下接口均已从 `backup/pre_debloat/web.zip`（`com.js`/`wifi.js`）及 `/bin/goahead` 核实；标注 **`【真机待确认】`** 的项在 Stage 2 编码前逐条用 `curl` 实测定案：

| 功能 | 查询（GET `cmd`） | 写入（POST `goformId` + 关键参数） |
|---|---|---|
| **Wi-Fi 射频基础** | `WirelessMode,CountryCode,Channel,wifi_band,wifi_11n_cap,wifi_coverage,NoForwarding` | `SET_WIFI_INFO` (`wifiMode=4\|2,countryCode=CN\|US\|JP,selectedChannel=0..13,wifi_11n_cap=0\|1,MAX_Access_num,m_MAX_Access_num`)；精细功率/强制 40MHz/Short GI 走 `fm_ext` |
| **访客双 SSID** | `m_ssid_enable,m_SSID,m_HideSSID,m_MAX_Access_num,m_AuthMode,m_EncrypType,m_WPAPSK1_encode,m_NoForwarding` | `SET_WIFI_INFO` (`wifiEnabled,m_ssid_enable=0\|1`)；`SET_WIFI_SSID2_SETTINGS` (`m_SSID,m_HideSSID,m_MAX_Access_num,m_AuthMode,cipher,m_NoForwarding,m_show_qrcode_flag=0,m_WPAPSK1=b64enc(pwd)`) *(已核实)* |
| **Wi-Fi 中继** | `wifi_sta_connection,EX_SSID1,sta_ip_status,EX_wifi_profile,scan_finish,EX_APLIST,EX_APLIST1,wifi_profile_num,wifi_profile,wifi_profile1..9` | `WIFI_STA_CONTROL` (`wifi_sta_connection=0\|1`)、`WLAN_SET_STA_REFRESH`、`WLAN_SET_STA_CON`、`WLAN_SET_STA_DISCON`、`WIFI_SPOT_PROFILE_UPDATE` |
| **MAC 过滤 / 休眠 / 定时** | `ACL_mode,wifi_mac_black_list,wifi_hostname_black_list,wifi_mac_white_list,wifi_hostname_white_list,user_ip_addr,client_mac_address`；`Sleep_interval`；`openEnable,closeEnable,openTime,closeTime` | `WIFI_MAC_FILTER` (`ACL_mode=0\|1\|2`, 白名单用 `wifi_mac_white_list` + `wifi_hostname_white_list`，黑名单用 `wifi_mac_black_list` + `wifi_hostname_black_list`，`;` 分隔) *(已核实)*、`SET_WIFI_SLEEP_INFO` (`sysIdleTimeToSleep`)、`SAVE_TSW` (`openEnable,closeEnable,openTime,closeTime`) |
| **APN 与 IPv4/IPv6** | `apn_mode,apn_index,apn_auto_config,ipv6_apn_auto_config,APN_config0..9,ipv6_APN_config1..9` | `APN_PROC_EX` (`apn_mode=auto\|manual,apn_action=save\|delete\|set_default,index,profile_name,wan_dial=*99#,pdp_type=IP\|IPv6\|IPv4v6,wan_apn,ppp_auth_mode,ppp_username,ppp_passtmp,ipv6_wan_apn,...`) |
| **USSD 交互** | 轮询 `ussd_write_flag`（`15` 等待、`16` 完成）→ 读 `ussd_data_info`（`ussd_data,ussd_action,ussd_dcs`） | `USSD_PROCESS` (`USSD_operator=ussd_send\|ussd_reply\|ussd_cancel,USSD_send_number\|USSD_reply_number,notCallback=true`) |
| **单终端限速 QoS** | `RateLimitEnable,RateLimitRules_0..9` | `ADD_RATE_LIMIT` (`RateLimitEnable,ip_address,download_speed,upload_speed,comment`)、`DEL_RATE_LIMIT` (`delete_id=<i1>;`) |
| **端口映射** | `PortMapEnable,PortMapRules_0..9` | `ADD_PORT_MAP` (`portMapEnabled,fromPort,ip_address,toPort,protocol,comment`)、`DEL_PORT_MAP` (`delete_id=<i1>;`) |
| **静态 DHCP / 手动 DNS** | `static_dhcp_enable,mac_ip_list` + 单字段 GET `current_static_addr_list`（返回 `{current_static_addr_list:[{hostname,mac,ip,domain}]}`）；`dns_manual_enable,dhcpDns,dns_extern` | `SET_BIND_STATIC_ADDRESS` (`mac_ip_status=0\|1`)、`BIND_STATIC_ADDRESS_ADD` (`mac_address,ip_address`)、`BIND_STATIC_ADDRESS_DEL` (`mac_address`)；`DNS_SETTING` (`dns_manual_enable,dhcpDns`，改 `udhcpd` 下发 DNS 并触发重启) *(已核实)* |
| **IP/端口 & URL 过滤** | `IPPortFilterEnable,DefaultFirewallPolicy,IPPortFilterRules_0..9,IPPortFilterRulesv6_0..9`；`websURLFilters`；`WANPingFilter` | `BASIC_SETTING`、`ADD_IP_PORT_FILETER_V4V6` / `DEL_IP_PORT_FILETER_V4V6`、`URL_FILTER_ADD` / `URL_FILTER_DELETE`、`FW_SYS` (`remoteManagementEnabled=0,pingFrmWANFilterEnabled=0\|1`) |
| **MTU & SNTP** | `mtu,tcm_mss`；`sntp_year..sntp_second,sntp_time_set_mode,sntp_server0..2,sntp_other_server0..2,sntp_timezone,sntp_timezone_index` | `SET_DEVICE_MTU` (`mtu,tcm_mss` 同时提交，当前默认 `1400`/`1360`) *(已核实)*；`SNTP` + `SNTP_Getdatastatic` |

### 4.4 `fm_ext` 扩展接口契约设计

统一 JSON 接口（`GET /cgi-bin/fm_ext.cgi?action=status`、`POST /cgi-bin/fm_ext.cgi`）：

| `action` | 功能 | 参数与行为 |
|---|---|---|
| `status` | 一次性读取所有扩展状态 | 返回 `wifi_rf`（`power_pct`, `force_40m`, `short_gi`）、`net`（`ttl_enable`, `ttl_value`, `fastnat_https`, `fastnat_level_live`, `adblock_enable`, `adblock_count`, `custom_hosts`）、`watchdog`（开关/周期/阈值/L3重启）、`smsfwd`（开关、Bark 配置、TG 配置、运行态、最近一次转发时间与结果）、`ssh`（Dropbear 状态、公钥、反向隧道配置）、`socks`（MicroSocks 状态、端口、认证开关）、`sys`（内存 free/avail、Flash 剩余、当前系统时间） |
| `set_wifi_rf` | 应用精细射频配置 | `power_pct`（`10..100`）、`bw_mode`（`20` / `auto40` / `force40`）、`short_gi`（`0\|1`），即时 `iwpriv` 生效并持久化 |
| `set_net` | 应用 TTL / FastNAT / dnsmasq | `ttl_enable`, `ttl_value`（`1..255`）, `fastnat_https`（`0\|1`）, `adblock_enable`（`0\|1`）, `custom_hosts` |
| `set_watchdog` | 配置并启停看门狗与校时 | `enable`, `interval`, `fail_count`, `allow_reboot`, `ntp_auto`；另有 `sync_time_now` 立即校时动作 |
| `set_smsfwd` | 配置并启停 Bark / TG 转发 | `enable`, `bark_enable`, `bark_url`, `bark_key`, `bark_group`, `bark_sound`, `tg_enable`, `tg_api_base`（默认 `https://api.telegram.org`，支持自定义反代）, `tg_token`, `tg_chat_id`, `highlight_code` |
| `test_smsfwd` | 发送一条测试推送 | 调用 `smsd-fwd --test`，返回 Bark / TG 各自 HTTP 状态码与耗时，便于界面排障 |
| `set_ssh` | 配置并启停 Dropbear SSH | `enable`, `pubkey`, `allow_password`（默认 `0`）, `tunnel_enable`, `tunnel_host`, `tunnel_port`, `tunnel_user`, `tunnel_remote_web`, `tunnel_remote_ssh` |
| `set_socks` | 配置并启停 MicroSocks | `enable`, `port`（默认 `1080`）, `user`, `pass`（强制认证，不裸奔） |

---

## 5. Stage 3：机内轻量守护与 `netdog` 诊断工具箱

### 5.1 断流看门狗与时钟守护（`netwatch.sh`）

- **默认状态**：`WATCHDOG_ENABLE=0`（按需在 WebUI 开启），纯 `ash` 单循环，开启时常驻 RAM `< 200 KB`。
- **自动校时**（解决 `/etc/rc` 注释 `#sntp &` 导致的 `1987` 年时钟问题）：
  - 开机联网后及每 6 小时检查 `date +%Y < 2025`，调用 `tiny-sntp`（UDP 48 字节 NTPv4，默认 `ntp.aliyun.com` / `ntp.tencent.com`）校时并写入 RTC `zte-rtc-clock`。
  - 同时也保障 Stage 4 的 Bark / Telegram HTTPS TLS 证书有效期校验正常通过。
- **断流恢复逻辑**（防误触发 + 兼容外插 eSIM）：
  - 仅在有卡（`modem_init_complete`）、非 Wi-Fi 中继、非手动断网模式下检测；
  - 交替 `ping -c 1 -W 3` 两个公共 IP（`223.5.5.5` / `119.29.29.29`）；
  - 连续失败达阈值（默认 3 次 × 60 秒）后递进恢复：**L1 软重拨 → L2 二次软重拨 → L3 可选安全重启**（1 小时内最多重启 2 次，防重启循环）；
  - **关键避坑**：绝不使用 `AT+CFUN=0/1` 热重启基带（已实测会导致 ESTKme 状态机卡在 `modem_sim_undetected`）。

### 5.2 日志治理与 `netdog` 一键体检（`tools/fm_diag.py`）

- 守护每日自动截断 `/etc_rw/wifi/realtek/slog*` 与 `/var/log/te.log`（> 64 KB 仅保留末尾 100 行）；所有自定义脚本日志全放 `/tmp/`（限 ≤ 32 KB），零磨损 Flash。
- 新增电脑端零依赖脚本 `tools/fm_diag.py`：经 ADB 一键拉取 `free`、`df -h`、`ps`、`netdog -g fast/skb/slab/dev/errno/signal`、Wi-Fi 射频实测 `iwpriv` 状态、关键 NV、短信转发与看门狗状态，输出排障报告。

---

## 6. Stage 4：ARMv7 软浮点交叉编译与原生 C 服务

### 6.1 可复现交叉编译工具链（`firmware-tools/`）

基于本机已安装的 Docker / WSL 编写 `firmware-tools/Dockerfile` 与 `Makefile`：
- 目标架构：`arm-linux-musleabi`（**软浮点**）+ `-march=armv5te -mfloat-abi=soft -Os -ffunction-sections -fdata-sections -Wl,--gc-sections -s`；
- 构建第一步先产出最小探针程序（测试 `clock_gettime`、`socket`、`nanosleep`、`getaddrinfo`），在真机 Linux `3.4.110-rt140` 实跑通过后再编译正式组件（若 `musl 1.2` 的 `time64` 存在 3.4 兼容问题则切换 `musl 1.1.24` / `uClibc-ng`）。

### 6.2 24 小时短信自动转发守护（`smsd-fwd`，Bark + Telegram）

- **增量监听 `/mnt/userdata/etc_rw/sms.db`**：
  - 每 5 秒先 `stat()` 检查 `mtime`/`size`，无变化零 SQLite 开销、零磁盘 IO；
  - 有变化时只读打开库（`SQLITE_OPEN_READONLY` + `busy_timeout=3000`），查询 `SELECT id, Tag, Number, Content, Year, Month, Day, Hour, Minute, Second FROM sms WHERE id > ? AND Tag IN ('0','1') ORDER BY id ASC;`；
  - UTF-16BE Hex 解码为标准 UTF-8，提取验证码（与 WebUI 同套规则）并附带当前卡 ICCID/备注，便于多张 eSIM 区分来信卡号；
  - 首次启动以当前库内最大 `id` 初始化，不重发旧短信；仅在新短信成功送达后更新 `/mnt/userdata/custom/etc/smsfwd.state`。
- **Bark 与 Telegram 推送实现**：
  - **内嵌极简裁剪 mbedTLS**（仅 TLS 1.2 + `ECDHE-RSA/ECDSA-AES128-GCM` + `SHA256`）：**平时完全不分配 TLS 缓冲区，仅发信瞬间创建 `mbedtls_ssl_context`，发送完立刻释放**，空载常驻 RAM `< 350 KB`；
  - **Bark**：支持 `POST <bark_url>/<bark_key>`（JSON：`title`、`body`、`group`、`sound`、`copy` 自动填入提取的验证码，手机端通知栏长按/点击一键复制验证码！）；支持官方 `https://api.day.app` 或自建 Bark 服务器（HTTP/HTTPS 均支持）；
  - **Telegram**：支持 `POST <tg_api_base>/bot<token>/sendMessage`（JSON：`chat_id`、`text`、`parse_mode=HTML`），`tg_api_base` 默认 `https://api.telegram.org` 并**支持自定义反代域名**（如自建 Cloudflare Worker 反代地址，确保国内 4G 网络下直推秒达）；
  - **重试队列**：单渠道推送失败时内存退避重试（5s → 15s → 60s → 300s，最多 10 次），独立渠道互不阻塞；
  - **测试模式**：`smsd-fwd --test` 供 WebUI “发送测试推送”按钮直接调用，返回详细状态码与错误信息。

### 6.3 Dropbear SSH（按需开启，支持反向隧道）

- 裁剪编译 `dropbearmulti`（含 `dropbear` + `dbclient` + `dropbearkey`，仅保留 Ed25519 + AES128-GCM / ChaCha20-Poly1305，关 SFTP/X11/zlib，约 240–280 KB，压缩存 `/` 仅占 ~140 KB）。
- 默认 `SSH_ENABLE=0`；开启时仅绑定内网 `192.168.0.1:22`，默认强制公钥登录（`-s`），并支持按需在 WebUI 配置 `dbclient -f -N -R` 反向隧道实现远程管理。
- 上线后保持原厂 `telnetd_enable=n`，彻底避免明文管理口。

### 6.4 MicroSocks + Tiny-SNTP

- **`microsocks`**（~30 KB 静态 C）：默认 `SOCKS_ENABLE=0`；开启后监听 `192.168.0.1:<port>`（强制账号密码认证），把 4G/eSIM 出口开放为轻量 SOCKS5 代理，空载常驻 ~200 KB RAM。
- **`tiny-sntp`**（~10 KB 静态 C）：零常驻，由 `boot.sh` / `netwatch.sh` / WebUI“立即校时”按需调用，发送 UDP NTPv4 请求精准校时并同步 RTC。

---

## 7. 风险控制与分阶段验收清单

### 7.1 风险矩阵

| 风险 | 缓解与回滚 |
|---|---|
| `panic_on_oom=2` 内存溢出重启 | 所有进阶服务默认关闭、按需开启；全部同时开启总空载 RSS ≤ 2.1 MB；`smsd-fwd` 按需分配/释放 TLS 内存；每阶段上线后用 `free` + `netdog -g slab` 压测验证可用内存 ≥ 4 MB |
| `goahead` `/cgi-bin/` 鉴权或路由限制 | Stage 1 实测 `/cgi-bin/` 行为；脚本自身强制校验登录态与管理令牌 + 严格参数白名单；若 `/cgi-bin/` 不可用则无痛切换至 ~20 KB 本地控制守护 `fm-ctld` |
| `zte_mifi` 重载 Wi-Fi 时覆盖精细功率 | `apply_wifi_rf.sh` 同步写入 Realtek 持久化文件 `tx_power_percet` 并在 `boot.sh` 延时覆写；同时在 WebUI 修改原生 Wi-Fi 参数后自动补发一次 `set_wifi_rf` 保持功率与强制 40 MHz 不回弹 |
| Wi-Fi 中继与访客 SSID 互斥 | WebUI 两处页面互相感知状态并在切换前弹窗明确提示 |
| 软浮点 / Linux 3.4 ABI 踩坑 | 强制 `-march=armv5te -mfloat-abi=soft`，先跑最小探针程序真机过关后再编译全量组件 |

### 7.2 分阶段验收标准

- **Stage 1**：`/` 空闲 ≥ 1.3 MB、`/mnt/userdata` 空闲 ≥ 1.0 MB；`boot.sh` 异步启动正常；`fm_ext` 控制桥鉴权与白名单读写通过；`iwpriv` 精细功率（如 `30%` / `70%` / `100%`）与 `use40M` 实测生效；TTL / FastNAT 放行 443 / `/etc/dnsmasq.conf` 在 4G 重拨后持久生效；USB RNDIS + ADB 行为零变化。
- **Stage 2**：`node --check` 与扩充后的 `webui/test-codec.js` 全部通过，`webui/web.zip` < 350 KB；真机实测无线射频（模式/国家码/信道/频宽/精细功率滑块）、访客 SSID、Wi-Fi 中继、APN、USSD、限速、端口映射、静态 DHCP、过滤规则、休眠/定时、SNTP 以及“进阶插件与调优”页全部开关读写正常。
- **Stage 3**：重启后系统时间自动校准至当前年份；模拟断流看门狗正常软重拨恢复且不误触发重启；`tools/fm_diag.py` 一键产出完整体检报告。
- **Stage 4**：
  - WebUI 填好 Bark Key 与 Telegram Bot Token/Chat ID（及可选反代 URL），点“发送测试推送”双渠道秒收；真机收一条含验证码的测试短信，`smsd-fwd` 10 秒内推送到 Bark（带一键复制验证码）与 TG；
  - WebUI 开启 Dropbear SSH 公钥登录成功、关闭即停；开启 MicroSocks 代理可用、关闭即停；
  - 全部功能同时开启 + 4G 满速测速 5 分钟无重启，`free` 可用内存 ≥ 4 MB。
