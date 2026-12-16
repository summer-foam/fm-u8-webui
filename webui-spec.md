# 飞猫 FM-U8 原生轻量 Web 后台 · 设计与实现规格 v1.0

> 适用设备：飞猫 FM-U8（中兴微 ZX297520V3 / 16MB NOR / 23MB RAM / Realtek 2.4G Wi-Fi 4），已去云控。
> 交付物：`/etc_ro/web.zip`，由 `goahead` 直接读取。
> 读者：实现与部署方 GPT-6.2 Sol。本文所有接口、字段、编码规则以本文为准；标记为 **【真机待确认】** 的条目，需要 Sol 在真机上实测后按实际返回格式适配，并把结论回填到本文第 9 节。

---

## 0. 目标与非目标

**目标**

1. 纯原生 HTML5 + CSS3 + ES2020 JavaScript，零框架、零 CDN、零外部字体，离线可用。
2. `web.zip` 压缩后 **< 80 KB**（目标值 ≤ 45 KB）。
3. 桌面端与手机端同一套页面，响应式适配；`mobile.html` 只负责跳转。
4. 5 个板块 + 登录页：概览仪表盘、无线网络、频段与网络、短信中心、高级工具与系统。
5. 所有文案如实反映硬件：2.4 GHz、802.11n（Wi-Fi 4）、4G LTE Cat.4 级别设备。

**非目标（明确不做，代码与文案中都不得出现）**

- FOTA 在线升级、TR069、SIM 切卡、修改 IMEI、任何云端/统计上报。
- “Wi-Fi 6”“5G”“双频”“5 GHz”等不实文案。
- 第三方图标字体、PNG/SVG/WOFF2 外部文件（`goahead` MIME 表只有 `.html/.htm/.css/.js/.gif/.jpg/.txt/.xml`）。

**浏览器基线**：Chrome/Edge 90+、Firefox 90+、iOS Safari 14+、Android WebView 90+。
因此禁止使用：正则后行断言 `(?<=)`/`(?<!)`、`Array.prototype.at`、`structuredClone`、顶层 `await`、CSS `:has()`、CSS 嵌套语法、`color-mix()`。

**非安全上下文**：后台运行在 `http://192.168.0.1`，属于非安全上下文。`navigator.clipboard`、`crypto.randomUUID` 等 API **不可用**，必须使用降级方案（见 6.6）。

---

## 1. 文件结构与打包

### 1.1 文件清单（只有 5 个文件）

```
web/
├── index.html      # 外壳：<head>、主题预载脚本、SVG 图标 sprite、布局骨架、<script> 引用
├── mobile.html     # 仅跳转到 index.html
├── css/
│   └── app.css     # 全部样式（令牌、布局、组件、两套主题、响应式）
└── js/
    ├── api.js      # 网络层 + 编解码工具 + 字段解析（不含任何 DOM 代码）
    └── app.js      # 路由、页面、组件、轮询调度、交互
```

体积预算（未压缩 / 压缩后估算）：

| 文件 | 未压缩上限 | 说明 |
|---|---|---|
| `index.html` | 10 KB | 含约 24 个 SVG symbol |
| `css/app.css` | 22 KB | |
| `js/api.js` | 10 KB | |
| `js/app.js` | 60 KB | |
| `mobile.html` | 0.5 KB | |
| **合计** | **≈ 100 KB** | deflate 后约 28–35 KB，硬上限 80 KB |

允许 Sol 用一个零依赖的本地脚本（Python 或 Node 标准库）做“去注释 + 压缩空白”的轻量 minify，但**源码与打包产物分开保存**，不得引入 npm 依赖。若不 minify 也能满足体积，优先不 minify（便于真机排错）。

### 1.2 `mobile.html`（完整内容）

```html
<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=/index.html"><script>location.replace('/index.html'+location.hash)</script>
```

### 1.3 `index.html` 骨架要求

```html
<!doctype html>
<html lang="zh-CN" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="referrer" content="same-origin">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#F2F2EF">
<title>FM-U8 控制台</title>
<link rel="icon" href="data:,">
<script>/* 主题预载：避免闪白 */
(function(){try{var t=localStorage.getItem('fm.theme');if(t==='dark'||t==='light')document.documentElement.dataset.theme=t}catch(e){}
if(location.pathname!=='/index.html'){location.replace('/index.html'+location.hash)}})();
</script>
<link rel="stylesheet" href="css/app.css">
</head>
<body>
<svg width="0" height="0" style="position:absolute" aria-hidden="true"> <!-- symbol sprite，见 2.8 --> </svg>
<div id="app"></div>          <!-- app.js 渲染：登录页或主布局 -->
<div id="toasts" aria-live="polite"></div>
<div id="modal-root"></div>
<script src="js/api.js"></script>
<script src="js/app.js"></script>
</body>
</html>
```

要点：

- **强制规范化到 `/index.html`**：如果用户访问的是 `http://192.168.0.1/`，浏览器发出的 Referer 不含 `index.html`。预载脚本会把地址重定向到 `/index.html`。路由只用 hash（`#/overview`），hash 不会进入 Referer。
- 不使用 `type="module"`：两个脚本按顺序普通加载，`api.js` 暴露单一全局对象 `window.FM`，`app.js` 内部用 IIFE 包裹。
- `<link rel="icon" href="data:,">` 阻止浏览器请求 `/favicon.ico`。

### 1.4 打包规则（关键坑点）

1. ZIP 内所有条目路径必须以 `web/` 开头，分隔符必须是正斜杠 `/`。
2. **禁止用 Windows PowerShell 5.x 的 `Compress-Archive`**：旧版本会写入反斜杠路径。用 Python 标准库打包：

```python
import zipfile, os
SRC = 'build'   # build/web/index.html ...
with zipfile.ZipFile('web.zip', 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for root, _, files in os.walk(os.path.join(SRC, 'web')):
        for f in sorted(files):
            p = os.path.join(root, f)
            arc = os.path.relpath(p, SRC).replace(os.sep, '/')
            z.write(p, arc)
```

3. 压缩方式要与原版 `web.zip` 一致：先用 `python -m zipfile -l` 和 `zipfile.ZipInfo.compress_type` 检查原版（`backup/` 中的备份）。原版若是 `ZIP_STORED`，新包也用 `ZIP_STORED`（体积仍远小于 80 KB）；原版若含目录条目（`web/`、`web/js/`），新包也写入目录条目。
4. 部署前保留原版 `web.zip` 备份，并写好一条回滚命令。

---

## 2. 视觉设计系统

### 2.1 设计语言

关键词：**精密仪器、工业面板、克制、可读**。参考方向是 Teenage Engineering 的单一强调色与硬朗网格、UniFi 的信息密度、Linear 的排版节奏。

规则：

- **一个强调色**：信号橙。它只用于主按钮、导航激活指示条、实时脉冲点、当前驻留频段标记。其他状态色（绿/黄/红）只用于表达状态，不做装饰。
- **不用渐变、毛玻璃、发光、彩色阴影、紫蓝色**。层次靠 1px 细线、面板底色差和留白区分。
- **数字是主角**：所有测量值（速率、RSRP、SINR、IP、时间、流量、EARFCN、PCI）用等宽字体和 `tabular-nums`，值与单位分开排版，单位更小更浅。
- **仪表刻度元素**：信号指标用 20 段横向刻度条（像硬件 VU 表），连接状态用 8px LED 圆点。这两个元素构成整套界面的识别特征。
- 小号大写标签（11px、字距 0.08em）用于字段名，如 `RSRP`、`EARFCN`、`WAN IPv4`。

### 2.2 色彩令牌

写在 `app.css` 顶部。浅色为默认值（`:root, [data-theme=light]`），深色覆盖在 `[data-theme=dark]`。

```css
:root,[data-theme=light]{
  --bg:#F2F2EF;          /* 陶瓷灰底 */
  --panel:#FFFFFF;       /* 卡片面板 */
  --panel-2:#F7F7F5;     /* 面板内次级区域、输入框底 */
  --sunken:#ECECE8;      /* 凹陷区：终端、刻度未点亮段 */
  --line:#E2E2DD;        /* 1px 分隔线 */
  --line-strong:#CFCFC8; /* 输入框边框、hover 线 */
  --text:#17171A;
  --text-2:#55555E;
  --text-3:#8D8D95;      /* 标签、单位、占位 */
  --accent:#E8590C;      /* 信号橙 */
  --accent-ink:#FFFFFF;  /* 强调色上的文字 */
  --accent-soft:#FDEBDF;
  --ok:#1E8E4E;  --ok-soft:#E3F3E9;
  --warn:#B97900; --warn-soft:#FBF1D9;
  --bad:#D0342C; --bad-soft:#FBE5E3;
  --info:#2F6FDB; --info-soft:#E4ECFB;  /* 仅用于上行曲线 */
  --focus:#E8590C;
  --shadow:0 1px 0 rgba(20,20,10,.04),0 1px 3px rgba(20,20,10,.05);
  --overlay:rgba(23,23,26,.38);
  --term-bg:#ECECE8; --term-text:#2A2A30;
}
[data-theme=dark]{
  --bg:#0E0F11;          /* 深空石墨 */
  --panel:#16181B;
  --panel-2:#1C1F23;
  --sunken:#0B0C0E;
  --line:#272B30;
  --line-strong:#353A41;
  --text:#ECEDEE;
  --text-2:#A4A8AF;
  --text-3:#6C7179;
  --accent:#FF7A3D;
  --accent-ink:#140A04;
  --accent-soft:#2A1A10;
  --ok:#3DC07A;  --ok-soft:#10251A;
  --warn:#E5A82E; --warn-soft:#2A2110;
  --bad:#F0625A; --bad-soft:#2C1413;
  --info:#6A9BF0; --info-soft:#121C2E;
  --focus:#FF7A3D;
  --shadow:none;
  --overlay:rgba(0,0,0,.6);
  --term-bg:#0B0C0E; --term-text:#C9D1C9;
}
```

对比度要求：`--text` / `--text-2` 对 `--panel` 不低于 WCAG AA（4.5:1）；`--text-3` 只用于 ≥ 11px 的标签与单位，不用于正文。

切换主题时同步更新 `<meta name="theme-color">`：浅色 `#F2F2EF`，深色 `#0E0F11`。

### 2.3 排版

```css
:root{
  --font-sans:system-ui,-apple-system,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",sans-serif;
  --font-mono:ui-monospace,"SF Mono","Cascadia Mono","JetBrains Mono",Menlo,Consolas,"Roboto Mono",monospace;
  --fs-11:11px; --fs-12:12px; --fs-13:13px; --fs-14:14px; --fs-16:16px;
  --fs-20:20px; --fs-28:28px; --fs-40:40px;
}
body{font:400 var(--fs-14)/1.5 var(--font-sans);-webkit-font-smoothing:antialiased;}
.num{font-family:var(--font-mono);font-variant-numeric:tabular-nums;letter-spacing:-.01em;}
.label{font-size:var(--fs-11);font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--text-3);}
.unit{font-size:.6em;color:var(--text-3);margin-left:.2em;font-family:var(--font-sans);}
```

| 用途 | 字号 / 字重 | 字体 |
|---|---|---|
| 页面标题 | 20 / 600 | sans |
| 卡片标题 | 13 / 600，颜色 `--text-2` | sans |
| 正文、表单 | 14 / 400 | sans |
| 辅助说明 | 12 / 400，`--text-3` | sans |
| 字段标签 | 11 / 600，大写，字距 .08em | sans |
| 大号读数（速率、RSRP 主值） | 28 或 40 / 500 | mono + tabular |
| 普通读数（IP、IMEI、EARFCN） | 14 / 500 | mono + tabular |
| 终端 | 12.5 / 400，行高 1.55 | mono |

### 2.4 间距、圆角、尺寸

```css
:root{
  --s1:4px; --s2:8px; --s3:12px; --s4:16px; --s5:20px; --s6:24px; --s8:32px; --s10:40px;
  --r-sm:6px;  /* 输入框、按钮、chip */
  --r-md:10px; /* 卡片 */
  --r-lg:14px; /* 弹窗 */
  --h-ctl:36px;      /* 桌面控件高度 */
  --h-ctl-touch:44px;/* ≤720px 控件高度 */
  --sidebar:232px; --rail:64px; --tabbar:56px; --topbar:56px;
  --ease:cubic-bezier(.2,.7,.2,1); --dur:160ms;
}
```

### 2.5 布局与断点

| 视口宽度 | 导航形态 | 内容网格 |
|---|---|---|
| ≥ 1200px | 左侧固定侧栏 232px（图标 + 文字） | 12 栏，栏间距 16px，内容区最大宽 1240px，左右内边距 32px |
| 960–1199px | 左侧固定侧栏 232px | 12 栏，内边距 24px |
| 720–959px | 左侧图标栏 64px（悬停显示 tooltip） | 8 栏，内边距 20px |
| < 720px | 底部 Tab 栏 56px + `env(safe-area-inset-bottom)`，顶部 56px 标题栏 | 单栏，内边距 16px，卡片间距 12px |

侧栏结构（从上到下）：设备铭牌（`FM-U8` 字标 + 一行 `LTE · 2.4 GHz`）、5 个导航项、底部区域（主题切换按钮、退出登录按钮、固件版本号 `cr_version`，12px mono）。
导航激活态：左侧 2px 强调色竖条 + 文字 `--text` + 背景 `--panel-2`；非激活为 `--text-2`。

顶栏（每页通用，桌面端在内容区顶部，移动端吸顶）：左侧页面标题；右侧 3 个状态胶囊：连接 LED（已连接/未连接/无卡）、网络制式 + 信号格、未读短信数（有未读时显示，点击跳转短信中心）。移动端顶栏只保留 LED 和信号格，右侧放主题切换图标按钮。

### 2.6 组件规范

所有组件只用 CSS 类实现，类名使用短横线小写。

| 组件 | 类名 | 规范 |
|---|---|---|
| 卡片 | `.card` | `--panel` 底、1px `--line` 边框、`--r-md` 圆角、`--shadow`、内边距 20px（移动端 16px）。卡片头 `.card-h`：标题 + 右侧操作区，高 24px，下方 16px 间距 |
| 读数块 | `.stat` | 上 `.label`，下 `.num` 值 + `.unit`。空值显示 `—`（U+2014），颜色 `--text-3` |
| 键值列表 | `.kv` | 两列网格：左 `.label`（固定 112px），右值；行间 1px `--line` 虚线分隔，行高 40px |
| 主按钮 | `.btn.primary` | `--accent` 底、`--accent-ink` 字、600 字重；hover 亮度 +4%（用 `filter:brightness(1.04)`）；按下 `translateY(1px)` |
| 次按钮 | `.btn` | `--panel` 底、1px `--line-strong` 边框、`--text` 字 |
| 危险按钮 | `.btn.danger` | 透明底、`--bad` 字与边框；确认弹窗内的最终按钮改为 `--bad` 实底白字 |
| 幽灵/图标按钮 | `.btn.ghost` / `.icon-btn` | 无边框；图标按钮 36×36（触屏 44×44），必须带 `aria-label` 和 `title` |
| 加载态 | `.btn[aria-busy=true]` | 文字替换为 3 点脉冲或 12px 旋转圆环，按钮禁用，宽度不跳变（加载前锁定 `min-width`） |
| 开关 | `.switch` | 原生 `<input type=checkbox role=switch>` + CSS 绘制，36×20，开启为 `--accent`。异步提交期间禁用并显示加载态，失败时回滚 |
| 分段控件 | `.seg` | 原生 radio 组；容器 `--panel-2` 底，选中项 `--panel` 底 + `--shadow` + `--text` 字。用于：网络制式、安全模式、Wi-Fi 覆盖、主题 |
| 输入框 | `.field` | 上方 `<label>`（13px `--text-2`），输入框 `--panel-2` 底、1px `--line-strong` 边、`--r-sm`；聚焦 2px `--focus` 外环（`outline` + `outline-offset:1px`）；错误时边框 `--bad`，下方 12px `--bad` 错误文字；数字/IP 输入用 `.num` 字体 |
| 密码框 | `.field.pw` | 右侧内嵌眼睛图标切换显示 |
| Chip | `.chip` | 24px 高、`--r-sm`、12px 字。变体：`.ok` `.warn` `.bad` `.accent`（使用对应 soft 底 + 主色字） |
| LED | `.led` | 8px 圆点 + 外圈 3px 同色 20% 透明度光环（用 `box-shadow:0 0 0 3px` + soft 色，不用模糊）。`.led.live` 有 1.6s 呼吸动画（opacity .55↔1） |
| 刻度表 | `.meter` | 20 个 3×14px 竖段，间距 2px；点亮段颜色由等级决定，未点亮段 `--sunken`。见 2.7 |
| 信号格 | `.bars` | 5 根竖条（高 4/7/10/13/16px，宽 3px，间距 2px），点亮数 = `signalbar`（0–5） |
| 表格/列表 | `.list` | 行高 48px，行间 1px `--line`；移动端改为卡片式两行布局 |
| Toast | `.toast` | 右上（移动端为底部 Tab 栏上方）弹出，`--panel` 底 + 左侧 3px 状态色条，3.2s 自动消失，错误类 6s 并可手动关闭；最多同时 3 条 |
| 确认弹窗 | `.modal` | 遮罩 `--overlay`；弹窗最大宽 420px、`--r-lg`；标题 + 说明 + 操作按钮（右对齐，取消在左）。危险操作需输入确认词（见 7.5）。`Esc` 关闭，焦点锁定在弹窗内，打开时聚焦第一个可操作元素 |
| 空态 | `.empty` | 居中 32px 线性图标（`--text-3`）+ 14px 标题 + 12px 说明 + 可选按钮；垂直内边距 32px |
| 骨架屏 | `.skel` | 首次加载时读数位置显示 `--sunken` 圆角条，1.2s 明暗交替；数据到达后替换。不使用旋转 loading 遮罩整页 |
| 子标签页 | `.tabs` | 文字标签 + 当前项下方 2px 强调色线；移动端可横向滚动 |

动效：只做 160ms 的颜色/透明度/位移过渡；页面切换内容淡入 120ms。`@media (prefers-reduced-motion: reduce)` 下关闭呼吸动画与所有过渡。

### 2.7 信号等级与刻度表映射

| 指标 | 优（ok） | 良（ok） | 中（warn） | 差（bad） | 刻度映射范围 |
|---|---|---|---|---|---|
| RSRP (dBm) | ≥ −80 | −80 ~ −90 | −90 ~ −105 | < −105 | −125 → 0 段，−75 → 20 段 |
| RSRQ (dB) | ≥ −9 | −9 ~ −12 | −12 ~ −16 | < −16 | −20 → 0，−5 → 20 |
| SINR (dB) | ≥ 20 | 13 ~ 20 | 0 ~ 13 | < 0 | −5 → 0，30 → 20 |
| RSSI (dBm) | ≥ −65 | −65 ~ −75 | −75 ~ −85 | < −85 | −100 → 0，−50 → 20 |

- 段数 = `clamp(round((v − lo) / (hi − lo) × 20), 0, 20)`。
- 等级文字：优 / 良 / 中 / 差，显示在读数右侧的 chip 中。
- 值缺失（空串、非数字、超出物理范围：RSRP 不在 −140~−44，RSRQ 不在 −34~3，SINR 不在 −20~40，RSSI 不在 −120~−20）时：读数 `—`，刻度全灭，chip 显示“无信号”（中性色）。

### 2.8 图标（内联 SVG sprite）

- 统一 24×24 viewBox、`fill="none"`、`stroke="currentColor"`、`stroke-width="1.75"`、`stroke-linecap="round"`、`stroke-linejoin="round"`。显示尺寸 18px（导航 20px，空态 32px）。
- 在 `index.html` 中定义为 `<symbol id="i-xxx">`，使用 `<svg class="ic"><use href="#i-xxx"/></svg>`。
- 图标需自行绘制简单几何路径，不复制第三方图标库代码。

需要的图标 ID：

`i-gauge`（概览）、`i-wifi`（无线）、`i-tower`（频段与网络）、`i-msg`（短信）、`i-tool`（工具与系统）、`i-sun`、`i-moon`、`i-logout`、`i-power`、`i-restart`、`i-refresh`、`i-copy`、`i-check`、`i-trash`、`i-send`、`i-plus`、`i-lock`、`i-unlock`、`i-eye`、`i-eye-off`、`i-alert`、`i-sim`（无卡空态）、`i-device`（终端设备）、`i-terminal`、`i-chevron`、`i-x`。

参考路径（Sol 可微调）：

```html
<symbol id="i-wifi" viewBox="0 0 24 24"><path d="M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.6 16a5 5 0 0 1 6.8 0"/><circle cx="12" cy="19.2" r=".9"/></symbol>
<symbol id="i-gauge" viewBox="0 0 24 24"><path d="M4 17a8 8 0 1 1 16 0"/><path d="M12 17l4-5"/><path d="M4 20h16"/></symbol>
<symbol id="i-tower" viewBox="0 0 24 24"><path d="M12 10v11M9 21h6M8.5 13.5l3.5-3.5 3.5 3.5"/><path d="M7 6.5a7 7 0 0 0 0 7M17 6.5a7 7 0 0 1 0 7"/><circle cx="12" cy="9" r="1.2"/></symbol>
<symbol id="i-msg" viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/><path d="M8 9.5h8M8 12.5h5"/></symbol>
<symbol id="i-tool" viewBox="0 0 24 24"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></symbol>
<symbol id="i-copy" viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></symbol>
<symbol id="i-power" viewBox="0 0 24 24"><path d="M12 3v8"/><path d="M6.4 6.4a8 8 0 1 0 11.2 0"/></symbol>
```

### 2.9 文案与数字格式

- 语言：简体中文，语气直接。按钮用动词：“保存”“锁定”“解锁”“发送”“重启”。
- 字节：1024 进制，`B / KB / MB / GB / TB`，保留 3 位有效数字（`12.4 MB`、`1.02 GB`、`512 B`）。
- 速率：`realtime_*_thrpt` 单位是字节/秒，显示为 `B/s / KB/s / MB/s`，同样 3 位有效数字。全站统一使用字节单位，不混用 Mbps。
- 时长：`realtime_time`（秒）→ `HH:MM:SS`，超过 1 天显示 `N天 HH:MM:SS`。
- 时间：短信列表当天显示 `HH:mm`，本年显示 `MM-DD HH:mm`，跨年显示 `YY-MM-DD`。
- IMEI / IMSI / ICCID 默认部分遮罩（保留前 4 位和后 4 位，中间用 `•`），点击眼睛图标显示全部，状态不持久化。
- 空值一律显示 `—`，禁止出现 `NaN`、`undefined`、`null`、`0 dBm` 冒充空值。

---

## 3. 信息架构与路由

### 3.1 路由表（hash 路由）

| Hash | 页面 | 导航名 | 图标 |
|---|---|---|---|
| `#/overview`（默认） | 概览仪表盘 | 概览 | `i-gauge` |
| `#/wifi` | 无线网络 | 无线 | `i-wifi` |
| `#/network/mobile` `#/network/band` `#/network/lan` | 频段与网络（3 个子标签） | 网络 | `i-tower` |
| `#/sms` `#/sms/<号码>` | 短信中心（会话列表 / 会话详情） | 短信 | `i-msg` |
| `#/system` | 高级工具与系统 | 工具 | `i-tool` |

- `#/network` 默认跳到 `#/network/mobile`。
- 未登录时不渲染主布局，只渲染登录页；登录成功后跳回登录前的 hash（默认 `#/overview`）。
- 未知 hash 重定向到 `#/overview`。
- 移动端底部 Tab 栏 5 项，文字 11px，图标 22px，激活项为 `--accent` 色。

### 3.2 `app.js` 结构

```
(() => {
  const S = { authed:false, page:null, cache:{}, timers:[], visible:true, sms:{list:[],loaded:false} };
  // 工具：$, $$, esc(), html 模板、toast(), confirm(), busy(btn, promise)
  // 组件：meter(), bars(), stat(), kv(), sparkline 类
  // 页面对象：{ title, render(root, sub), poll?: [{every, run}], leave?() }
  const Pages = { overview, wifi, network, sms, system };
  // 路由：hashchange → leave 旧页 → 清理定时器 → render 新页 → 启动该页 poll
  // 调度器：见 5.3
  // 启动：FM.isLogin() → 渲染登录页或主布局
})();
```

渲染与安全规则：

- 页面用模板字符串生成 HTML，**所有来自设备的字符串必须经过 `esc()`**（转义 `& < > " '`）。短信内容、号码、SSID、主机名、AT 返回内容全部属于不可信数据。
- 轮询更新时**不要重渲染整页**，只更新带 `data-k="字段名"` 的节点的 `textContent` 和类名，避免输入框失焦、滚动跳动。
- 事件用委托：容器上监听 `click`/`change`/`submit`，元素用 `data-act="动作名"` 标识。
- 表单页（无线、网络、局域网）加载数据后填充表单；用户修改后标记 `dirty`，轮询不覆盖已修改的表单值；离开页面时若 dirty，弹出“有未保存的修改，确定离开？”。

---

## 4. 页面规格

### 4.0 登录页

布局：整屏 `--bg` 底，居中一张 360px 宽的卡片（移动端占满宽度减 32px）。

```
┌──────────────────────────────┐
│ ● FM-U8                 ☾    │  ← LED（灰）+ 字标；右上主题切换
│ 4G LTE 随身 Wi-Fi 控制台     │  ← 12px --text-3
│                              │
│ 管理密码                     │
│ [••••••••••          👁]     │
│ (错误信息区域)               │
│ [          登录          ]   │  ← 主按钮，满宽，44px
│                              │
│ 192.168.0.1 · cr_version     │  ← 12px mono，登录前不可读时只显示地址
└──────────────────────────────┘
```

交互：

- 页面加载即聚焦密码框；回车提交；提交期间按钮加载态、输入框禁用。
- 返回 `0` 或 `4`：成功 → 进入主布局。
- 返回 `1`：错误文字“密码错误”，清空输入框并重新聚焦，卡片做一次 6px 左右抖动（reduced-motion 下不抖）。
- 返回 `3`：错误文字“尝试次数过多，账户已锁定，请稍后再试”，按钮禁用 60 秒并显示倒计时。
- 其他值或网络错误：“登录失败（代码 X）”或“无法连接设备，请检查是否已连接 FM-U8 的 Wi-Fi 或 USB 网络”。
- 空密码不提交，提示“请输入密码”。

### 4.1 概览仪表盘 `#/overview`

桌面布局（12 栏）：

```
┌ 连接 (span 5) ───────────────┐┌ 信号 (span 7) ──────────────────────────┐
│ ● 已连接            [断开]   ││ RSRP  -92 dBm  ▮▮▮▮▮▮▮▮▮▮▮▯▯▯▯▯▯▯▯▯  [中] │
│ 中国移动  LTE · FDD          ││ RSRQ  -11 dB   ▮▮▮▮▮▮▮▮▮▮▮▮▮▯▯▯▯▯▯▯  [良] │
│ 在线时长 02:14:37            ││ SINR  14  dB   ▮▮▮▮▮▮▮▮▮▮▮▮▯▯▯▯▯▯▯▯  [良] │
│ WAN IPv4 10.24.1.8           ││ RSSI  -63 dBm  ▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▯▯▯▯  [优] │
│ WAN IPv6 2409:…:1            ││ ───────────────────────────────────────── │
└──────────────────────────────┘│ 频段 B3 1800 FDD  EARFCN 1650  PCI 271    │
                                │ 频率 1850.0 MHz   Cell 0x1A2B3C (eNB …)   │
                                └───────────────────────────────────────────┘
┌ 实时吞吐 (span 8) ───────────────────────────────┐┌ 流量 (span 4) ─────────┐
│ ↓ 1.24 MB/s        ↑ 86.0 KB/s       ● 实时       ││ 本次  ↓ 1.02 GB ↑ 88 MB│
│ ╱╲__╱‾‾╲___╱╲  (SVG sparkline, 60 点, 高 120px)   ││ 本月  ↓ 23.4 GB ↑ 2 GB │
│                                                   ││ [重置本月统计]          │
└───────────────────────────────────────────────────┘└────────────────────────┘
┌ 已连接设备 (span 6) ──────────┐┌ 设备信息 (span 6) ─────────────────────────┐
│ Wi-Fi 3 台   USB/LAN 1 台      ││ 型号 FM-U8   固件 cr_version  硬件 hw_ver  │
│ ▸ iPhone   192.168.0.100  MAC  ││ IMEI 8612••••••3456 👁  IMSI …  ICCID …    │
│ ▸ PC (USB) 192.168.0.101  MAC  ││ LAN 192.168.0.1   Wi-Fi SSID1 (开)         │
└────────────────────────────────┘└────────────────────────────────────────────┘
```

移动端顺序：连接 → 信号（刻度表保留，频段信息折为两行）→ 实时吞吐（图高 88px）→ 流量 → 已连接设备 → 设备信息。

**连接卡**

- 状态（由 `ppp_status` 与 `modem_main_state` 推导，见 6.7）：已连接（ok LED 呼吸）/ 正在连接（warn LED 呼吸）/ 未连接（中性 LED）/ 无 SIM 卡（bad LED，不呼吸）/ 需要 PIN 或 PUK（warn）。
- 运营商 `network_provider`；制式 chip：`network_type`（`LTE`、`WCDMA` 等），`sub_network_type` 有值时追加显示。
- 按钮：已连接 → “断开”（次按钮）；未连接 → “连接”（主按钮）；正在连接 → 禁用；无卡 → 隐藏按钮。点击后按钮加载态，提交后每 1.5s 读一次批次 B 中的 `ppp_status`，最多 15s，状态变为目标值即结束；超时提示“操作已提交，状态暂未变化”。
- **无 SIM 空态**：卡片主体替换为 `i-sim` 图标 + “未检测到 SIM 卡” + 说明“插入 SIM 卡后设备会自动识别，仍可管理 Wi-Fi 与局域网”。信号卡所有读数 `—`、刻度全灭、频段区域显示“未驻留”。吞吐图照常绘制（数值为 0）。

**信号卡**

- 4 行刻度表（2.7），每行：标签（52px 宽）| 数值（mono 16px，右对齐，固定宽 88px）| 刻度表 | 等级 chip。
- 分隔线下方为小区信息 `.kv` 网格（桌面 3 列，移动端 2 列）：
  - 频段：优先使用 `GET_RESIDE_BAND` 结果；为空时由 `lte_earfcn` 推算（6.8）。显示格式 `B3 · 1800 FDD`。
  - EARFCN、PCI、下行频率（6.8 推算，`1850.0 MHz`）、Cell ID（原值 + 推算 eNB ID / 扇区，见 6.8）。
- 卡片右上角：“锁定此小区”文字按钮，跳转 `#/network/band` 并预填当前 EARFCN/PCI。

**实时吞吐卡**

- 两个大读数：下行 `↓`（`--accent` 色箭头）与上行 `↑`（`--info` 色箭头），mono 28px（移动端 20px）。
- Sparkline：见 6.9。保存在内存中的 60 个采样点（3s 一次 = 3 分钟窗口），切换页面后保留，刷新页面后清空。
- 右上角 `.led.live` + “实时”；页面不可见时显示“已暂停”。

**流量卡**

- 本次连接：`realtime_rx_bytes`（下行）、`realtime_tx_bytes`（上行）、`realtime_time`（时长）。
- 本月：`monthly_rx_bytes`、`monthly_tx_bytes`，以及合计。
- “重置本月统计”：确认弹窗（普通级），调用 `RESET_DATA_COUNTER`。

**已连接设备卡**

- 头部两个计数：Wi-Fi（`station_list` 条数，`sta_count` 作为后备）、USB/LAN（`lan_station_list` 条数）。
- 列表行：`i-device` 图标 | 主机名（空则“未知设备”）| IP（mono）| MAC（mono，12px `--text-3`）| 来源 chip（`Wi-Fi` / `USB`）。
- 空态：“暂无设备连接”。每 15s 刷新一次。

**设备信息卡**

- `.kv`：型号（固定文字 `FM-U8`）、固件 `cr_version`、硬件 `hw_version`、IMEI、IMSI、ICCID（`ziccid`）、LAN IP `lan_ipaddr`、Wi-Fi（`SSID1` + 开/关 chip，来自 `wifi_cur_state`）、WAN 模式 `blc_wan_mode`。
- IMEI/IMSI/ICCID 遮罩 + 显示切换 + 点击值复制。

**数据刷新（概览页）**

| 数据 | 周期 | 请求 |
|---|---|---|
| 批次 A + 批次 B | 3s | 2 个 GET（串行） |
| `GET_RESIDE_BAND` | 10s | 1 个 GET |
| `station_list` + `lan_station_list` | 15s | 2 个 GET |
| 批次 C | 进入页面时 + 60s | 1 个 GET |
| `sms_capacity_info` | 全局 30s（顶栏未读数） | 1 个 GET |

### 4.2 无线网络 `#/wifi`

顶部硬件说明条（`.card` 内一行，12px `--text-3`）：`2.4 GHz · IEEE 802.11b/g/n（Wi-Fi 4）· 单频`。

**卡片 1：Wi-Fi 开关**

- 大开关 + 当前 SSID + 当前信道（`Channel`，`0` 或空显示“自动”）+ 已连接数。
- 关闭操作需确认：“关闭后所有 Wi-Fi 设备会断开。如果你正通过 Wi-Fi 访问后台，将无法继续操作，需要通过 USB 连接重新打开。”
- 提交 `SET_WIFI_INFO`；成功后 Toast“Wi-Fi 已开启/已关闭”。

**卡片 2：网络名称与安全**（表单，底部固定“保存”按钮，未修改时禁用）

| 字段 | 控件 | 来源 / 校验 |
|---|---|---|
| 网络名称（SSID） | 文本框 | `SSID1`；1–32 字节（按 UTF-8 计算），不允许首尾空格；实时显示 `n/32 字节` |
| 隐藏网络 | 开关 | 开启 = `HideSSID=="1"`；提交时直接传递 `broadcastSsidEnabled = 隐藏 ? 1 : 0`（实机 `goahead` 将该参数直接写入 `HideSSID`） |
| 安全模式 | 分段控件 3 项 | “WPA2 个人”`WPA2PSK`（推荐，默认）/ “WPA/WPA2 混合”`WPAPSKWPA2PSK` / “开放”`OPEN`；读取自 `AuthMode`，无法识别的值按 `WPA2PSK` 显示并给出提示 |
| 密码 | 密码框 | `WPAPSK1_encode` Base64 解码后回填；开放模式时隐藏该字段；校验 8–63 个可打印 ASCII 字符（`/^[\x20-\x7E]{8,63}$/`） |
| 最大接入数 | 下拉 1–10 | `MAX_Access_num`【真机待确认上限，若原厂支持更多则扩大选项】 |

- 选择“开放”时在下方显示 warn 提示条：“开放网络不加密，任何人都可以连接。”
- 保存前确认：“保存后 Wi-Fi 会重启，已连接设备会断开约 10–30 秒。通过 Wi-Fi 访问时需要用新的名称/密码重新连接。”
- 提交后显示全屏“正在应用 Wi-Fi 设置”遮罩（不可关闭），每 3s 尝试 `loginfo`，恢复响应后刷新表单；60s 仍无响应则提示“请重新连接 Wi-Fi 后刷新页面”。

**卡片 3：信号覆盖范围**

- 分段控件：近（`short_mode`）/ 中（`medium_mode`）/ 远（`long_mode`）。说明文字：“近距离可降低功耗和干扰。”
- 选择即提交 `SET_WIFI_COVERAGE`，失败回滚选项。

**卡片 4：已连接的 Wi-Fi 设备**

- 与概览页设备列表相同，只显示 `station_list`，10s 刷新。

数据：进入页面读取批次 W（见 5.2），之后 10s 仅刷新 `wifi_cur_state,sta_count,Channel`（表单 dirty 时不回填表单值）。

### 4.3 频段与网络 `#/network/*`

页面顶部 `.tabs`：移动网络 | 频段与小区 | 局域网。

#### 4.3.1 移动网络 `#/network/mobile`

**卡片：拨号连接**

- 当前状态行（LED + 文字 + 运营商 + 制式）+ 连接/断开按钮（逻辑同 4.1）。
- 连接模式：分段控件“自动连接”`auto_dial` / “手动连接”`manual_dial`。
- 允许漫游：开关，对应 `roam_setting_option` 的 `on/off`。开启时显示 warn 提示“漫游可能产生额外费用”。
- 两项共用一个“保存”按钮，提交 `SET_CONNECTION_MODE`（两个参数一起发）。

**卡片：网络制式**

- 分段控件：“自动”`NETWORK_auto` / “仅 4G”`Only_LTE` / “仅 3G”`Only_WCDMA`。
- 点击“应用”后执行“断开 → 设置 → 重连”流程（6.10），流程进行中显示步骤文字：“正在断开… / 正在应用… / 正在重新连接…”。
- 无卡时可设置，但跳过断开与重连步骤。

#### 4.3.2 频段与小区 `#/network/band`

**卡片：频段锁定**

- 顶部一行：当前驻留频段 chip（`.chip.accent`）+ 已锁定状态（“未锁定（全部频段）”或“已锁定 N 个频段”）。
- 频段网格（桌面 4 列，移动端 2 列），每项是一个可勾选的方块（原生 checkbox + 自定义样式）：

```
┌─────────────────┐
│ ☑ B3        ●   │   ● = 当前驻留标记（强调色圆点）
│ 1800 MHz · FDD  │   12px --text-3
└─────────────────┘
```

- 分组：先“4G LTE”（来自 `get_support_band` 中的 `LTEB*`），再“3G WCDMA”（`WB*`）。只显示设备上报支持的频段，频段说明使用 6.8 的表。
- 勾选状态初始值：`set_band_list` 中的频段；若 `set_band_list` 为空，视为全部勾选（未锁定）。
- 操作：“全选”“仅 4G 全选”“应用”（主按钮）。
- 校验：至少勾选 1 个 LTE 频段（选“仅 4G”制式时）；若一个都没勾选，“应用”禁用并提示“至少选择一个频段”。
- 应用：确认弹窗“锁频后若所选频段无信号，设备将无法联网。确定应用？”→ 执行 6.10 流程，设置步骤为 `GOFORM_SET_BAND`。成功后重新读取 `set_band_list` 与 `GET_RESIDE_BAND`。
- 全选并应用即“解除锁频”。

**卡片：锁定小区（EARFCN + PCI）**

- 状态行：读取 `AT+ZLTELC?`，显示“未锁定”（中性 chip）或“已锁定 EARFCN 1650 · PCI 271”（accent chip）。读取失败显示“状态未知”和“重试”按钮。
- 当前服务小区参考：`lte_earfcn`、`lte_pci`、推算频段与频率，旁边“使用当前小区”按钮把两个值填入表单。
- 表单：EARFCN（数字，0–65535）、PCI（数字，0–503），输入时实时显示推算的频段与频率（无法推算显示“未知频段”且给 warn 提示，但仍允许提交）。
- 按钮：“锁定小区”（主按钮）、“解除锁定”（次按钮，仅已锁定时可用）。
- 锁定确认：“锁定后设备只会连接该小区。若该小区不可用，设备将无法联网，需在此页解除锁定。”
- 提交后重新执行 `AT+ZLTELC?` 校验结果，并 Toast 提示“设置已写入，可能需要重新连接或重启后生效”。提供“立即重新连接”按钮（执行断开→连接）。【真机待确认：锁小区是否需重新附着或重启生效】

#### 4.3.3 局域网 `#/network/lan`

**卡片：LAN 与 DHCP**（一个表单 + “保存”）

| 字段 | 来源 | 校验 |
|---|---|---|
| 设备 IP | `lan_ipaddr` | 合法 IPv4，私有网段（10/8、172.16/12、192.168/16），末段不为 0/255 |
| 子网掩码 | `lan_netmask` | 合法连续掩码，范围 /16–/30 |
| DHCP 服务 | `dhcpEnabled`（`1` 开） | 开关 → `lanDhcpType=SERVER|DISABLE` |
| 地址池起始 / 结束 | `dhcpStart` / `dhcpEnd` | 与设备 IP 同网段；起始 ≤ 结束；设备 IP 不在池内 |
| 租期（小时） | `dhcpLease_hour` | 整数 1–168；读取值可能带 `h` 后缀，解析时取数字 |

- 关闭 DHCP 时隐藏地址池与租期字段，但提交时仍带上原值。
- 保存确认（危险级）：“保存后设备将重启，约 1 分钟。修改设备 IP 后需使用新地址访问后台。”
- 提交后显示全屏重启遮罩：倒计时 + 轮询。IP 未变：轮询 `loginfo`，恢复后刷新页面。IP 已变：显示新地址链接 `http://<新IP>/index.html`，90s 后自动跳转。
- 风险提示（写入代码注释与验收）：Referer 校验可能依赖 `192.168.0.1`，修改 LAN IP 后需真机验证新地址下接口是否仍可用【真机待确认】。

**卡片：DMZ 主机**

- 开关 `DMZEnable` + IP 输入 `DMZIPAddress`（开启时必填，同 LAN 网段，不能等于设备 IP）+ “保存”。
- 提交 `DMZ_SETTING`。说明文字：“将所有未匹配的入站连接转发到该主机。运营商通常不分配公网 IP，此功能多数情况下无效。”

**卡片：UPnP**

- 开关 `upnpEnabled`，切换即提交 `UPNP_SETTING`，失败回滚。

### 4.4 短信中心 `#/sms`

桌面布局：左侧会话列表（340px）+ 右侧会话详情；< 960px 时单栏，列表与详情通过路由切换（`#/sms` ↔ `#/sms/<号码>`，号码需 `encodeURIComponent`）。

**顶部工具条**

- 容量：“已存 N / 总 M”（来自 `sms_capacity_info`，6.11）+ 未读数 chip。
- 按钮：“刷新”（图标）、“写短信”（主按钮，`i-plus`）。

**会话列表**

- 按号码分组（号码规范化：去空格、去 `-`；`+86` 前缀与无前缀视为同一号码）。
- 每行：号码（mono 14px，600）| 最后一条时间（12px 右对齐）| 第二行为最后一条内容摘要（单行省略，13px `--text-2`）| 未读数 badge（accent 实底）。
- 若该会话最新一条含验证码：在摘要右侧显示验证码 chip（mono，accent soft 底），**点击直接复制**，不进入会话。
- 排序：最后一条消息时间倒序。
- 空态：`i-msg` 图标 + “暂无短信”；无 SIM 时为“未检测到 SIM 卡，无法收发短信”，写短信按钮禁用。

**会话详情**

- 头部：号码 + “复制号码” + “删除会话”（危险，确认弹窗，批量删除该会话全部 id）。
- 消息气泡：收到的靠左（`--panel-2` 底），发出的靠右（`--accent-soft` 底，文字 `--text`）；最大宽 72%；圆角 12px，靠边一角 4px。
- 气泡下方 11px 时间；`tag=="3"` 发送失败显示 bad 色“发送失败”+“重发”按钮（重发 = 用原内容再走发送流程）。
- 气泡内文字保留换行（`white-space:pre-wrap`），`overflow-wrap:anywhere`。
- **验证码**：消息含验证码时，气泡顶部显示一条“验证码 **384912** [复制]”，复制按钮点击后变为“已复制 ✓”2 秒。
- 长按（移动端）或悬停（桌面）显示单条操作：复制全文、删除。
- 打开会话时，把该会话所有 `tag=="1"` 的 id 合并为一次 `SET_MSG_READ` 请求（6.11），成功后本地更新为已读并刷新顶栏未读数。
- 底部输入区（固定）：多行文本框（自动增高，最多 6 行）+ 计数“`n` 字 · 第 `k` 条 · 编码 GSM/UCS2”（6.5）+ 发送按钮。

**写短信弹层**

- 号码输入（校验 `/^\+?[0-9]{3,20}$/`，只支持单个收件人）+ 内容 + 发送。发送成功后跳转到该号码的会话。

**发送流程**

1. 按钮加载态，输入框禁用。
2. `SEND_SMS` 返回 `success` → 在会话中乐观插入一条“发送中”气泡。
3. 1.5s 后重新拉取列表，以设备返回为准替换乐观气泡；若列表中该条 `tag=="3"`，显示失败。
4. 返回非 `success` → 保留输入内容，Toast“发送失败”。

**刷新策略**

- 进入页面拉取一次列表；之后每 20s 先查 `sms_capacity_info`，只有总数或未读数变化时才重新拉取 `sms_data_total`（降低负载）。
- 新收到短信时：顶栏未读数更新；若当前在短信页，列表顶部插入并高亮 2 秒。

### 4.5 高级工具与系统 `#/system`

单页多卡片，桌面 2 列（终端卡占满 12 栏），移动端单列。

**卡片 1：AT 指令终端**（span 12）

```
┌ AT 终端 ──────────────────────────────────────────── [清空] ┐
│ [信号 CSQ] [锁小区状态] [卡槽] [运营商] [APN] [ICCID] [SIM 状态] │ ← 快捷按钮
│ ┌──────────────────────────────────────────────────────────┐ │
│ │ 14:02:11 > AT+CSQ                                         │ │ ← 终端输出区
│ │ +CSQ: 22,99                                               │ │    --term-bg / mono
│ │ OK                                                        │ │    高 320px（移动 240px）
│ └──────────────────────────────────────────────────────────┘ │
│ [AT+_____________________________________] [发送]            │
└──────────────────────────────────────────────────────────────┘
```

快捷指令（全部只读）：

| 按钮 | 指令 |
|---|---|
| 信号 CSQ | `AT+CSQ` |
| 锁小区状态 | `AT+ZLTELC?` |
| 卡槽 | `AT+ZUSLOT?` |
| 运营商 | `AT+COPS?` |
| APN | `AT+CGDCONT?` |
| ICCID | `AT+ZICCID?` |
| SIM 状态 | `AT+CPIN?` |

规则：

- 输入框自动转大写前缀：若用户输入不以 `AT` 开头（不区分大小写），自动补 `AT`。去掉首尾空白，长度 2–200。
- 回车发送；上下方向键浏览本次会话历史（最多 30 条，内存保存）。
- 输出：每条请求写入一行 `HH:MM:SS > 指令`（`--text-3`），响应原样输出（`textContent`，不解析 HTML），`OK` 行 ok 色，含 `ERROR` 的行 bad 色。输出区最多保留 300 行，自动滚动到底部（用户手动上滚时不强制滚动）。
- 一次只允许一条指令在执行，执行中发送按钮加载态，超时 10s。
- **危险指令拦截**：匹配以下正则时弹出危险确认框（输入确认词 `CONFIRM`）后才发送，弹窗说明“该指令可能修改调制解调器配置或导致设备失联”：
  `/^AT\s*(\+CFUN|\+ZRST|\+ZNV|\+ZSET|\+CGSN=|\+EGMR|\+MODIMEI|\+ZIMEI|\+SPIMEI|&F|Z\b|\+ZFLAG|\+ZSOFTRESET)/i`
  其中涉及 IMEI 写入的指令（`+EGMR`、`+MODIMEI`、`+ZIMEI`、`+SPIMEI`、`+CGSN=`）**直接拒绝发送**，提示“此后台不支持修改 IMEI”。

**卡片 2：ADB 调试**

- 两个按钮：“开启 ADB”“关闭 ADB”（没有可靠的读取字段，所以不用开关显示状态）。【真机待确认：若存在可读字段如 `debug_enable`，改为开关】
- 提交 `SET_DEVICE_MODE&debug_enable=1|0` 成功后显示 warn 提示条“已设置，重启设备后生效”+“立即重启”按钮。
- 说明文字：“ADB 开启后，任何连接到本设备的电脑都可以获得 shell 权限。不用时请关闭。”

**卡片 3：登录密码**

- 当前密码、新密码、确认新密码。新密码校验：1–32 个可打印 ASCII 字符，两次一致，不等于当前密码。
- 提交 `CHANGE_PASSWORD`，`result=="success"` → Toast“密码已修改，请重新登录”→ 调用 `LOGOUT` → 回到登录页。失败显示“当前密码错误或修改失败”。

**卡片 4：外观**

- 主题分段控件：浅色 / 深色（与侧栏按钮同步，写入 `localStorage['fm.theme']`）。

**卡片 5：电源与重置**

| 操作 | 按钮样式 | 确认级别 | 接口 |
|---|---|---|---|
| 重置本月流量统计 | 次按钮 | 普通确认 | `RESET_DATA_COUNTER` |
| 重启设备 | 次按钮 + `i-restart` | 普通确认：“重启约需 1 分钟，期间网络中断。” | `REBOOT_DEVICE` |
| 关机 | 危险按钮 + `i-power` | 普通确认：“关机后需要重新插拔或按键才能开机，后台将无法访问。” | `TURN_OFF_DEVICE` |
| 恢复出厂设置 | 危险按钮（单独一行，bad soft 底的警示区） | **危险确认**：醒目警示“将恢复出厂 NV 配置：Wi-Fi 名称与密码、登录密码、APN、频段锁定、局域网设置都会被清除，设备随后重启。此操作不可撤销。”需输入 `RESET` | `RESTORE_FACTORY_SETTINGS` |

- 重启 / 恢复出厂后显示全屏遮罩：“设备正在重启…”+ 已等待秒数；从第 20 秒开始每 3s 请求一次 `loginfo`（超时 3s），恢复响应后刷新到登录页；120s 未恢复提示“请检查设备连接后手动刷新”。
- 关机后显示静态页面：“设备已关机”，不轮询。

**卡片 6：关于**

- 型号、固件 `cr_version`、硬件 `hw_version`、IMEI（遮罩）、Web 后台版本（常量 `UI_VERSION = '1.0.0'`）、`web.zip` 构建时间（打包时注入到 `app.js` 常量）。

---

## 5. API 规格

### 5.1 网络层通用规则（`api.js`）

```js
const BASE = '/goform/';
const REF = location.origin + '/index.html';
const MAX_FIELDS = 10;   // 单次 multi_data 查询字段上限（真机验证 8–12，取保守值）
const TIMEOUT = 8000;
```

**GET**

```
GET /goform/goform_get_cmd_process?isTest=false&cmd=<f1,f2,...>&multi_data=1
GET /goform/goform_get_cmd_process?isTest=false&cmd=<单个列表命令>[&其他参数]
```

**POST**

```
POST /goform/goform_set_cmd_process
Content-Type: application/x-www-form-urlencoded; charset=UTF-8
Body: isTest=false&goformId=<ID>&<参数...>
```

fetch 统一配置：

```js
fetch(url, {
  method, body,
  headers: method === 'POST' ? {'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8'} : undefined,
  credentials: 'same-origin',
  cache: 'no-store',
  referrer: REF,                 // 显式指定 Referer = http://192.168.0.1/index.html
  referrerPolicy: 'unsafe-url',  // 同源下等价于发送完整 URL
  signal: controller.signal      // TIMEOUT 后 abort
});
```

- **Referer 说明**：`goahead` 要求所有 goform 请求的 Referer 为 `http://192.168.0.1/index.html`。浏览器同源访问时会自动带上当前页面 URL，所以页面必须位于 `/index.html`（1.3 的重定向）。`referrer` 选项显式指定同源 URL，作为第二重保险。用 curl 等工具测试时需要手动加 `-H "Referer: http://192.168.0.1/index.html"`。
- **不加时间戳缓存参数**（会占用 URL 长度），改用 `cache:'no-store'`。
- **参数编码**：POST 体用 `URLSearchParams` 构建，GET 的 `cmd` 字段名直接拼接（字段名只含字母数字下划线，逗号不编码）。`URLSearchParams` 会把 `+` 编码为 `%2B`、`;` 编码为 `%3B`、空格编码为 `+`，这对 AT 指令（`AT+ZLTELC`）和 `msg_id=12;` 是必须的。**禁止手工字符串拼接 POST 体**，否则 `AT+CSQ` 里的 `+` 会被服务端解码成空格。【真机待确认：`goahead` 能正确解码 `%3B` 与表示空格的 `+`；若 `;` 编码后不被识别，`msg_id` 单独改为手工拼接未编码的 `;`】
- **响应解析**：先 `res.text()`，再 `JSON.parse`；解析失败时返回 `{ _raw: text }`，不抛出未处理异常。
- **串行队列**：`goahead` 单线程，所有请求进入一个并发数为 1 的 Promise 队列，避免并发请求互相拖慢或触发缓冲问题。用户操作（POST）插到队列头部，优先于轮询。
- **错误类型**（统一 reject 为 `{type, message, code?}`）：`timeout`（超时）、`network`（fetch 失败）、`http`（非 2xx）、`auth`（检测到会话失效）、`result`（POST 返回失败结果）。
- **会话失效检测**：任一 GET 的 multi_data 返回中，所有请求字段都是空串，且距离上次 `loginfo` 检查超过 5s，就立即查一次 `loginfo`；不是 `ok` 则抛出 `auth`。另外全局每 20s 查一次 `loginfo`。`app.js` 收到 `auth` 错误时停止轮询、清空缓存、显示登录页，Toast“登录已过期，请重新登录”。

**`api.js` 对外接口（挂在 `window.FM`）**

```js
FM.get(fields)               // string[] → 自动按 MAX_FIELDS 切分、串行请求、合并为一个对象；缺失字段补 ''
FM.cmd(name, params)         // 单独命令（不加 multi_data），返回解析后的对象
FM.set(goformId, params)     // POST，返回解析后的对象
FM.ok(res, ...okValues)      // 判断 res.result 是否在成功值中，默认 ['success']
FM.isLogin()                 // → boolean
FM.login(pwd) / FM.logout() / FM.changePassword(oldPwd, newPwd)
FM.at(cmd)                   // EXECUTE_AT_COMMAND，返回响应文本（见 5.4）
FM.sms.list() / FM.sms.send(number, text) / FM.sms.read(ids) / FM.sms.del(ids) / FM.sms.capacity()
FM.codec = { b64enc, b64dec, hexEnc, hexDec, isGsm7, smsSegments, smsTime, parseSmsDate, extractCode }
FM.parse = { num, signal, bands, stations, zltelc, earfcnInfo, cellInfo, linkState }
FM.fmt = { bytes, rate, dur, mask, time }
```

**切分实现**

```js
async function get(fields) {
  const out = {};
  for (let i = 0; i < fields.length; i += MAX_FIELDS) {
    const part = fields.slice(i, i + MAX_FIELDS);
    const r = await request('GET', BASE + 'goform_get_cmd_process?isTest=false&cmd=' + part.join(',') + '&multi_data=1');
    for (const f of part) out[f] = r && r[f] != null ? String(r[f]) : '';
  }
  return out;
}
```

规则：

1. 单次 `multi_data` 查询不超过 `MAX_FIELDS`（10）个字段，任何地方都通过 `FM.get` 发送，不手写 URL。
2. 下列命令**必须单独请求、不加 `multi_data=1`**：`station_list`、`lan_station_list`、`get_support_band`、`set_band_list`、`GET_RESIDE_BAND`、`sms_data_total`、`sms_capacity_info`。`FM.get` 内部检测到这些名字时直接抛出开发错误（防止误用）。
3. 用户给出的 12 字段批次 A 会被自动切成 10 + 2 两次请求，这是有意的保守处理。若真机确认 12 个字段稳定返回，可把 `MAX_FIELDS` 调到 12，但不得超过 12。

### 5.2 查询批次定义

| 批次 | 字段 | 用途 |
|---|---|---|
| A 核心连接与信号 | `modem_main_state,network_type,sub_network_type,network_provider,signalbar,rssi,lte_rsrp,lte_rsrq,lte_snr,lte_pci,lte_earfcn,cell_id` | 概览、顶栏 |
| B 流量与 IP | `ppp_status,wan_ipaddr,ipv6_wan_ipaddr,realtime_tx_thrpt,realtime_rx_thrpt,realtime_tx_bytes,realtime_rx_bytes,realtime_time,monthly_tx_bytes,monthly_rx_bytes` | 概览 |
| C 设备概要 | `cr_version,hw_version,imei,imsi,ziccid,SSID1,wifi_cur_state,sta_count,lan_ipaddr,blc_wan_mode` | 概览、关于 |
| N 移动网络设置 | `net_select,dial_mode,roam_setting_option,ppp_status,modem_main_state,network_type,network_provider,lte_earfcn,lte_pci` | 网络页 |
| W 无线设置 | `AuthMode,WPAPSK1_encode,EncrypType,SSID1,HideSSID,MAX_Access_num,wifi_cur_state,m_ssid_enable,Channel,wifi_coverage` | 无线页 |
| L 局域网设置 | `lan_ipaddr,lan_netmask,dhcpEnabled,dhcpStart,dhcpEnd,dhcpLease_hour,DMZEnable,DMZIPAddress,upnpEnabled` | 局域网页 |
| 认证 | `loginfo` | 全局 |

单独命令：

| 命令 | URL | 用途 |
|---|---|---|
| `GET_RESIDE_BAND` | `?isTest=false&cmd=GET_RESIDE_BAND` | 当前驻留频段 |
| `get_support_band` | `?isTest=false&cmd=get_support_band` | 支持频段 |
| `set_band_list` | `?isTest=false&cmd=set_band_list` | 已锁频段 |
| `station_list` | `?isTest=false&cmd=station_list` | Wi-Fi 终端 |
| `lan_station_list` | `?isTest=false&cmd=lan_station_list` | USB/LAN 终端 |
| `sms_capacity_info` | `?isTest=false&cmd=sms_capacity_info` | 短信容量与计数 |
| `sms_data_total` | `?isTest=false&cmd=sms_data_total&page=0&data_per_page=50&mem_store=1&tags=10&order_by=order+by+id+desc` | 短信列表 |

`sms_data_total` 的 `order_by=order+by+id+desc` 按原样拼接（`+` 即空格），不要再编码。

### 5.3 轮询调度

- 每个页面声明 `poll: [{ every: 毫秒, run: async () => {} }]`。进入页面立即执行一次全部任务，之后按周期执行。
- 每个任务用 `setTimeout` 链式调度（上一次完成后再计时），不用 `setInterval`，避免请求堆积。
- `document.visibilitychange`：隐藏时暂停所有任务（清除定时器），可见时立即执行一次并恢复。
- 连续 3 次请求失败（`network`/`timeout`）时，顶栏显示 bad 色横幅“与设备的连接中断，正在重试…”，轮询周期退避为 10s；恢复后横幅消失、周期复原。
- 离开页面时清除该页所有定时器。

### 5.4 写操作映射表

所有 POST 都带 `isTest=false&goformId=<ID>`，下表只列其余参数。“成功判定”为 `res.result` 的取值。

| 功能 | goformId | 参数 | 成功判定 |
|---|---|---|---|
| 登录 | `LOGIN` | `password=b64enc(pwd)` | `"0"` 或 `"4"`；`"1"` 密码错误；`"3"` 锁定 |
| 登出 | `LOGOUT` | — | `"success"`（失败也回到登录页） |
| 修改密码 | `CHANGE_PASSWORD` | `oldPassword=b64enc(old)&newPassword=b64enc(new)` | `"success"` |
| 拨号 | `CONNECT_NETWORK` | — | `"success"` |
| 断开 | `DISCONNECT_NETWORK` | — | `"success"` |
| 网络制式 | `SET_BEARER_PREFERENCE` | `BearerPreference=NETWORK_auto\|Only_LTE\|Only_WCDMA` | `"success"` |
| 连接模式与漫游 | `SET_CONNECTION_MODE` | `ConnectionMode=auto_dial\|manual_dial&roam_setting_option=on\|off` | `"success"` |
| 锁频段 | `GOFORM_SET_BAND` | `band_list=LTEB1,LTEB3,...`（勾选项逗号拼接，顺序按支持列表顺序） | `"success"` |
| AT 指令 | `EXECUTE_AT_COMMAND` | `at_cmd=<指令>` | 见下方 |
| Wi-Fi 开关 | `SET_WIFI_INFO` | `wifiEnabled=1\|0&m_ssid_enable=0` | `"success"` |
| Wi-Fi SSID/安全 | `SET_WIFI_SSID1_SETTINGS` | 见 5.5 | `"success"` |
| Wi-Fi 覆盖 | `SET_WIFI_COVERAGE` | `wifi_coverage=short_mode\|medium_mode\|long_mode` | `"success"` |
| 短信标记已读 | `SET_MSG_READ` | `msg_id=<id1>;<id2>;&tag=0` | `"success"` |
| 发送短信 | `SEND_SMS` | `notCallback=true&Number=<号码>&sms_time=<smsTime()>&MessageBody=<hexEnc(text)>&ID=-1&encode_type=<UNICODE\|GSM7_default>` | `"success"` |
| 删除短信 | `DELETE_SMS` | `msg_id=<id1>;<id2>;&notCallback=true` | `"success"` |
| LAN/DHCP | `DHCP_SETTING` | `lanIp&lanNetmask&lanDhcpType=SERVER\|DISABLE&dhcpStart&dhcpEnd&dhcpLease=<小时整数>&dhcp_reboot_flag=1` | `"success"` |
| DMZ | `DMZ_SETTING` | `DMZEnabled=0\|1&DMZIPAddress=<ip>` | `"success"` |
| UPnP | `UPNP_SETTING` | `upnp_setting_option=0\|1` | `"success"` |
| ADB | `SET_DEVICE_MODE` | `debug_enable=1\|0` | `"success"`【真机待确认：用户说明为 GET/POST 均可，统一用 POST；若 POST 无效改用 GET `goform_set_cmd_process?isTest=false&goformId=SET_DEVICE_MODE&debug_enable=1`】 |
| 重置本月流量 | `RESET_DATA_COUNTER` | — | `"success"` |
| 重启 | `REBOOT_DEVICE` | — | `"success"` 或请求因设备重启而中断（视为成功） |
| 关机 | `TURN_OFF_DEVICE` | — | 同上 |
| 恢复出厂 | `RESTORE_FACTORY_SETTINGS` | — | 同上 |

注意：

- `msg_id` 格式是每个 id 后跟分号，包括最后一个：单条 `12;`，多条 `12;15;18;`。
- 重启/关机/恢复出厂请求发出后，设备可能在响应前断开。此时 `network`/`timeout` 错误按“已提交”处理，进入重启遮罩，不提示失败。
- **`EXECUTE_AT_COMMAND` 返回格式【真机待确认】**：预期为 JSON（如 `{"result":"..."}`）。`FM.at()` 的处理顺序：有 `result` 字段且为字符串 → 返回该字符串；否则有 `_raw` → 返回原文；否则返回 `JSON.stringify(res)`。返回文本中的 `\r\n` 统一转为 `\n`。若真机显示响应需要二次查询（例如先提交再用某个字段读取结果），Sol 在 `FM.at()` 内部封装，界面层不感知。

### 5.5 Wi-Fi 安全参数组合

`SET_WIFI_SSID1_SETTINGS` 完整参数：

```
ssid=<SSID>
broadcastSsidEnabled=<隐藏 ? 1 : 0>      // 注意与参数名相反、与 HideSSID 同向：1 表示隐藏，0 表示广播显示（原厂 wifi.js 与 goahead 已核实）
MAX_Access_num=<1..10>
security_mode=<见下表>
cipher=<见下表>
security_shared_mode=<见下表>
passphrase=<见下表>
NoForwarding=0
```

| 安全模式 | `security_mode` | `cipher` | `security_shared_mode` | `passphrase` |
|---|---|---|---|---|
| WPA2 个人 | `WPA2PSK` | `1` | `1` | `b64enc(密码)` |
| WPA/WPA2 混合 | `WPAPSKWPA2PSK` | `2` | `2` | `b64enc(密码)` |
| 开放 | `OPEN` | `2` | `NONE` | 不传该参数 |

读取映射：`AuthMode` 值为 `WPA2PSK` / `WPAPSKWPA2PSK` / `OPEN` 时直接对应；`EncrypType` 仅用于展示（`AES` / `TKIPAES` / `NONE`），不参与写入。

---

## 6. 编解码与解析算法（放在 `api.js`）

### 6.1 Base64（UTF-8 安全）

用于登录密码、改密、Wi-Fi 密码读写。不使用已弃用的 `escape/unescape`。

```js
function b64enc(s) {
  const bytes = new TextEncoder().encode(String(s));
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}
function b64dec(s) {
  try {
    const bin = atob(String(s || '').trim());
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  } catch (e) { return ''; }
}
```

测试向量：`b64enc('admin') === 'YWRtaW4='`；`b64dec('MTIzNDU2Nzg=') === '12345678'`；`b64dec(b64enc('密码Ab1')) === '密码Ab1'`。

### 6.2 短信 UTF-16BE 十六进制

```js
function hexEnc(s) {               // 每个 UTF-16 码元 → 4 位大写十六进制；代理对自然拆成两个码元
  let o = '';
  for (let i = 0; i < s.length; i++) o += s.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  return o;
}
function hexDec(h) {
  h = String(h || '').replace(/[^0-9a-fA-F]/g, '');
  let o = '';
  for (let i = 0; i + 4 <= h.length; i += 4) o += String.fromCharCode(parseInt(h.substr(i, 4), 16));
  return o;
}
```

测试向量：`hexEnc('Hi你好') === '004800694F60597D'`；`hexDec('9A8C8BC17801003A0031003200330034') === '验证码:1234'`；`hexDec(hexEnc('😀')) === '😀'`（`D83DDE00`）。

### 6.3 短信时间

```js
function smsTime(d = new Date()) {           // 发送用：yy;MM;dd;HH;mm;ss;+8
  const p = n => String(n).padStart(2, '0');
  const tz = -d.getTimezoneOffset() / 60;
  return [p(d.getFullYear() % 100), p(d.getMonth() + 1), p(d.getDate()),
          p(d.getHours()), p(d.getMinutes()), p(d.getSeconds())].join(';') + ';' + (tz >= 0 ? '+' : '') + tz;
}
function parseSmsDate(s) {                   // 读取：yy,MM,dd,HH,mm,ss,+tz → Date（按设备本地时间解释，忽略时区字段）
  const a = String(s || '').split(',').map(x => parseInt(x, 10));
  if (a.length < 6 || a.slice(0, 6).some(isNaN)) return null;
  return new Date(2000 + a[0], a[1] - 1, a[2], a[3], a[4], a[5]);
}
```

时区字段可能是小时（`+8`）或 15 分钟单位（`+32`），显示时一律忽略，不做换算。

### 6.4 验证码提取

```js
const CODE_KW = /(验证码|校验码|动态码|动态密码|确认码|激活码|安全码|认证码|取件码|verification|code|otp|pin)/i;
function extractCode(text) {
  const t = String(text || '');
  if (!CODE_KW.test(t)) return null;
  // 1. 关键词之后 0–15 个字符内的 4–8 位数字
  let m = t.match(/(?:验证码|校验码|动态码|动态密码|确认码|激活码|安全码|认证码|取件码|verification code|code|otp|pin)[^0-9]{0,15}([0-9]{4,8})(?![0-9])/i);
  if (m) return m[1];
  // 2. 关键词之前的数字（如“384912是您的验证码”）
  m = t.match(/(?:^|[^0-9])([0-9]{4,8})(?![0-9])[^0-9]{0,10}(?:是你的|是您的|为您的|为你的|is your)/i);
  if (m) return m[1];
  // 3. 兜底：全文唯一一个 4–8 位独立数字串
  const all = t.match(/(?:^|[^0-9])([0-9]{4,8})(?![0-9])/g) || [];
  const nums = all.map(x => x.replace(/[^0-9]/g, ''));
  return nums.length === 1 ? nums[0] : null;
}
```

- 不使用后行断言（Safari 14 不支持）。
- 测试向量：
  - `【某银行】验证码 384912，5分钟内有效` → `384912`
  - `Your verification code is 5521.` → `5521`
  - `384912是您的登录验证码` → `384912`
  - `您本月已用流量 2048MB` → `null`（无关键词）
  - `验证码:12345678，订单号 20261210` → `12345678`

### 6.5 短信编码判定与分段计数

```js
const GSM7 = '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
function isGsm7(s) { for (const ch of s) if (GSM7.indexOf(ch) < 0) return false; return true; }
function smsSegments(s) {
  const gsm = isGsm7(s), n = s.length;          // UCS2 按 UTF-16 码元计数
  const one = gsm ? 160 : 70, multi = gsm ? 153 : 67;
  return { enc: gsm ? 'GSM7_default' : 'UNICODE', count: n, parts: n === 0 ? 0 : (n <= one ? 1 : Math.ceil(n / multi)) };
}
```

- GSM7 扩展字符（`^ { } \ [ ] ~ | €`）不计入 GSM7 集合，出现时整条按 `UNICODE` 发送，避免设备编码不一致。
- 无论 `encode_type` 取哪个值，`MessageBody` **都使用 `hexEnc()` 的 UTF-16BE 十六进制**。
- 上限：最多 5 段（GSM7 765 字符 / UCS2 335 码元），超过时禁用发送并提示。【真机待确认长短信上限】

### 6.6 复制到剪贴板（非安全上下文降级）

```js
function copyText(s) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(s);
  return new Promise((ok, fail) => {
    const ta = document.createElement('textarea');
    ta.value = s; ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
    document.body.appendChild(ta);
    ta.select(); ta.setSelectionRange(0, s.length);       // iOS 需要
    let r = false; try { r = document.execCommand('copy'); } catch (e) {}
    ta.remove(); r ? ok() : fail();
  });
}
```

复制失败时弹出一个包含该文本的只读输入框并自动全选，提示“请手动复制”。

### 6.7 状态解析

```js
const num = v => (v === '' || v == null || isNaN(+v)) ? null : +v;
function linkState(d) {
  const m = d.modem_main_state || '';
  if (m === 'modem_sim_undetected' || m === 'modem_undetected' || m === 'modem_sim_destroy') return 'nosim';
  if (m === 'modem_waitpin' || m === 'modem_waitpuk') return 'pin';
  const p = d.ppp_status || '';
  if (/connected$/.test(p) && p !== 'ppp_disconnected') return 'up';          // ppp_connected / ipv6_connected / ipv4_ipv6_connected
  if (p === 'ppp_connecting' || p === 'ppp_disconnecting') return 'busy';
  return 'down';
}
```

- `modem_main_state` 为空（例如刚开机）时按 `down` 处理，不显示无卡。
- `imsi` 为空且 `modem_main_state` 不是 `modem_init_complete` 时也视为 `nosim`。【真机待确认：未插卡环境下 `modem_main_state` 的实际取值，Sol 记录到第 9 节】
- `network_type` 为 `No Service`、`Limited Service`、`Limited_Service` 或空时，制式 chip 显示“无服务”/“受限服务”。
- 信号值使用 2.7 的物理范围过滤。

### 6.8 频段、EARFCN 与 Cell ID 推算

频段说明表（UI 展示与推算共用）：

| 频段 | 类型 | 频率 | 下行 EARFCN 范围 | F_DL_low (MHz) | N_offs |
|---|---|---|---|---|---|
| LTEB1 | FDD | 2100 | 0–599 | 2110 | 0 |
| LTEB3 | FDD | 1800 | 1200–1949 | 1805 | 1200 |
| LTEB5 | FDD | 850 | 2400–2649 | 869 | 2400 |
| LTEB8 | FDD | 900 | 3450–3799 | 925 | 3450 |
| LTEB38 | TDD | 2600 | 37750–38249 | 2570 | 37750 |
| LTEB39 | TDD | 1900 | 38250–38649 | 1880 | 38250 |
| LTEB40 | TDD | 2300 | 38650–39649 | 2300 | 38650 |
| LTEB41 | TDD | 2500 | 39650–41589 | 2496 | 39650 |
| WB1 | WCDMA | 2100 | — | — | — |
| WB8 | WCDMA | 900 | — | — | — |

- 下行频率 `F = F_DL_low + 0.1 × (EARFCN − N_offs)`，保留 1 位小数。
- 显示名：`LTEB3` → `B3`，`WB1` → `W1`（3G 组内显示为 `B1 · 2100 WCDMA`）。
- 注意 B38 与 B41 的 EARFCN 范围在规范中有重叠定义，本表按 3GPP 36.101 划分：37750–38249 归 B38，39650–41589 归 B41，不会冲突。
- **Cell ID**：`cell_id` 原样显示。若为纯十进制数字，按十进制解析；若含 `A–F` 字母或以 `0x` 开头，按十六进制解析。解析成功后显示 `eNB = id >> 8`、`扇区 = id & 0xFF`。【真机待确认 `cell_id` 进制，确定后固定解析方式】

列表字段解析（容错实现，因为具体 JSON 形态需真机确认）：

```js
function bands(res) {          // get_support_band / set_band_list / GET_RESIDE_BAND
  const s = typeof res === 'string' ? res : JSON.stringify(res || {});
  return (s.match(/LTEB\d+|WB\d+/g) || []).filter((v, i, a) => a.indexOf(v) === i);
}
```

- `GET_RESIDE_BAND` 若返回的是纯数字（如 `"3"`）而非 `LTEB3`，按当前 `network_type` 补前缀（LTE → `LTEB`，WCDMA → `WB`）。【真机待确认返回格式】
- `station_list` / `lan_station_list`：取响应中第一个数组值（预期 `station_list: [...]`），每项读取 `hostname`、`ip_addr`、`mac_addr`，字段缺失为空串；非数组返回 `[]`。
- `zltelc(text)`：`/\+ZLTELC:\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/` → `{enable, earfcn, pci}`；`enable === 0` 或 `earfcn === 65535` 视为未锁定；无匹配返回 `null`（界面显示“状态未知”）。

### 6.9 Sparkline（原生 SVG）

- 结构：一个 `<svg viewBox="0 0 600 120" preserveAspectRatio="none">`，内含 3 条水平虚线网格（`--line`，`stroke-dasharray:2 4`）、下行 `<path>`（`--accent`，1.75px）+ 下行面积 `<path>`（`--accent`，`fill-opacity:.08`）、上行 `<path>`（`--info`，1.5px，无面积）。所有线条加 `vector-effect="non-scaling-stroke"`。
- 数据：环形数组 60 点，`{rx, tx}`；Y 轴最大值 = 两条线最大值 × 1.15，再向上取“好看的数”（1/2/5 × 10ⁿ 字节），最小 16 KB/s。右上角 11px 标注当前刻度上限（如 `2 MB/s`）。
- 每次采样只重写 `d` 属性，不重建节点。路径用 `M x,y L x,y ...`，x 坐标 = `i / 59 × 600`。
- 鼠标/触摸在图上移动时，显示竖直参考线 + 小浮层（该点 ↓/↑ 速率）。此项为可选增强，体积不足时可去掉。

### 6.10 “断开 → 设置 → 重连”流程

用于网络制式与频段锁定（【真机待确认：中兴原厂界面在已连接时禁止修改制式；若真机允许直接修改，可去掉断开与重连步骤】）：

1. 读取 `ppp_status`，记录 `wasUp`。
2. 若 `wasUp`：发 `DISCONNECT_NETWORK`，每 1s 查一次 `ppp_status`，直到 `ppp_disconnected`，最多 10s。
3. 发设置请求，检查 `result=="success"`，失败则进入第 4 步前提示错误。
4. 若 `wasUp` 且 `dial_mode=="auto_dial"`：等待 2s 后发 `CONNECT_NETWORK`。手动拨号模式下不自动重连，提示“已应用，请手动连接”。
5. 任一步失败都要尝试恢复连接（若原来是已连接），并显示具体失败步骤。

### 6.11 短信列表与容量

- `sms_data_total` 预期返回 `{"messages":[{"id","number","content","tag","date","draft_group_id"}...]}`。只处理数组项中 `id` 存在的元素；`content` 用 `hexDec` 解码；`tag` 为 `"0"`/`"1"`/`"2"`/`"3"` 之外的值（如草稿）不显示。
- 单页 50 条。若返回满 50 条，列表底部显示“加载更多”，请求 `page=1`、`page=2`…，合并去重（按 `id`）。
- `sms_capacity_info` 预期字段：`sms_nv_total`（总容量）、`sms_nvused_total`（已用）、`sms_nv_rev_total`（收件数）、`sms_nv_send_total`（发件数）。未读数优先用本地列表中 `tag=="1"` 的数量；列表未加载时，若容量接口带有未读相关字段则使用它，否则顶栏不显示未读数。【真机待确认字段名，Sol 按实际返回修正】

---

## 7. 交互状态与错误处理总则

### 7.1 每个异步操作的 4 种状态

| 状态 | 表现 |
|---|---|
| 空闲 | 正常 |
| 进行中 | 触发按钮加载态 + 相关表单禁用；超过 600ms 未完成才显示加载动画（避免闪烁） |
| 成功 | Toast（ok），表单清除 dirty，重新读取数据确认 |
| 失败 | Toast（bad）显示“操作失败：<原因>”；开关/分段控件回滚到原值；表单保留用户输入 |

错误原因文案：

| 类型 | 文案 |
|---|---|
| `timeout` | 设备响应超时 |
| `network` | 无法连接设备 |
| `http` | 设备返回错误（HTTP 状态码） |
| `auth` | 登录已过期（并回到登录页） |
| `result` | 设备拒绝了该操作（返回 `<result 值>`） |

### 7.2 首次加载

- 每张卡片先显示骨架屏，数据到达后替换。单张卡片的数据失败只影响该卡片：卡片内显示“加载失败”+“重试”按钮，其余卡片正常。

### 7.3 空值与异常值

- 所有读数经过 `num()` 和范围过滤，缺失显示 `—`。
- 流量字段为空显示 `—`，为 `0` 显示 `0 B`。
- 列表接口返回非数组或解析失败时显示空态，并在控制台 `console.warn` 一次原始响应（仅开发排错用，不输出密码等敏感字段）。

### 7.4 表单校验

- 失焦时校验单个字段，提交时校验全部；错误显示在字段下方，第一个错误字段自动聚焦。
- IP 校验：`/^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/`。
- 同网段判断：`(ipToInt(a) & mask) === (ipToInt(b) & mask)`，使用 `>>> 0` 保持无符号。

### 7.5 确认级别

| 级别 | 适用 | 交互 |
|---|---|---|
| 普通 | 断开连接、重置流量、重启、关机、关 Wi-Fi、保存 Wi-Fi、锁频、锁小区、删除短信 | 弹窗 + “取消 / 确定”；确定按钮按操作性质用主按钮或危险按钮 |
| 危险 | 恢复出厂、修改 LAN IP/DHCP、危险 AT 指令 | 弹窗 + 输入确认词（`RESET` / `CONFIRM`），输入正确前确认按钮禁用 |

### 7.6 无障碍

- 所有交互元素可用键盘操作，焦点环清晰可见（`:focus-visible`）。
- 导航使用 `<nav>` + `aria-current="page"`；Toast 容器 `aria-live="polite"`；弹窗 `role="dialog" aria-modal="true"`。
- 刻度表加 `role="meter" aria-valuemin aria-valuemax aria-valuenow aria-label`。
- 触屏下所有可点击区域不小于 44×44px。

---

## 8. 给 Sol 的实现与验收清单

### 8.1 实现顺序

1. `api.js`：网络层、队列、切分、编解码、解析函数，并写一个独立的 Node 测试脚本（`node test-codec.js`，不打包）覆盖第 6 节所有测试向量。
2. `index.html` + `app.css`：令牌、布局、全部组件的静态样式。先在本地用一个假数据开关（`?mock=1`，仅开发版存在，打包时移除）检查两套主题与 4 个断点。
3. `app.js`：路由与调度 → 登录页 → 概览 → 无线 → 网络 → 短信 → 系统。
4. 打包、部署、真机验收，回填第 9 节。

### 8.2 静态检查（本地必须全部通过）

| # | 检查 | 方法 | 通过标准 |
|---|---|---|---|
| S1 | JS 语法 | `node --check web/js/api.js`、`node --check web/js/app.js` | 无错误 |
| S2 | 编解码单测 | `node test-codec.js` | 第 6 节全部测试向量通过 |
| S3 | HTML 结构 | 用 Python `html.parser` 写简单脚本检查标签闭合与重复 `id` | 无未闭合标签、无重复 id |
| S4 | 外链检查 | 在 `web/` 中搜索 `https://` 与 `http://`、`@import`、`url(http` | 只允许出现 SVG 命名空间 `http://www.w3.org/2000/svg`（如在 JS 中用到 `createElementNS`） |
| S5 | 文件类型 | 列出 zip 内文件扩展名 | 只有 `.html` `.css` `.js` |
| S6 | 不实文案 | 搜索 `Wi-Fi 6`、`WiFi6`、`5G`、`5 GHz`、`双频`、`FOTA`、`TR069`、`IMEI 修改` 等 | 无命中（`5GHz` 之类不得出现；`LTEB5` 不算） |
| S7 | 禁用接口 | 搜索 FOTA、TR069、切卡、写 IMEI 相关 goformId | 无命中 |
| S8 | ES 兼容 | 搜索 `(?<=`、`(?<!`、`.at(`、`structuredClone`、`:has(` | 无命中 |
| S9 | XSS | 检查所有插入设备数据的模板位置都经过 `esc()` 或使用 `textContent` | 人工审查通过；用短信内容 `<img src=x onerror=alert(1)>` 本地 mock 测试不执行 |
| S10 | ZIP 结构 | `python -c "import zipfile;z=zipfile.ZipFile('web.zip');print([ (i.filename,i.compress_type,i.file_size,i.compress_size) for i in z.infolist()])"` | 所有路径以 `web/` 开头、无反斜杠；包含 `web/index.html`、`web/mobile.html`、`web/css/app.css`、`web/js/api.js`、`web/js/app.js`；压缩方式与原版一致 |
| S11 | 体积 | `web.zip` 文件大小 | **< 80 KB**（目标 ≤ 45 KB），记录实际字节数 |
| S12 | 主题 | 两套主题下截图检查对比度（可用浏览器 DevTools） | 正文对比度 ≥ 4.5:1 |
| S13 | 响应式 | 在 375、768、1024、1440px 宽度下截图 | 无横向滚动、无元素重叠，底部 Tab 栏不遮挡内容 |

### 8.3 真机接口实测（部署后逐项执行并记录）

| # | 项目 | 步骤 | 通过标准 |
|---|---|---|---|
| D1 | 首页加载 | 访问 `http://192.168.0.1/` | 自动跳转到 `/index.html`，无 404，DevTools 网络面板中无外部请求 |
| D2 | mobile 跳转 | 访问 `/mobile.html` | 跳转到 `/index.html` |
| D3 | Referer | 检查任一 goform 请求头 | `Referer: http://192.168.0.1/index.html` |
| D4 | 登录 | 正确 / 错误密码各一次 | 正确进入；错误显示“密码错误”；记录真实 `result` 值 |
| D5 | 会话过期 | 另开标签页登出，回到原页面等待 ≤ 20s | 自动回到登录页 |
| D6 | 批量查询 | 打开概览页，检查批次 A/B/C 每个请求 | 每个请求 ≤ 10 个字段，所有字段有值（未插卡时信号类字段可为空） |
| D7 | 无卡空态 | 未插卡状态浏览所有页面 | 显示“未检测到 SIM 卡”，无 `NaN`/`undefined`，无控制台报错；记录 `modem_main_state` 实际值 |
| D8 | 列表命令 | 分别请求 7 个单独命令 | 均返回可解析数据；记录每个命令的原始 JSON 结构 |
| D9 | 轮询暂停 | 切到其他标签页 30s | 网络面板中无新请求；切回后立即刷新 |
| D10 | Wi-Fi 读取 | 无线页 | SSID、密码（Base64 解码后）、安全模式、隐藏状态与实际一致 |
| D11 | Wi-Fi 写入 | 修改 SSID 和密码 → 保存 → 重连 → 再改回 | 设置生效，遮罩能自动恢复 |
| D12 | 隐藏 SSID | 打开“隐藏网络”保存，再关闭 | 手机扫描结果与设置一致（验证 `broadcastSsidEnabled` 取值方向正确） |
| D13 | 覆盖范围 | 切换近/中/远 | 返回 success，刷新后保持 |
| D14 | 频段 | 读取支持频段 | 显示 B1/B3/B5/B8/B38/B39/B40/B41 与 W1/W8 |
| D15 | 锁频 | 勾选部分频段应用 → 刷新确认 → 全选恢复 | `set_band_list` 与勾选一致 |
| D16 | 锁小区 | `AT+ZLTELC?` 读取；锁定任意值；再读取；解锁；再读取 | 返回值解析正确；记录 `EXECUTE_AT_COMMAND` 原始响应格式 |
| D17 | AT 终端 | 依次点击 7 个快捷按钮；手动输入 `at+csq` | 输出正确；`+` 未被吞掉；危险指令弹出确认；IMEI 写入类指令被拒绝 |
| D18 | 制式 | 切换自动/仅 4G/仅 3G 并读回 | `net_select` 与设置一致 |
| D19 | 连接模式与漫游 | 切换并读回 | `dial_mode`、`roam_setting_option` 一致 |
| D20 | 拨号 | 插卡环境下连接/断开（无卡环境记录为“未执行”） | 状态在 15s 内变化 |
| D21 | 短信解码 | 插卡环境收一条中文+emoji+验证码短信（无卡环境用 mock 数据验证，真机项记录为“未执行”） | 内容正确，验证码可一键复制 |
| D22 | 短信发送/已读/删除 | 插卡环境执行 | 对应操作生效；记录 `msg_id` 分号编码是否被正确识别 |
| D23 | 复制功能 | 在 iOS Safari 与 Android Chrome 各复制一次验证码 | 剪贴板内容正确 |
| D24 | DMZ / UPnP | 开关并读回 | 一致 |
| D25 | DHCP | 修改租期（不改 IP）保存 → 等待重启 | 自动恢复，读回一致 |
| D26 | ADB | 关闭 → 重启 → `adb devices` 不可见；开启 → 重启 → 可见 | 状态正确（注意：关闭 ADB 前确认有其他恢复手段） |
| D27 | 改密 | 修改密码 → 重新登录 → 改回原密码 | 均成功 |
| D28 | 重启 | 点击重启 | 遮罩倒计时，设备恢复后回到登录页 |
| D29 | 重置流量 | 执行 | `monthly_*_bytes` 归零 |
| D30 | 性能 | 概览页连续运行 10 分钟 | 无请求堆积（队列长度不增长），页面内存稳定，设备 Web 服务无卡死 |
| D31 | 主题记忆 | 切换深色 → 刷新 | 保持深色，且加载时无白屏闪烁 |

关机（`TURN_OFF_DEVICE`）与恢复出厂（`RESTORE_FACTORY_SETTINGS`）只验证弹窗与确认流程，**未经用户明确同意不在真机上实际执行**。修改 LAN IP 同样需用户同意后再测。

### 8.4 交付物

1. `web/` 源码目录与 `web.zip`。
2. `test-codec.js` 与执行结果。
3. 静态检查 S1–S13 与真机 D1–D31 的结果表，每项标注“通过 / 失败 / 未执行（原因）”。
4. 回填第 9 节的真机确认结果。
5. 原版 `web.zip` 备份路径与回滚命令。

---

## 9. 真机确认记录

| # | 项目 | 本文假设 | 实测结果 |
|---|---|---|---|
| Q1 | 单次 `multi_data` 字段上限 | 安全值 10 | 实机 A 批按 10 + 2，B、C 各 10。所有请求键均有返回。`MAX_FIELDS` 固定 10，用户已确认更长的 `cmd` 可能丢后半段字段。 |
| Q2 | `EXECUTE_AT_COMMAND` 响应格式 | JSON，`result` 字段含 AT 原始响应 | 单次 POST 直接返回 `{"result":"\r\n...\r\n\r\nOK\r\n"}`。部署前 `AT+CSQ`、`AT+ZLTELC?`、`AT+ZUSLOT?` 均返回 `OK`。无卡浏览器连续读指令时，`AT+CPIN?` 对应的请求达到 10 秒超时，随后 GoAhead 一度不响应，之后自行恢复。后续同会话查询可返回 `{"result":"\r\n+CME ERROR: 6000\r\n"}`。新版在无卡时用 `modem_main_state` 提示 PIN 状态不可查，避免发送该指令。 |
| Q3 | `GET_RESIDE_BAND` 返回格式 | 频段键名或数字 | 无卡初测 `{"result":"0"}`，显示“未驻留”。AT 超时后接口返回 `{"result":"failure"}`，界面保留无卡状态并允许重试。 |
| Q4 | `get_support_band` / `set_band_list` | JSON | 支持接口初测返回全部频段键与 `"1"`/`"0"` 标志。值为 `"1"` 的键是 `LTEB1,LTEB3,LTEB5,LTEB8,LTEB38,LTEB39,LTEB40,LTEB41,WB1,WB8`。未锁频实测 `{"set_band_list":""}`。AT 超时后支持接口返回 `{"result":"failure"}`，界面显示读取失败与重试。 |
| Q5 | 终端列表字段 | `hostname` / `ip_addr` / `mac_addr` | Wi-Fi 实测 `{"station_list":[]}`。USB/LAN 实测 `{"lan_station_list":[{"hostname":"…","mac_addr":"…"}]}`，无 `ip_addr`，显示 `—`。 |
| Q6 | 短信容量与列表 | 容量字段、消息列表 | 容量实测 `sms_nv_total:"100"`、`sms_sim_total:"0"`、`sms_nv_rev_total:"14"`，其余分类计数为 `"0"`。返回无已用或未读总数字段，已用按分类计数求和，未读由 `tag` 计算。列表返回 `{"messages":[…]}`，14 条 UTF-16BE Hex 均解码并回编码一致，13 条含中文，8 个会话，识别出 1 条验证码。初测 4 条未读，最后一次只读复核为 0，来源未确认。 |
| Q7 | 无卡 `modem_main_state` | `modem_sim_undetected` | 实测为 `modem_sim_undetected`。 |
| Q8 | `cell_id` 进制 | 十进制或十六进制 | 无卡实测为空。有卡进制待验证，保持两种格式兼容。 |
| Q9 | 制式及锁频是否需要先断开 | 需要 | 未执行写入。实现保留断开、应用、按拨号模式决定是否重连的流程。 |
| Q10 | 锁小区生效方式 | 重新附着或重启 | 未写锁定值。原版界面写入后会循环调制解调器功能状态。新版写入后查询 `AT+ZLTELC?` 核对，并提供重连入口。 |
| Q11 | `MAX_Access_num` 上限 | 10 | 实机当前读数 10。实际更大取值的支持范围未测。 |
| Q12 | 长短信最大段数 | 5 | 5 段是界面校验上限。实机未发送。 |
| Q13 | ADB 状态可读字段和写入返回 | 状态字段待确认 | `debug_enable` 批量读回空串，保留开启和关闭按钮。用户此前确认 `SET_DEVICE_MODE` 成功响应 `{"result":"set_devicemode successfully!"}`。代码兼容 `success` 与 `/successfully/i`，POST 未成功时回退原版 GET。仅本地模拟成功与回退，真机未切换 ADB。 |
| Q14 | `msg_id` 中 `%3B` | 可识别 | 单测和模拟页面均确认请求含每个 ID 尾随的 `%3B`。真机未标记已读或删除。 |
| Q15 | 修改 LAN IP 后的 Referer 校验 | 未知 | 默认地址下实际请求头为 `http://192.168.0.1/index.html`。未更改 LAN IP。 |
| Q16 | 原包压缩方式和目录条目 | 未知 | 独立拉取设备现用原包后检查，原版 `web/index.html` 与 `web/mobile.html` 为 DEFLATED，目录条目为 STORED。新包沿用该结构，只含 3 个目录项及 5 个文件。 |
| Q17 | 读取和写入隐藏 SSID 的方向及密码编码 | 见 5.5 | 实机读取 `HideSSID:"0"`、WPA2PSK/AES，现有 `WPAPSK1_encode` 可解码。已核实原厂 `wifi.js` 与 `goahead` 二进制（`zte_wlan_ssid1_basic_set`）：`broadcastSsidEnabled` 参数直接写入 `HideSSID`，即隐藏传 `"1"`、显示（广播）传 `"0"`；`passphrase` 使用 Base64。 |
| Q18 | LAN、DMZ、UPnP 读取 | 见批次 L | 实机返回 9 个键。`dhcpLease_hour` 为字符串 `"24"`，DMZ 和 UPnP 均报告关闭。 |

### 9.1 部署与回滚

- 交付包 `webui/web.zip` 为 **40,521 字节**，SHA-256 为 `0d037e86437c67d3e3d63c840ead7056f961c0c4ea71910d94d55c9cabf84064`。
- 从设备只读拉取现用原包到 `<TEMP_DIR>\fm-u8-web-original-20261210-125112.zip`。原包 805,593 字节，ZIP CRC 检查通过，SHA-256 为 `decca577c36739b4d0d3b99256ccc23bb13222333cbf82c600a1670ae589a6a5`。工作区 `backup\` 未读写。
- 新包在同分区上传为临时文件，核对本地和远端 MD5、设为 `0666` 后替换 `/etc_ro/web.zip`，执行 `sync` 并恢复根分区只读。`df -h /` 从约 `584.0K` 可用增至 `1.3M`。GoAhead 直接读取新包，部署未重启任何设备进程。

如需回滚，在项目根目录下执行以下 PowerShell。操作仅替换 Web 包。

```powershell
$fmAdb = '.\platform-tools\adb.exe'
$fmOriginal = '<TEMP_DIR>\fm-u8-web-original-20261210-125112.zip'
$fmStage = '/etc_ro/web.zip.fm-u8-rollback'
$fmMD5 = 'd2d3215eab22430d12486404f05806c0'
if ((Get-FileHash $fmOriginal -Algorithm MD5).Hash -ne $fmMD5) { throw '原包校验失败' }
& $fmAdb shell "test ! -e $fmStage && mount -o remount,rw /"
if ($LASTEXITCODE -ne 0) { throw '无法准备回滚路径或重挂载根分区' }
try {
  & $fmAdb push $fmOriginal $fmStage
  if ($LASTEXITCODE -ne 0) { throw '上传失败' }
  $fmRemote = ((& $fmAdb shell "md5sum $fmStage") -split '\s+')[0]
  if ($fmRemote -ne $fmMD5) { throw '设备端原包校验失败' }
  & $fmAdb shell "chmod 666 $fmStage && mv -f $fmStage /etc_ro/web.zip && sync"
  if ($LASTEXITCODE -ne 0) { throw '替换失败' }
} finally {
  & $fmAdb shell 'sync; mount -o remount,ro / && df -h /'
  if ($LASTEXITCODE -ne 0) { throw '根分区只读恢复失败' }
}
```

### 9.2 静态验收

| # | 结果 | 证据 |
|---|---|---|
| S1 | 通过 | 两个脚本均通过 `node --check`。 |
| S2 | 通过 | `node webui/test-codec.js` 验证编解码、格式化、分批、AT 结果、ADB 回退、短信参数编码和固件查询失败。 |
| S3 | 通过 | `html.parser` 验证两个入口静态标签与 ID。Chrome 检查各路由渲染后无重复 ID。 |
| S4 | 通过 | 外链和导入扫描无命中。Chrome 观察到的页面请求均为同源。 |
| S5 | 通过 | ZIP 文件项仅包含 `.html`、`.css`、`.js`。 |
| S6 | 通过 | 不实文案扫描无命中。 |
| S7 | 通过 | 禁用功能的 goformId 扫描无命中。设备识别码写入指令只出现在拦截规则中。 |
| S8 | 通过 | 无禁用语法。`FM.at()` 是本项目 AT 接口，与 `Array.prototype.at()` 无关。 |
| S9 | 通过 | 人工审查动态插值。Chromium 以模拟短信在列表及详情渲染 HTML 测试字符串，只显示字面文本，未产生元素或执行事件。 |
| S10 | 通过 | ZIP 路径、目录项、压缩方法及 CRC 均通过。设备五个文件与 ZIP 条目逐字节一致。 |
| S11 | 通过 | ZIP 40,521 字节。保留了可读的源代码，包内未压缩的 `api.js` 为 14,665 字节，`app.js` 为 87,381 字节，超出第 1.1 节的单文件预算。 |
| S12 | 通过 | 浅色正文及次级正文对比度分别为 17.89:1、7.38:1，深色为 15.17:1、7.45:1。 |
| S13 | 通过 | Chrome 在 375、768、1024、1440 px 检查两套主题及导航形态，检测页面横向溢出，检查概览截图。 |

额外执行的设计巡检在 1440、768、390 px 标记了规格要求的 11 px 大写仪表标签，浅色标签对比度约 3.3:1。保留规格指定的标签字号和颜色。巡检也标记了无卡及仅一台终端时的等高卡片留空。正文对比度和视口检查结果见上表。

### 9.3 真机验收

| # | 结果 | 证据或未执行原因 |
|---|---|---|
| D1 | 通过 | `/` 返回 302，Chrome 自动到 `/index.html`。静态资源无 404 或外部请求。 |
| D2 | 通过 | `/mobile.html` 返回 200，Chrome 自动到 `/index.html`。 |
| D3 | 通过 | Chrome 观测所有 goform 请求的 Referer 均为 `http://192.168.0.1/index.html`。 |
| D4 | 部分通过 | 正确密码实机返回 `"0"`，`loginfo:"ok"`。错误密码分支在本地模拟，实机未增加失败次数。 |
| D5 | 未执行 | 真机未强制登出现有会话。本地在约 19.96 秒内检测到会话失效并返回登录页。 |
| D6 | 通过 | A/B/C 按 10 + 2、10、10 发出，请求键均返回。无卡字段可为空。 |
| D7 | 通过 | Chrome 遍历全部路由，无卡概览和发送禁用状态正常，无 `NaN` 或 `undefined`，最终测试无运行时异常。 |
| D8 | 部分通过 | 初测七个专用接口均可解析，结构见 Q3–Q6。AT 超时后驻留频段和支持频段接口返回固件失败，页面显示重试。 |
| D9 | 通过 | 真实 Chrome 标签切至后台，观察 30 秒无新请求，切回后立即刷新。 |
| D10 | 通过 | 读取现有无线网络名称，Base64 密码可解码；安全模式 WPA2PSK/AES，隐藏状态关闭。 |
| D11–D13 | 未执行 | 未更改真机 Wi-Fi 名称、密码、广播状态或覆盖范围。模拟浏览器验证 SSID 保存参数、隐藏值方向及密码编码。 |
| D14 | 部分通过 | 初测接口和界面显示 8 个 LTE 频段和 2 个 WCDMA 频段。最终复测接口返回固件失败，界面显示读取失败及重试。 |
| D15 | 未执行 | 读取当前锁频值，未写入真机。模拟浏览器验证选择和提交。 |
| D16 | 部分通过 | 初测 `AT+ZLTELC?` 返回 `+ZLTELC: 0,65535,65535`。后续返回 `+CME ERROR: 6000`，界面显示“状态未知”。模拟浏览器通过锁定、解锁和读回，实机只读。 |
| D17 | 失败 | 部署前确认 `AT+CSQ`、`AT+ZLTELC?`、`AT+ZUSLOT?` 成功，部署后一轮终端测试超时，后续 AT 返回固件错误。浏览器通过危险确认、识别码写入拦截和无卡 PIN 查询保护的检查。 |
| D18–D20 | 未执行 | 读取制式、连接模式和漫游设置，未写入真机。设备无卡，未拨号。模拟浏览器验证制式和连接模式写入。 |
| D21 | 通过 | 真实 14 条存量短信、8 个会话和 1 条验证码正确呈现。非安全 HTTP 下，模拟浏览器鼠标点击验证复制成功，另测拒绝复制时自动全选。Emoji 编解码通过单测。 |
| D22 | 未执行 | 真机脚本停留在会话列表，未主动发送、标记已读或删除。复测抓包验证复制及主题刷新无短信 POST。模拟浏览器通过发送、已读和会话删除的参数与交互检查。 |
| D23 | 未执行 | 未使用 iOS Safari 或 Android Chrome 真机检查系统剪贴板。 |
| D24–D25 | 未执行 | 未更改真机 DMZ、UPnP、DHCP 或 LAN IP。模拟浏览器验证 DMZ、UPnP 读回与 DHCP 写入参数。 |
| D26–D27 | 未执行 | 未切换 ADB 或改密。ADB 成功值和回退通过本地模拟。 |
| D28–D29 | 未执行 | 浏览器打开并取消确认框。未重启设备或重置流量。 |
| D30 | 通过 | 最终部署包的概览在 Chrome 连续运行 600 秒，累计 882 个 goform 请求，单页在途峰值 1，HTTP 失败和浏览器错误均为 0。强制 GC 后 JS 堆起始 686,008 字节，结束 819,480 字节。固件返回 `result:"failure"` 的频段查询已单独计入 D8、D14。 |
| D31 | 通过 | Chrome 切至深色后刷新，主题保持。延迟 CSS 请求时验证根元素已使用 `#0E0F11` 背景与深色主题。 |

关机和恢复出厂只检查并取消了浏览器确认框。恢复出厂未输入 `RESET` 时，确认按钮保持禁用。

### 9.4 Stage 2 WebUI v2.0（2026-12-16）

- Stage 2 使用 `firmware-mod-plan.md` §4 的子路由结构、现有六文件清单以及严格小于 350,000 字节的项目上限。设备控制使用原厂 goahead，进阶控制直连设备的 `fm-ctld` 8088 端口。
- 真机部署包为 299,374 字节。根分区恢复只读，剩余 708.0 KiB。部署前包和验证记录位于 `backup/pre_mod_20261216/`，文件名分别为 `web-before-v2.zip`、`stage2-webui-v2-verification.txt`。
- 最终包已通过 Chrome 13 路由、双主题、双视口共 52 组巡检。真机验证并恢复了精细射频、TTL/FastNAT 与 DHCP 静态绑定。插卡及需要上游连接或真实推送凭据的项目见单独验收记录。

---

## 10. 外插 eSIM 管理与电脑端 lpac 桥接（2026-12-15 增量记录）

> 本节记录面向外插实体 eSIM（真机验证卡型：ESTKme）新增的 WebUI 离线 ES10c/ES10b 管理能力，以及免拔卡下载新 eSIM 的电脑端 `lpac` 桥接与交互工具。

### 10.1 硬件与固件调研结论

- **机内无可用 LPA**：`/etc/rc` 虽保留 `enable_lpa` 启动 `zte_lpa` 的脚本、NV 留有中国联通物联网定制字段，但 `mtd4_rootfs.bin` 中未编译 `zte_lpa` 二进制。受限于 16 MB NOR（`/` 仅剩约 1.1 MB、`/mnt/userdata` 剩 916 KB）、23 MB RAM（`panic_on_oom=2`）与 uClibc 无 TLS/curl 栈，不适合在机身内部署带 HTTPS/SM-DP+ 能力的完整 LPA。
- **可行路径**：
  1. **日常管理（纯前端离线）**：通过 WebUI 既有 `EXECUTE_AT_COMMAND` 接口透传 GSMA SGP.22 ES10c/ES10b APDU，直接在浏览器内完成读卡、切卡、改备注、查/清通知、删 Profile；
  2. **下载新 eSIM / 上报通知（电脑端桥接）**：由电脑运行 `lpac` 承担 TLS/SM-DP+ 通信，经 Python 桥接脚本通过 `http://192.168.0.1` 的 AT 接口把 APDU 转发至随身 WiFi 卡槽，实现全程免拔卡。

### 10.2 真机关键实测发现（中兴微 ZX297520V3 + ESTKme）

| # | 项目 | 实测结论与处理方案 |
|---|---|---|
| E1 | 逻辑通道打开与释放 | `AT+CCHO="<AID>"` 返回裸通道号（如 `\r\n1\r\n\r\nOK\r\n`），退出时用 `AT+CCHC=<sid>` 释放。若历史中断导致通道 1–3 占满，需自动依次执行 `AT+CCHC=1/2/3` 清理后重试。 |
| E2 | APDU 透传命令差异 | `AT+CGLA` 在带引号参数下报 `+CME ERROR: 6004`，不带引号在单包响应可用，但响应超过 256 字节（`61XX`）时报 `+CME ERROR: 15`。统一改用**不带引号的 `AT+CSIM=<hexLen>,<HEX>`**，配合 `<CLA>C00000<XX>`（`61XX`）与 Le 修正（`6CXX`）可稳定读取任意长度响应。 |
| E3 | 切卡与生效方式 | ESTKme 在 `EnableProfile`/`DisableProfile` 传入 `refreshFlag=true (0xFF)` 时会立即触发卡内 UICC Reset，导致中兴微判定掉卡（`+CME ERROR: 10` / `modem_sim_undetected`）；且 `AT+CFUN=0/1` 热切后上层 `zte_mifi` 状态机仍停留在 `modem_sim_undetected`（`imsi` 为空、不重新匹配 APN）。**最终方案**：切卡一律传 `refreshFlag=false (0x00)`，写入成功后调用 `REBOOT_DEVICE` 重启生效（约 20–30 秒恢复 `modem_init_complete` 与自动拨号）。 |
| E4 | ESTKme 备注元数据 | ESTKme 在 Profile `nickname`（Tag `90`）的 `\x00` 后附带二进制元数据（如 `\x00ESTK...`）。展示时截断至首个 `\x00`；执行 `SetNickname`（`BF29`）时无损保留原 `\x00` 及后续字节，并按 UTF-8 严格校验总长 ≤ 64 字节。 |
| E5 | `lpac` 版本选择 | `estkme-group/lpac` 的 `v2.3.0` 存在 `stdio` APDU 驱动回归缺陷（Issue #436，`connect` 成功后误判返回 `-1`）；Windows 端固定采用官方 **`v2.2.1`**（`lpac-windows-x86_64-mingw.zip`）。 |
| E6 | Windows MinGW 换行符 | MinGW 构建的 `lpac.exe` 标准输出行尾为 `\r\r\n`，Python 通用换行模式会拆出空行。桥接脚本在读取循环中忽略空白行并补齐回归测试。 |

### 10.3 新增功能与文件清单

**WebUI 改动（保持 `webui/pack.py` 既有的 6 文件清单）**

- `webui/web/js/api.js`：新增纯原生 `FM.esim` 模块（BER-TLV、ICCID BCD、`withEsimChannel` 串行队列与通道自愈、`info`、`enable`、`disable`、`setNickname`、`deleteProfile`、`removeNotification`、AID 预设与校验）以及 `FM.cnum()`、`FM.codec.extractPhone()`。
- `webui/web/js/app.js`：
  - 新增 **频段与网络 → eSIM 卡**（`#/network/esim`）：展示 EID 与厂商识别、剩余 NVM/RAM、SGP.22/Profile/固件/GP/TS 102.241/CI 根证书等芯片详情、Profile 列表、启停切换（默认写入后自动重启生效）、修改备注（实时字节计数并保留 ESTKme 后缀）、待处理通知列表与清除、未启用项删除（需输入 `DELETE` 二次确认）、自定义 ISD-R AID（含读卡失败时的切换重试入口）。
  - **概览 → 连接**：新增“当前号码”展示与复制，支持 `localStorage` 按 ICCID 手动备注 → `msisdn`/`AT+CNUM` → eSIM Profile 备注自动提取三级回退，并在运营商旁展示当前 eSIM 备注徽标。
- `webui/web/css/app.css`：新增 eSIM 卡片与列表响应式样式；修复 `.esim-meta .kv` 标签列宽（`148px`、`gap: 12px`）避免长标签与数值粘连，并让 `CI 根证书 PKID` 独占整行。
- `webui/test-codec.js`：扩充 eSIM ES10c/ES10b TLV、ESTKme 后缀保留、64 字节上限、通知位标志、AID 传递、`AT+CNUM` 与号码提取单测。

**电脑端免拔卡工具（`tools/`，不打入 `web.zip`）**

- `tools/lpac/`：已下载 `lpac v2.2.1`（`lpac.exe` 与 `libcurl.dll`）。
- `tools/fm_lpac_bridge.py`：零第三方依赖 Python 标准库实现 `LPAC_APDU=stdio` 桥接，支持按需 Base64 登录（不落盘密码）、自定义 AID、`AT+CSIM` 与 `61XX`/`6CXX` 拼接及通道清理。
- `tools/esim_manager.py` & `tools/esim.cmd`：中文交互式菜单管理工具（支持双击 `esim.cmd` 启动），涵盖查看列表/芯片信息、粘贴 `LPA:1$...` 激活码下载新 eSIM、免拔卡切卡（固定 `refreshFlag=0` + 可选一键重启）、上报或清除通知、删除 Profile、SM-DS 发现与 AID/设备设置。
- `tools/test_fm_lpac_bridge.py` & `tools/test_esim_manager.py`：桥接协议与交互流程单元测试。
- `tools/README-esim-lpac.md`：Windows PowerShell / cmd 与交互式工具使用说明。

### 10.4 部署与验证记录（2026-12-15）

- **当前已部署包**：`webui/web.zip`（**276,011 字节**，MD5 `f6920fb7e48760fbc2bd07370fdc5f22`，SHA-256 `12c4ec2ba16e72185d1d5cc90b9330ed5da57ed2b4fb82886e72b2ca3d3d5c79`）。
- **部署前备份**：
  - `backup/web-before-esim-20261215-160733.zip`（273,094 字节，MD5 `535ecdc9b1f30c437976f7fceda7be7d`）
  - `<TEMP_DIR>\fm-u8-web-before-esim.zip`（265,612 字节，首次新增 eSIM 功能前备份）
- **部署结果**：通过 ADB 同分区暂存 `/etc_ro/web.zip.new`、核对本地与远端 MD5、原子替换 `/etc_ro/web.zip` 并恢复根分区只读挂载（`/` 剩余约 1.1 MB）；校验 HTTP 返回的 `api.js`、`app.js`、`app.css` 与包内逐字节一致。
- **已通过验证**：
  - `node --check webui/web/js/api.js`、`node --check webui/web/js/app.js`、`node webui/test-codec.js`、`python webui/pack.py`、旧浏览器语法扫描；
  - 无头 Chrome 320 / 375 / 719 / 720 / 1280 px 排版验收与 Mock 交互验收；
  - `python tools/test_fm_lpac_bridge.py`（4/4）与 `python tools/test_esim_manager.py`（6/6）；
  - 真机实测：`FM.esim.info()`、`EnableProfile(refresh=false)` + 重启恢复联网；通过 `tools/fm_lpac_bridge.py` + `tools/lpac/lpac.exe` 与 `tools/esim_manager.py` 真机只读运行 `chip info`、`profile list`、`notification list` 全部成功。
- **未执行项**：未在真机卡上执行删除 Profile、修改备注、清除/上报真实通知及下载新 Profile（保护实卡数据，均在 Mock / 单测中验证）；未在真机 Safari 14 与 eSIM.me 实体卡上实测。

