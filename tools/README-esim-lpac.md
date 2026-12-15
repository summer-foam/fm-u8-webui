# FM-U8 上使用 lpac

## 快速入口：交互式管理工具（推荐）

双击运行 `tools\esim.cmd`，或在项目根目录执行：

```powershell
python tools/esim_manager.py
```

提供中文菜单：查看芯片信息与 Profile 列表、输入 `LPA:1$...` 激活码下载新 eSIM、免拔卡切卡（固定 `refreshFlag=0` + 可选一键重启 FM-U8）、上报或清除卡内通知、删除 Profile、切换 ISD-R AID 等。

---

## 命令行直接使用

电脑接入 FM-U8 的 Wi-Fi 或 USB 网络后，可用 Python 3 和已下载到 `tools/lpac/lpac.exe` 的 Windows 版 `lpac v2.2.1` 直接访问卡内 eSIM（注意：`lpac v2.3.0` 的 `stdio` APDU 后端存在上游回归缺陷 [Issue #436](https://github.com/estkme-group/lpac/issues/436)，请勿升级至 `v2.3.0`）。下载时电脑还需能访问运营商的 SM-DP+ 服务器。以下命令从项目根目录运行。

桥接脚本启动 lpac 时会设置 `LPAC_APDU=stdio`，接收 JSON Lines APDU 请求，并将执行结果打印到终端。设备默认地址为 `http://192.168.0.1`，可用 `FM_HOST` 修改。设备要求认证时，脚本才从 `FM_PASSWORD` 读取密码并以 Base64 提交 `LOGIN`。Base64 属于设备的接口编码，在默认 HTTP 连接上不提供加密。脚本不保存或记录密码。

`FM_ESIM_AID` 可指定自定义 ISD-R AID，格式为 5–16 字节十六进制，优先于 `LPAC_CUSTOM_ISD_R_AID`。不设置时使用 lpac 默认 AID `A0000005591010FFFFFFFF8900000100`。示例中的 `…0177` 用于 5ber 和部分兼容卡，按实际卡片选择。运行 lpac 期间请避免在 WebUI 同时打开或操作 eSIM 页面，以免两个客户端争用卡片通道。

## Windows PowerShell

```powershell
$env:FM_HOST = 'http://192.168.0.1'
# 仅当设备要求登录时在 PowerShell 7 设置密码
$env:FM_PASSWORD = Read-Host 'FM-U8 管理密码' -MaskInput
# 按需设置非默认 AID
# $env:FM_ESIM_AID = 'A0000005591010FFFFFFFF8900000177'

python tools/fm_lpac_bridge.py tools/lpac/lpac.exe chip info
python tools/fm_lpac_bridge.py tools/lpac/lpac.exe profile list
$activation = Read-Host '运营商完整激活码（LPA:1$…）' -MaskInput
python tools/fm_lpac_bridge.py tools/lpac/lpac.exe profile download -a $activation
Remove-Variable activation
Remove-Item Env:FM_PASSWORD -ErrorAction SilentlyContinue
```

## Windows cmd

`set /p` 交互读取的字符会显示在窗口内。密码仅在设备要求登录时需要输入。完成后清除当前终端的环境变量。

```cmd
set "FM_HOST=http://192.168.0.1"
set /p "FM_PASSWORD=FM-U8 admin password: "
rem Optional custom AID
rem set "FM_ESIM_AID=A0000005591010FFFFFFFF8900000177"

python tools\fm_lpac_bridge.py tools\lpac\lpac.exe chip info
python tools\fm_lpac_bridge.py tools\lpac\lpac.exe profile list
set /p "FM_ACTIVATION=Carrier activation code (LPA:1$...): "
python tools\fm_lpac_bridge.py tools\lpac\lpac.exe profile download -a "%FM_ACTIVATION%"
set "FM_ACTIVATION="
set "FM_PASSWORD="
```

下载会在卡内安装新 Profile。可以在 WebUI 中启用新 Profile，切换后重启随身 Wi-Fi，让基带重新读取卡片及 APN。若自行用 lpac 切换，请在 `profile enable` 或 `profile disable` 的 ICCID 后显式传入 `0`，以关闭 `refreshFlag` 并避免触发 ESTKme 卡内重置。运营商要求上报时，可使用 `lpac notification process <序号>`。

直接运行 `python tools/fm_lpac_bridge.py` 会启动只处理标准输入输出的 APDU 桥接模式，适合由其他程序接线。普通单向管道无法完成 lpac 的双向请求和应答，以上启动方式会为双方接好管道。

[lpac stdio 协议](https://github.com/estkme-group/lpac/blob/main/docs/backends/stdio.md) · [lpac 命令](https://github.com/estkme-group/lpac/blob/main/docs/USAGE.md)
