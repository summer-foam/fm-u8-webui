# FM-U8 原生轻量 WebUI 与外插 eSIM 管理工具

适用于 **飞猫 FM-U8**（中兴微 ZX297520V3 / 16MB NOR / 23MB RAM / 2.4GHz 802.11n）去云控环境的零依赖原生 Web 管理后台，以及配合外插实体 eSIM（如 ESTKme / 9eSIM / 5ber / eSIM.me 等）使用的离线 ES10c/ES10b 管理与电脑端 `lpac` 免拔卡下载工具。

## 特性一览

### 1. 原生轻量 WebUI（`webui/`）
- 纯原生 HTML5 + CSS3 + ES2020 JavaScript，零框架、零外链、离线可用，直接打包为 `/etc_ro/web.zip` 供设备内置 `goahead` 读取。
- 桌面端与移动端自适应，支持浅色 / 深色双主题。
- **概览仪表盘**：蜂窝连接状态、当前手机号码展示（支持按 ICCID 本地备注 / SIM 读取 / eSIM 备注提取）、RSRP/RSRQ/SINR/RSSI 20 段刻度表、小区频段与 EARFCN/PCI 信息、3 分钟实时吞吐折线图、流量统计、终端列表与设备信息。
- **无线网络**：Wi-Fi 开关、SSID/隐藏网络/加密模式/密码管理、信号覆盖范围、已连接设备。
- **频段与网络**：
  - 拨号连接、连接模式与漫游、网络制式切换；
  - 频段锁定（LTE / WCDMA）与小区锁定（`AT+ZLTELC`）；
  - **外插 eSIM 卡管理（`#/network/esim`）**：纯前端经 `AT+CCHO` / `AT+CSIM` / `AT+CCHC` 实现 GSMA SGP.22 ES10c/ES10b，支持查看芯片详情（EID、剩余 NVM/RAM、固件/SGP.22 版本、CI 根证书）、列出与切换 Profile（使用 `refreshFlag=0` + 重启生效防掉卡）、修改 Profile 备注（无损保留 ESTKme 元数据后缀并校验 64 字节上限）、查看与清除卡内通知、删除未启用 Profile（`DELETE` 二次确认）、自定义 ISD-R AID 预设；
  - 局域网 DHCP、DMZ 与 UPnP。
- **短信中心**：UTF-16BE 收发、按号码会话分组、验证码自动提取与一键复制、批量已读与删除。
- **高级工具与系统**：AT 指令终端（含快捷只读指令与危险指令拦截）、ADB 调试开关、改密、重启/关机/恢复出厂。

### 2. 电脑端免拔卡 `lpac` 工具（`tools/`）
由于 FM-U8 机内 Flash/RAM 资源有限且无 TLS 栈，下载新 eSIM（连接 SM-DP+）与向运营商上报通知由电脑端 `lpac` 完成，通过随身 Wi-Fi 的 HTTP AT 接口透传 APDU，实现全程免拔卡：
- [tools/fm_lpac_bridge.py](tools/fm_lpac_bridge.py)：零第三方依赖 Python 标准库实现的 `LPAC_APDU=stdio` 桥接脚本。
- [tools/esim_manager.py](tools/esim_manager.py) & [tools/esim.cmd](tools/esim.cmd)：中文交互式命令行管理工具，支持粘贴 `LPA:1$...` 激活码下载新 eSIM、切卡并一键重启、上报/清除通知、删除 Profile 与切换 ISD-R AID。
- 详细用法见 [tools/README-esim-lpac.md](tools/README-esim-lpac.md)（注意：`lpac` 请使用 **`v2.2.1`**，避免 `v2.3.0` 上游 `stdio` 驱动回归缺陷 Issue #436）。

## 目录结构

```text
.
├── webui/
│   ├── web/                # WebUI 源码（6 个静态文件）
│   ├── pack.py             # 打包脚本，生成 webui/web.zip
│   ├── test-codec.js       # 编解码、APDU/TLV 与接口契约单元测试
│   └── web.zip             # 预构建交付包（可直接推送至设备 /etc_ro/web.zip）
├── tools/
│   ├── fm_lpac_bridge.py   # lpac LPAC_APDU=stdio -> FM-U8 桥接
│   ├── esim_manager.py     # 交互式 eSIM 命令行管理工具
│   ├── esim.cmd            # Windows 快捷启动脚本
│   ├── test_*.py           # 桥接与交互工具单元测试
│   └── README-esim-lpac.md # lpac 桥接与下载说明
└── webui-spec.md           # 设计规格、真机接口确认与 eSIM 实测记录
```

## 构建与测试

```bash
# 校验语法与单元测试
node --check webui/web/js/api.js
node --check webui/web/js/app.js
node webui/test-codec.js
python tools/test_fm_lpac_bridge.py
python tools/test_esim_manager.py

# 重新打包 webui/web.zip
python webui/pack.py
```

## 部署到设备（ADB）

部署前请先备份设备原 `/etc_ro/web.zip`，并通过同分区临时文件校验 MD5 后原子替换，最后恢复根分区只读挂载（完整回滚步骤见 [webui-spec.md](webui-spec.md) 第 9.1 节）：

```powershell
adb shell "mount -o remount,rw /"
adb push webui\web.zip /etc_ro/web.zip.new
adb shell "chmod 666 /etc_ro/web.zip.new && mv -f /etc_ro/web.zip.new /etc_ro/web.zip && sync && mount -o remount,ro /"
```
