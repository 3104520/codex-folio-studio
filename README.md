# Folio Studio 纸墨 2.1.2（Codex 桌面端美化与控制室）

参考 [eosglyph/agy-claude-studio](https://github.com/eosglyph/agy-claude-studio) 的视觉美学与交互理念，为 **Codex Desktop for Windows（OpenAI.Codex）** 打造的**非侵入、零外部依赖、全入口通用、100% 可一键还原**的 Claude 风格界面美化与效率插件。

---

## 核心亮点

- **全入口通用，无需专用快捷方式**：
  - 安装后自动启用轻量后台常驻守护（纯 Win32 API 检测，空闲 CPU 约 `0.00%`、内存约 `30 MB`）。
  - 无论从**任务栏原生图标**、**Windows 开始菜单 / 搜索 `ChatGPT`**、桌面快捷方式还是 `codex://` 链接打开 Codex，均会在冷启动瞬间无缝启用本地回环调试端口并在页面首帧渲染前（约 `19ms` 注入）挂载美化，**不改动任何快捷方式、不会产生任务栏双图标**。
  - 内置 **MSIX 商店更新交接避让**：Codex 自动更新后自动等待商店激活握手与别名切换完成，避免系统弹窗干扰。
- **5 套主题色板实时热切换**：
  - 内置 **Claude 暖白**、**Claude 暖纸（`#FAF9F5`）**、**Claude 炭黑（`#191919`）**、**黑曜石深蓝（`#13161D`）**、**跟随宿主**，支持亮/暗模式与偏好自动持久化。
- **Anthropic 字体 + 原生中文回退**：
  - 英文与代码优先使用 `Anthropic Sans / Serif / Mono Desktop`，中文保持 Codex 原生清晰无衬线字体（`Microsoft YaHei UI`），告别生硬宋体。
- **原版 19 态 Claude Code 像素小螃蟹 Clawd**：
  - 完整接入 MIT 开源的 19 态 Clawd 像素精灵表与状态机（闲逛张望、挥手、抱笔记本写代码、思考/打字、60 秒打盹睡觉、左右戳、连点 4 下挠痒痒、按住拖拽拎起）。
  - 内置 **小螃蟹位置切换**（`避让白龙` / `右肩` / `左肩`），默认避让右下角白龙等桌宠挂件。
- **三页签 `✦ Folio` 控制室（浮动 / 钉选右侧栏）**：
  - **对话**：字数与轮次统计、一键展开/折叠执行步骤、平滑滚动消息目录（带陶土橙聚焦脉冲）。
  - **快捷**：5 套常用交接、压缩与审查提示词一键填入输入框（绝不自动发送）。
  - **设置**：色板、毛玻璃质感、执行步骤样式（卡片 / 引导线 / 原生）、阅读宽度（专注 / 标准 / 宽屏）、60fps 陶土橙丝滑光标（兼容中文 IME）、像素小螃蟹开关与位置、新聊天页点阵波纹、以及一键**暂停对比原生**。
- **零第三方依赖**：
  - 核心附着引擎 `attach.py` 内置纯 Python 标准库 RFC 6455 本地回环 WebSocket 客户端（若环境已装 `websocket-client` 也会自动兼容），任何 Windows 10/11 + Python 3.8+ 环境开箱即用，无需 `pip install`。

---

## 快速安装与使用（Windows）

### 1. 一键安装（推荐）
1. 从 [GitHub Releases](https://github.com/3104520/codex-folio-studio/releases) 下载 `Codex-Folio-Studio-v2.1.2-Windows.zip`（或克隆本仓库），解压到任意固定目录（建议放在非系统盘，例如 `D:\Tools\codex-folio`）。
2. 双击运行根目录下的 **[Install.cmd](Install.cmd)**。
   - 自动检测本机 Python 3（亦可通过环境变量 `FOLIO_PYTHON` 指定）。
   - 注册开机自启项 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\CodexFolioDaemon` 并立即启动常驻守护。
   - 若本机已安装 Codex MSIX，自动同步注册本地插件 `folio@folio-local`。
3. 之后直接照常点击你原来的**任务栏 / 开始菜单 ChatGPT（Codex）图标**即可自动生效！

### 2. 可选：应用原生亮/暗外观配色与字体到 `~/.codex/config.toml`
- 方式 A：双击打开 [preview.html](preview.html)，在预览页直接复制亮/暗主题串，粘贴到 Codex **设置 → 外观 → 导入主题**。
- 方式 B（需 `tomlkit`）：运行 `python theme.py apply backup-appearance.json` 自动备份原外观并写入；随时可用 `python theme.py restore backup-appearance.json` 还原。

### 3. 手动启动 / 临时移除 / 一键卸载
- **手动拉起主窗口**：双击 [打开纸墨工作区.cmd](打开纸墨工作区.cmd) 或运行 `powershell -ExecutionPolicy Bypass -File .\Native.ps1`。
- **隔离窗口测试**：`powershell -ExecutionPolicy Bypass -File .\Native.ps1 -Isolated`。
- **仅临时暂停美化**：点 Codex 标题栏 `✦ Folio` → **设置** → **暂停对比原生**，或运行 `powershell -ExecutionPolicy Bypass -File .\Native.ps1 -Remove`。
- **彻底一键卸载**：双击 **[Uninstall.cmd](Uninstall.cmd)**（停止守护、移除开机自启、剥离当前窗口注入样式，Codex 安装本体零改动）。

---

## 目录结构

```text
codex-folio/
├─ Install.cmd                  # 一键安装（注册守护自启 + 同步本地插件）
├─ Uninstall.cmd                # 一键卸载还原
├─ Native.ps1                   # 入口脚本（支持 -Install / -Uninstall / -Remove / -Isolated）
├─ LaunchFolio.vbs              # 无黑窗静默拉起辅助脚本
├─ 打开纸墨工作区.cmd            # 手动拉起主窗口
├─ 启动阅读器.cmd                # 独立会话手记阅读器（可选，需 PyQt5）
├─ theme.py                     # ~/.codex/config.toml 原生外观备份与导入工具
├─ preview.html                 # 色板与主题串离线预览页
├─ README.md                    # 本文档
├─ CHANGELOG.md                 # 版本更新日志
├─ THIRD-PARTY-NOTICES.md       # MIT 第三方开源归属声明（Clawd 精灵引擎）
├─ .agents/plugins/marketplace.json
└─ plugins/folio/
   ├─ .codex-plugin/plugin.json # Codex 本地插件清单
   ├─ attach.py                 # 零依赖通用守护 & CDP 预渲染注入器
   ├─ Native.ps1                # 核心启动/安装/卸载脚本
   ├─ native.css                # 5 套色板、毛玻璃、步骤卡片与排版样式表
   ├─ native.js                 # Folio Studio 三页签控制室、丝滑光标、点阵波纹与 Clawd 控制器
   ├─ crab-assets.js            # 19 态原版 Clawd 像素精灵数据（MIT）
   ├─ mascot-core.js            # Clawd 行为状态机（MIT）
   ├─ studio.py                 # 独立手记阅读器
   ├─ themes/light.txt & dark.txt
   └─ skills/folio/SKILL.md
```

---

## 常见问题排查

- **守护日志文件**：默认位于 `D:\CodexProgress\folio-daemon.log`（若无 D:\CodexProgress 则位于 `%LOCALAPPDATA%\CodexFolio\folio-daemon.log`），可随时通过 `FOLIO_STATE_DIR` 自定义目录。
- **开机自启后想更换存放位置**：先运行旧目录的 `Uninstall.cmd`，移动文件夹后再运行新目录的 `Install.cmd`。
- **开源许可与致谢**：像素小螃蟹精灵引擎及状态机源自 MIT 开源项目 `eosglyph/agy-claude-studio` 与 `Nwflower/dsh-claude-style`，完整声明见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。
