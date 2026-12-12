@echo off
chcp 65001 >nul
echo ====================================================
echo   Codex Folio Studio 2.1.5 - One-Click Installer
echo ====================================================
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Native.ps1" -Install
echo.
if %errorlevel%==0 (
  echo [DONE] 安装完成！以后直接点击任务栏、开始菜单或桌面的原生 ChatGPT / Codex 图标即可自动生效。
) else (
  echo [FAIL] 安装遇到错误，请查看上方提示。
)
echo.
pause
