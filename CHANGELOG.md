# Changelog

## 2.1.5 (2026-12-13)
- **彻底修复丝滑光标漂移与丢失问题**：
  - 增加原生陶土橙光标兜底（`caret-color: var(--folio-accent)`），任何失焦、IME 组合、选区或边界回退瞬间立即切回原生光标，杜绝「光标彻底消失」；
  - 新增 `ResizeObserver`（监听输入框与外框尺寸变化）、`window.resize`、`scroll`、`focusin`/`focusout`、`window.blur`/`focus`、`pointerup` 全链路同步，最大化/缩放窗口、切换侧边栏或滚动时瞬间吸附对齐，不再残留悬浮在旧坐标的孤立光标；
  - 重写 ProseMirror 坐标定位（相邻字符探针 + 当前空行 `<p><br></p>` 精准测量），并修复 Windows 中文输入法未触发 `compositionend` 时 `isComposing` 永久卡死导致光标不显示的缺陷。

## 2.1.4 (2026-12-13)
- **彻底修复 Windows 125% DPI 字体发糊与观感退化**：
  - 恢复 Windows 原生 ClearType 锐利渲染（`-webkit-font-smoothing: auto`），消除灰度平滑在 125% 缩放下导致的模糊发虚；
  - 优先采用可变字体 **`Anthropic Sans Web` / `Anthropic Mono Web`** + 原生中文 `Microsoft YaHei UI` 协调搭配（同步更新 `themes/light.txt` 与 `dark.txt`），并在控制室「设置」新增 **字体风格** 切换（`无衬线` / `衬线` / `原生`）；
  - 回归原生整数像素字号与行高（正文 `14px / 24px` 保留 `430` 字重、行内代码 `13px`、侧栏 `14px`、步骤 `13px`），彻底消除 `16px / 28.48px`、`13.5px`、`12.18px` 等小数像素发糊问题；
  - 顺手移除执行步骤卡片顶部多余的重复终端小图标（直接复用 Codex 原生步骤图标）。

## 2.1.3 (2026-12-12)
- **修复 Markdown 表格与卡片边缘贴边问题**：覆盖 Codex 原生表格首列 `padding-left: 0px`，为所有表头与单元格补充对称留白（`10px 14px`，首尾列 `16px`）、精致行分隔线与卡片内图片 `max-width: 100%` 边界约束；优化引用块留白（`8px 16px`）。

## 2.1.2 (2026-12-12)
- **零外部依赖**：`plugins/folio/attach.py` 新增纯 Python 标准库 RFC 6455 本地回环 WebSocket 客户端回退（`_StdlibWS`），无需 `pip install websocket-client` 即可运行。
- **完全可移植打包**：`Native.ps1` 与 `attach.py` 自动探测系统 Python 3 并自适应运行状态目录（`FOLIO_STATE_DIR` → `D:\CodexProgress` → `%LOCALAPPDATA%\CodexFolio`），清除本机硬编码路径。
- **一键安装/卸载**：新增 `Install.cmd`、`Uninstall.cmd` 及 `Native.ps1 -Install / -Uninstall`。

## 2.1.1 (2026-12-12)
- **修复 MSIX 商店更新后弹窗**：检测到 `windows-updates\*.source.json` 30 秒内处于更新交接期时自动等待 `2.2s` 再接管，常规冷启动增加 `180ms` 激活宽限，`_launch_cdp_codex` 增加 4 次别名热切换重试。

## 2.1.0 (2026-12-12)
- **全入口通用无缝接管**：`attach.py --daemon` 内置纯 Win32 API（`EnumProcesses` + `NtQueryInformationProcess`）冷启动交接，任务栏原版图标、开始菜单与 `codex://` 均可直接生效，任务栏不再出现双图标。
- **首帧预渲染挂载**：等待 `location.origin === 'app://-' && document.head && document.body` 即在约 `19ms` 内预注入样式与观察器，消除 6 秒延迟弹入。
- **小螃蟹避让角标**：新增小螃蟹位置开关（`避让白龙` / `右肩` / `左肩`），默认避让右下角白龙等挂件。

## 2.0.5 (2026-12-12)
- 新增零空闲 CPU 常驻守护模式 `--daemon`（`Local\CodexFolioDaemon` 单实例互斥与死端口签名缓存）与 12 秒冷启动首次 WS 容错。

## 2.0.4 (2026-12-12)
- 重构 `Native.ps1`：新增 `Local\CodexFolioLauncher` 并发互斥锁、Win32 桌面窗口检测与幽灵进程自愈、窗口恢复前置与日志记录；`attach.py` 守护 PID 记录改为 `PID:CreationTime` 防止 PID 复用误杀。

## 2.0.3 (2026-12-12)
- 接入 MIT 开源的原版 19 态 Claude Code Clawd 像素精灵表与状态机（`crab-assets.js` + `mascot-core.js`），并新增 `THIRD-PARTY-NOTICES.md` 许可归属声明。

## 2.0.2 (2026-12-12)
- 修正字体回退栈：保留 Anthropic Sans/Serif/Mono Desktop 用于英文与代码，中文恢复 Codex 原生无衬线字体（移除 `SimSun`）。

## 2.0.0 (2026-12-12)
- 全面升级为 **Folio Studio**：5 套实时色板、毛玻璃输入框、三页签控制室（对话 / 快捷 / 设置，兼容新聊天页与会话页）、执行步骤卡片/引导线、60fps 陶土橙丝滑光标与新聊天页点阵波纹，原生对接正式主 Codex（兼容 `26.1209+` 无左侧窄图标栏布局）。
