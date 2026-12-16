# FM-U8 原生工具构建

WSL Debian 需要 `make`、`curl`、`bzip2`、`python3`、`flock` 和 `ca-certificates`。工具链及源码缓存默认使用 `~/.cache/fm-firmware`，构建产物位于 `firmware-tools/out/`。可通过 `FM_BUILD_CACHE` 更换缓存目录，通过 `FM_TOOLCHAIN_ARCHIVE` 使用预先下载的 Bootlin 压缩包。构建会验证固定版本压缩包的 SHA-256。

以下命令从仓库根目录的 PowerShell 运行。

```powershell
wsl -d Debian -- bash firmware-tools/build.sh probe
& ./firmware-tools/verify-abi.ps1 -Serial 1234567890ABCDEF
wsl -d Debian -- bash firmware-tools/build.sh tools
```

`verify-abi.ps1` 将探针放入真机 `/tmp/abi_probe`，运行后删除，并保存已验收探针的哈希。工具链使用 Bootlin ARMv5 EABI musl stable 2020.08-1。正式工具使用 `-march=armv5te -mfloat-abi=soft` 静态链接。

`tiny-sntp` 默认使用 UDP 123。设备接入隔离的测试网络时，可以用 `tiny-sntp --no-rtc 192.168.0.100:18123` 指定测试服务器并保留 RTC 时间。

SSH 反向隧道读取 `hostkeys/tunnel_identity` 和 `hostkeys/known_hosts`。启用前将隧道私钥和远端主机公钥放入设备的 `/mnt/userdata/custom/hostkeys/`。隧道远端监听绑定远端回环地址。
