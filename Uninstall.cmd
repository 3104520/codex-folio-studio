@echo off
chcp 65001 >nul
echo ====================================================
echo   Codex Folio Studio 2.1.4 - One-Click Uninstaller
echo ====================================================
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Native.ps1" -Uninstall
echo.
if %errorlevel%==0 (
  echo [DONE] 已停止守护、移除开机自启并清理当前窗口美化，Codex 本体未被改动。
) else (
  echo [WARN] 清理过程出现提示，请查看上方输出。
)
echo.
pause
