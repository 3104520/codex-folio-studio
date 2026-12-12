---
name: folio
description: 打开原生 Folio 纸墨工作区与会话手记，查看对话执行时间线或准备纸页和夜墨主题。
---
当用户要打开阅读器或查看执行时间线时，从当前技能目录定位 ../../studio.py，用安装有 PyQt5、Markdown、bleach 的本机 pythonw 运行该文件，保留当前 CODEX_THREAD_ID 以选择本对话。界面由用户直接操作。此时无需准备主题。
当用户要求打开纸墨工作区、会话手记或原生 Folio 时，从技能目录执行 ../../Native.ps1，保留 CODEX_THREAD_ID。关闭本窗口的增强时传 -Remove。增强作用于专用 Codex 桌面窗口，重载页面后可以重新运行。

从当前技能目录读取 ../../themes/light.txt（纸页）或 ../../themes/dark.txt（夜墨）。用户未指定时按当前亮暗模式选择。在 Windows 上用 Get-Content -Raw -Encoding UTF8 和 Set-Clipboard 将完整内容复制到剪贴板。告诉用户在设置的外观页选择对应亮暗主题并使用导入主题按钮。已有自定义主题时提示先复制原主题保存。仅在成功复制后报告就绪。
