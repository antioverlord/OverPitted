@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist "dist\index.html" (
  echo 请先在此目录运行 pnpm build
  pause
  exit /b 1
)
node server\start.mjs
pause
